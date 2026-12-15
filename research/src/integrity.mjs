import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256, readJSON, readJSONL } from './io.mjs';
import { makeJobs, makeCalibrationJobs } from './study.mjs';
import { numericAnswer } from './outcomes.mjs';

export const normalizedQuestion = text => String(text ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

// Reproducible across resume/retry, different across independently sampled jobs.
export function requestSeed(job, config) {
  return parseInt(sha256(`${config.decoding.seed}:${job.id}`).slice(0, 8), 16) % 2147483647;
}

export function validateCalibration(records, config) {
  const ids = new Set(), questions = new Set(), cells = new Map();
  for (const p of records) {
    if (!p.id || ids.has(p.id)) throw new Error('Duplicate/missing calibration ID');
    ids.add(p.id);
    const text = normalizedQuestion(p.question);
    if (!text || questions.has(text)) throw new Error('Duplicate calibration question, including selection/validation leakage');
    questions.add(text);
    if (!['selection', 'validation'].includes(p.calibration_role) ||
        !config.calibration.levels.includes(p.level) || numericAnswer(p.gold_answer) === null) {
      throw new Error('Invalid calibration form');
    }
    const key = `${p.skill}:${p.level}:${p.calibration_role}`;
    cells.set(key, (cells.get(key) ?? 0) + 1);
  }
  const skills = config.calibration.skills;
  if (!Array.isArray(skills) || !skills.length || records.some(p => !skills.includes(p.skill))) throw new Error('Calibration skill bank must be explicit');
  for (const skill of skills) for (const level of config.calibration.levels) for (const role of ['selection', 'validation']) {
    const n = role === 'selection' ? config.calibration.forms_per_skill_level : config.calibration.validation_forms_per_skill_level;
    if (cells.get(`${skill}:${level}:${role}`) !== n) throw new Error(`Incomplete calibration cell: ${skill}:${level}:${role}`);
  }
  return true;
}

export function assertCompleteJobs(actual, expected) {
  const wanted = new Map(expected.map(j => [j.id, JSON.stringify(j)]));
  const seen = new Set();
  for (const job of actual) {
    if (seen.has(job.id)) throw new Error('Duplicate logical job');
    seen.add(job.id);
    if (wanted.get(job.id) !== JSON.stringify(job)) throw new Error('Manifest/job mismatch');
  }
  if (seen.size !== wanted.size) throw new Error(`Incomplete planned cohort: ${seen.size}/${wanted.size} logical jobs`);
  return true;
}

export function assertCohortJobs(actual, targets, config, phase) {
  const splits = [...new Set(actual.map(j => j.split))];
  const allowed = phase === 'fit' ? ['development_fit', 'development_threshold'] : ['test', 'transfer'];
  if (!splits.length || splits.some(s => !allowed.includes(s))) throw new Error('Wrong analysis data phase');
  if (phase === 'fit' && allowed.some(s => !splits.includes(s))) throw new Error('Separate complete fit and threshold cohorts required');
  const expected = makeJobs(targets, config.models, 'all').filter(j => splits.includes(j.split));
  return assertCompleteJobs(actual, expected);
}

export function assertAllocation(targets, config) {
  for (const [split, n] of Object.entries(config.planned_targets)) {
    if (targets.filter(t => t.split === split).length !== n) throw new Error(`Expected ${n} ${split} targets`);
  }
  if (targets.some(t => !Object.hasOwn(config.planned_targets, t.split))) throw new Error('Unexpected target split');
  const groups = new Map(), texts=new Set();
  for (const t of targets) {
    const text=normalizedQuestion(t.question);
    if(texts.has(text))throw new Error('Duplicate normalized target wording');
    texts.add(text);
    if (t.source !== (t.split === 'transfer' ? 'SVAMP' : 'GSM8K')) throw new Error('Source/split allocation mismatch');
    groups.set(t.template_group, (groups.get(t.template_group) ?? 0) + 1);
  }
  if ([...groups.values()].some(n => n > 2)) throw new Error('At most two targets per semantic template are planned');
}

export function assertRunProvenance(manifest, events, config, codeHash, {allowIncomplete=false}={}) {
  if (!['live', 'mock'].includes(manifest.mode)) throw new Error('A completed live/mock run is required');
  if (manifest.code_sha256 !== codeHash || JSON.stringify(manifest.config) !== JSON.stringify(config)) throw new Error('Run code/configuration differs from analysis');
  const identity = sha256(JSON.stringify({ jobs: manifest.jobs, config: manifest.config, mode: manifest.mode, code: manifest.code_sha256, ...(manifest.publication_authorization?{publication_authorization:manifest.publication_authorization}:{}) }));
  if (manifest.identity !== identity) throw new Error('Run identity mismatch');
  const jobs = new Map(manifest.jobs.map(j => [j.id, j]));
  if (jobs.size !== manifest.jobs.length) throw new Error('Duplicate manifest jobs');
  const starts = new Map(), finished = new Set(), terminal = new Set();
  for (const e of events) {
    const job = jobs.get(e.job_id);
    if (!job || e.synthetic !== (manifest.mode === 'mock')) throw new Error('Unknown job or synthetic provenance mismatch');
    if (e.event === 'attempt_started') {
      if (starts.has(e.attempt_id) || terminal.has(job.id)) throw new Error('Duplicate/post-terminal attempt');
      const r = e.request;
      if (!r || r.model !== job.model || r.seed !== requestSeed(job, config) ||
          r.messages?.length !== 1 || r.messages[0].role !== 'user' || r.messages[0].content !== job.prompt ||
          r.temperature !== config.decoding.temperature || r.top_p !== config.decoding.top_p ||
          r.reasoning_effort !== config.models.find(m=>m.id===job.model).reasoning_effort ||
          r.max_tokens !== (job.kind === 'target' ? config.decoding.target_max_tokens : config.decoding.probe_max_tokens)) {
        throw new Error('Recorded request does not match the frozen job');
      }
      starts.set(e.attempt_id, e);
    } else if (e.event === 'attempt_finished') {
      if (starts.get(e.attempt_id)?.job_id !== e.job_id || finished.has(e.attempt_id)) throw new Error('Unmatched/duplicate attempt completion');
      finished.add(e.attempt_id);
      if (e.response && (e.response.model !== job.model || e.response.raw_response?.model !== job.model)) throw new Error('Provider model identity mismatch');
      if (e.terminal) {
        if (terminal.has(e.job_id)) throw new Error('Multiple terminal outcomes');
        terminal.add(e.job_id);
      }
    } else throw new Error('Unknown ledger event');
  }
  if (!allowIncomplete && (terminal.size !== jobs.size || starts.size !== finished.size)) throw new Error('Incomplete run; resume before analysis');
  return true;
}

// Exact screens supplement, and never replace, independent semantic-family review.
export async function collectExposures(root = '.') {
  const ids = new Set(), hashes = new Set(), normalized = new Set(), groups = new Set(), evidence = [];
  async function optional(path, parser) {
    try {
      const bytes = await readFile(join(root, path));
      evidence.push({ path, sha256: sha256(bytes) });
      return parser(bytes.toString());
    } catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
  }
  const jsonl = s => s.split(/\r?\n/).filter(Boolean).map(JSON.parse);
  const addText = text => { if (text) { hashes.add(sha256(text)); normalized.add(normalizedQuestion(text)); } };
  for (const p of await optional('data/reviewed_pilot.jsonl', jsonl) ?? []) {
    addText(p.target?.question ?? p.question);
    if (p.id) ids.add(p.id);
  }
  for (const e of await optional('review/exploratory-exposures.jsonl', jsonl) ?? []) {
    for (const id of e.ids ?? []) ids.add(id);
    for (const h of e.text_sha256 ?? []) hashes.add(h);
    for (const g of e.semantic_groups ?? []) groups.add(g);
  }
  let dirs = [];
  try { dirs = await readdir(join(root, 'runs'), { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const d of dirs.filter(d => d.isDirectory()).sort((a,b) => a.name.localeCompare(b.name))) {
    // Only live exploratory manifests count here; confirmatory runs cannot exclude themselves.
    if (!d.name.startsWith('exploratory-')) continue;
    let m;
    try { m = await readJSON(join(root, 'runs', d.name, 'manifest.json')); } catch (e) { if (e.code !== 'ENOENT') throw e; continue; }
    if (m.mode !== 'live') continue;
    const path = `runs/${d.name}/manifest.json`;
    evidence.push({ path, sha256: sha256(await readFile(join(root, path))) });
    for (const j of m.jobs ?? []) if (j.target_id) ids.add(j.target_id);
  }
  // Resolve original texts so renaming an exposed candidate does not bypass exclusion.
  for (const t of await optional('review/target-candidates.jsonl', jsonl) ?? []) if (ids.has(t.id) || hashes.has(sha256(t.question))) addText(t.question);
  return { ids, hashes, normalized, groups, evidence, digest: sha256(JSON.stringify(evidence.sort((a,b) => a.path.localeCompare(b.path)))) };
}

export function exposureReason(target, exposure) {
  if (exposure.ids.has(target.id)) return 'previously exposed ID';
  if (exposure.hashes.has(sha256(target.question)) || exposure.normalized.has(normalizedQuestion(target.question))) return 'previously exposed question text';
  if (target.template_group && exposure.groups.has(target.template_group)) return 'previously exposed semantic family';
  return null;
}
export function assertUnexposed(targets, exposure) {
  for (const t of targets) {
    const reason = exposureReason(t, exposure);
    if (reason) throw new Error(`${t.id}: ${reason}; exclude before study freeze`);
  }
}
