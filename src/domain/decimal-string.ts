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
  const parsed = terms.map((term) => {
    const match = DECIMAL.exec(term);
    if (match === null) throw new RangeError(`${term} is not a decimal string`);
    const [, sign, integer, fraction = ''] = match;
    const units = BigInt(`${integer}${fraction}`);
    return { units: sign === '-' ? -units : units, scale: fraction.length };
  });
  const scale = Math.max(...parsed.map((p) => p.scale));
  const total = parsed.reduce((acc, p) => acc + p.units * 10n ** BigInt(scale - p.scale), 0n);
  const digits = (total < 0n ? -total : total).toString().padStart(scale + 1, '0');
  const sign = total < 0n ? '-' : '';
  if (scale === 0) return `${sign}${digits}`;
  return `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}
