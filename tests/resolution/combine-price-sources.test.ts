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
  options: { onConflict?: 'EXCLUDE' | 'PREFER_RANK'; asOf?: string } = {},
) {
  const { onConflict = 'EXCLUDE', asOf } = options;
  const ranking = ['first', 'second', 'third'];
  const result = combinePriceSources(snapshots, {
    ranking,
    onConflict,
    ...(asOf === undefined ? {} : { asOf }),
  });
  if (!result.ok) throw new Error(result.detail);
  return {
    prices: result.prices.map((p) => [p.sourceId, p.status, p.value]),
    conflicts: result.conflicts.map((c) => c.statements.map((s) => s.sourceId)),
  };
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

  test('an expired provisional price is still preferred to a forecast', () => {
    const snapshots = [
      snapshot('first', forecast('55')),
      snapshot(
        'second',
        { ...hour, status: 'PROVISIONAL', value: '58' },
        { expiresAt: '2026-03-01T13:00:00Z' },
      ),
    ];
    expect(combine(snapshots, { asOf: '2026-03-01T14:00:00Z' }).prices).toEqual([
      ['second', 'PROVISIONAL', '58'],
    ]);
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
