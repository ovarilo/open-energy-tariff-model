import { describe, expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import {
  type Contract,
  type PlanResolutionRequest,
  type PriceIndexSnapshot,
  priceIndexSnapshotHash,
  type ResolvedScheduleDocument,
  resolvePlan,
  type TariffPlan,
} from '../../src/index.ts';
import { conformanceDir, readJson } from '../support/fixtures.ts';

/** Synthetic plans and prices throughout: none is a published price. */
const read = <T>(name: string) => readJson(join(conformanceDir, 'resolution', `${name}.json`)) as T;
const supply = read<TariffPlan>('tariff-plan-dk-dynamic-supply');
const network = read<TariffPlan>('tariff-plan-dk-dynamic-network');
const transmission = read<TariffPlan>('tariff-plan-composed-dk-transmission');
const levies = read<TariffPlan>('tariff-plan-dk-dynamic-levies');
const contract = read<Contract>('contract-dk-dynamic');
const published = read<PriceIndexSnapshot>('price-index-snapshot-dk1-day-ahead');

const TIME_ZONE = 'Europe/Copenhagen';
const QUARTER = { minutes: 15 } as const;
const midnight = (date: string) => Temporal.PlainDate.from(date).toZonedDateTime(TIME_ZONE);

/** The quarters of the dates `[from, to)`: 92 or 100 of them on the dates the clock changes. */
function quarters(from: string, to: string): Temporal.ZonedDateTime[] {
  const found: Temporal.ZonedDateTime[] = [];
  for (
    let at = midnight(from);
    Temporal.ZonedDateTime.compare(at, midnight(to)) < 0;
    at = at.add(QUARTER)
  )
    found.push(at);
  return found;
}

/** A market price in hundredths of DKK per MWh, different in each quarter, sometimes negative. */
const marketPrice = (i: number) => ((i * 7919) % 150_000) - 20_000;
const twoDecimals = (hundredths: number) => {
  const digits = String(Math.abs(hundredths)).padStart(3, '0');
  return `${hundredths < 0 ? '-' : ''}${digits.slice(0, -2)}.${digits.slice(-2)}`;
};
const utc = (at: Temporal.ZonedDateTime) => at.toInstant().toString();

const snapshotOf = (spans: readonly Temporal.ZonedDateTime[]): PriceIndexSnapshot => ({
  ...published,
  observations: spans.map((at, i) => ({
    start: utc(at),
    end: utc(at.add(QUARTER)),
    status: 'CONFIRMED',
    value: twoDecimals(marketPrice(i)),
  })),
});

/** A decimal string in units of 0.00001, as an integer: no decimal library on this side. */
function units(price: string): bigint {
  const [, sign, whole, fraction = ''] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(price)!;
  const digits = fraction.replace(/0+$/, '');
  expect(digits.length).toBeLessThanOrEqual(5);
  const value = BigInt(`${whole}${digits.padEnd(5, '0')}`);
  return sign === '-' ? -value : value;
}

/** What the four parties charge for a quarter of 2026, in units of 0.00001 DKK, read by hand. */
function expectedUnits(at: Temporal.ZonedDateTime, market: number): number {
  const date = at.toPlainDate().toString();
  const winter = date < '2026-04-01' || date >= '2026-10-01';
  const band = at.hour < 6 ? 0 : at.hour >= 17 && at.hour < 21 ? 2 : 1;
  const distribution = (winter ? [9_110, 27_330, 81_990] : [9_110, 13_670, 35_530])[band]!;
  const margin = date < '2026-10-02' ? 4_000 : 5_250;
  const duty = date < '2026-10-03' ? 800 : 950;
  return market + margin + distribution + 12_000 + duty;
}

function resolve(request: Partial<PlanResolutionRequest> = {}): ResolvedScheduleDocument {
  const result = resolvePlan({
    plan: supply,
    contract,
    complementaryPlans: [network, transmission, levies],
    observations: [],
    priceIndexSnapshots: [published],
    period: { fromTariffDay: '2026-10-02', toTariffDay: '2026-10-03' },
    ...request,
  });
  if (result.data === undefined) throw new Error(result.warnings.join('\n'));
  return result.data;
}

const contributionsOf = (schedule: ResolvedScheduleDocument, at: string, tariffId?: string) =>
  schedule.intervals
    .find((i) => i.startTime <= at && at < i.endTime)!
    .contributions.filter((c) => c.tariffId === tariffId);

describe('a Danish-like tariff of four parties with a market price per quarter of an hour', () => {
  test.each([
    ['over the change of season, margin and duty', '2026-09-30', '2026-10-04', 384],
    ['on the date of 23 hours', '2026-03-29', '2026-03-30', 92],
    ['on the date of 25 hours', '2026-10-25', '2026-10-26', 100],
  ])('gives the exact total of each quarter %s', (_case, from, to, count) => {
    const spans = quarters(from, to);
    expect(spans).toHaveLength(count);
    const schedule = resolve({
      priceIndexSnapshots: [snapshotOf(spans)],
      period: { fromTariffDay: from, toTariffDay: to },
    });
    expect(schedule.gaps).toEqual([]);
    expect(schedule.intervals).toHaveLength(count);
    for (const [i, at] of spans.entries()) {
      const interval = schedule.intervals[i]!;
      expect(Temporal.ZonedDateTime.from(interval.start).equals(at)).toBe(true);
      const total = BigInt(expectedUnits(at, marketPrice(i)));
      expect(units(interval.pricePerKwh), interval.start).toBe(total);
      expect(interval.contributions.map((c) => units(c.price)).reduce((a, b) => a + b)).toBe(total);
    }
  });

  test('keeps the prices of the three other parties when the market corrects a price', () => {
    const before = resolve();
    const correction: PriceIndexSnapshot = {
      ...published,
      retrievedAt: '2026-10-02T13:00:00Z',
      observations: [
        {
          start: '2026-10-02T12:00:00+02:00',
          end: '2026-10-02T12:15:00+02:00',
          status: 'CONFIRMED',
          value: '10.00',
        },
      ],
    };
    const after = resolve({ priceIndexSnapshots: [published, correction] });
    const prices = ({ intervals }: ResolvedScheduleDocument) =>
      intervals.map((i) => [i.startTime, i.pricePerKwh]);
    expect(prices(after)).toEqual(
      prices(before).map(([at, price]) => [at, at === '12:00' ? '0.46380' : price]),
    );
    for (const { id } of [network, transmission, levies])
      expect(contributionsOf(after, '12:00', id)).toEqual(contributionsOf(before, '12:00', id));
    // Replayed with the snapshot it lists, the first schedule is the same again.
    expect(before.priceIndexSnapshotIds).toEqual([priceIndexSnapshotHash(published)]);
    expect(resolve()).toEqual(before);
  });

  test('changes one contribution when the network alone publishes a new price list', () => {
    const [list] = network.versions;
    const revised: TariffPlan = {
      ...network,
      versions: [
        { ...list!, effective: { from: '2026-01-01', to: '2026-10-02' } },
        {
          id: 'synthetic-dk-dynamic-network@2026-10-02',
          effective: { from: '2026-10-02' },
          componentGroups: [
            {
              id: 'distribution',
              composition: 'EXCLUSIVE',
              elements: [
                { id: 'flat', priceComponents: [{ dimension: 'ENERGY', price: '0.2000' }] },
              ],
            },
          ],
        },
      ],
    };
    const before = resolve();
    const after = resolve({ complementaryPlans: [revised, transmission, levies] });
    expect(contributionsOf(after, '18:00', network.id)).toEqual([
      {
        groupId: 'distribution',
        elementId: 'flat',
        price: '0.2000',
        tariffId: network.id,
        versionId: 'synthetic-dk-dynamic-network@2026-10-02',
      },
    ]);
    for (const id of [undefined, transmission.id, levies.id])
      expect(contributionsOf(after, '18:00', id)).toEqual(contributionsOf(before, '18:00', id));
  });

  test('lets two parties follow the same market price', () => {
    // Grid losses charged as a share of the market price, next to the supplier's own price.
    const [version] = transmission.versions;
    const losses: TariffPlan = {
      ...transmission,
      versions: [
        {
          ...version!,
          componentGroups: [
            ...version!.componentGroups,
            {
              id: 'losses',
              composition: 'EXCLUSIVE',
              elements: [
                {
                  id: 'losses',
                  priceComponents: [
                    {
                      dimension: 'ENERGY',
                      priceFormula: {
                        constant: '0',
                        terms: [{ indexId: 'day-ahead-dk1', factor: '0.0125' }],
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const schedule = resolve({ complementaryPlans: [network, losses, levies] });
    const [midday] = schedule.intervals.filter((i) => i.startTime === '12:15');
    const loss = midday!.contributions.find((c) => c.groupId === 'losses')!;
    // 0.0125 x -250.40 / 1000, added to 0.20340.
    expect(Number(loss.price)).toBe(-0.00313);
    expect(Number(midday!.pricePerKwh)).toBe(0.20027);
    expect(loss.indexValues).toEqual(midday!.contributions[0]!.indexValues);
  });

  test('gives no price past a change of price inside the repeated hour', () => {
    // A list of hourly prices may change at 03:00, which exists once, but not at 02:00 (§8.7).
    const hourly = (boundary: string): TariffPlan => ({
      ...network,
      versions: [
        {
          ...network.versions[0]!,
          componentGroups: [
            {
              id: 'distribution',
              composition: 'EXCLUSIVE',
              elements: [
                {
                  id: 'before',
                  conditions: { timeWindows: [{ start: '00:00', end: boundary }] },
                  priceComponents: [{ dimension: 'ENERGY', price: '0.10' }],
                },
                {
                  id: 'after',
                  conditions: { timeWindows: [{ start: boundary, end: '24:00' }] },
                  priceComponents: [{ dimension: 'ENERGY', price: '0.20' }],
                },
              ],
            },
          ],
        },
      ],
    });
    const date = { fromTariffDay: '2026-10-25', toTariffDay: '2026-10-26' };
    const priceIndexSnapshots = [snapshotOf(quarters('2026-10-25', '2026-10-26'))];
    const gaps = (boundary: string) =>
      resolve({
        complementaryPlans: [hourly(boundary), transmission, levies],
        priceIndexSnapshots,
        period: date,
      }).gaps.map((g) => [g.reason, g.start]);
    expect(gaps('03:00')).toEqual([]);
    expect(gaps('02:00')).toEqual([
      ['AMBIGUOUS_LOCAL_TIME', '2026-10-25T00:00:00+02:00[Europe/Copenhagen]'],
    ]);
  });
});
