import { Decimal } from 'decimal.js';
import type { DecimalString } from './pivot-common.ts';

/** Whether two decimal strings name the same number (`"6"` equals `"6.0"`), compared exactly. */
export const decimalStringsEqual = (a: DecimalString, b: DecimalString): boolean =>
  new Decimal(a).eq(b);

/** The decimal grammar of the specification (§3.2): no exponent, no plus sign. */
const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?$/;

/** Whether a price is written in the decimal grammar of the specification (§3.2). */
export const isDecimalString = (value: string): boolean => DECIMAL.test(value);

/** Whether a value is a percentage from 0 to 100, as the `percentage` of the common schema. */
export const isPercentage = (value: string): boolean =>
  /^(?:[0-9]{1,2}(?:\.[0-9]+)?|100(?:\.0+)?)$/.test(value);

/** A decimal string as an integer over a power of ten, so that no digit count limits a result. */
interface Scaled {
  readonly units: bigint;
  readonly scale: number;
}

/** @throws RangeError when `value` is outside the decimal grammar. */
function scaledUnits(value: DecimalString): Scaled {
  const match = DECIMAL.exec(value);
  if (match === null) throw new RangeError(`${value} is not a decimal string`);
  const [, sign, integer, fraction = ''] = match;
  const units = BigInt(`${integer}${fraction}`);
  return { units: sign === '-' ? -units : units, scale: fraction.length };
}

/** Writes `units` of `10 ** -scale` with exactly `scale` fractional digits; zero has no sign. */
function writeUnits(units: bigint, scale: number): DecimalString {
  const digits = (units < 0n ? -units : units).toString().padStart(scale + 1, '0');
  const sign = units < 0n ? '-' : '';
  if (scale === 0) return `${sign}${digits}`;
  return `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

/**
 * The exact product of two decimal strings, divided by ten to the power of
 * `shift`, never rounded: it has the fractional digits of both factors, plus
 * `shift` (specification §4.7.3): `1.02 × 85.40`, shifted by 3, is `0.0871080`.
 *
 * @throws RangeError when a factor is not a decimal string.
 */
export function multiplyDecimalStrings(
  a: DecimalString,
  b: DecimalString,
  shift = 0,
): DecimalString {
  const [x, y] = [scaledUnits(a), scaledUnits(b)];
  return writeUnits(x.units * y.units, x.scale + y.scale + shift);
}

/**
 * The exact sum of decimal strings, written with the largest number of
 * fractional digits among its terms and never rounded (specification §9.2):
 * `0.1800 + 0.0250 = 0.2050`. A single term is returned unchanged; a zero
 * total carries no sign (`-0.10 + 0.10 = 0.00`). Adds integers scaled to a
 * common number of fractional digits, so no digit count limits the result.
 *
 * @throws RangeError when there is no term, or when a sum of two or more terms
 *   holds one that is not a decimal string. Both are internal-invariant
 *   guards: the resolver refuses a plan with a price outside the grammar
 *   before it adds any (see `isDecimalString`).
 */
export function addDecimalStrings(terms: readonly DecimalString[]): DecimalString {
  if (terms.length === 1) return terms[0]!;
  if (terms.length === 0) throw new RangeError('a sum needs at least one term');
  const parsed = terms.map(scaledUnits);
  const scale = Math.max(...parsed.map((p) => p.scale));
  const units = parsed.reduce((acc, p) => acc + p.units * 10n ** BigInt(scale - p.scale), 0n);
  return writeUnits(units, scale);
}

/** Largest `fractionDigits` a caller may ask for. */
export const MAX_ROUNDING_DIGITS = 18;

/**
 * The mean of decimals weighted by positive integers (specification §6.7). An
 * exact mean keeps the largest number of fractional digits among its terms,
 * or as many more as it needs: the mean of `1` and `2` is `1.5`. A mean that
 * never ends, such as a third, is rounded to the nearest decimal of
 * `fractionDigits` digits, and is `undefined` without them: no precision is
 * chosen for the caller. Such a mean is never halfway between two decimals, so
 * no rule for halves is needed.
 *
 * @throws RangeError when there is no term, a weight is not positive, a term
 *   is not a decimal string or `fractionDigits` is not an integer from 0 to
 *   {@link MAX_ROUNDING_DIGITS}.
 */
export function weightedMean(
  terms: readonly { readonly value: DecimalString; readonly weight: bigint }[],
  fractionDigits?: number,
): { readonly value: DecimalString; readonly rounded: boolean } | undefined {
  if (terms.length === 0) throw new RangeError('a mean needs at least one term');
  checkFractionDigits(fractionDigits);
  const parsed = terms.map(({ value, weight }) => {
    if (weight <= 0n) throw new RangeError(`weight ${weight} is not positive`);
    return { ...scaledUnits(value), weight };
  });
  const scale = Math.max(...parsed.map((p) => p.scale));
  const sum = parsed.reduce(
    (acc, p) => acc + p.units * 10n ** BigInt(scale - p.scale) * p.weight,
    0n,
  );
  const total = parsed.reduce((acc, p) => acc + p.weight, 0n);
  // The mean is sum / total units of 10 ** -scale. It ends exactly when the
  // reduced divisor has no prime factor but 2 and 5.
  let rest = total / gcd(sum < 0n ? -sum : sum, total);
  let extra = 0;
  for (; rest % 10n === 0n; extra++) rest /= 10n;
  for (const factor of [2n, 5n]) for (; rest % factor === 0n; extra++) rest /= factor;
  if (rest === 1n) {
    return {
      value: writeUnits((sum * 10n ** BigInt(extra)) / total, scale + extra),
      rounded: false,
    };
  }
  if (fractionDigits === undefined) return undefined;
  const dividend = (sum < 0n ? -sum : sum) * 10n ** BigInt(fractionDigits);
  const divisor = total * 10n ** BigInt(scale);
  const units = (2n * dividend + divisor) / (2n * divisor);
  return { value: writeUnits(sum < 0n ? -units : units, fractionDigits), rounded: true };
}

/** @throws RangeError when `fractionDigits` is given and is not an integer from 0 to {@link MAX_ROUNDING_DIGITS}. */
export function checkFractionDigits(fractionDigits: number | undefined): void {
  if (
    fractionDigits !== undefined &&
    !(
      Number.isSafeInteger(fractionDigits) &&
      fractionDigits >= 0 &&
      fractionDigits <= MAX_ROUNDING_DIGITS
    )
  ) {
    throw new RangeError(`${fractionDigits} is not a number of fractional digits`);
  }
}

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
