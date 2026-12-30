import { describe, expect, test } from 'vite-plus/test';
import {
  exportOcpiTariff221,
  type ResolvedInterval,
  type ResolvedSchedule,
  type SubscriptionSpread,
  type Tariff221,
} from '../../src/index.ts';
import { elementsAt } from '../support/ocpi-tariff-oracle.ts';

/**
 * Costs whole sessions with an exported tariff, second by second and by code
 * that shares nothing with the exporter, to check what the hourly estimate of
 * the subscription bills and for which seconds.
 */

const timeZone = 'Europe/Paris';
type Cost = Record<'ENERGY' | 'TIME' | 'PARKING_TIME', number>;

/** One part of a session: seconds of charging at a power, or of parking. */
interface Part {
  readonly seconds: number;
  readonly kW?: number;
}

/** Cost before VAT of a session, by dimension. */
function costOf(tariff: Tariff221, start: string, parts: readonly Part[]): Cost {
  /** Volume by dimension, price and step: Wh, or seconds. */
  const volumes = new Map<string, number>();
  let at = Temporal.ZonedDateTime.from(start);
  for (const { seconds, kW } of parts) {
    for (let left = seconds; left > 0;) {
      const elements = elementsAt(tariff, at);
      expect(elements).toHaveLength(1);
      // The restrictions change on the minute.
      const step = Math.min(left, 60 - at.second);
      for (const { type, price, step_size } of elements[0]!.price_components) {
        const isCharging = kW !== undefined;
        const volume =
          type === 'ENERGY'
            ? ((kW ?? 0) * 1000 * step) / 3600
            : (type === 'TIME' && isCharging) || (type === 'PARKING_TIME' && !isCharging)
              ? step
              : 0;
        const key = JSON.stringify([type, price, step_size]);
        volumes.set(key, (volumes.get(key) ?? 0) + volume);
      }
      at = at.add({ seconds: Math.ceil(step) });
      left -= step;
    }
  }
  const cost: Cost = { ENERGY: 0, TIME: 0, PARKING_TIME: 0 };
  for (const [key, volume] of volumes) {
    const [type, price, step] = JSON.parse(key) as [keyof Cost, number, number];
    // Billed by whole steps: 1 Wh of energy, 1 second of time.
    const steps = Math.ceil(Number((volume / step).toFixed(6)));
    cost[type] += (steps * step * price) / (type === 'ENERGY' ? 1000 : 3600);
  }
  return cost;
}

interface Subscription {
  readonly period: ResolvedSchedule['subscriptions'][number]['period'];
  readonly price: string;
  /** First date it applies, the start of the schedule by default. */
  readonly from?: string;
}

/** Off-peak from 00:00 to 06:00, with one version per subscription. */
function schedule(from: string, days: number, subscriptions: readonly Subscription[]) {
  const starts = subscriptions.map((s) => s.from ?? from);
  const zoned = (date: Temporal.PlainDate, time: string) =>
    date.toPlainDateTime(time).toZonedDateTime(timeZone).toString();
  const intervals = Array.from({ length: days }, (_, i): ResolvedInterval[] => {
    const date = Temporal.PlainDate.from(from).add({ days: i });
    const versionId = `v${starts.findLastIndex((start) => start <= date.toString())}`;
    const slot = (startTime: string, endTime: string, price: string): ResolvedInterval => ({
      date: date.toString(),
      startTime,
      endTime,
      start: zoned(date, startTime),
      end: endTime === '24:00' ? zoned(date.add({ days: 1 }), '00:00') : zoned(date, endTime),
      pricePerKwh: price,
      versionId,
      contributions: [{ groupId: 'energy', elementId: startTime, price }],
    });
    return [slot('00:00', '06:00', '0.1000'), slot('06:00', '24:00', '0.3000')];
  }).flat();
  const end = Temporal.PlainDate.from(from).add({ days }).toString();
  return {
    tariffId: 'synthetic',
    currency: 'EUR',
    timeZone,
    priceBasis: 'TAX_EXCLUDED',
    period: { start: intervals[0]!.start, end: intervals.at(-1)!.end },
    intervals,
    versionIds: starts.map((_, i) => `v${i}`),
    subscriptions: subscriptions.map(({ period, price }, i) => ({
      versionId: `v${i}`,
      groupId: 'subscription',
      elementId: 'subscription',
      price,
      period,
      effective: { from: starts[i]!, to: starts[i + 1] ?? end },
    })),
  } as unknown as ResolvedSchedule;
}

