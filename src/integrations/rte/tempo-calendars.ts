import type {
  CalendarDayObservation,
  CalendarObservationSnapshot,
  ObservationFinding,
  ObservationSource,
  ObservationStatus,
} from '../../domain/calendar-observation.ts';
import type { TariffDayRange } from '../../domain/calendar-observation-provider.ts';
import { isRecord } from '../../domain/guards.ts';
import type { LocalDate } from '../../domain/pivot-common.ts';
import { nextDay, tariffDaysOf } from '../../domain/tariff-day-range.ts';
import { instantString } from '../jourtempo/parse.ts';

// Reads `tempo_like_calendars` bodies without any network code: shared by the
// live provider and by `readRteTempoCalendars`, for a body already downloaded.

/** RTE publishes the Tempo colours itself: the authoritative source. */
export const RTE_TEMPO_SOURCE: ObservationSource = {
  id: 'rte',
  authority: 'AUTHORITATIVE',
  uri: 'https://data.rte-france.com/catalog/-/api/consumption/Tempo-Like-Supply-Contract/v1.1',
  licence: 'RTE CGU art. 9',
  attribution: 'Source : RTE (data.rte-france.com)',
};

const CALENDAR = 'FR_TEMPO';
export const TIME_ZONE = 'Europe/Paris';
const VALUES: ReadonlySet<string> = new Set(['BLUE', 'WHITE', 'RED']);

export interface RteTempoCalendarsOptions {
  /** The tariff days the body was requested for; a day the body lists outside them is refused. */
  readonly range: TariffDayRange;
  /** When the body was downloaded, ISO 8601 with offset. */
  readonly retrievedAt: string;
  /**
   * Whether the request had `fallback_status=true`. Without it RTE does not
   * say which days are degraded mode, so every day is `PROVISIONAL`.
   */
  readonly fallbackStatusRequested: boolean;
}

export type RteTempoCalendarsResult =
  | { readonly ok: true; readonly snapshot: CalendarObservationSnapshot }
  | { readonly ok: false; readonly message: string };

/**
 * Reads the parsed JSON body of an RTE `tempo_like_calendars` response that
 * was downloaded beforehand, under the same strict rules as the live
 * provider: any malformed entry refuses the whole body, and a requested day it
 * does not list is `UNKNOWN`. Makes no request and never reads the clock.
 */
export function readRteTempoCalendars(
  body: unknown,
  options: RteTempoCalendarsOptions,
): RteTempoCalendarsResult {
  const { range, retrievedAt, fallbackStatusRequested } = options;
  const tariffDays = tariffDaysOf(range);
  if (tariffDays === undefined) {
    return {
      ok: false,
      message: `invalid tariff day range [${range.fromTariffDay}, ${range.toTariffDay}).`,
    };
  }
  if (instantString(retrievedAt) === undefined) {
    return { ok: false, message: 'retrievedAt is not an ISO 8601 instant with offset.' };
  }
  const parsed = normaliseRteCalendars(body, new Set(tariffDays));
  if (!parsed.ok) return parsed;
  // Anything but `true` counts as not requested, for callers without types.
  const readings =
    fallbackStatusRequested === true
      ? parsed.readings
      : new Map(
          [...parsed.readings].map(([day, r]) => [day, { ...r, status: 'PROVISIONAL' as const }]),
        );
  return {
    ok: true,
    snapshot: rteTempoSnapshot(tariffDays, readings, parsed.findings, retrievedAt),
  };
}

/** One observation per tariff day; a day without a reading is `UNKNOWN`. */
export function rteTempoSnapshot(
  tariffDays: readonly LocalDate[],
  readings: ReadonlyMap<LocalDate, RteReading>,
  findings: readonly ObservationFinding[],
  retrievedAt: string,
): CalendarObservationSnapshot {
  const source = RTE_TEMPO_SOURCE;
  const days = tariffDays.map((tariffDay): CalendarDayObservation => {
    const base = { calendar: CALENDAR, tariffDay, source, retrievedAt };
    const reading = readings.get(tariffDay);
    if (reading === undefined) return { ...base, status: 'UNKNOWN' };
    return {
      ...base,
      status: reading.status,
      value: reading.value,
      publishedAt: reading.updatedAt,
      sourceRevision: reading.updatedAt,
    };
  });
  return { calendar: CALENDAR, timeZone: TIME_ZONE, source, retrievedAt, days, findings };
}

export interface RteReading {
  readonly value: string;
  readonly status: Exclude<ObservationStatus, 'UNKNOWN'>;
  /** `updated_date` as RTE wrote it. */
  readonly updatedAt: string;
}

type Normalised =
  | {
      readonly ok: true;
      readonly readings: ReadonlyMap<LocalDate, RteReading>;
      readonly findings: readonly ObservationFinding[];
    }
  | { readonly ok: false; readonly message: string };

