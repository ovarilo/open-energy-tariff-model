// Live checks against the public Jour Tempo API (https://jourtempo.fr).
// Skipped unless JOURTEMPO_LIVE=1; run them with `bun run test:jourtempo`.
//
// The colours change every day, so these tests assert only the invariants
// the provider guarantees: no invented value, statuses limited to CONFIRMED
// and UNKNOWN, a MIRROR source. No colour is asserted and no response is
// saved (RTE CGU art. 7.1).
import { describe, expect, test } from 'vite-plus/test';
import {
  createJourTempoProvider,
  type CalendarDayObservation,
  type CalendarObservationSnapshot,
  type TariffDayRange,
} from '../../src/index.ts';

const live = process.env.JOURTEMPO_LIVE === '1';
const TIME_ZONE = 'Europe/Paris';
const VALUES = ['BLUE', 'WHITE', 'RED'];

async function observe(range: TariffDayRange): Promise<CalendarObservationSnapshot> {
  const provider = createJourTempoProvider();
  expect(provider.source.authority).toBe('MIRROR');
  const result = await provider.fetchObservations(range);
  if (!result.ok) {
    throw new Error(`Jour Tempo failed: ${result.failure.code} (${result.failure.message})`);
  }
  return result.snapshot;
}

function expectInvariants(snapshot: CalendarObservationSnapshot, range: TariffDayRange): void {
  expect(snapshot.calendar).toBe('FR_TEMPO');
  expect(snapshot.timeZone).toBe(TIME_ZONE);
  expect(snapshot.source.authority).toBe('MIRROR');
  expect(() => Temporal.Instant.from(snapshot.retrievedAt)).not.toThrow();
  expect(() => Temporal.Instant.from(snapshot.expiresAt!)).not.toThrow();

  const expectedDays: string[] = [];
  for (
    let day = Temporal.PlainDate.from(range.fromTariffDay);
    Temporal.PlainDate.compare(day, Temporal.PlainDate.from(range.toTariffDay)) < 0;
    day = day.add({ days: 1 })
  ) {
    expectedDays.push(day.toString());
  }
  expect(snapshot.days.map((d) => d.tariffDay)).toEqual(expectedDays);

  for (const day of snapshot.days) {
    expect(day.source.authority, day.tariffDay).toBe('MIRROR');
    expect(['CONFIRMED', 'UNKNOWN'], day.tariffDay).toContain(day.status);
    if (day.status === 'UNKNOWN') expect(day.value, day.tariffDay).toBeUndefined();
    else expect(VALUES, day.tariffDay).toContain(day.value);
  }
}

const byDay = (snapshot: CalendarObservationSnapshot) =>
  new Map<string, CalendarDayObservation>(snapshot.days.map((d) => [d.tariffDay, d]));

describe.skipIf(!live)('Jour Tempo live API', () => {
  test('tempo.json days around today keep the observation invariants', async () => {
    const today = Temporal.Now.plainDateISO(TIME_ZONE);
    const range = {
      fromTariffDay: today.subtract({ days: 7 }).toString(),
      toTariffDay: today.add({ days: 2 }).toString(),
    };
    const snapshot = await observe(range);
    expectInvariants(snapshot, range);

    const days = byDay(snapshot);
    expect(['CONFIRMED', 'UNKNOWN']).toContain(days.get(today.toString())?.status);
    // Days of the current season carry the collection time of tempo.json.
    for (const day of snapshot.days) {
      if (day.tariffDay < seasonStart(today)) continue;
      expect(() => Temporal.Instant.from(day.publishedAt!), day.tariffDay).not.toThrow();
    }
  });

  test('days before the season come from tempo-historique.csv, published no later than retrieval', async () => {
    const start = Temporal.PlainDate.from(seasonStart(Temporal.Now.plainDateISO(TIME_ZONE)));
    const range = {
      fromTariffDay: start.subtract({ days: 3 }).toString(),
      toTariffDay: start.add({ days: 3 }).toString(),
    };
    const snapshot = await observe(range);
    expectInvariants(snapshot, range);
    const retrievedAt = Temporal.Instant.from(snapshot.retrievedAt);
    for (const day of snapshot.days) {
      if (day.tariffDay >= start.toString()) continue;
      expect(day.status, day.tariffDay).toBe('CONFIRMED');
      // publishedAt comes from the CSV's Last-Modified header, when valid.
      if (day.publishedAt === undefined) continue;
      const publishedAt = Temporal.Instant.from(day.publishedAt);
      expect(Temporal.Instant.compare(publishedAt, retrievedAt), day.tariffDay).toBeLessThanOrEqual(
        0,
      );
    }
  });
});

/** 1 September of the Tempo season containing `day`. */
function seasonStart(day: Temporal.PlainDate): string {
  const year = day.month >= 9 ? day.year : day.year - 1;
  return Temporal.PlainDate.from({ year, month: 9, day: 1 }).toString();
}
