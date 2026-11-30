import type { TariffDayRange } from './calendar-observation-provider.ts';
import type { LocalDate } from './tariff.ts';

/** Strict `YYYY-MM-DD` calendar date; `undefined` for any other string or an impossible date. */
export function parseLocalDate(value: string): Temporal.PlainDate | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' });
  } catch {
    return undefined;
  }
}

/**
 * The tariff days of `[fromTariffDay, toTariffDay)`, stepping by local
 * calendar day (never by 24 hours, so DST days are single keys); `undefined`
 * when a bound is not a valid date or the range is reversed.
 */
export function tariffDaysOf(range: TariffDayRange): LocalDate[] | undefined {
  const from = parseLocalDate(range.fromTariffDay);
  const to = parseLocalDate(range.toTariffDay);
  if (from === undefined || to === undefined || Temporal.PlainDate.compare(from, to) > 0) {
    return undefined;
  }
  const days: LocalDate[] = [];
  for (let date = from; Temporal.PlainDate.compare(date, to) < 0; date = date.add({ days: 1 })) {
    days.push(date.toString());
  }
  return days;
}
