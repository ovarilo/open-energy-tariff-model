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
import { discard } from '../http/body.ts';
import { parseHttpDate } from '../http/http-date.ts';
import { type ParseResult, parseTempoDocument, parseTempoHistory } from './parse.ts';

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
 * Provider over the Jour Tempo public API. Days it publishes are `CONFIRMED`
 * from a `MIRROR` source; `inconnu` and days it does not cover are `UNKNOWN`
 * without a value. Any inconsistent response is rejected whole as
 * `invalid_response`.
 *
 * `tempo.json` covers the current season from its first day on; days before
 * it come from `tempo-historique.csv`, fetched only when the range starts
 * earlier. A CSV failure fails the whole result: no partial data. CSV days
 * carry the file's `Last-Modified` as `publishedAt`, and none when that
 * header is absent or not a valid HTTP-date: never the clock.
 *
 * The provider remembers the last valid body of each file and its ETag and
 * sends `If-None-Match`; a 304 replays that body, and the result is
 * `notModified` only when every file it read answered 304. `retrievedAt` is
 * always `now()`.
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
  const tempo = cachedResource(baseUrl, 'tempo.json', 'application/json', http, (text) => {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch (error) {
      return {
        ok: false,
        message: `tempo.json is not JSON: ${error instanceof Error ? error.message : error}`,
      };
    }
    return parseTempoDocument(body);
  });
  const history = cachedResource(
    baseUrl,
    'tempo-historique.csv',
    'text/csv',
    http,
    parseTempoHistory,
  );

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
      const current = await tempo.get();
      if (!current.ok) return current;
      const document = current.value;
      const firstDay = tariffDays[0];
      const needsHistory = firstDay !== undefined && firstDay < document.firstDay;
      const past = needsHistory ? await history.get() : undefined;
      if (past !== undefined && !past.ok) return past;

      const retrievedAt = now();
      const days = tariffDays.map((tariffDay): CalendarDayObservation => {
        // Every day carries perime_apres, so a projection made directly from
        // this snapshot judges each day's freshness as after a cache merge.
        const base = {
          calendar: CALENDAR,
          tariffDay,
          source,
          retrievedAt,
          expiresAt: document.expiresAt,
        };
        const fromHistory = tariffDay < document.firstDay;
        const known = fromHistory ? past?.value : document.days;
        if (known === undefined || !known.has(tariffDay)) return { ...base, status: 'UNKNOWN' };
        const value = known.get(tariffDay);
        const etag = fromHistory ? past?.etag : current.etag;
        const publishedAt = fromHistory ? past?.lastModified : document.collectedAt;
        return {
          ...base,
          ...(value === undefined ? { status: 'UNKNOWN' } : { status: 'CONFIRMED', value }),
          ...(publishedAt === undefined ? {} : { publishedAt }),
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
      const notModified = current.notModified && (past?.notModified ?? true);
      return { ok: true, notModified, snapshot };
    },
  };
}

type Fetched<T> =
  | {
      readonly ok: true;
      readonly value: T;
      readonly etag: string | undefined;
      /** The `Last-Modified` header as an instant; `undefined` when absent or invalid. */
      readonly lastModified: string | undefined;
      readonly notModified: boolean;
    }
  | { readonly ok: false; readonly failure: ProviderFailure };

/**
 * One Jour Tempo file behind a conditional GET: remembers the last valid
 * body and its ETag, sends `If-None-Match`, replays the body on 304. A
 * rejected response never replaces the remembered body.
 */
function cachedResource<T>(
  baseUrl: string,
  name: string,
  accept: string,
  http: FetchWithRetryOptions,
  parse: (text: string) => ParseResult<T>,
): { get(): Promise<Fetched<T>> } {
  const url = new URL(name, baseUrl).toString();
  let cached:
    | {
        readonly etag: string | undefined;
        readonly lastModified: string | undefined;
        readonly value: T;
      }
    | undefined;

  return {
    async get(): Promise<Fetched<T>> {
      const headers: Record<string, string> = { Accept: accept };
      if (cached?.etag !== undefined) headers['If-None-Match'] = cached.etag;
      const result = await fetchWithRetry(url, { headers }, http, readSuccessBody);
      if (!result.ok) return result;
      const { response, attempts, value: text } = result;
      const invalid = (message: string) => ({
        ok: false as const,
        failure: { code: 'invalid_response' as const, status: response.status, message, attempts },
      });

      if (response.status === 304) {
        if (cached?.etag === undefined)
          return invalid(`304 Not Modified without a cached ${name}.`);
        return { ok: true, ...cached, notModified: true };
      }
      if (text === undefined) {
        return {
          ok: false,
          failure: {
            code: response.status >= 400 ? 'rejected_request' : 'invalid_response',
            status: response.status,
            message: `${name} answered HTTP ${response.status}.`,
            attempts,
          },
        };
      }
      const parsed = parse(text);
      if (!parsed.ok) return invalid(parsed.message);
      cached = {
        etag: response.headers.get('ETag') ?? undefined,
        lastModified: parseHttpDate(response.headers.get('Last-Modified')),
        value: parsed.value,
      };
      return { ok: true, ...cached, notModified: false };
    },
  };
}

/**
 * Reads a 2xx body under the request timeout; releases any other body
 * unread (a 304 has none, a 4xx is mapped by status alone).
 */
function readSuccessBody(response: Response): Promise<string | undefined> {
  if (response.ok) return response.text();
  discard(response);
  return Promise.resolve(undefined);
}

function withTrailingSlash(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}
