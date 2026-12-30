import { isImplementedSpecVersion, SPEC_VERSION } from './pivot-common.ts';
import type { LocalDate, Provenance, SpecVersion } from './pivot-common.ts';
import { parseLocalDate } from './tariff-day-range.ts';

/**
 * Public holiday calendar of the Open Energy Tariff Model 0.1
 * (`spec/schemas/0.1/public-holiday-calendar.schema.json`, specification
 * §6.4): the holidays of one named set, over the dates the document covers.
 */
export interface PublicHolidayCalendar {
  readonly specVersion: SpecVersion;
  /** Identifier a plan names in `publicHolidayCalendarId`, for example `FR`. */
  readonly id: string;
  readonly name: string;
  /**
   * Half-open range of local dates the list is complete for. A date inside it
   * that is not listed is no holiday; nothing is known of a date outside it.
   */
  readonly coverage: { readonly from: LocalDate; readonly to: LocalDate };
  /** Holidays in date order, each date once. */
  readonly holidays: readonly PublicHoliday[];
  /** Opaque revision label of the source, for example a commit id. */
  readonly sourceRevision?: string;
  readonly provenance: Provenance;
}

export interface PublicHoliday {
  readonly date: LocalDate;
  readonly name: string;
}

/** Whether a `publicHoliday` condition selects the holidays or the other days (§4.6). */
export const PUBLIC_HOLIDAY_STATUSES = ['HOLIDAY', 'NOT_HOLIDAY'] as const;
export type PublicHolidayStatus = (typeof PUBLIC_HOLIDAY_STATUSES)[number];

/** A fault of a calendar's dates (ETP-SEM-031), located by its path tokens. */
export interface PublicHolidayCalendarFault {
  readonly at: readonly (string | number)[];
  readonly detail: string;
}

/**
 * ETP-SEM-031: `coverage.from` precedes `coverage.to`, every holiday lies in
 * the coverage and the dates increase. Dates of a schema-valid document
 * compare as text; a value that is not a date is a fault too.
 */
export function publicHolidayCalendarFaults({
  coverage: { from, to },
  holidays,
}: PublicHolidayCalendar): PublicHolidayCalendarFault[] {
  if (parseLocalDate(from) === undefined || parseLocalDate(to) === undefined || from >= to) {
    return [{ at: ['coverage'], detail: `coverage ${from} to ${to} holds no date` }];
  }
  return holidays.flatMap(({ date }, i): PublicHolidayCalendarFault[] => {
    const fault = (detail: string) => [{ at: ['holidays', i, 'date'], detail }];
    if (parseLocalDate(date) === undefined) return fault(`holiday ${date} is not a date`);
    if (date < from || date >= to) {
      return fault(`holiday ${date} is outside the coverage ${from} to ${to}`);
    }
    const previous = holidays[i - 1];
    return previous !== undefined && previous.date >= date
      ? fault(`holiday ${date} does not follow ${previous.date}`)
      : [];
  });
}

/** Why a set of calendars cannot be used at all, or undefined. */
export function publicHolidayCalendarRefusal(
  calendars: readonly PublicHolidayCalendar[],
): string | undefined {
  for (const calendar of calendars) {
    if (!isImplementedSpecVersion(calendar.specVersion, SPEC_VERSION)) {
      return (
        `ETP-SEM-001 UNSUPPORTED_SPEC_VERSION: public holiday calendar ${calendar.id} has ` +
        `specVersion ${JSON.stringify(calendar.specVersion)}; the resolver implements ${SPEC_VERSION}.`
      );
    }
    const [fault] = publicHolidayCalendarFaults(calendar);
    if (fault !== undefined) {
      return (
        `ETP-SEM-031 PUBLIC_HOLIDAY_COVERAGE: public holiday calendar ${calendar.id}: ` +
        `${fault.detail}.`
      );
    }
  }
  return undefined;
}

/**
 * The status of a local date in the calendars of one id (§6.4), or why it is
 * unknown: no calendar covers it, or two that cover it disagree. An uncovered
 * date is never read as an ordinary day.
 */
export function publicHolidayStatus(
  calendars: readonly PublicHolidayCalendar[],
  id: string,
  date: LocalDate,
): PublicHolidayStatus | { readonly unknown: string } {
  const statuses = new Set<PublicHolidayStatus>();
  for (const { id: found, coverage, holidays } of calendars) {
    if (found !== id || date < coverage.from || date >= coverage.to) continue;
    statuses.add(holidays.some((h) => h.date === date) ? 'HOLIDAY' : 'NOT_HOLIDAY');
  }
  if (statuses.size > 1)
    return { unknown: `the ${id} public holiday calendars disagree on ${date}.` };
  const [status] = statuses;
  return status ?? { unknown: `no ${id} public holiday calendar covers ${date}.` };
}
