import type {
  CalendarDayObservation,
  ObservationFinding,
  ObservationSource,
  ObservationStatus,
} from '../../domain/calendar-observation.ts';
import type {
  CalendarObservationProvider,
  ProviderResult,
  TariffDayRange,
} from '../../domain/calendar-observation-provider.ts';
import { tariffDaysOf } from '../../domain/tariff-day-range.ts';
import type { LocalDate } from '../../domain/tariff.ts';
import type { RetryPolicy } from '../http/fetch-with-retry.ts';
import { isRecord } from '../jourtempo/parse.ts';
import { createRteClient } from './client.ts';

export const RTE_DATA_BASE_URL = 'https://digital.iservices.rte-france.com';
const CALENDARS_PATH = '/open_api/tempo_like_supply_contract/v1/tempo_like_calendars';

/** RTE publishes the Tempo colours itself: the authoritative source. */
export const RTE_TEMPO_SOURCE: ObservationSource = {
  id: 'rte',
  authority: 'AUTHORITATIVE',
  uri: 'https://data.rte-france.com/catalog/-/api/consumption/Tempo-Like-Supply-Contract/v1.1',
  licence: 'RTE CGU art. 9',
  attribution: 'Source : RTE (data.rte-france.com)',
};

export interface RteTempoProviderOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly fetch?: typeof globalThis.fetch;
  /** Current instant, ISO 8601 with offset; stamps `retrievedAt` and bounds the window (F04). */
  readonly now?: () => string;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly retry?: RetryPolicy;
  /** Per-attempt timeout in milliseconds; defaults to 10 s. */
  readonly timeoutMs?: number;
  /** Data API root; defaults to {@link RTE_DATA_BASE_URL}. */
  readonly baseUrl?: string;
  /**
   * Sends `fallback_status=true` so degraded-mode days come back flagged
   * and become `PROVISIONAL`. On by default: without it a fallback day
   * cannot be told apart and would be reported `CONFIRMED`.
   */
  readonly includeFallback?: boolean;
}

const CALENDAR = 'FR_TEMPO';
const TIME_ZONE = 'Europe/Paris';
/**
 * Longest period one request may cover. The guide caps it at 366 days
 * (user guide §6.3, F03) without saying whether that is calendar days or
 * a 366 × 24 h duration (open question #45). A window of 366 Paris days
 * spanning two autumn DST changes lasts 366 × 24 h + 1 h, so 365 days
 * stays under the cap whichever way F03 is measured.
 */
const MAX_WINDOW_DAYS = 365;
const VALUES: ReadonlySet<string> = new Set(['BLUE', 'WHITE', 'RED']);

/**
 * Provider over RTE's Tempo Like Supply Contract API (`tempo_like_calendars`).
 *
 * Window: the range is requested from Paris midnight to Paris midnight,
 * split into windows of at most 365 days (F03), and clamped so `end_date`
 * never passes today + 2 in Paris (F04); days past the clamp are `UNKNOWN`
 * without a request, and an empty window sends none (F05). Midnight bounds
 * are an assumption: the guide does not say whether others are accepted
 * (open question #45).
 *
 * Normalisation is strict: any malformed entry rejects the whole result as
 * `invalid_response`, and one failing window fails the whole range. A day
 * listed twice with different readings becomes `UNKNOWN` with a
 * `SOURCE_CONFLICT` finding; requested days RTE does not list are `UNKNOWN`
 * (tomorrow before publication, open question #41).
 */
export function createRteTempoProvider(
  options: RteTempoProviderOptions,
): CalendarObservationProvider {
  const now = options.now ?? (() => Temporal.Now.instant().toString());
  const client = createRteClient({ ...options, now });
  const endpoint = `${(options.baseUrl ?? RTE_DATA_BASE_URL).replace(/\/+$/, '')}${CALENDARS_PATH}`;
  const includeFallback = options.includeFallback ?? true;
  const source = RTE_TEMPO_SOURCE;

  return {
    source,
    async fetchObservations(range: TariffDayRange): Promise<ProviderResult> {
      const tariffDays = tariffDaysOf(range);
      if (tariffDays === undefined) {
        return {
          ok: false,
          failure: {
            code: 'rejected_request',
            status: 0,
            message: `invalid tariff day range [${range.fromTariffDay}, ${range.toTariffDay}).`,
            attempts: 0,
          },
        };
      }
      const today = Temporal.Instant.from(now()).toZonedDateTimeISO(TIME_ZONE).toPlainDate();
      const limit = today.add({ days: 2 }).toString();
      const requestable = tariffDays.filter((day) => day < limit);

      const readings = new Map<LocalDate, Reading>();
      const findings: ObservationFinding[] = [];
      for (let i = 0; i < requestable.length; i += MAX_WINDOW_DAYS) {
        const window = requestable.slice(i, i + MAX_WINDOW_DAYS);
        const params = new URLSearchParams({
          start_date: parisMidnight(window[0]!),
          end_date: parisMidnight(nextDay(window.at(-1)!)),
        });
        if (includeFallback) params.set('fallback_status', 'true');
        const result = await client.getJson(`${endpoint}?${params.toString()}`);
        if (!result.ok) return result;
        const parsed = normaliseCalendars(result.body, new Set(window));
        if (!parsed.ok) {
          return {
            ok: false,
            failure: {
              code: 'invalid_response',
              status: 200,
              message: parsed.message,
              attempts: result.attempts,
            },
          };
        }
        for (const [day, reading] of parsed.readings) readings.set(day, reading);
        findings.push(...parsed.findings);
      }

      const retrievedAt = now();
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
      return {
        ok: true,
        notModified: false,
        snapshot: { calendar: CALENDAR, timeZone: TIME_ZONE, source, retrievedAt, days, findings },
      };
    },
  };
}

interface Reading {
  readonly value: string;
  readonly status: Exclude<ObservationStatus, 'UNKNOWN'>;
  /** `updated_date` as RTE wrote it. */
  readonly updatedAt: string;
}

type Normalised =
  | {
      readonly ok: true;
      readonly readings: ReadonlyMap<LocalDate, Reading>;
      readonly findings: readonly ObservationFinding[];
    }
  | { readonly ok: false; readonly message: string };

/**
 * Validates `tempo_like_calendars[0].values[]` for the requested days.
 * Entries may come in any order (RTE lists them newest first, TLC-RG03).
 * Identical duplicates collapse, keeping the latest `updated_date`;
 * contradictory ones leave the day out with a `SOURCE_CONFLICT` finding.
 */
function normaliseCalendars(body: unknown, requested: ReadonlySet<LocalDate>): Normalised {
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

  const readings = new Map<LocalDate, Reading>();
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

    const reading: Reading = {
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
    findings.push({ code: 'SOURCE_CONFLICT', tariffDay, detail });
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
function parisMidnight(day: LocalDate): string {
  const zoned = Temporal.PlainDate.from(day).toZonedDateTime(TIME_ZONE);
  return `${day}T00:00:00${zoned.offset}`;
}

function nextDay(day: LocalDate): LocalDate {
  return Temporal.PlainDate.from(day).add({ days: 1 }).toString();
}

function instantString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    Temporal.Instant.from(value);
    return value;
  } catch {
    return undefined;
  }
}

function isLater(a: string, b: string): boolean {
  return Temporal.Instant.compare(Temporal.Instant.from(a), Temporal.Instant.from(b)) > 0;
}
