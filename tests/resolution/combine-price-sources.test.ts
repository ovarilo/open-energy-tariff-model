import { describe, expect, test } from 'vite-plus/test';
import {
  type PriceIndexObservation,
  type PriceIndexSnapshot,
  type PriceSourceAuthority,
  combinePriceSources,
} from '../../src/index.ts';

const hour = { start: '2026-03-01T23:00:00Z', end: '2026-03-02T00:00:00Z' };
const confirmed = (value: string): PriceIndexObservation => ({
  ...hour,
  status: 'CONFIRMED',
  value,
});
const forecast = (value: string): PriceIndexObservation => ({
  ...hour,
  status: 'FORECAST',
  value,
  publishedAt: '2026-03-01T06:00:00Z',
});
const unknown: PriceIndexObservation = { ...hour, status: 'UNKNOWN', value: null };

function snapshot(
  sourceId: string,
  observation: PriceIndexObservation,
  rest: { authority?: PriceSourceAuthority; retrievedAt?: string; expiresAt?: string } = {},
): PriceIndexSnapshot {
  const { authority = 'AUTHORITATIVE', retrievedAt = '2026-03-01T12:00:00Z', expiresAt } = rest;
  return {
    specVersion: '0.1',
    index: { id: 'SYNTHETIC', currency: 'EUR', unit: 'MWH', priceBasis: 'TAX_EXCLUDED' },
    source: { id: sourceId, authority, licence: 'CC0-1.0', attribution: 'Synthetic data' },
    retrievedAt,
    ...(expiresAt === undefined ? {} : { expiresAt }),
    observations: [observation],
    findings: [],
  };
}

function combine(
  snapshots: readonly PriceIndexSnapshot[],
  options: {
    onConflict?: 'EXCLUDE' | 'PREFER_RANK';
    asOf?: string;
    maxForecastAgeSeconds?: number;
  } = {},
) {
  const { onConflict = 'EXCLUDE', ...rest } = options;
  const ranking = ['first', 'second', 'third'];
  const result = combinePriceSources(snapshots, {
    ranking,
    onConflict,
    ...rest,
  });
  if (!result.ok) throw new Error(result.detail);
  return {
    prices: result.prices.map((p) => [p.sourceId, p.status, p.value]),
    conflicts: result.conflicts.map((c) => c.statements.map((s) => s.sourceId)),
  };
}

/** The source retained in each conflict, and why. */
function settlements(
  snapshots: readonly PriceIndexSnapshot[],
  options: { onConflict?: 'EXCLUDE' | 'PREFER_RANK'; asOf: string },
) {
  const result = combinePriceSources(snapshots, {
    ranking: ['first', 'second', 'third'],
    onConflict: 'EXCLUDE',
    ...options,
  });
  if (!result.ok) throw new Error(result.detail);
  return result.conflicts.map((c) => [c.retainedSourceId, c.settledBy]);
}