/**
 * Validates `tempo_like_calendars[0].values[]` for the requested days.
 * Entries may come in any order (RTE lists them newest first, TLC-RG03).
 * Identical duplicates collapse, keeping the latest `updated_date`;
 * contradictory ones leave the day out with a `DUPLICATE_OBSERVATION` finding.
 */
export function normaliseRteCalendars(
  body: unknown,
  requested: ReadonlySet<LocalDate>,
): Normalised {
  const fail = (message: string): Normalised => ({ ok: false, message });
  if (!isRecord(body) || !Array.isArray(body.tempo_like_calendars)) {
    return fail('RTE body has no tempo_like_calendars array.');
  }
  // An empty envelope may be how RTE answers before publication (#41).
  if (body.tempo_like_calendars.length > 1) return fail('RTE returned several calendars.');
  const [envelope] = body.tempo_like_calendars as unknown[];
  if (envelope === undefined) return { ok: true, readings: new Map(), findings: [] };
  if (!isRecord(envelope) || !Array.isArray(envelope.values)) {
    return fail('tempo_like_calendars[0].values is not an array.');
  }

  const readings = new Map<LocalDate, RteReading>();
  const conflicts = new Map<LocalDate, string>();
  for (const [index, item] of (envelope.values as unknown[]).entries()) {
    const where = `values[${index}]`;
    if (!isRecord(item)) return fail(`${where} is not an object.`);
    const day = parisDayOf(item.start_date);
    if (day === undefined) {
      return fail(`${where}.start_date is not a Europe/Paris midnight with its offset.`);
    }
    if (!requested.has(day)) return fail(`${where} is for ${day}, outside the requested window.`);
    // The next Paris midnight, written with its own offset: 23 h or 25 h after
    // the start on DST days.
    if (item.end_date !== parisMidnight(nextDay(day))) {
      return fail(`${where}.end_date is not the Europe/Paris midnight after ${day}.`);
    }
    if (typeof item.value !== 'string' || !VALUES.has(item.value)) {
      return fail(`${where} has unexpected value ${JSON.stringify(item.value)}.`);
    }
    // Only the string "true" is degraded mode (user guide sample); which
    // colour a fallback day carries is not documented (open question #43).
    const fallback = item.fallback;
    if (fallback !== undefined && fallback !== 'true' && fallback !== 'false') {
      return fail(`${where} has unexpected fallback ${JSON.stringify(fallback)}.`);
    }
    const updatedAt = instantString(item.updated_date);
    if (updatedAt === undefined) return fail(`${where}.updated_date is not an ISO 8601 instant.`);

    const reading: RteReading = {
      value: item.value,
      status: fallback === 'true' ? 'PROVISIONAL' : 'CONFIRMED',
      updatedAt,
    };
    const kept = readings.get(day);
    if (kept === undefined) {
      readings.set(day, reading);
    } else if (kept.value !== reading.value || kept.status !== reading.status) {
      conflicts.set(
        day,
        `RTE lists ${day} as both ${kept.status} ${kept.value} and ${reading.status} ${reading.value}.`,
      );
    } else if (isLater(reading.updatedAt, kept.updatedAt)) {
      readings.set(day, reading);
    }
  }

  const findings: ObservationFinding[] = [];
  for (const [tariffDay, detail] of conflicts) {
    readings.delete(tariffDay);
    findings.push({ code: 'DUPLICATE_OBSERVATION', tariffDay, detail });
  }
  return { ok: true, readings, findings };
}

const RTE_DATE_TIME = /^(\d{4}-\d{2}-\d{2})T00:00:00([+-]\d{2}:\d{2})$/;

/** The Paris day `value` starts, when it is that day's Paris midnight with Paris's offset. */
function parisDayOf(value: unknown): LocalDate | undefined {
  if (typeof value !== 'string') return undefined;
  const match = RTE_DATE_TIME.exec(value);
  if (match === null) return undefined;
  const [, date, offset] = match as unknown as [string, string, string];
  try {
    const zoned = Temporal.Instant.from(value).toZonedDateTimeISO(TIME_ZONE);
    const day = zoned.toPlainDate().toString();
    return day === date && zoned.offset === offset ? day : undefined;
  } catch {
    return undefined;
  }
}

/** `YYYY-MM-DDT00:00:00±hh:mm` at the Europe/Paris midnight starting `day`. */
export function parisMidnight(day: LocalDate): string {
  const zoned = Temporal.PlainDate.from(day).toZonedDateTime(TIME_ZONE);
  return `${day}T00:00:00${zoned.offset}`;
}

function isLater(a: string, b: string): boolean {
  return Temporal.Instant.compare(Temporal.Instant.from(a), Temporal.Instant.from(b)) > 0;
}
