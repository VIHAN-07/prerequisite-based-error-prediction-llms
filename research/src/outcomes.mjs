import { canonicalizeNumber } from './answer-parser.mjs';

export function numericAnswer(value) {
  let s = String(value ?? '').trim().replace(/[−–—]/g, '-');
  // Explicit final fields may use Markdown, sentence punctuation, or LaTeX.
  // Unwrap only whole expressions: never mine a number from explanatory text.
  s = s.replace(/^\*\*(.*?)\*\*$/s, '$1').trim();
  s = s.replace(/^\$(.*)\$$/s, '$1').trim();
  s = s.replace(/^\\\((.*)\\\)$/s, '$1').trim();
  s = s.replace(/^\\boxed\s*\{(.*)\}$/s, '$1').trim();
  s = s.replace(/\\(?:d?frac)\{([+-]?\d+)\}\{([+-]?\d+)\}/g, '$1/$2')
    .replace(/\\,/g, '').replace(/[$*]/g, '').trim();
  // "16." ends a sentence; "16.5" remains a decimal.
  s = s.replace(/(\d)\.\s*$/, '$1');
  // Units are allowed only after a single numeric expression.
  s = s.replace(/\s+(?:dollars?|cents?|minutes?|hours?|days?|weeks?|miles?|meters?|items?|people|pounds?|liters?)\.?$/i, '')
    .replace(/%$/, '').trim();
  if (!/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?(?:\s*\/\s*[+-]?\d+)?$/.test(s)) return null;
  try { return canonicalizeNumber(s); } catch { return null; }
}

/** Conservative final-field parser, version 2. No reasoning-number scavenging.
 * Supports bold Markdown labels, directly adjacent numeric continuation lines,
 * punctuation, boxed LaTeX fractions, and agrees-only repeated final labels.
 * Preserve the original run ledger for historical classifications.
 */
export function parseFinal(text) {
  const raw = String(text ?? '');
  if (!raw.trim()) return { status: 'empty', value: null };
  const lines = raw.replace(/\r/g, '').split('\n');
  const header = /^\s*(?:\*\*)?\s*(?:FINAL(?:\s+ANSWER)?|ANSWER)\s*(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.*?)\s*$/i;
  const fields = [];
  let hasFinalHeader = false;
  let hasUnresolvedHeader = false;
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(header);
    if (!match) continue;
    hasFinalHeader = true;
    let candidate = match[1].trim();
    if (!candidate) {
      // A heading alone may be followed by a standalone answer on the next line.
      // A subsequent FINAL: value is parsed independently instead of conflicting.
      const next = lines[i + 1]?.trim() ?? '';
      if (numericAnswer(next) !== null) candidate = next;
      else if (!header.test(next)) hasUnresolvedHeader = true;
    }
    if (candidate) fields.push(candidate);
  }
  if (hasFinalHeader) {
    const values = fields.map(numericAnswer);
    if (!fields.length || hasUnresolvedHeader || values.some(v => v === null) || new Set(values).size !== 1) {
      return { status: 'ambiguous_final', value: null };
    }
    return { status: 'parsed', value: values[0] };
  }
  // A boxed expression is accepted only when no explicit final field exists.
  const boxed = [...raw.matchAll(/\\boxed\{((?:[^{}]|\{[^{}]*\})*)\}/g)].map(m => m[1]);
  if (boxed.length) {
    const values = boxed.map(numericAnswer);
    if (values.some(v => v === null) || new Set(values).size !== 1) {
      return { status: 'ambiguous_final', value: null };
    }
    return { status: 'parsed', value: values[0] };
  }
  const bare = numericAnswer(raw);
  return bare === null ? { status: 'no_final_field', value: null } : { status: 'parsed', value: bare };
}
export function confidence(text) {
  const hits = [...String(text ?? '').matchAll(/^\s*CONFIDENCE:\s*(\d+(?:\.\d+)?)\s*%?\s*$/gim)];
  if (hits.length !== 1) return null;
  const n = Number(hits[0][1]);
  return n >= 0 && n <= 100 ? n / 100 : null;
}
export function classify(call, gold) {
  if (!call || call.error || call.failure_category === 'transport_failure') {
    return { taxonomy: 'provider_failure', evaluable: false, label: null, parsed: { status: 'missing', value: null } };
  }
  const parsed = parseFinal(call.response_text ?? call.text);
  const finish = call.finish_reason ?? null;
  const tokens = call.usage?.completion_tokens ?? call.usage?.output_tokens;
  const atCap = Number.isFinite(tokens) && tokens >= call.request_max_tokens;
  const taxonomy = finish === 'length' || call.failure_category === 'generation_truncation'
    ? 'truncated'
    : finish !== null && finish !== 'stop' ? 'unsupported_finish_reason'
    : parsed.status === 'empty' ? (atCap ? 'empty_at_token_cap' : 'empty')
      : parsed.status !== 'parsed' ? (atCap ? 'no_final_at_token_cap' : 'unparseable')
        : parsed.value === numericAnswer(gold) ? 'correct' : 'mathematical_error';
  const evaluable = ['correct', 'mathematical_error'].includes(taxonomy);
  return {
    taxonomy, evaluable, label: evaluable ? Number(taxonomy === 'mathematical_error') : null,
    parsed, finish_reason_recorded: finish !== null, at_token_cap: Boolean(atCap),
  };
}
export function targetFeatures(calls) {
  const parsed = calls.map(c => classify(c, '0')).filter(x => x.evaluable).map(x => x.parsed.value);
  const counts = new Map();
  parsed.forEach(v => counts.set(v, (counts.get(v) ?? 0) + 1));
  const n = parsed.length;
  return {
    confidence: confidence(calls[0]?.response_text),
    consistency: n ? Math.max(...counts.values()) / n : null,
    entropy: n ? -[...counts.values()].reduce((sum, count) => sum + count / n * Math.log(count / n), 0) : null,
    valid_fraction: calls.length ? n / calls.length : 0,
    primary_agreement: n && parseFinal(calls[0]?.response_text).status === 'parsed'
      ? (counts.get(parseFinal(calls[0].response_text).value) ?? 0) / n : null,
  };
}
export function probeFeatures(calls, probes) {
  const outcomes = probes.map(p => classify(calls.find(c => c.probe_id === p.id), p.gold_answer));
  const valid = outcomes.filter(o => o.evaluable);
  return { pass: valid.length ? valid.filter(o => o.label === 0).length / valid.length : null,
    valid_fraction: outcomes.length ? valid.length / outcomes.length : 0, outcomes };
}
