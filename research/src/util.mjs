import { createHash } from 'node:crypto';

export function invariant(condition, message) {
  if (!condition) throw new Error(message);
}

export function stableHash(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

export function seededUnit(seed) {
  const hex = stableHash(seed).slice(0, 13);
  // 13 hexadecimal digits hold 52 bits, so divide by 2^52 rather than 2^53.
  return Number.parseInt(hex, 16) / 0x10000000000000;
}

export function seededShuffle(values, seed) {
  return values
    .map((value, index) => ({ value, key: seededUnit(`${seed}:${index}:${JSON.stringify(value)}`) }))
    .sort((a, b) => a.key - b.key)
    .map(({ value }) => value);
}

export function mean(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : Number.NaN;
}

/**
 * Converts an explicitly supplied numeric value without turning absent values
 * such as `null` or an empty string into the number zero.  JavaScript's bare
 * `Number(null)` is 0, which is particularly dangerous for missing outcome or
 * model-output features.
 */
export function finiteNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

export function median(values) {
  if (!values.length) return Number.NaN;
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

export function clamp(value, lower = 0, upper = 1) {
  return Math.min(upper, Math.max(lower, value));
}

export function slugify(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

export function unique(values) {
  return [...new Set(values)];
}
