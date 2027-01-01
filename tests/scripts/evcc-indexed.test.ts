// The exit criterion of the index-based prices (#190, #26): a dynamic schedule,
// reproducible from the stored snapshots, that an energy manager can read.
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vite-plus/test';
import { evccForecast } from '../../scripts/evcc/rates.ts';
import {
  priceIndexSnapshotHash,
  SPEC_VERSION,
  validatePivotDocument,
  validatePivotSemantics,
  type PriceIndexSnapshot,
} from '../../src/index.ts';
import {
  CORRECTED_QUARTER,
  indexArchive,
  indexedSchedule,
  MISSING_QUARTER,
} from '../support/evcc-index-archive.ts';

const archive = indexArchive('2026-10-25', '2026-10-24T09:00:00Z');
const { snapshots, forecast, incomplete, corrected } = archive;
const ms = (text: string) => Temporal.Instant.from(text).epochMilliseconds;
const QUARTER = 15 * 60_000;
const START = ms('2026-10-24T22:00:00Z');

const ratesAt = (usedAt: string, known: readonly PriceIndexSnapshot[] = snapshots) => {
  const { data } = evccForecast(indexedSchedule(archive, known, usedAt));
  return JSON.stringify(data?.rates);
};
/** Quarters of an hour served from the start of the period. */
const servedAt = (usedAt: string) => {
  const rates = evccForecast(indexedSchedule(archive, snapshots, usedAt)).data!.rates;
  return (ms(rates.at(-1)!.end) - START) / QUARTER;
};

test('the archive and its schedules are valid documents', () => {
  for (const stored of snapshots) {
    expect(validatePivotDocument('price-index-snapshot', stored)).toMatchObject({ ok: true });
  }
  for (const at of [forecast, incomplete, corrected]) {
    const schedule = indexedSchedule(archive, snapshots, at);
    expect(validatePivotDocument('resolved-schedule', schedule)).toMatchObject({ ok: true });
    expect(
      validatePivotSemantics(
        { schedule },
        { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] },
      ),
    ).toEqual([]);
  }
});

test.each([
  ['2026-03-29', 92],
  ['2026-06-01', 96],
  ['2026-10-25', 100],
])('%s has one price for each of its %i quarters of an hour', (day, count) => {
  const own = indexArchive(day, '2026-01-01T00:00:00Z');
  const { intervals, gaps } = indexedSchedule(own, own.snapshots, own.corrected);

  expect(gaps).toEqual([]);
  expect(intervals.filter(({ date }) => date === day)).toHaveLength(count);
});

describe('what evcc is given as the prices become known', () => {
  test('a forecast is left out: the rates end with the published day', () => {
    expect(servedAt(forecast)).toBe(100);
  });

  test('a schedule of the planning view, which uses the forecast, is refused', () => {
    const planning = indexedSchedule(archive, snapshots, forecast, { name: 'PLANNING' });

    expect(planning.gaps).toEqual([]);
    expect(evccForecast(planning)).toMatchObject({
      status: 'UNSUPPORTED',
      classifiedWarnings: [{ code: 'ESTIMATED_PRICE' }],
    });
  });

  test('a missing quarter ends the rates, though later prices are published', () => {
    expect(servedAt(incomplete)).toBe(100 + MISSING_QUARTER);
  });

  test('a correction replaces one price, and the late quarter completes the day', () => {
    const at = START + CORRECTED_QUARTER * QUARTER;
    const priceAt = (usedAt: string) =>
      indexedSchedule(archive, snapshots, usedAt).intervals.find(({ start }) => ms(start) === at)
        ?.pricePerKwh;

    expect(servedAt(corrected)).toBe(196);
    // 41.5 EUR/MWh, then 250: times 1.02, plus 0.01 per kWh.
    expect(Number(priceAt(incomplete))).toBe(0.05233);
    expect(Number(priceAt(corrected))).toBe(0.265);
  });

  test('every price is the formula of its published value, and the report names the day left out and the taxes', () => {
    const { data, unmappedFeatures } = evccForecast(indexedSchedule(archive, snapshots, forecast));
    const published = snapshots[0]!.observations.filter(({ status }) => status === 'CONFIRMED');

    for (const { start, value } of published) {
      const rate = data!.rates.find((r) => ms(r.start) <= ms(start) && ms(start) < ms(r.end));
      // In millionths of EUR per kWh, which are whole numbers here.
      expect(rate?.value, start).toBe((Number(value) * 10 * 102 + 10_000) / 1e6);
    }
    expect(data!.rates.some(({ value }) => value < 0)).toBe(true);
    expect(unmappedFeatures.map(({ code }) => code)).toEqual(['OTHER', 'TAXES']);
  });
});

describe('replay of a past instant', () => {
  test.each([
    ['forecast', forecast, 1],
    ['incomplete', incomplete, 2],
    ['corrected', corrected, 3],
  ])('%s: the same bytes, whatever was retrieved since', (_, usedAt, count) => {
    const then = ratesAt(usedAt, snapshots.slice(0, count));

    expect(ratesAt(usedAt)).toBe(then);
    expect(ratesAt(usedAt, snapshots.toReversed())).toBe(then);
    // As stored and read again.
    expect(ratesAt(usedAt, JSON.parse(JSON.stringify(snapshots)))).toBe(then);
  });

  test.each([forecast, incomplete, corrected])(
    '%s: the schedule names the snapshots that are enough to make it again',
    (usedAt) => {
      const schedule = indexedSchedule(archive, snapshots, usedAt);
      const named = snapshots.filter((stored) =>
        schedule.priceIndexSnapshotIds?.includes(priceIndexSnapshotHash(stored)),
      );

      expect(named).toHaveLength(schedule.priceIndexSnapshotIds!.length);
      expect(indexedSchedule(archive, named, schedule.pricesUsedAt!)).toEqual(schedule);
    },
  );

  test('the rates are pinned: another version of the code must give the same bytes', () => {
    const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

    expect([forecast, incomplete, corrected].map((at) => sha256(ratesAt(at)))).toEqual([
      '5d1851aa14485a44488d76b8990d830b0f04469f6ac7eacdc339132f96d52c2d',
      '838c51e82e5b8f1959c8a322719b21d51700b3ddb91007145df5022a515f3c60',
      'e34eff48b23ddbbc617e346dd839d63cf4700761c74a1414a304dfa26ab2572d',
    ]);
  });
});
