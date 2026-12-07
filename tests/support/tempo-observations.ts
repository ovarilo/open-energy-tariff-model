// Test-only Tempo observation sources: the real colour sample served with a
// synthetic `publishedAt`, and an observation cache over one provider.
import { createObservationCache } from '../../src/index.ts';
import type {
  CalendarDayObservation,
  CalendarObservationProvider,
  ObservationCache,
  ObservationSource,
  ObservationStatus,
  ObservationStore,
} from '../../src/index.ts';
import type { CalendarFixture } from '../../scripts/calendar-fixture.ts';
import { readFixture } from './fixtures.ts';

export const tempoSample = readFixture(
  'calendars',
  'fr-tempo-2026-03-22_2026-04-05.json',
) as CalendarFixture;

/** The synthetic 6 kVA Gladys contracts file the refresh subscriptions project. */
export const gladysFile = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');

export interface DaySpec {
  status?: ObservationStatus;
  value?: string;
  publishedAt?: string;
}

/**
 * A source answering the sample colours of the requested range, published the
 * day before at 09:40Z. `days` overrides or (with `null`) removes a day;
 * `restamp` moves every `publishedAt` by one day, like Jour Tempo's
 * collection date, without changing any value. `calls` counts the fetches.
 */
export function syntheticTempoProvider(
  source: ObservationSource,
  days: Record<string, DaySpec | null> = {},
  { retrievedAt = '2026-04-01T08:00:00Z', restamp = false } = {},
): CalendarObservationProvider & { readonly calls: number } {
  let calls = 0;
  return {
    source,
    get calls() {
      return calls;
    },
    fetchObservations(r) {
      calls += 1;
      const observations: CalendarDayObservation[] = [];
      for (const [tariffDay, colour] of Object.entries(tempoSample.days)) {
        if (tariffDay < r.fromTariffDay || tariffDay >= r.toTariffDay) continue;
        const spec = days[tariffDay];
        if (spec === null) continue;
        const status = spec?.status ?? 'CONFIRMED';
        const dayBefore = Temporal.PlainDate.from(tariffDay)
          .subtract({ days: restamp ? 0 : 1 })
          .toString();
        observations.push({
          calendar: 'FR_TEMPO',
          tariffDay,
          status,
          ...(status === 'UNKNOWN' ? {} : { value: spec?.value ?? colour }),
          source,
          publishedAt: spec?.publishedAt ?? `${dayBefore}T09:40:00Z`,
          retrievedAt,
        });
      }
      return Promise.resolve({
        ok: true,
        notModified: false,
        snapshot: {
          calendar: 'FR_TEMPO',
          timeZone: 'Europe/Paris',
          source,
          retrievedAt,
          days: observations,
          findings: [],
        },
      });
    },
  };
}

/** An observation cache over `provider`, with the CLI policy (300 s, 6 h). */
export function observationCacheOf(
  provider: CalendarObservationProvider,
  store: ObservationStore,
  now = '2026-04-01T08:00:00Z',
): ObservationCache {
  return createObservationCache({
    providers: [provider],
    store,
    now: () => now,
    policy: { minRefreshIntervalSeconds: 300, maxAgeSeconds: 6 * 3600 },
  });
}