function tariffOf(source: ResolvedSchedule, subscriptionSpread?: SubscriptionSpread): Tariff221 {
  const result = exportOcpiTariff221(source, {
    countryCode: 'FR',
    partyId: 'OVA',
    tariffId: 'SYNTHETIC',
    lastUpdated: '2026-11-30T00:00:00Z',
    vatRatePercent: '20',
    ...(subscriptionSpread === undefined ? {} : { subscriptionSpread }),
  });
  expect(result.status).toBe('PARTIAL');
  expect(result.unmappedFeatures.map((f) => f.code)).toContain('FIXED_SUBSCRIPTION_CHARGE');
  return result.data!;
}

const HOUR = 3600;
const spread = (basis: SubscriptionSpread['basis'], hoursPerMonth = '40') =>
  ({ basis, hoursPerMonth }) as const;

describe('session cost with the subscription spread over hours', () => {
  // 15 per month becomes 0.375 per hour, then 30 becomes 0.75 on 10 March.
  const source = schedule('2026-03-02', 14, [
    { period: 'MONTH', price: '15.00' },
    { period: 'MONTH', price: '30.00', from: '2026-03-10' },
  ]);
  // 23:00 to 06:30, at 10 kW, then an hour plugged in without charging.
  const night = [{ seconds: 7.5 * HOUR, kW: 10 }, { seconds: HOUR }];

  test('bills charging and parking seconds once, across midnight and an energy price', () => {
    const start = '2026-03-03T23:00:00+01:00[Europe/Paris]';
    // 1 h at 0.30, 6 h at 0.10, half an hour at 0.30.
    const energy = 10 * (1 * 0.3 + 6 * 0.1 + 0.5 * 0.3);
    const connected = costOf(tariffOf(source, spread('CONNECTED_TIME')), start, night);
    expect(connected.ENERGY).toBeCloseTo(energy, 9);
    expect(connected.TIME).toBeCloseTo(7.5 * 0.375, 9);
    expect(connected.PARKING_TIME).toBeCloseTo(1 * 0.375, 9);

    const charging = costOf(tariffOf(source, spread('CHARGING_TIME')), start, night);
    expect(charging).toEqual({ ...connected, PARKING_TIME: 0 });

    const without = costOf(tariffOf(source), start, night);
    expect(without).toEqual({ ...connected, TIME: 0, PARKING_TIME: 0 });
  });

  test('bills each hour at the subscription of its date across a version change', () => {
    const start = '2026-03-09T23:00:00+01:00[Europe/Paris]';
    const cost = costOf(tariffOf(source, spread('CONNECTED_TIME')), start, night);
    expect(cost.TIME).toBeCloseTo(1 * 0.375 + 6.5 * 0.75, 9);
    expect(cost.PARKING_TIME).toBeCloseTo(1 * 0.75, 9);
  });

  test('bills whole seconds', () => {
    const start = '2026-03-03T12:00:00+01:00[Europe/Paris]';
    const cost = costOf(tariffOf(source, spread('CHARGING_TIME')), start, [
      { seconds: 600.4, kW: 10 },
    ]);
    expect(cost.TIME).toBeCloseTo((601 * 0.375) / HOUR, 12);
  });
});

describe('the spread is an annualized estimate, not the amount due', () => {
  /** What 40 hours of charging bill for the subscription, an hour a night from `from`. */
  const recovered = (source: ResolvedSchedule, from: string, nights = 20) => {
    const tariff = tariffOf(source, spread('CHARGING_TIME'));
    const session = [{ seconds: (40 / nights) * HOUR, kW: 7 }];
    return Array.from({ length: nights }, (_, i) =>
      Temporal.PlainDate.from(from)
        .add({ days: i % 14 })
        .toPlainDateTime('12:00')
        .toZonedDateTime(timeZone)
        .toString(),
    ).reduce((sum, start) => sum + costOf(tariff, start, session).TIME, 0);
  };

  test.each([
    ['a February of 28 days', '2027-02-01', 28],
    ['a February of 29 days', '2028-02-01', 29],
  ])('bills a twelfth of 365 days in %s', (_, from, days) => {
    const daily = schedule(from, days, [{ period: 'DAY', price: '1.00' }]);
    const billed = recovered(daily, from);
    // 365 / 12 / 40 = 0.7604 per hour once rounded.
    expect(billed).toBeCloseTo(40 * 0.7604, 9);
    expect(billed - days).toBeGreaterThan(1);
  });

  test('depends on when the hours fall in a month whose price changes', () => {
    const changing = schedule('2026-04-01', 30, [
      { period: 'MONTH', price: '15.00' },
      { period: 'MONTH', price: '30.00', from: '2026-04-16' },
    ]);
    // 22.50 are due by days, whatever the sessions.
    expect(recovered(changing, '2026-04-01')).toBeCloseTo(15, 9);
    expect(recovered(changing, '2026-04-16')).toBeCloseTo(30, 9);
  });
});
