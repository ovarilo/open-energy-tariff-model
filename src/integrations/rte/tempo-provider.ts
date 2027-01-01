import type { ObservationFinding } from '../../domain/calendar-observation.ts';
import type {
  CalendarObservationProvider,
  ProviderResult,
  TariffDayRange,
} from '../../domain/calendar-observation-provider.ts';
import { nextDay, tariffDaysOf } from '../../domain/tariff-day-range.ts';
import type { LocalDate } from '../../domain/pivot-common.ts';
import type { RetryPolicy } from '../http/fetch-with-retry.ts';
import { createRteClient } from './client.ts';
import {
  normaliseRteCalendars,
  parisMidnight,
  RTE_TEMPO_SOURCE,
  type RteReading,
  rteTempoSnapshot,
  TIME_ZONE,
} from './tempo-calendars.ts';

export const RTE_DATA_BASE_URL = 'https://digital.iservices.rte-france.com';
export const RTE_CALENDARS_PATH = '/open_api/tempo_like_supply_contract/v1/tempo_like_calendars';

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
}

/**
 * Longest period one request may cover. The guide caps it at 366 days
 * (user guide §6.3, F03) without saying whether that is calendar days or
 * a 366 × 24 h duration (open question #45). A window of 366 Paris days
 * spanning two autumn DST changes lasts 366 × 24 h + 1 h, so 365 days
 * stays under the cap whichever way F03 is measured.
 */
const MAX_WINDOW_DAYS = 365;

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
 * `DUPLICATE_OBSERVATION` finding; requested days RTE does not list are `UNKNOWN`
 * (tomorrow before publication, open question #41).
 */
export function createRteTempoProvider(
  options: RteTempoProviderOptions,
): CalendarObservationProvider {
  const now = options.now ?? (() => Temporal.Now.instant().toString());
  const client = createRteClient({ ...options, now });
  const endpoint = `${(options.baseUrl ?? RTE_DATA_BASE_URL).replace(/\/+$/, '')}${RTE_CALENDARS_PATH}`;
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

      const readings = new Map<LocalDate, RteReading>();
      const findings: ObservationFinding[] = [];
      for (let i = 0; i < requestable.length; i += MAX_WINDOW_DAYS) {
        const window = requestable.slice(i, i + MAX_WINDOW_DAYS);
        const params = new URLSearchParams({
          start_date: parisMidnight(window[0]!),
          end_date: parisMidnight(nextDay(window.at(-1)!)),
          // Always sent: without it RTE omits `fallback`, and a degraded-mode
          // day would be read as CONFIRMED instead of PROVISIONAL.
          fallback_status: 'true',
        });
        const result = await client.getJson(`${endpoint}?${params.toString()}`);
        if (!result.ok) return result;
        const parsed = normaliseRteCalendars(result.body, new Set(window));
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
      return {
        ok: true,
        notModified: false,
        snapshot: rteTempoSnapshot(tariffDays, readings, findings, retrievedAt),
      };
    },
  };
}
