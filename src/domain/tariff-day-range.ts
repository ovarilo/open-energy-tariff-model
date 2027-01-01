import type { TariffDayRange } from './calendar-observation-provider.ts';
import { firstInstantAt } from './local-clock.ts';
import type { LocalDate, LocalTime } from './pivot-common.ts';

/**
 * The tariff day that holds `instant` in `timeZone`, for a calendar whose days
 * start at `dayStartsAt` (`CalendarReference.dayStartsAt`): before that local
 * time, the instant belongs to the previous date, as in the resolver (Tempo:
 * 00:00-06:00 on date D carries the value of D-1). A tariff day starts once,
 * also on a date whose clock repeats that time (§8.7).
 * @throws RangeError when `instant` is not an ISO 8601 instant or
 * `dayStartsAt` is not a local time.
 */
export function tariffDayAt(instant: string, timeZone: string, dayStartsAt: LocalTime): LocalDate {
  const local = Temporal.Instant.from(instant).toZonedDateTimeISO(timeZone);
  const date = local.toPlainDate();
  const { hour, minute } = Temporal.PlainTime.from(dayStartsAt);
  const start = firstInstantAt(date, hour * 60 + minute, timeZone);
  return Temporal.Instant.compare(local.toInstant(), start) >= 0
    ? date.toString()
    : date.subtract({ days: 1 }).toString();
}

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

/** The local calendar day after `day`. */
export function nextDay(day: LocalDate): LocalDate {
  return Temporal.PlainDate.from(day).add({ days: 1 }).toString();
}

/** Whether `timeZone` is a zone or a link of the IANA database of this runtime, written as it is there (§3.4). */
export const isKnownTimeZone = (timeZone: string): boolean => {
  try {
    // A fixed instant keeps the check pure; only the zone lookup can fail.
    // Temporal resolves names case-insensitively, but the IANA name is exact:
    // a link keeps its own identifier, a wrong letter case does not.
    return new Temporal.ZonedDateTime(0n, timeZone).timeZoneId === timeZone;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
};
