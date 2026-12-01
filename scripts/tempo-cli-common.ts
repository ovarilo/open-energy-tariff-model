// Shared by `tempo:live` and `tempo:refresh`: the Tempo providers they can
// build, the cache policy, the static fixture provider and the sample session.
// Reads neither argv nor the process environment: the entry points pass them in.
import {
  createJourTempoProvider,
  createRteTempoProvider,
  createStaticTempoProvider,
  type CalendarObservationProvider,
  type CalendarObservations,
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
  observations: CalendarObservations,
): CalendarObservationProvider {
  const { provenance } = observations;
  const retrievedAt = fixtureRetrievedAt(provenance.retrievedAt);
  if (retrievedAt === undefined) {
    // Never the clock: a fixture without a retrieval time is refused.
    throw new Error('the static Tempo fixture has no provenance.retrievedAt.');
  }
  return createStaticTempoProvider({
    observations,
    source: {
      id: provenance.sourceId,
      authority: 'MIRROR',
      ...(provenance.uri === undefined ? {} : { uri: provenance.uri }),
      licence: provenance.licence,
      attribution: provenance.attribution ?? provenance.sourceId,
    },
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
  readonly staticCalendar: () => CalendarObservations;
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
