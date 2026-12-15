import { LogisticRegression } from './logistic-regression.mjs';
import { prAuc, auroc, brierScore, calibration } from './metrics.mjs';
import { rng } from './io.mjs';

export const mean = x => x.length ? x.reduce((a, b) => a + b, 0) / x.length : null;
export function quantile(values, p) {
  if (!values.length) return null;
  const x = [...values].sort((a, b) => a - b), pos = (x.length - 1) * p;
  return x[Math.floor(pos)] + (x[Math.ceil(pos)] - x[Math.floor(pos)]) * (pos % 1);
}
export const finite = x => typeof x === 'number' && Number.isFinite(x);
export function metrics(labels, scores) {
  if (labels.length !== scores.length || labels.some(y => y !== 0 && y !== 1) || scores.some(x => !finite(x))) throw new Error('Invalid metric pairs');
  if (!labels.length) return { n: 0, errors: 0, ap: null, auroc: null, brier: null, ece: null };
  return { n: labels.length, errors: labels.filter(Boolean).length, ap: prAuc(labels, scores),
    auroc: auroc(labels, scores), brier: brierScore(labels, scores), ece: calibration(labels, scores, 5).ece };
}
export function fitPredictor(train, fields, { l2 = 0.1, iterations = 4000 } = {}) {
  if (!train.length || train.some(r => r.label !== 0 && r.label !== 1)) throw new Error('Invalid training rows');
  const medians = fields.map(f => quantile(train.map(r => r[f]).filter(finite), 0.5) ?? 0);
  // Missingness indicators are learned only if variable in training.
  const encode = r => fields.flatMap((f, i) => [finite(r[f]) ? r[f] : medians[i], Number(!finite(r[f]))]);
  const x = train.map(encode), y = train.map(r => r.label);
  const active = x[0].map((_, j) => j).filter(j => x.some(row => row[j] !== x[0][j]));
  const prior = (y.reduce((a, b) => a + b, 0) + 0.5) / (y.length + 1);
  if (new Set(y).size < 2 || !active.length) {
    return { predict: rows => rows.map(() => prior), audit: { medians, fields, active, fallback: 'training-only Jeffreys prior', train_n: y.length, train_errors: y.filter(Boolean).length } };
  }
  const model = new LogisticRegression({ l2, iterations }).fit(x.map(row => active.map(j => row[j])), y);
  return { predict: rows => model.predictProba(rows.map(r => { const row = encode(r); return active.map(j => row[j]); })),
    audit: { fields, medians, active, fallback: null, train_n: y.length, train_errors: y.filter(Boolean).length,
      means: model.means, scales: model.scales, weights: model.weights, intercept: model.intercept, l2, iterations } };
}
export function crossValidate(rows, specs, groupKey = 'group') {
  const result = rows.map(r => ({ ...r, scores: {} })), folds = [];
  for (const group of [...new Set(rows.map(r => r[groupKey]))].sort()) {
    const train = rows.filter(r => r[groupKey] !== group), test = result.filter(r => r[groupKey] === group);
    const trainIDs = new Set(train.map(r => r.target_id));
    if (test.some(r => trainIDs.has(r.target_id))) throw new Error('Target leakage');
    for (const [name, fields] of Object.entries(specs)) {
      const model = fitPredictor(train, fields);
      model.predict(test).forEach((p, i) => test[i].scores[name] = p);
      folds.push({ group, name, test_n: test.length, ...model.audit });
    }
  }
  return { rows: result, folds };
}
export function predictFrozen(audit, rows) {
  if(audit.fallback) return rows.map(()=>(audit.train_errors+0.5)/(audit.train_n+1));
  return rows.map(r=>{
    const encoded=audit.fields.flatMap((f,i)=>[finite(r[f])?r[f]:audit.medians[i],Number(!finite(r[f]))]);
    const linear=audit.intercept+audit.active.reduce((s,j,i)=>s+(encoded[j]-audit.means[i])/audit.scales[i]*audit.weights[i],0);
    return linear>=0?1/(1+Math.exp(-linear)):Math.exp(linear)/(1+Math.exp(linear));
  });
}
export function clusterBootstrap(rows, candidate, baseline, { groupKey = 'group', iterations = 2000, seed = 'pilot-v1', alpha = 0.05 } = {}) {
  const groups = new Map();
  rows.forEach(r => { if (!r[groupKey]) throw new Error('Missing cluster'); if (!groups.has(r[groupKey])) groups.set(r[groupKey], []); groups.get(r[groupKey]).push(r); });
  if (groups.size < 2) return { status: 'insufficient_clusters', ci: [null, null] };
  const random = rng(seed), keys = [...groups.keys()].sort(), deltas = [];
  let singleClass = 0;
  const delta = sample => prAuc(sample.map(r => r.label), sample.map(r => r.scores[candidate]))
    - prAuc(sample.map(r => r.label), sample.map(r => r.scores[baseline]));
  const observed = new Set(rows.map(r => r.label)).size < 2 ? null : delta(rows);
  for (let b = 0; b < iterations; b++) {
    const sample = keys.flatMap(() => groups.get(keys[Math.floor(random() * keys.length)]));
    if (new Set(sample.map(r => r.label)).size < 2) { singleClass++; continue; }
    deltas.push(delta(sample));
  }
  return { status: deltas.length ? 'conditional_on_fixed_predictions' : 'undefined',
    observed, ci: [quantile(deltas, alpha / 2), quantile(deltas, 1 - alpha / 2)],
    interval_level: 1 - alpha, iterations, valid: deltas.length, single_class: singleClass,
    cluster_key: groupKey, clusters: keys.length, seed,
    degenerate: deltas.length > 0 && Math.max(...deltas) === Math.min(...deltas),
    training_variability_included: false };
}
export function operatingPoint(rows, scores, threshold) {
  const y = rows.map(r => r.label), pred = scores.map(s => s >= threshold);
  const errors = y.filter(Boolean).length, correct = y.length - errors;
  const caught = y.filter((v, i) => v === 1 && pred[i]).length;
  const alarms = y.filter((v, i) => v === 0 && pred[i]).length;
  return { threshold: threshold === Infinity ? 'Infinity' : threshold, n: y.length, errors,
    caught, false_alarms: alarms, recall: errors ? caught / errors : null,
    fpr: correct ? alarms / correct : null, flagged: caught + alarms,
    precision: caught + alarms ? caught / (caught + alarms) : null };
}
export function clusterIntervals(rows, summarize, {iterations=2000,seed='summary',groupKey='group'}={}) {
  const grouped=new Map();
  rows.forEach(r=>{if(!grouped.has(r[groupKey]))grouped.set(r[groupKey],[]);grouped.get(r[groupKey]).push(r);});
  const groups=[...grouped.values()],random=rng(seed),observed=summarize(rows),values=Object.fromEntries(Object.keys(observed).map(k=>[k,[]]));
  if(groups.length<2)return {status:'insufficient_clusters'};
  for(let i=0;i<iterations;i++) {
    const sample=groups.flatMap(()=>groups[Math.floor(random()*groups.length)]),s=summarize(sample);
    for(const k of Object.keys(values))if(finite(s[k]))values[k].push(s[k]);
  }
  return {status:'conditional_on_fixed_models_and_thresholds',iterations,
    metrics:Object.fromEntries(Object.keys(values).map(k=>[k,{observed:observed[k],valid:values[k].length,
      ci_95:[quantile(values[k],.025),quantile(values[k],.975)]}]))};
}
export function selectThreshold(rows, scores, maxFpr = 0.1) {
  if (new Set(rows.map(r => r.label)).size < 2) return { threshold: Infinity, status: 'insufficient_development_classes' };
  const choices = [Infinity, ...new Set(scores)].map(t => operatingPoint(rows, scores, t))
    .filter(x => x.fpr <= maxFpr).sort((a, b) => b.caught - a.caught || a.false_alarms - b.false_alarms ||
      (b.threshold === 'Infinity' ? Infinity : b.threshold) - (a.threshold === 'Infinity' ? Infinity : a.threshold));
  return { ...choices[0], threshold: choices[0].threshold === 'Infinity' ? Infinity : choices[0].threshold, status: 'selected_on_development_only' };
}
export function curves(labels, scores) {
  const levels = [...new Set(scores)].sort((a, b) => b - a), positives = labels.filter(Boolean).length, negatives = labels.length - positives;
  const points = [{ threshold: 'Infinity', recall: 0, precision: 1, fpr: 0 }];
  levels.forEach(t => { let tp = 0, fp = 0; scores.forEach((s, i) => { if (s >= t) labels[i] ? tp++ : fp++; });
    points.push({ threshold: t, recall: positives ? tp / positives : null, precision: tp / (tp + fp), fpr: negatives ? fp / negatives : null }); });
  return points;
}
