import { describe, expect, test } from 'vite-plus/test';
import { evccForecast, evccTariffYaml } from '../../scripts/evcc/rates.ts';
import type { ResolvedScheduleDocument } from '../../src/index.ts';
import { dailySchedule, tempoPlan, tempoSchedule } from '../support/evcc-schedules.ts';

const DAY = '2026-02-10';
const codes = (schedule: ResolvedScheduleDocument) =>
  evccForecast(schedule).unmappedFeatures.map(({ code }) => code);

describe('evccForecast', () => {
  test('serves a Tempo schedule with a price change, and reports its subscriptions', () => {
    const schedule = tempoSchedule(tempoPlan('2026-02-11'), DAY, ['RED', 'BLUE']);
    const result = evccForecast(schedule);

    expect(result.status).toBe('PARTIAL');
    expect(result.data).toEqual({
      usage: 'grid',
      currency: 'EUR',
      rates: [
        { start: '2026-02-10T05:00:00Z', end: '2026-02-10T21:00:00Z', value: 0.6 },
        { start: '2026-02-10T21:00:00Z', end: '2026-02-10T23:00:00Z', value: 0.156 },
        { start: '2026-02-10T23:00:00Z', end: '2026-02-11T05:00:00Z', value: 0.165 },
        { start: '2026-02-11T05:00:00Z', end: '2026-02-11T21:00:00Z', value: 0.159 },
        { start: '2026-02-11T21:00:00Z', end: '2026-02-12T05:00:00Z', value: 0.126 },
      ],
    });
    expect(codes(schedule)).toEqual(['FIXED_SUBSCRIPTION_CHARGE', 'FIXED_SUBSCRIPTION_CHARGE']);
  });

  test('stops at an unknown day, and never serves the prices after it', () => {
    const schedule = tempoSchedule(tempoPlan('2026-08-01'), DAY, ['RED', null, 'BLUE']);
    const { data, unmappedFeatures } = evccForecast(schedule);

    expect(data?.rates.at(-1)?.end).toBe('2026-02-11T05:00:00Z');
    expect(unmappedFeatures[0]).toMatchObject({ category: 'MISSING_DATA', path: '/gaps/0' });
    expect(unmappedFeatures[0]?.detail).toContain('MISSING_CALENDAR_VALUE');
  });

  test('refuses a schedule whose first price is unknown', () => {
    const schedule = tempoSchedule(tempoPlan('2026-08-01'), DAY, [null, 'BLUE']);

    expect(evccForecast(schedule)).toMatchObject({
      status: 'UNSUPPORTED',
      classifiedWarnings: [{ code: 'SCHEDULE_GAP' }],
    });
  });

  test('refuses a schedule that holds an estimated price', () => {
    const whole = dailySchedule(DAY, ['00:00', '12:00', '24:00'], ['0.1', '0.2']);
    const intervals = whole.intervals.map((interval, i) =>
      i === 1 ? { ...interval, priceStatus: 'FORECAST' as const } : interval,
    );

    expect(evccForecast({ ...whole, intervals })).toMatchObject({
      status: 'UNSUPPORTED',
      classifiedWarnings: [{ code: 'ESTIMATED_PRICE', path: '/intervals/1/priceStatus' }],
    });
  });

  test('stops at a span that the schedule neither prices nor explains', () => {
    const whole = dailySchedule(DAY, ['00:00', '06:00', '12:00', '24:00'], ['0.1', '0.2', '0.3']);
    const schedule = { ...whole, intervals: whole.intervals.filter((_, i) => i !== 1) };

    expect(evccForecast(schedule).data?.rates).toHaveLength(1);
  });

  test('keeps zero and negative prices, and the direction of the energy', () => {
    const schedule = dailySchedule(DAY, ['00:00', '12:00', '24:00'], ['-0.05', '0'], {
      dimension: 'FEED_IN_ENERGY',
    });
    const { status, data } = evccForecast(schedule);

    expect(status).toBe('LOSSLESS');
    expect(data?.usage).toBe('feedin');
    expect(data?.rates.map(({ value }) => value)).toEqual([-0.05, 0]);
  });

  test('reports the digits evcc rounds away, once per price', () => {
    const schedule = dailySchedule(
      DAY,
      ['00:00', '06:00', '12:00', '24:00'],
      ['0.1234565', '0.123456', '0.1234565'],
    );
    const { unmappedFeatures } = evccForecast(schedule);

    expect(unmappedFeatures).toHaveLength(1);
    expect(unmappedFeatures[0]).toMatchObject({
      code: 'PRICE_PRECISION',
      detail: 'evcc holds 0.1234565 as 0.123457 (delta 0.0000005).',
    });
  });

  test.each([
    // Below the midpoint as a decimal, on it as a float64.
    ['0.100001499999999999', '0.100002', '0.000000500000000001'],
    ['-0.100001499999999999', '-0.100002', '-0.000000500000000001'],
    ['9007199254740993', '9007199254740992', '-1'],
  ])('reports what evcc holds for %s, not its decimal rounding', (price, held, delta) => {
    const { status, unmappedFeatures } = evccForecast(
      dailySchedule(DAY, ['00:00', '24:00'], [price]),
    );

    expect(status).toBe('PARTIAL');
    expect(unmappedFeatures.map(({ detail }) => detail)).toEqual([
      `evcc holds ${price} as ${held} (delta ${delta}).`,
    ]);
  });

  test('reports two prices that become one number, though their rates are joined', () => {
    const schedule = dailySchedule(
      DAY,
      ['00:00', '12:00', '24:00'],
      ['9007199254740992', '9007199254740993'],
    );
    const { data, unmappedFeatures } = evccForecast(schedule);

    expect(data?.rates).toHaveLength(1);
    expect(unmappedFeatures).toMatchObject([
      { code: 'PRICE_PRECISION', path: '/intervals/1/pricePerKwh' },
    ]);
  });

  test('refuses a price that changes off a quarter of an hour', () => {
    const schedule = dailySchedule(DAY, ['00:00', '06:50', '24:00'], ['0.1', '0.2']);

    expect(evccForecast(schedule)).toMatchObject({
      status: 'UNSUPPORTED',
      classifiedWarnings: [{ code: 'RATE_OFF_SLOT' }],
    });
  });

  test.each(['', 'free', 'Infinity'])('refuses the price "%s"', (price) => {
    expect(evccForecast(dailySchedule(DAY, ['00:00', '24:00'], [price])).status).toBe(
      'UNSUPPORTED',
    );
  });

  test('reports everything of the bill that is not a price per kWh', () => {
    const { start, end } = dailySchedule(DAY, ['00:00', '24:00'], ['0.1']).period;
    const charge = {
      versionId: 'v',
      groupId: 'g',
      price: '1',
      period: 'MONTH',
      start,
      end,
    } as const;
    const schedule = dailySchedule(DAY, ['00:00', '24:00'], ['0.1'], {
      priceBasis: 'TAX_EXCLUDED',
      priceScope: ['SUPPLY'],
      powerCharges: [{ ...charge, elementId: 'p', dimension: 'CAPACITY', powerUnit: 'KVA' }],
      subscriptions: [{ ...charge, elementId: 's' }],
    });

    expect(codes(schedule)).toEqual([
      'TAXES',
      'PRICE_SCOPE',
      'FIXED_SUBSCRIPTION_CHARGE',
      'POWER_BASED_CHARGE',
    ]);
  });
});

test('the evcc configuration adds nothing to the prices', () => {
  const yaml = evccTariffYaml({ usage: 'feedin', currency: 'EUR' }, 'http://127.0.0.1:1/');

  expect(yaml).toContain('  feedin:\n    type: custom\n');
  expect(yaml).not.toMatch(/^\s*(charges|chargesZones|tax|formula):/m);
});
