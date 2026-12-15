import { invariant } from './util.mjs';

function gcd(left, right) {
  let a = left < 0n ? -left : left;
  let b = right < 0n ? -right : right;
  while (b !== 0n) [a, b] = [b, a % b];
  return a;
}

function canonicalFraction(numerator, denominator) {
  invariant(denominator !== 0n, 'A fraction cannot have denominator zero.');
  const sign = denominator < 0n ? -1n : 1n;
  const normalizedNumerator = numerator * sign;
  const normalizedDenominator = denominator * sign;
  const divisor = gcd(normalizedNumerator, normalizedDenominator);
  return `${normalizedNumerator / divisor}/${normalizedDenominator / divisor}`;
}

/** Convert an integer, finite decimal, or fraction into an exact rational string. */
export function canonicalizeNumber(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    value = String(value);
  }
  if (typeof value !== 'string') return null;
  const source = value.trim().replace(/[−–—]/g, '-').replace(/,/g, '');
  const fraction = source.match(/^([+-]?\d+)\s*\/\s*([+-]?\d+)$/);
  if (fraction) return canonicalFraction(BigInt(fraction[1]), BigInt(fraction[2]));
  const decimal = source.match(/^([+-]?)(\d+)(?:\.(\d+))?$/);
  if (!decimal) return null;
  const [, sign, whole, fractional = ''] = decimal;
  const denominator = 10n ** BigInt(fractional.length);
  const unsignedNumerator = BigInt(`${whole}${fractional}`);
  const numerator = sign === '-' ? -unsignedNumerator : unsignedNumerator;
  return canonicalFraction(numerator, denominator);
}

function compactText(text) {
  return String(text ?? '')
    .replace(/\r/g, '')
    .replace(/[−–—]/g, '-')
    .replace(/\\,/g, '')
    .trim();
}

function numericCandidates(text) {
  const candidatePattern = /[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*(?:\/\s*[+-]?\d+)?/g;
  return [...text.matchAll(candidatePattern)].map((match) => match[0].replace(/\s+/g, ''));
}

function extractDelimited(text, expression) {
  const matches = [...text.matchAll(expression)];
  return matches.length ? matches[matches.length - 1][1].trim() : null;
}

/**
 * Parses a final answer without evaluating model reasoning. Numeric values are exact
 * rationals; simple answer-choice labels are supported for nonnumeric benchmarks.
 */
export function parseAnswer(rawText) {
  const text = compactText(rawText);
  if (!text) return { status: 'empty', raw: String(rawText ?? ''), value: null };

  const hashAnswer = extractDelimited(text, /####\s*([^\n]+)/g);
  const boxedAnswer = extractDelimited(text, /\\boxed\s*\{([^}]*)\}/g);
  // Prefer an explicit final-answer field. This is intentionally checked before a
  // generic number scan so a following confidence value can never become the answer.
  const finalAnswer = extractDelimited(
    text,
    /(?:final(?:\s+answer)?|answer)\s*(?:is|=|:)?\s*([^\n]+)/gi,
  );
  const prioritized = [hashAnswer, boxedAnswer, finalAnswer].filter(Boolean);

  for (const candidate of prioritized) {
    const numeric = numericCandidates(candidate);
    const parsed = canonicalizeNumber(numeric.at(-1) ?? candidate);
    if (parsed) return { status: 'parsed', raw: text, value: parsed, kind: 'number' };
    const choice = candidate.trim().match(/^\(?([A-Za-z])\)?(?:[.)])?$/);
    if (choice) return { status: 'parsed', raw: text, value: choice[1].toUpperCase(), kind: 'choice' };
  }

  // Confidence, certainty, token counts, and similar metadata are not answers.
  const answerText = text
    .split('\n')
    .filter((line) => !/^\s*(?:confidence|certainty|probability|score)\s*[:=]/i.test(line))
    .join('\n');
  const numeric = numericCandidates(answerText);
  const parsed = canonicalizeNumber(numeric.at(-1));
  if (parsed) return { status: 'parsed', raw: text, value: parsed, kind: 'number' };

  const lastLine = text.split('\n').map((line) => line.trim()).filter(Boolean).at(-1) ?? '';
  const choice = lastLine.match(/^(?:final\s+answer\s*[:=]\s*)?\(?([A-Za-z])\)?(?:[.)])?$/i);
  if (choice) return { status: 'parsed', raw: text, value: choice[1].toUpperCase(), kind: 'choice' };
  return { status: 'unparsed', raw: text, value: null };
}

export function answersEqual(left, right) {
  const normalizedLeft = typeof left === 'object' && left?.status ? left : parseAnswer(left);
  const normalizedRight = typeof right === 'object' && right?.status ? right : parseAnswer(right);
  return normalizedLeft.status === 'parsed'
    && normalizedRight.status === 'parsed'
    && normalizedLeft.kind === normalizedRight.kind
    && normalizedLeft.value === normalizedRight.value;
}

export function majorityAnswer(parsedAnswers) {
  const votes = new Map();
  for (const parsed of parsedAnswers) {
    if (parsed?.status !== 'parsed') continue;
    const key = `${parsed.kind}:${parsed.value}`;
    votes.set(key, (votes.get(key) ?? 0) + 1);
  }
  if (!votes.size) return null;
  const [winner, count] = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  const [kind, value] = winner.split(':');
  return { status: 'parsed', kind, value, count, totalParsed: [...votes.values()].reduce((a, b) => a + b, 0) };
}
