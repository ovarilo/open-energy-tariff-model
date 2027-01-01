import { describe, expect, test } from 'vite-plus/test';
import { type SelectedPrice, priceView } from '../../src/index.ts';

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

  test.each([-1, 0.5, Number.NaN])('refuses %s as an age limit', (limit) => {
    expect(() => planning([], '2026-03-01T09:00:00Z', limit)).toThrow(RangeError);
  });
});
