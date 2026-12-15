import { clamp, invariant, mean } from './util.mjs';

function sigmoid(value) {
  if (value >= 0) return 1 / (1 + Math.exp(-value));
  const exp = Math.exp(value);
  return exp / (1 + exp);
}

function matrixDimensions(rows) {
  invariant(Array.isArray(rows) && rows.length > 0, 'Feature matrix is empty.');
  const width = rows[0].length;
  invariant(width > 0, 'Feature rows are empty.');
  rows.forEach((row, index) => invariant(row.length === width, `Feature row ${index} has a different width.`));
  return width;
}

export class LogisticRegression {
  constructor({ learningRate = 0.1, iterations = 2_000, l2 = 0.01 } = {}) {
    this.learningRate = learningRate;
    this.iterations = iterations;
    this.l2 = l2;
    this.fitted = false;
  }

  fit(rows, labels, { standardize = null } = {}) {
    const width = matrixDimensions(rows);
    invariant(labels.length === rows.length, 'Feature and label counts differ.');
    invariant(new Set(labels).size > 1, 'Logistic regression needs both classes in training data.');
    invariant(
      standardize === null || (Array.isArray(standardize) && standardize.length === width),
      'standardize must be null or a boolean flag for every feature column.',
    );
    this.standardize = standardize ?? Array(width).fill(true);
    this.means = Array.from({ length: width }, (_, column) => this.standardize[column]
      ? mean(rows.map((row) => Number(row[column]) || 0))
      : 0);
    this.scales = Array.from({ length: width }, (_, column) => {
      if (!this.standardize[column]) return 1;
      const variance = mean(rows.map((row) => ((Number(row[column]) || 0) - this.means[column]) ** 2));
      return Math.sqrt(variance) || 1;
    });
    const normalized = rows.map((row) => row.map((value, index) => ((Number(value) || 0) - this.means[index]) / this.scales[index]));
    this.weights = Array(width).fill(0);
    this.intercept = 0;
    for (let iteration = 0; iteration < this.iterations; iteration += 1) {
      const gradient = Array(width).fill(0);
      let interceptGradient = 0;
      for (let index = 0; index < normalized.length; index += 1) {
        const probability = sigmoid(this.intercept + normalized[index].reduce((sum, value, column) => sum + value * this.weights[column], 0));
        const residual = probability - labels[index];
        interceptGradient += residual;
        for (let column = 0; column < width; column += 1) gradient[column] += residual * normalized[index][column];
      }
      const divisor = normalized.length;
      this.intercept -= this.learningRate * interceptGradient / divisor;
      for (let column = 0; column < width; column += 1) {
        this.weights[column] -= this.learningRate * ((gradient[column] / divisor) + this.l2 * this.weights[column]);
      }
    }
    this.fitted = true;
    return this;
  }

  predictProba(rows) {
    invariant(this.fitted, 'Call fit before predictProba.');
    return rows.map((row) => {
      const normalized = row.map((value, index) => ((Number(value) || 0) - this.means[index]) / this.scales[index]);
      return clamp(sigmoid(this.intercept + normalized.reduce((sum, value, index) => sum + value * this.weights[index], 0)));
    });
  }
}