// The other rules are checked by the price-selection conformance cases.
describe('combinePriceSources', () => {
  test('a withdrawal by the authority holds against a mirror ranked before it', () => {
    const snapshots = [
      snapshot('first', confirmed('60'), { authority: 'MIRROR' }),
      snapshot('second', confirmed('60')),
      snapshot('second', unknown, { retrievedAt: '2026-03-01T14:00:00Z' }),
    ];
    expect(combine(snapshots).prices).toEqual([['second', 'UNKNOWN', null]]);
    expect(combine(snapshots, { asOf: '2026-03-01T13:00:00Z' }).prices).toEqual([
      ['first', 'CONFIRMED', '60'],
    ]);
  });

  test('a withdrawal by a mirror only holds against the sources after it', () => {
    const snapshots = [
      snapshot('first', confirmed('60')),
      snapshot('second', confirmed('60'), { authority: 'MIRROR' }),
      snapshot('second', unknown, { authority: 'MIRROR', retrievedAt: '2026-03-01T14:00:00Z' }),
      snapshot('third', confirmed('70')),
    ];
    expect(combine(snapshots)).toEqual({ prices: [['first', 'CONFIRMED', '60']], conflicts: [] });
  });

  test('an authority ranked first still conflicts with another authority behind a mirror', () => {
    const snapshots = [
      snapshot('first', confirmed('60')),
      snapshot('second', confirmed('61'), { authority: 'MIRROR' }),
      snapshot('third', confirmed('62')),
    ];
    expect(combine(snapshots)).toEqual({
      prices: [],
      conflicts: [['first', 'second', 'third']],
    });
  });

  test('equal prices written differently do not conflict', () => {
    const snapshots = [snapshot('first', confirmed('60')), snapshot('second', confirmed('60.00'))];
    expect(combine(snapshots).conflicts).toEqual([]);
  });

  test('a forecast of an expired snapshot gives way to one that is not', () => {
    const snapshots = [
      snapshot('first', forecast('50'), { expiresAt: '2026-03-01T13:00:00Z' }),
      snapshot('second', forecast('55')),
    ];
    const at = (asOf: string) => combine(snapshots, { asOf }).prices;
    expect(at('2026-03-01T13:00:00Z')).toEqual([['first', 'FORECAST', '50']]);
    expect(at('2026-03-01T13:00:01Z')).toEqual([['second', 'FORECAST', '55']]);
  });

  test('a stale cache gives way to a fresh source until the hour has ended', () => {
    const snapshots = [
      snapshot('first', confirmed('60'), { expiresAt: '2026-03-01T13:00:00Z' }),
      snapshot('second', confirmed('60.0'), { authority: 'MIRROR' }),
    ];
    const at = (asOf: string) => combine(snapshots, { asOf }).prices;
    expect(at('2026-03-01T14:00:00Z')).toEqual([['second', 'CONFIRMED', '60.0']]);
    expect(at('2026-03-02T00:00:00Z')).toEqual([['first', 'CONFIRMED', '60']]);
  });

  test('an expired provisional price gives way to a forecast that is not', () => {
    const snapshots = [
      snapshot('first', forecast('55')),
      snapshot(
        'second',
        { ...hour, status: 'PROVISIONAL', value: '58' },
        { expiresAt: '2026-03-01T13:00:00Z' },
      ),
    ];
    expect(combine(snapshots, { asOf: '2026-03-01T14:00:00Z' }).prices).toEqual([
      ['first', 'FORECAST', '55'],
    ]);
    expect(combine(snapshots, { asOf: '2026-03-01T13:00:00Z' }).prices).toEqual([
      ['second', 'PROVISIONAL', '58'],
    ]);
  });

  test('a stale price vetoes no current one, but current ones still conflict', () => {
    const stale = snapshot('first', confirmed('60'), { expiresAt: '2026-03-01T13:00:00Z' });
    const asOf = '2026-03-01T14:00:00Z';
    const second = snapshot('second', confirmed('61'));
    expect(settlements([stale, second], { asOf })).toEqual([['second', 'FRESHNESS']]);
    const third = snapshot('third', confirmed('62'));
    expect(settlements([stale, second, third], { asOf })).toEqual([[undefined, undefined]]);
    expect(settlements([stale, second, third], { asOf, onConflict: 'PREFER_RANK' })).toEqual([
      ['second', 'RANK'],
    ]);
  });

  test('stale prices that differ are no conflict, and a forecast is used instead', () => {
    const expiresAt = '2026-03-01T13:00:00Z';
    const snapshots = [
      snapshot('first', confirmed('60'), { expiresAt }),
      snapshot('second', confirmed('61'), { expiresAt }),
    ];
    const asOf = '2026-03-01T14:00:00Z';
    expect(combine(snapshots, { asOf })).toEqual({
      prices: [['first', 'CONFIRMED', '60']],
      conflicts: [],
    });
    expect(combine([...snapshots, snapshot('third', forecast('50'))], { asOf }).prices).toEqual([
      ['third', 'FORECAST', '50'],
    ]);
  });

  test('a conflict leaves no price, whatever the estimates', () => {
    const snapshots = [
      snapshot('first', confirmed('60')),
      snapshot('second', confirmed('61')),
      snapshot('third', forecast('50')),
    ];
    expect(combine(snapshots)).toEqual({ prices: [], conflicts: [['first', 'second']] });
  });

  test('a confirmation taken back is not brought back by a source ranked after it', () => {
    const provisional: PriceIndexObservation = { ...hour, status: 'PROVISIONAL', value: '58' };
    const reopened = snapshot('first', provisional, { retrievedAt: '2026-03-01T14:00:00Z' });
    const second = snapshot('second', confirmed('60'));
    expect(combine([reopened, second]).prices).toEqual([['second', 'CONFIRMED', '60']]);
    expect(combine([snapshot('first', confirmed('60')), reopened, second]).prices).toEqual([
      ['first', 'PROVISIONAL', '58'],
    ]);
  });

  test('a price past the instant of use is not merged with its stale part', () => {
    const long = { start: hour.start, end: '2026-03-02T02:00:00Z' };
    const first: PriceIndexSnapshot = {
      ...snapshot('first', confirmed('60'), { expiresAt: '2026-03-01T13:00:00Z' }),
      observations: [{ ...long, status: 'CONFIRMED', value: '60' }],
    };
    const result = combinePriceSources([first, snapshot('second', confirmed('60'))], {
      ranking: ['first', 'second'],
      onConflict: 'EXCLUDE',
      asOf: '2026-03-02T01:00:00Z',
    });
    expect(result.ok && result.prices.map((p) => [p.start, p.end])).toEqual([
      [hour.start, hour.end],
      [hour.end, long.end],
    ]);
  });

  test('refuses an age limit without an instant', () => {
    expect(() => combine([], { maxForecastAgeSeconds: 60 })).toThrow(RangeError);
    expect(() => combine([], { maxForecastAgeSeconds: -1, asOf: hour.start })).toThrow(RangeError);
  });

  test('gives no price without a snapshot, and refuses a source ranked twice', () => {
    expect(combine([])).toEqual({ prices: [], conflicts: [] });
    expect(() => combinePriceSources([], { ranking: ['a', 'a'], onConflict: 'EXCLUDE' })).toThrow(
      RangeError,
    );
  });

  test('refuses two prices that one source states at the same instant', () => {
    const twice = [snapshot('first', confirmed('60')), snapshot('first', confirmed('61'))];
    expect(
      combinePriceSources(twice, { ranking: ['first'], onConflict: 'PREFER_RANK' }),
    ).toMatchObject({ ok: false, rule: 'ETP-SEM-061' });
  });
});
