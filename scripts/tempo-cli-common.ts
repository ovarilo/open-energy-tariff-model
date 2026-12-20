// Shared by `tempo:live` and `tempo:refresh`: the Tempo providers they can
// build, the cache policy, the static fixture provider and the sample session.
// Reads neither argv nor the process environment: the entry points pass them in.
import {
  createJourTempoProvider,
  createRteTempoProvider,
  createStaticTempoProvider,
  type CalendarObservationProvider,
  type CalendarObservationSnapshot,
  type ResolvedSchedule,
} from '../src/index.ts';
import { parseLocalDate } from '../src/domain/tariff-day-range.ts';

export const TIME_ZONE = 'Europe/Paris';
/** Tempo days start at 06:00, as the imported tariff's calendar dependency says. */
export const TEMPO_DAY_STARTS_AT = '06:00';
/** Cache policy of both commands. */
export const CACHE_POLICY = { minRefreshIntervalSeconds: 300, maxAgeSeconds: 6 * 3600 } as const;

/** Exit code of a bad argument or a missing RTE credential (EX_USAGE). */
export const USAGE_EXIT_CODE = 64;

export const TEMPO_PROVIDERS = ['jourtempo', 'rte', 'static'] as const;
export type TempoProviderName = (typeof TEMPO_PROVIDERS)[number];

/**
 * `--provider`: distinct names among {@link TEMPO_PROVIDERS}, comma-separated
 * and kept in order; `undefined` for anything else.
 */
export function parseTempoProviders(value: string): readonly TempoProviderName[] | undefined {
  const names = value.split(',');
  const known: readonly string[] = TEMPO_PROVIDERS;
  if (names.some((n) => !known.includes(n)) || new Set(names).size !== names.length) {
    return undefined;
  }
  return names as TempoProviderName[];
}

/** The refusal of an unparsable `--provider` value. */
export function invalidProvidersMessage(value: string | undefined): string {
  return `--provider takes distinct names among ${TEMPO_PROVIDERS.join(', ')}, comma-separated, not ${value}.`;
}

/**
 * The fixture's `provenance.retrievedAt` as an instant: a plain date stands for
 * the start of that day in Paris; an instant is kept. Never reads the clock.
 */
export function fixtureRetrievedAt(at: string | undefined): string | undefined {
  if (at === undefined) return undefined;
  const day = parseLocalDate(at);
  return day === undefined
    ? Temporal.Instant.from(at).toString()
    : day.toZonedDateTime({ timeZone: TIME_ZONE }).toInstant().toString();
}

/** `--provider static`: the calendar fixture, as a mirror. */
export function staticFixtureProvider(
  observations: CalendarObservationSnapshot,
): CalendarObservationProvider {
  const { retrievedAt } = observations;
  return createStaticTempoProvider({
    observations,
    source: { ...observations.source, authority: 'MIRROR' },
    retrievedAt,
    // The fixture's retrieval is its publication: it gives OCPI `last_updated`.
    publishedAt: retrievedAt,
  });
}

export interface TempoProviderDeps {
  /** Process environment: only `RTE_CLIENT_ID` and `RTE_CLIENT_SECRET` are read. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof globalThis.fetch;
  readonly now: () => string;
  /** The `--provider static` calendar fixture, read only when that provider is asked for. */
  readonly staticCalendar: () => CalendarObservationSnapshot;
}

export type BuiltTempoProviders =
  | { readonly ok: true; readonly providers: readonly CalendarObservationProvider[] }
  | { readonly ok: false; readonly message: string };

/**
 * Builds the named providers, in order. `rte` needs `RTE_CLIENT_ID` and
 * `RTE_CLIENT_SECRET`: when one is unset or empty, nothing is built and the
 * message names the missing variables, never the credentials themselves.
 */
export function buildTempoProviders(
  names: readonly TempoProviderName[],
  deps: TempoProviderDeps,
): BuiltTempoProviders {
  const clientId = deps.env.RTE_CLIENT_ID ?? '';
  const clientSecret = deps.env.RTE_CLIENT_SECRET ?? '';
  if (names.includes('rte')) {
    const missing = [
      ...(clientId === '' ? ['RTE_CLIENT_ID'] : []),
      ...(clientSecret === '' ? ['RTE_CLIENT_SECRET'] : []),
    ];
    if (missing.length > 0) {
      return { ok: false, message: `--provider rte needs ${missing.join(', ')} (unset or empty).` };
    }
  }
  const { fetch, now } = deps;
  const http = fetch === undefined ? {} : { fetch };
  const build: Record<TempoProviderName, () => CalendarObservationProvider> = {
    jourtempo: () => createJourTempoProvider({ now, ...http }),
    rte: () => createRteTempoProvider({ clientId, clientSecret, now, ...http }),
    static: () => staticFixtureProvider(deps.staticCalendar()),
  };
  return { ok: true, providers: names.map((name) => build[name]()) };
}

