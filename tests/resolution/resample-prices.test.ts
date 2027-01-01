// Resampling and alignment of price observations (§6.7): a mean only over what
// is fully covered, exact decimals, nothing filled in.
import { describe, expect, test } from 'vite-plus/test';
import { localDatesPeriod, slotsOf, type PriceSpan } from '../../src/domain/price-coverage.ts';
import type { PriceIndex } from '../../src/domain/price-index.ts';
import { alignPriceSeries } from '../../src/resolution/align-prices.ts';
import { resamplePrices, type PriceSeries } from '../../src/resolution/resample-prices.ts';

const at = (time: string) => `2026-06-01T${time}:00Z`;
const obs = (
  start: string,
  end: string,
  value: string | null,
  status: PriceSpan['status'] = value === null ? 'UNKNOWN' : 'CONFIRMED',
): PriceSpan => ({ start: at(start), end: at(end), value, status });
const index: PriceIndex = {
  id: 'DE-LU-DA',
  currency: 'EUR',
  unit: 'MWH',
  priceBasis: 'TAX_EXCLUDED',
};
const series = (...observations: PriceSpan[]): PriceSeries => ({ index, observations });
const hour = { start: at('00:00'), end: at('01:00') };
const quarters = (...values: (string | null)[]) =>
  values.map((value, i) =>
    obs(`00:${i === 0 ? '00' : i * 15}`, i === 3 ? '01:00' : `00:${(i + 1) * 15}`, value),
  );
const refs = (...observations: number[]) =>
  observations.map((observation) => ({ series: 0, observation }));
const findingCodes = (result: ReturnType<typeof resamplePrices>) =>
  (result.classifiedWarnings ?? []).map(({ code, path }) => [code, path]);

