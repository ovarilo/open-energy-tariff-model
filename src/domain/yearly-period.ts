import type { YearlyPeriod } from './pivot-common.ts';

/**
 * Whether a yearly period holds `date`, comparing month-days as text (§4.6);
 * it runs over the end of the year when `from` is later than `to`.
 */
export function yearlyPeriodHolds({ from, to }: YearlyPeriod, date: Temporal.PlainDate): boolean {
  const day = date.toString().slice(-5);
  return from < to ? from <= day && day < to : from <= day || day < to;
}