/**
 * A daily collection window in {@link TIME_ZONE}: the watch loops call the
 * source every interval inside it, and outside it only every
 * `outsideIntervalSeconds`, or not at all until it opens again.
 */
export interface CollectionWindow {
  /** `HH:MM`, inclusive. */
  readonly start: string;
  /** `HH:MM`, exclusive, after `start` on the same day. */
  readonly end: string;
  readonly outsideIntervalSeconds?: number;
}

/**
 * RTE publishes tomorrow's colour once a day and advises one call around
 * 10:40 Paris time (Tempo Like Supply Contract user guide, #55).
 */
export const RTE_PUBLICATION_WINDOW = { start: '10:40', end: '12:00' } as const;

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Reads `--window` (`HH:MM-HH:MM`, or `rte` for {@link RTE_PUBLICATION_WINDOW})
 * and `--outside-interval` (whole seconds in `[minSeconds, maxSeconds]`).
 * Returns `undefined` without `--window`, or an error message.
 */
export function parseWindowFlags(
  values: Readonly<Record<string, string>>,
  minSeconds: number,
  maxSeconds: number,
): { readonly window?: CollectionWindow } | { readonly error: string } {
  const { window: text, 'outside-interval': outside } = values;
  if (text === undefined) {
    return outside === undefined ? {} : { error: '--outside-interval needs --window.' };
  }
  const window = text === 'rte' ? RTE_PUBLICATION_WINDOW : parseCollectionWindow(text);
  if (window === undefined) {
    return { error: `--window must be HH:MM-HH:MM (start first) or rte, not ${text}.` };
  }
  if (outside === undefined) return { window };
  const seconds = /^\d+$/.test(outside) ? Number(outside) : Number.NaN;
  if (!(seconds >= minSeconds && seconds <= maxSeconds)) {
    return {
      error:
        `--outside-interval must be a whole number of seconds, at least ${minSeconds} ` +
        `and at most ${maxSeconds}.`,
    };
  }
  return { window: { ...window, outsideIntervalSeconds: seconds } };
}

/** Reads `HH:MM-HH:MM`, start before end; `undefined` otherwise. */
export function parseCollectionWindow(value: string): CollectionWindow | undefined {
  const [start, end, ...rest] = value.split('-');
  if (start === undefined || end === undefined || rest.length > 0) return undefined;
  if (!HH_MM.test(start) || !HH_MM.test(end) || start >= end) return undefined;
  return { start, end };
}

/**
 * How long a watch loop waits after a refresh at `now`: `intervalSeconds`
 * without a window. With one, `intervalSeconds` while the next call still
 * falls inside today's window; otherwise until the window next opens, or
 * `outsideIntervalSeconds` when that comes sooner. Wall-clock bounds are
 * read in {@link TIME_ZONE}, so a DST night is one hour shorter or longer.
 */
export function nextRefreshDelayMs(
  now: string,
  intervalSeconds: number,
  window?: CollectionWindow,
): number {
  const from = Temporal.Instant.from(now);
  const after = (seconds: number) => from.add({ seconds });
  if (window === undefined) return intervalSeconds * 1000;
  const zoned = from.toZonedDateTimeISO(TIME_ZONE);
  const on = (date: Temporal.PlainDate, time: string) =>
    date.toZonedDateTime({ timeZone: TIME_ZONE, plainTime: time }).toInstant();
  const today = zoned.toPlainDate();
  const start = on(today, window.start);
  const end = on(today, window.end);
  if (Temporal.Instant.compare(from, start) >= 0 && Temporal.Instant.compare(from, end) < 0) {
    const inside = after(intervalSeconds);
    if (Temporal.Instant.compare(inside, end) < 0) return intervalSeconds * 1000;
  }
  let next =
    Temporal.Instant.compare(from, start) < 0 ? start : on(today.add({ days: 1 }), window.start);
  if (window.outsideIntervalSeconds !== undefined) {
    const outside = after(window.outsideIntervalSeconds);
    if (Temporal.Instant.compare(outside, next) < 0) next = outside;
  }
  return next.epochMilliseconds - from.epochMilliseconds;
}

/** Up to two hours at 7 kW from the start of the schedule's first interval. */
export function sampleSession(schedule: ResolvedSchedule): {
  start: string;
  end: string;
  powerKw: string;
} {
  const first = schedule.intervals[0]!;
  const start = Temporal.ZonedDateTime.from(first.start);
  const intervalEnd = Temporal.ZonedDateTime.from(first.end);
  const twoHours = start.add({ hours: 2 });
  const end = Temporal.ZonedDateTime.compare(twoHours, intervalEnd) < 0 ? twoHours : intervalEnd;
  return { start: start.toString(), end: end.toString(), powerKw: '7' };
}