describe('resamplePrices', () => {
  test('four complete quarter-hours give their exact mean, reported as a loss', () => {
    const result = resamplePrices({
      series: [series(...quarters('10.00', '20.00', '30.00', '41.00'))],
      slots: [hour],
    });
    expect(result.status).toBe('PARTIAL');
    expect(result.data).toEqual({
      prices: [
        {
          ...hour,
          value: '25.25',
          status: 'CONFIRMED',
          method: 'TIME_WEIGHTED_MEAN',
          observations: refs(0, 1, 2, 3),
        },
      ],
      gaps: [],
    });
    expect(findingCodes(result)).toEqual([['PRICES_AVERAGED', '/slots/0']]);
  });

  test('one missing quarter leaves the hour without a price', () => {
    const result = resamplePrices({
      series: [series(...quarters('10', '20', '30', '40').toSpliced(2, 1))],
      slots: [hour],
    });
    const missing = [{ start: at('00:30'), end: at('00:45'), reason: 'ABSENT' }];
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toEqual({ prices: [], gaps: [{ ...hour, reason: 'ABSENT', missing }] });
    expect(findingCodes(result)).toEqual([['PRICE_GAP', '/slots/0']]);
  });

  test('an unknown quarter leaves it without a price too, with its own reason', () => {
    const { data } = resamplePrices({
      series: [series(...quarters('10', null, '30', '40'))],
      slots: [hour],
    });
    expect(data!.gaps).toMatchObject([{ reason: 'UNKNOWN', missing: [{ reason: 'UNKNOWN' }] }]);
  });

  test('a gap in one slot keeps the prices of the others', () => {
    const { data } = resamplePrices({
      series: [series(...quarters('10', '20', '30', '40'))],
      slots: slotsOf({ start: at('00:00'), end: at('02:00') }, 60),
    });
    expect(data!.prices).toHaveLength(1);
    expect(data!.gaps).toMatchObject([{ start: at('01:00'), end: at('02:00') }]);
  });

  test('unequal durations weigh by elapsed time', () => {
    const { data } = resamplePrices({
      series: [series(obs('00:00', '00:45', '10'), obs('00:45', '01:00', '50'))],
      slots: [hour],
    });
    expect(data!.prices[0]!.value).toBe('20');
  });

  test('a slot weighs only the part of an observation that lies in it', () => {
    const { data } = resamplePrices({
      series: [series(obs('00:00', '01:00', '10'), obs('01:00', '02:00', '20'))],
      slots: [{ start: at('00:30'), end: at('01:15') }],
      fractionDigits: 4,
    });
    // (30 * 10 + 15 * 20) / 45
    expect(data!.prices[0]).toMatchObject({ value: '13.3333', rounded: true });
  });

  test('negative and zero prices are averaged as prices', () => {
    const mean = (...values: string[]) =>
      resamplePrices({ series: [series(...quarters(...values))], slots: [hour] }).data!.prices[0]!
        .value;
    expect(mean('-10.5', '0', '0', '2.5')).toBe('-2.0');
    expect(mean('-1.0', '1.0', '-1.0', '1.0')).toBe('0.0');
    expect(mean('0', '0', '0', '-1')).toBe('-0.25');
  });

  test('an hourly price is copied into its quarters as written, without loss', () => {
    const result = resamplePrices({
      series: [series(obs('00:00', '01:00', '042.50', 'PROVISIONAL'))],
      slots: slotsOf(hour, 15),
    });
    expect(result.status).toBe('LOSSLESS');
    expect(result.data!.prices).toHaveLength(4);
    for (const price of result.data!.prices)
      expect(price).toMatchObject({ value: '042.50', status: 'PROVISIONAL', method: 'OBSERVED' });
  });

  test('the mean of equal prices loses nothing, however each is written', () => {
    const result = resamplePrices({
      series: [series(...quarters('100', '100.0', '100', '100'))],
      slots: [hour],
    });
    expect(result.status).toBe('LOSSLESS');
    expect(result.data!.prices[0]!.value).toBe('100.0');
  });

  test('a mean takes the weakest status it reads', () => {
    const statusWith = (...statuses: PriceSpan['status'][]) =>
      resamplePrices({
        series: [
          series(...quarters('1', '1', '1', '1').map((q, i) => ({ ...q, status: statuses[i]! }))),
        ],
        slots: [hour],
      }).data!.prices[0]!.status;
    expect(statusWith('CONFIRMED', 'PROVISIONAL', 'CONFIRMED', 'CONFIRMED')).toBe('PROVISIONAL');
    expect(statusWith('FORECAST', 'PROVISIONAL', 'CONFIRMED', 'CONFIRMED')).toBe('FORECAST');
  });

  test('a repeated local hour gives two prices', () => {
    const day = localDatesPeriod({
      from: '2026-10-25',
      to: '2026-10-26',
      timeZone: 'Europe/Paris',
    });
    const observations = slotsOf(day, 15).map((slot, i): PriceSpan => ({
      ...slot,
      value: String(Math.floor(i / 4)),
      status: 'CONFIRMED',
    }));
    const { data, status } = resamplePrices({
      series: [series(...observations)],
      slots: slotsOf(day, 60),
    });
    expect(status).toBe('LOSSLESS');
    expect(data!.prices.map(({ value }) => value)).toEqual(
      Array.from({ length: 25 }, (_, i) => String(i)),
    );
  });

  test('snapshots of successive spans are read together, in any order', () => {
    const [a, b, c, d] = quarters('10', '20', '30', '40');
    const { data } = resamplePrices({ series: [series(c!, d!), series(a!, b!)], slots: [hour] });
    expect(data!.prices[0]).toMatchObject({
      value: '25',
      observations: [
        { series: 1, observation: 0 },
        { series: 1, observation: 1 },
        { series: 0, observation: 0 },
        { series: 0, observation: 1 },
      ],
    });
  });

  test('a mean without a finite decimal form is refused, or rounded as stated', () => {
    const thirds = [
      series(obs('00:00', '00:20', '1'), obs('00:20', '00:40', '1'), obs('00:40', '01:00', '0')),
    ];
    const refused = resamplePrices({ series: thirds, slots: [hour] });
    expect(refused.data).toBeUndefined();
    expect(findingCodes(refused)).toEqual([['ETP-SEM-074', '/slots/0']]);
    const rounded = resamplePrices({
      series: thirds,
      slots: [hour],
      fractionDigits: 2,
    });
    expect(rounded.data!.prices[0]).toMatchObject({ value: '0.67', rounded: true });
  });

  test('a stated rounding leaves an exact mean alone', () => {
    const { data } = resamplePrices({
      series: [series(...quarters('1', '0', '0', '0'))],
      slots: [hour],
      fractionDigits: 1,
    });
    expect(data!.prices[0]!.value).toBe('0.25');
    expect(data!.prices[0]).not.toHaveProperty('rounded');
  });

  test.each([
    ['id', 'FR-DA'],
    ['currency', 'CHF'],
    ['unit', 'KWH'],
    ['priceBasis', 'TAX_INCLUDED'],
    ['zone', { scheme: 'EIC', code: '10Y1001A1001A82H' }],
  ])('refuses series whose %s differs', (member, value) => {
    const [a, b, c, d] = quarters('10', '20', '30', '40');
    const result = resamplePrices({
      series: [series(a!, b!), { index: { ...index, [member]: value }, observations: [c!, d!] }],
      slots: [hour],
    });
    expect(result.data).toBeUndefined();
    expect(findingCodes(result)).toEqual([['ETP-SEM-073', `/series/1/index/${member}`]]);
  });

  test('refuses overlaps inside a series and between two', () => {
    const whole = obs('00:00', '01:00', '10');
    const half = obs('00:30', '01:00', '20');
    expect(findingCodes(resamplePrices({ series: [series(whole, half)], slots: [hour] }))).toEqual([
      ['ETP-SEM-071', '/series/0/observations/1'],
    ]);
    expect(
      findingCodes(resamplePrices({ series: [series(half), series(whole)], slots: [hour] })),
    ).toEqual([['ETP-SEM-071', '/series/0/observations/0']]);
  });

  test('refuses a value that is not one of its status, and bad slots', () => {
    const at0 = '/series/0/observations/0/value';
    for (const bad of [
      obs('00:00', '01:00', null, 'CONFIRMED'),
      obs('00:00', '01:00', '5', 'UNKNOWN'),
      obs('00:00', '01:00', '1e3'),
    ]) {
      expect(findingCodes(resamplePrices({ series: [series(bad)], slots: [hour] }))).toEqual([
        ['PRICE_INVALID', at0],
      ]);
    }
    const good = [series(obs('00:00', '01:00', '5'))];
    expect(findingCodes(resamplePrices({ series: good, slots: [hour, hour] }))).toEqual([
      ['SLOT_INVALID', '/slots/1'],
    ]);
    expect(findingCodes(resamplePrices({ series: good, slots: [] }))).toEqual([
      ['SLOT_INVALID', '/slots'],
    ]);
  });
});

