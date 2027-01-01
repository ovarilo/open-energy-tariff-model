import { describe, expect, test } from 'vite-plus/test';
import {
  type PriceIndexSnapshot,
  type PriceViewOptions,
  type SelectedPrice,
  priceView,
  SPEC_VERSION,
  viewPriceObservations,
} from '../../src/index.ts';

const price = (rest: Partial<SelectedPrice>): SelectedPrice => ({
  start: '2026-03-01T23:00:00Z',
  end: '2026-03-02T00:00:00Z',
  status: 'FORECAST',
  value: '20.00',
  publishedAt: '2026-03-01T08:00:00Z',
  retrievedAt: '2026-03-01T08:00:00Z',
  sourceId: 'synthetic',
  snapshotId: 'synthetic-hash',
  ...rest,
});

const planning = (prices: readonly SelectedPrice[], at: string, maxForecastAgeSeconds?: number) =>
  priceView(prices, {
    name: 'PLANNING',
    at,
    ...(maxForecastAgeSeconds === undefined ? {} : { maxForecastAgeSeconds }),
  });

// The views themselves are checked by the price-selection conformance cases.
describe('priceView', () => {
  test.each([
    ['2026-03-01T09:00:00Z', []],
    ['2026-03-01T09:00:01Z', ['STALE']],
  ])('a forecast is as old as its limit, no older, at %s', (at, reasons) => {
    expect(planning([price({})], at, 3600).excluded.map((e) => e.reason)).toEqual(reasons);
  });

  test.each([
    ['2026-03-01T12:00:00Z', []],
    ['2026-03-01T12:00:01Z', ['STALE', 'STALE', 'STALE']],
  ])('a price, even confirmed, goes stale after its snapshot expires, at %s', (at, reasons) => {
    const expiresAt = '2026-03-01T13:00:00+01:00';
    const prices = (['FORECAST', 'PROVISIONAL', 'CONFIRMED'] as const).map((status) =>
      price({ status, expiresAt }),
    );
    expect(planning(prices, at).excluded.map((e) => e.reason)).toEqual(reasons);
  });

  test('a confirmed price is judged until its interval has ended', () => {
    const expired = price({ status: 'CONFIRMED', expiresAt: '2026-03-01T13:00:00Z' });
    const at = (instant: string) =>
      priceView([expired], { name: 'CONFIRMED_ONLY', at: instant }).prices;
    expect(at('2026-03-01T23:59:59Z')).toEqual([]);
    expect(at('2026-03-02T00:00:00Z')).toEqual([expired]);
  });

  test('the age limit of forecasts does not apply to a provisional price', () => {
    const provisional = price({ status: 'PROVISIONAL' });
    expect(planning([provisional], '2026-03-05T00:00:00Z', 0).prices).toEqual([provisional]);
  });

  test('refuses a price retrieved after the instant of the view, compared as instants', () => {
    const retrieved = price({ retrievedAt: '2026-03-01T10:00:00+01:00' });
    expect(planning([retrieved], '2026-03-01T09:00:00Z').prices).toEqual([retrieved]);
    expect(() => planning([retrieved], '2026-03-01T08:59:59Z')).toThrow(RangeError);
  });

  test('accepts an age limit that goes back further than an instant can', () => {
    const old = price({ publishedAt: '0001-01-01T00:00:00Z' });
    expect(planning([old], '2026-03-01T09:00:00Z', Number.MAX_SAFE_INTEGER).prices).toEqual([old]);
  });

  test.each([-1, 0.5, Number.NaN])('refuses %s as an age limit', (limit) => {
    expect(() => planning([], '2026-03-01T09:00:00Z', limit)).toThrow(RangeError);
  });
});

describe('viewPriceObservations', () => {
  const snapshot = (
    retrievedAt: string,
    value: string,
    status: 'CONFIRMED' | 'PROVISIONAL',
  ): PriceIndexSnapshot => ({
    specVersion: SPEC_VERSION,
    index: { id: 'spot', currency: 'EUR', unit: 'MWH', priceBasis: 'TAX_EXCLUDED' },
    source: {
      id: 'synthetic',
      authority: 'AUTHORITATIVE',
      licence: 'CC0-1.0',
      attribution: 'Synthetic',
    },
    retrievedAt,
    observations: [{ start: '2026-03-02T00:00:00Z', end: '2026-03-02T01:00:00Z', status, value }],
    findings: [],
  });
  const first = snapshot('2026-03-01T12:00:00Z', '10', 'CONFIRMED');
  const later = snapshot('2026-03-01T15:00:00Z', '12', 'PROVISIONAL');

  test.each(['CONFIRMED_ONLY', 'PLANNING'] as const)(
    '%s reads nothing retrieved after its instant',
    (name) => {
      const at = '2026-03-01T14:59:59Z';
      const view = viewPriceObservations([later, first], { name, at });
      expect(view).toEqual(viewPriceObservations([first], { name, at }));
      expect(view).toMatchObject({ ok: true, prices: [{ value: '10' }], excluded: [] });
    },
  );

  test.each([
    { name: 'CONFIRMED-ONLY' },
    { name: 'confirmed_only' },
    { name: null },
    {},
    { name: 'CONFIRMED_ONLY', maxForecastAgeSeconds: 60 },
    { name: 'PLANNING', maxForecastAgeSeconds: '60' },
  ])('neither entry point falls back to a view for %j', (untyped) => {
    const view = { at: '2026-03-01T16:00:00Z', ...untyped } as PriceViewOptions;
    expect(() => viewPriceObservations([first, later], view)).toThrow(RangeError);
    expect(() => viewPriceObservations([], view)).toThrow(RangeError);
    expect(() => priceView([price({})], view)).toThrow(RangeError);
    expect(() => priceView([], view)).toThrow(RangeError);
  });

  test('gives the refusal of the selection', () => {
    const other = snapshot('2026-03-01T12:00:00Z', '11', 'CONFIRMED');
    expect(
      viewPriceObservations([first, other], { name: 'PLANNING', at: '2026-03-01T13:00:00Z' }),
    ).toMatchObject({ ok: false, rule: 'ETP-SEM-061' });
  });
});
