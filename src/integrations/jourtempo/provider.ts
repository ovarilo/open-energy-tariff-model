import type {
  CalendarDayObservation,
  CalendarObservationSnapshot,
  ObservationSource,
} from '../../domain/calendar-observation.ts';
import type {
  CalendarObservationProvider,
  ProviderFailure,
  ProviderResult,
  TariffDayRange,
} from '../../domain/calendar-observation-provider.ts';
import { tariffDaysOf } from '../../domain/tariff-day-range.ts';
import {
  defaultRetryPolicy,
  fetchWithRetry,
  type FetchWithRetryOptions,
  type RetryPolicy,
} from '../http/fetch-with-retry.ts';
import { parseTempoDocument, type TempoDocument } from './parse.ts';

export const JOUR_TEMPO_BASE_URL = 'https://jourtempo.fr/api/v1/';

/** Jour Tempo republishes RTE's colours: a mirror, never an authority. */
export const JOUR_TEMPO_SOURCE: ObservationSource = {
  id: 'jourtempo',
  authority: 'MIRROR',
  uri: JOUR_TEMPO_BASE_URL,
  licence: 'RTE CGU art. 9; Licence Ouverte 2.0 (Jour Tempo files)',
  attribution: 'Couleurs Tempo : RTE, via Jour Tempo (https://jourtempo.fr)',
};

export interface JourTempoProviderOptions {
  /** API root; defaults to {@link JOUR_TEMPO_BASE_URL}. */
  readonly baseUrl?: string;
  readonly fetch?: typeof globalThis.fetch;
  /** Current instant, ISO 8601 with offset; stamps `retrievedAt`. */
  readonly now?: () => string;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly retry?: RetryPolicy;
  /** Per-attempt timeout in milliseconds; defaults to 10 s. */
  readonly timeoutMs?: number;
}

const CALENDAR = 'FR_TEMPO';
const TIME_ZONE = 'Europe/Paris';

/**
 * Provider over the Jour Tempo public API (`tempo.json`). Days it publishes
 * are `CONFIRMED` from a `MIRROR` source; `inconnu` and days it does not cover
 * are `UNKNOWN` without a value. Any inconsistent response is rejected whole
 * as `invalid_response`.
 *
 * The provider remembers the last valid body and its ETag and sends
 * `If-None-Match`; a 304 rebuilds the snapshot of the requested range from
 * that body with `notModified: true` and `retrievedAt` set to `now()`.
 */
export function createJourTempoProvider(
  options: JourTempoProviderOptions = {},
): CalendarObservationProvider {
  const baseUrl = withTrailingSlash(options.baseUrl ?? JOUR_TEMPO_BASE_URL);
  const source: ObservationSource = { ...JOUR_TEMPO_SOURCE, uri: baseUrl };
  const now = options.now ?? (() => Temporal.Now.instant().toString());
  const http: FetchWithRetryOptions = {
    fetch: options.fetch ?? globalThis.fetch,
    sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    timeoutMs: options.timeoutMs ?? 10_000,
    retry: options.retry ?? defaultRetryPolicy,
  };
  const tempoUrl = new URL('tempo.json', baseUrl).toString();
  let cached: { readonly etag: string | undefined; readonly document: TempoDocument } | undefined;

  async function fetchTempo(): Promise<
    | { ok: true; document: TempoDocument; etag: string | undefined; notModified: boolean }
    | { ok: false; failure: ProviderFailure }
  > {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (cached?.etag !== undefined) headers['If-None-Match'] = cached.etag;
    const result = await fetchWithRetry(tempoUrl, { headers }, http);
    if (!result.ok) return result;
    const { response, attempts } = result;
    const invalid = (message: string) => ({
      ok: false as const,
      failure: { code: 'invalid_response' as const, status: response.status, message, attempts },
    });

    if (response.status === 304) {
      if (cached?.etag === undefined) return invalid('304 Not Modified without a cached body.');
      return { ok: true, ...cached, notModified: true };
    }
    if (!response.ok) {
      return {
        ok: false,
        failure: {
          code: response.status >= 400 ? 'rejected_request' : 'invalid_response',
          status: response.status,
          message: `tempo.json answered HTTP ${response.status}.`,
          attempts,
        },
      };
    }
    let body: unknown;
    try {
      body = JSON.parse(await response.text());
    } catch (error) {
      return invalid(`tempo.json is not JSON: ${error instanceof Error ? error.message : error}`);
    }
    const parsed = parseTempoDocument(body);
    if (!parsed.ok) return invalid(parsed.message);
    cached = { etag: response.headers.get('ETag') ?? undefined, document: parsed.value };
    return { ok: true, ...cached, notModified: false };
  }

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
      const tempo = await fetchTempo();
      if (!tempo.ok) return tempo;

      const retrievedAt = now();
      const { document, etag } = tempo;
      const days = tariffDays.map((tariffDay): CalendarDayObservation => {
        const base = { calendar: CALENDAR, tariffDay, source, retrievedAt };
        if (!document.days.has(tariffDay)) return { ...base, status: 'UNKNOWN' };
        const value = document.days.get(tariffDay);
        return {
          ...base,
          ...(value === undefined ? { status: 'UNKNOWN' } : { status: 'CONFIRMED', value }),
          publishedAt: document.collectedAt,
          ...(etag === undefined ? {} : { sourceRevision: etag }),
        };
      });
      const snapshot: CalendarObservationSnapshot = {
        calendar: CALENDAR,
        timeZone: TIME_ZONE,
        source,
        retrievedAt,
        expiresAt: document.expiresAt,
        days,
        findings: [],
      };
      return { ok: true, notModified: tempo.notModified, snapshot };
    },
  };
}

function withTrailingSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}
