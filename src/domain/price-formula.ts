import { Decimal } from 'decimal.js';
import { addDecimalStrings } from './decimal-string.ts';
import type { DecimalString } from './pivot-common.ts';
import type { PriceFormula } from './tariff-plan.ts';

/** Every decimal a formula states, with its reference tokens within the component. */
export const formulaDecimals = ({
  constant,
  terms,
  minimum,
  maximum,
}: PriceFormula): {
  readonly value: DecimalString;
  readonly path: readonly (string | number)[];
}[] => [
  { value: constant, path: ['priceFormula', 'constant'] },
  ...terms.map(({ factor }, i) => ({
    value: factor,
    path: ['priceFormula', 'terms', i, 'factor'],
  })),
  ...(minimum === undefined ? [] : [{ value: minimum, path: ['priceFormula', 'minimum'] }]),
  ...(maximum === undefined ? [] : [{ value: maximum, path: ['priceFormula', 'maximum'] }]),
];

/** The positions of the terms whose index an earlier term already names (ETP-SEM-075). */
export const repeatedTerms = ({ terms }: PriceFormula): number[] =>
  terms.flatMap(({ indexId }, i) =>
    terms.slice(0, i).some((earlier) => earlier.indexId === indexId) ? [i] : [],
  );

/** Whether no price satisfies both bounds (ETP-SEM-076). */
export const contradictoryBounds = ({ minimum, maximum }: PriceFormula): boolean =>
  minimum !== undefined && maximum !== undefined && new Decimal(minimum).gt(maximum);

/**
 * The price of a formula from its products `factor × index`, one per term
 * (§4.7.3): their exact sum with the constant, or the bound it goes past, as
 * the plan writes it.
 */
export function formulaPrice(
  { constant, minimum, maximum }: PriceFormula,
  products: readonly DecimalString[],
): DecimalString {
  const price = addDecimalStrings([constant, ...products]);
  const value = new Decimal(price);
  if (minimum !== undefined && value.lt(minimum)) return minimum;
  if (maximum !== undefined && value.gt(maximum)) return maximum;
  return price;
}
