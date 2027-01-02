import { Decimal } from 'decimal.js';
import type { AnnualConsumptionRange } from './tariff-plan.ts';

/**
 * Whether the range is known to hold no yearly consumption of zero or more (§4.10,
 * ETP-SEM-053). A bound that is not said to be excluded may hold.
 */
export function holdsNoConsumption({
  min = '0',
  minIncluded,
  max,
  maxIncluded,
}: AnnualConsumptionRange): boolean {
  if (max === undefined) return false;
  const order = new Decimal(min).cmp(max);
  return order > 0 || (order === 0 && (minIncluded === false || maxIncluded === false));
}
