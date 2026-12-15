import { clamp, finiteNumber, mean, seededUnit } from './util.mjs';

function paired(labels, scores) {
  const result = labels.map((label, index) => ({
    label: finiteNumber(label),
    score: finiteNumber(scores[index]),
  })).filter(({ label, score }) => (label === 0 || label === 1) && score !== null);
  if (!result.length) throw new Error('No finite label/score pairs available.');
  return result;
}

export function auroc(labels, scores) {
  const rows = paired(labels, scores);
  const positives = rows.filter((row) => row.label === 1);
  const negatives = rows.filter((row) => row.label === 0);
  if (!positives.length || !negatives.length) return null;
  let wins = 0, below = 0;
  rows.sort((a,b)=>a.score-b.score);
  for(let i=0;i<rows.length;) {
    let j=i,p=0,n=0;
    while(j<rows.length&&rows[j].score===rows[i].score) {rows[j].label?p++:n++;j++;}
    wins+=p*(below+n/2);below+=n;i=j;
  }
  return wins / (positives.length * negatives.length);
}

/** Average precision, the conventional non-interpolated PR-AUC summary. */
export function prAuc(labels, scores) {
  const rows = paired(labels, scores).sort((a, b) => b.score - a.score);
  const positiveCount = rows.filter((row) => row.label === 1).length;
  if (!positiveCount) return null;
  let truePositives = 0;
  let falsePositives = 0;
  let previousRecall = 0;
  let area = 0;
  // Process an entire equal-score block at once.  Otherwise AP changes when
  // tied labels happen to arrive in a different input order.
  for (let start = 0; start < rows.length;) {
    let end = start + 1;
    while (end < rows.length && rows[end].score === rows[start].score) end += 1;
    for (const row of rows.slice(start, end)) {
      if (row.label === 1) truePositives += 1;
      else falsePositives += 1;
    }
    const recall = truePositives / positiveCount;
    const precision = truePositives / (truePositives + falsePositives);
    area += (recall - previousRecall) * precision;
    previousRecall = recall;
    start = end;
  }
  return area;
}

export function brierScore(labels, scores) {
  const rows = paired(labels, scores);
  return mean(rows.map(({ label, score }) => (clamp(score) - label) ** 2));
}

export function calibration(labels, scores, bins = 10) {
  const rows = paired(labels, scores);
  const buckets = Array.from({ length: bins }, (_, index) => ({ index, count: 0, mean_score: null, observed_rate: null, rows: [] }));
  for (const row of rows) buckets[Math.min(bins - 1, Math.floor(clamp(row.score) * bins))].rows.push(row);
  let ece = 0;
  for (const bucket of buckets) {
    bucket.count = bucket.rows.length;
    if (bucket.count) {
      bucket.mean_score = mean(bucket.rows.map((row) => clamp(row.score)));
      bucket.observed_rate = mean(bucket.rows.map((row) => row.label));
      ece += (bucket.count / rows.length) * Math.abs(bucket.mean_score - bucket.observed_rate);
    }
    delete bucket.rows;
  }
  return { ece, bins: buckets };
}

export function recallAtBudget(labels, scores, fraction) {
  if (!(fraction > 0 && fraction <= 1)) throw new Error('Budget fraction must be in (0, 1].');
  const rows = paired(labels, scores).sort((a, b) => b.score - a.score);
  const positives = rows.filter((row) => row.label === 1).length;
  if (!positives) return null;
  const chosen = rows.slice(0, Math.max(1, Math.ceil(rows.length * fraction)));
  return chosen.filter((row) => row.label === 1).length / positives;
}

export function precisionAtBudget(labels, scores, fraction) {
  if (!(fraction > 0 && fraction <= 1)) throw new Error('Budget fraction must be in (0, 1].');
  const rows = paired(labels, scores).sort((a, b) => b.score - a.score);
  const chosen = rows.slice(0, Math.max(1, Math.ceil(rows.length * fraction)));
  return chosen.length ? chosen.filter((row) => row.label === 1).length / chosen.length : null;
}