describe('the number of fractional digits', () => {
  test.each([-1, 1.5, Number.NaN, 19])(
    '%s is refused whatever the slots need',
    (fractionDigits) => {
      for (const observations of [[obs('00:00', '01:00', '5')], []]) {
        expect(() =>
          resamplePrices({ series: [series(...observations)], slots: [hour], fractionDigits }),
        ).toThrow(RangeError);
      }
    },
  );
});

describe('alignPriceSeries', () => {
  test('refuses a value that contradicts its status', () => {
    for (const bad of [
      obs('00:00', '01:00', '0', 'UNKNOWN'),
      obs('00:00', '01:00', null, 'CONFIRMED'),
    ]) {
      expect(() => alignPriceSeries(hour, [[bad]])).toThrow('INVALID_VALUE');
    }
  });

  test('an hourly price meets a quarter-hour component without a mean', () => {
    const hourly = [obs('00:00', '01:00', '80')];
    const component = quarters('1', '2', null, '4').slice(0, 3);
    const spans = alignPriceSeries(hour, [hourly, component]);
    expect(
      spans.map(({ start, prices }) => [
        start.slice(11, 16),
        ...prices.map((p) => ('gap' in p ? p.gap : p.price.value)),
      ]),
    ).toEqual([
      ['00:00', '80', '1'],
      ['00:15', '80', '2'],
      ['00:30', '80', 'UNKNOWN'],
      ['00:45', '80', 'ABSENT'],
    ]);
    expect(spans.at(-1)!.end).toBe(hour.end);
  });

  test('fills the period, whatever lies outside it', () => {
    const wide = [obs('00:00', '02:00', '1'), obs('03:00', '04:00', '2')];
    expect(alignPriceSeries({ start: at('01:00'), end: at('03:30') }, [wide])).toMatchObject([
      { start: at('01:00'), end: at('02:00'), prices: [{ observation: 0 }] },
      { start: at('02:00'), end: at('03:00'), prices: [{ gap: 'ABSENT' }] },
      { start: at('03:00'), end: at('03:30'), prices: [{ observation: 1 }] },
    ]);
  });

  test('refuses an empty period and a faulty series', () => {
    expect(() => alignPriceSeries({ start: at('01:00'), end: at('01:00') }, [])).toThrow('empty');
    const twice = obs('00:00', '01:00', '1');
    expect(() => alignPriceSeries(hour, [[twice, twice]])).toThrow('ETP-SEM-071');
  });
});
