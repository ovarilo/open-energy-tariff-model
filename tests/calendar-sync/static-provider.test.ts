import { describe, expect, test } from 'vite-plus/test';
import { confirmedCalendarObservations, createStaticTempoProvider } from '../../src/index.ts';
import type {
  CalendarObservationSnapshot,
  ObservationSource,
  ProviderResult,
} from '../../src/index.ts';
import { calendarFixtureSnapshot, type CalendarFixture } from '../../scripts/calendar-fixture.ts';
import { readFixture } from '../support/fixtures.ts';
import { valuesOf } from '../support/snapshot-values.ts';

const sample = readFixture('calendars', 'fr-tempo-2026-03-22_2026-04-05.json') as CalendarFixture;
const sampleSnapshot = calendarFixtureSnapshot(sample);

const source: ObservationSource = {
  id: 'jour-tempo/tempo-historique.csv',
  authority: 'MIRROR',
  uri: sample.provenance.uri!,
  licence: sample.provenance.licence,
  attribution: sample.provenance.attribution!,
};
const retrievedAt = '2026-11-30T09:00:00+01:00';

const provider = createStaticTempoProvider({ observations: sampleSnapshot, source, retrievedAt });

function snapshotOf(result: ProviderResult): CalendarObservationSnapshot {
  if (!result.ok) throw new Error(`provider failed: ${result.failure.message}`);
  expect(result.notModified).toBe(false);
  return result.snapshot;
}

describe('createStaticTempoProvider', () => {
  test.each(['2026-11-30', 'yesterday', ''])(
    'refuses a retrievedAt that is not an instant (%j) at construction',
    (at) => {
      expect(() =>
        createStaticTempoProvider({ observations: sampleSnapshot, source, retrievedAt: at }),
      ).toThrow(/retrievedAt/);
    },
  );

  test.each(['2026-11-30', 'yesterday', ''])(
    'refuses a publishedAt that is not an instant (%j) at construction',
    (at) => {
      expect(() =>
        createStaticTempoProvider({
          observations: sampleSnapshot,
          source,
          retrievedAt,
          publishedAt: at,
        }),
      ).toThrow(/publishedAt/);
    },
  );

  test('stamps every day with the given publishedAt, and none without it', async () => {
    const publishedAt = '2026-11-29T23:00:00Z';
    const published = createStaticTempoProvider({
      observations: sampleSnapshot,
      source,
      retrievedAt,
      publishedAt,
    });
    const range = { fromTariffDay: '2026-04-05', toTariffDay: '2026-04-07' };
    const snapshot = snapshotOf(await published.fetchObservations(range));
    expect(snapshot.days.map((d) => [d.tariffDay, d.status, d.publishedAt])).toEqual([
      ['2026-04-05', 'CONFIRMED', publishedAt],
      ['2026-04-06', 'UNKNOWN', publishedAt],
    ]);
    const bare = snapshotOf(await provider.fetchObservations(range));
    for (const day of bare.days) expect(day).not.toHaveProperty('publishedAt');
  });

  test('exposes its source', () => {
    expect(provider.source).toBe(source);
  });

  test('returns the fixture days in range as CONFIRMED, others as UNKNOWN, never invented', async () => {
    const snapshot = snapshotOf(
      await provider.fetchObservations({ fromTariffDay: '2026-04-04', toTariffDay: '2026-04-08' }),
    );
    expect(snapshot).toMatchObject({
      calendar: 'FR_TEMPO',
      timeZone: 'Europe/Paris',
      source,
      retrievedAt,
      findings: [],
    });
    expect(snapshot).not.toHaveProperty('expiresAt');
    expect(snapshot.days).toEqual([
      {
        calendar: 'FR_TEMPO',
        tariffDay: '2026-04-04',
        status: 'CONFIRMED',
        value: 'BLUE',
        source,
        retrievedAt,
      },
      {
        calendar: 'FR_TEMPO',
        tariffDay: '2026-04-05',
        status: 'CONFIRMED',
        value: 'BLUE',
        source,
        retrievedAt,
      },
      { calendar: 'FR_TEMPO', tariffDay: '2026-04-06', status: 'UNKNOWN', source, retrievedAt },
      { calendar: 'FR_TEMPO', tariffDay: '2026-04-07', status: 'UNKNOWN', source, retrievedAt },
    ]);
  });

  test('serves a known day with its own status and value, under the provider source', async () => {
    const own = { ...sampleSnapshot.source, id: 'archive' };
    const known = createStaticTempoProvider({
      observations: {
        ...sampleSnapshot,
        days: [
          {
            calendar: 'FR_TEMPO',
            tariffDay: '2026-03-22',
            status: 'PROVISIONAL',
            value: 'RED',
            source: own,
            retrievedAt: '2026-03-21T12:00:00Z',
            publishedAt: '2026-03-21T11:00:00Z',
          },
          {
            calendar: 'FR_TEMPO',
            tariffDay: '2026-03-23',
            status: 'UNKNOWN',
            source: own,
            retrievedAt: '2026-03-21T12:00:00Z',
          },
        ],
      },
      source,
      retrievedAt,
    });
    const snapshot = snapshotOf(
      await known.fetchObservations({ fromTariffDay: '2026-03-22', toTariffDay: '2026-03-24' }),
    );
    expect(snapshot.days).toEqual([
      {
        calendar: 'FR_TEMPO',
        tariffDay: '2026-03-22',
        status: 'PROVISIONAL',
        value: 'RED',
        source,
        retrievedAt,
      },
      { calendar: 'FR_TEMPO', tariffDay: '2026-03-23', status: 'UNKNOWN', source, retrievedAt },
    ]);
  });

  test('the range end is exclusive and an empty range yields no day', async () => {
    const one = snapshotOf(
      await provider.fetchObservations({ fromTariffDay: '2026-03-29', toTariffDay: '2026-03-30' }),
    );
    expect(one.days.map((d) => [d.tariffDay, d.value])).toEqual([['2026-03-29', 'BLUE']]);
    const none = snapshotOf(
      await provider.fetchObservations({ fromTariffDay: '2026-03-29', toTariffDay: '2026-03-29' }),
    );
    expect(none.days).toEqual([]);
  });

  test('round-trips the whole fixture through confirmedCalendarObservations', async () => {
    const snapshot = snapshotOf(
      await provider.fetchObservations({ fromTariffDay: '2026-03-22', toTariffDay: '2026-04-06' }),
    );
    expect(
      confirmedCalendarObservations(snapshot, { freshness: { mode: 'historical-replay' } })
        .excluded,
    ).toHaveLength(15);
    const accepted = confirmedCalendarObservations(snapshot, {
      acceptMirror: true,
      freshness: { mode: 'historical-replay' },
    });
    expect(accepted.excluded).toEqual([]);
    expect(valuesOf(accepted.snapshot)).toEqual(sample.days);
  });

  test('rejects an inverted or malformed range as a value, without throwing', async () => {
    for (const range of [
      { fromTariffDay: '2026-04-02', toTariffDay: '2026-04-01' },
      { fromTariffDay: '2026-13-01', toTariffDay: '2026-04-01' },
      { fromTariffDay: '2026-04-01', toTariffDay: 'tomorrow' },
    ]) {
      const result = await provider.fetchObservations(range);
      expect(result).toMatchObject({
        ok: false,
        failure: { code: 'rejected_request', status: 0, attempts: 0 },
      });
      if (!result.ok) expect(result.failure.message).toMatch(/range/);
    }
  });
});