export function metricBundle(labels, scores, { budgetFraction = 0.1 } = {}) {
  return {
    auroc: auroc(labels, scores),
    pr_auc: prAuc(labels, scores),
    brier: brierScore(labels, scores),
    calibration: calibration(labels, scores),
    error_recall_at_budget: recallAtBudget(labels, scores, budgetFraction),
    error_recall_at_10_percent: recallAtBudget(labels, scores, budgetFraction),
    error_precision_at_10_percent: precisionAtBudget(labels, scores, budgetFraction),
    error_recall_at_20_percent: recallAtBudget(labels, scores, 0.2),
    error_precision_at_20_percent: precisionAtBudget(labels, scores, 0.2),
  };
}

function quantile(values, probability) {
  if (!values.length) return null;
  const ordered = [...values].sort((a, b) => a - b);
  const position = (ordered.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return ordered[lower] + (ordered[upper] - ordered[lower]) * (position - lower);
}

/**
 * Paired, clustered bootstrap for model-score differences. Rows from a target stay
 * together, so repeated attempts never inflate the sample size.
 */
export function pairedClusterBootstrap(rows, {
  labelKey = 'label_incorrect',
  baselineKey,
  candidateKey,
  clusterKey = 'target_id',
  metric = 'pr_auc',
  iterations = 2_000,
  seed = 'bootstrap-v1',
  strataKeys = [],
} = {}) {
  if (!baselineKey || !candidateKey) throw new Error('baselineKey and candidateKey are required.');
  const byCluster = new Map();
  for (const row of rows) {
    const key = row[clusterKey];
    if (!byCluster.has(key)) byCluster.set(key, []);
    byCluster.get(key).push(row);
  }
  const clusters = [...byCluster.keys()];
  if (clusters.length < 2) throw new Error('At least two target clusters are required for bootstrap confidence intervals.');
  const normalizedStrataKeys = Array.isArray(strataKeys) ? strataKeys : [strataKeys];
  const clustersByStratum = new Map();
  for (const [cluster, clusterRows] of byCluster) {
    const signatures = new Set(clusterRows.map((row) => normalizedStrataKeys
      .map((key) => JSON.stringify(row[key] ?? null)).join('\u0000')));
    if (signatures.size !== 1) {
      throw new Error(`Cluster ${cluster} spans bootstrap strata; all model-condition rows for a target must remain in one stratum.`);
    }
    const stratum = [...signatures][0];
    if (!clustersByStratum.has(stratum)) clustersByStratum.set(stratum, []);
    clustersByStratum.get(stratum).push(cluster);
  }
  const compute = (sample) => {
    // Keep the comparator strictly paired: a missing score for either model
    // excludes that target-model instance from both sides of this replicate.
    const usable = sample.filter((row) => {
      const label = finiteNumber(row[labelKey]);
      return (label === 0 || label === 1)
        && finiteNumber(row[baselineKey]) !== null
        && finiteNumber(row[candidateKey]) !== null;
    });
    const labels = usable.map((row) => row[labelKey]);
    const baseline = usable.map((row) => row[baselineKey]);
    const candidate = usable.map((row) => row[candidateKey]);
    const functions = { auroc, pr_auc: prAuc, brier: brierScore };
    const fn = functions[metric];
    if (!fn) throw new Error(`Unsupported bootstrap metric: ${metric}.`);
    const baselineValue = fn(labels, baseline);
    const candidateValue = fn(labels, candidate);
    return baselineValue === null || candidateValue === null ? null : candidateValue - baselineValue;
  };
  const observed = compute(rows);
  const replicates = [];
  for (let iteration = 0; iteration < iterations; iteration += 1) {
    const sample = [];
    for (const [stratum, stratumClusters] of clustersByStratum) {
      // Sampling target IDs with replacement within each frozen stratum
      // preserves benchmark/fold composition and retains every model row for a
      // sampled target.
      for (let draw = 0; draw < stratumClusters.length; draw += 1) {
        const unit = seededUnit(`${seed}:${iteration}:${stratum}:${draw}`);
        sample.push(...byCluster.get(stratumClusters[Math.floor(unit * stratumClusters.length)]));
      }
    }
    const value = compute(sample);
    if (value !== null && Number.isFinite(value)) replicates.push(value);
  }
  return {
    metric,
    observed_delta: observed,
    iterations_requested: iterations,
    iterations_valid: replicates.length,
    ci_95: [quantile(replicates, 0.025), quantile(replicates, 0.975)],
    stratified_by: normalizedStrataKeys,
    stratum_cluster_counts: Object.fromEntries([...clustersByStratum.entries()]
      .map(([stratum, stratumClusters]) => [stratum, stratumClusters.length])),
  };
}
