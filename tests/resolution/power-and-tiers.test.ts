import { describe, expect, test } from 'vite-plus/test';
import { misplacedTiers, tierOf } from '../../src/domain/consumption-tiers.ts';
import {
  type Composition,
  type ConsumptionTiers,
  type Contract,
  type PriceComponent,
  resolvePlan,
  SPEC_VERSION,
  type TariffConditions,
  type TariffPlan,
  type TariffPlanVersion,
} from '../../src/index.ts';

const capacity = (price: string | null): PriceComponent => ({
  dimension: 'CAPACITY',
  price,
  powerUnit: 'KVA',
  period: 'MONTH',
});
const demand = (price: string | null): PriceComponent => ({
  dimension: 'DEMAND',
  price,
  powerUnit: 'KW',
  period: 'YEAR',
});
const flat: PriceComponent = { dimension: 'ENERGY', price: '0.2' };

type Element = readonly [id: string, component: PriceComponent, conditions?: TariffConditions];

const group = (id: string, composition: Composition, ...elements: Element[]) => ({
  id,
  composition,
  elements: elements.map(([elementId, component, conditions]) => ({
    id: elementId,
    ...(conditions === undefined ? {} : { conditions }),
    priceComponents: [component],
  })),
});

const plan = (versions: TariffPlanVersion[]): TariffPlan => ({
  specVersion: SPEC_VERSION,
  id: 'synthetic',
  name: 'Synthetic',
  currency: 'EUR',
  timeZone: 'Europe/Paris',
  priceBasis: 'TAX_EXCLUDED',
  calendarReferences: [],
  versions,
  provenance: { format: 'synthetic', sourceId: 'synthetic', licence: 'CC0-1.0' },
});

const one = (...componentGroups: TariffPlanVersion['componentGroups'][number][]) =>
  plan([{ id: 'v1', effective: { from: '2026-01-01' }, componentGroups }]);

const contract = (declaredAnnualConsumptionKwh: string): Contract => ({
  specVersion: SPEC_VERSION,
  tariffPlanId: 'synthetic',
  parameters: { declaredAnnualConsumptionKwh },
});

const resolve = (p: TariffPlan, c?: Contract) =>
  resolvePlan({
    plan: p,
    observations: [],
    period: { fromTariffDay: '2026-03-01', toTariffDay: '2026-03-03' },
    ...(c === undefined ? {} : { contract: c }),
  });

const tiered = (tiers: ConsumptionTiers) =>
  one(group('energy', 'EXCLUSIVE', ['tiered', { dimension: 'ENERGY', consumptionTiers: tiers }]));

describe('prices of power (§7.5)', () => {
  const energy = group('energy', 'EXCLUSIVE', ['flat', flat]);

  test('each version lists its own over its own dates', () => {
    const version = (id: string, from: string, price: string, to?: string) => ({
      id,
      effective: { from, ...(to === undefined ? {} : { to }) },
      componentGroups: [energy, group('power', 'EXCLUSIVE', ['subscribed', capacity(price)])],
    });
    const result = resolve(
      plan([version('v1', '2026-01-01', '1', '2026-03-02'), version('v2', '2026-03-02', '2')]),
    );
    expect(result.status).toBe('LOSSLESS');
    const midnight = (date: string) => `${date}T00:00:00+01:00[Europe/Paris]`;
    expect(result.data?.powerCharges).toMatchObject([
      { versionId: 'v1', price: '1', start: midnight('2026-03-01'), end: midnight('2026-03-02') },
      { versionId: 'v2', price: '2', start: midnight('2026-03-02'), end: midnight('2026-03-03') },
    ]);
  });

  test('a FIRST_MATCH group gives its first capacity', () => {
    const result = resolve(
      one(energy, group('power', 'FIRST_MATCH', ['a', capacity('1')], ['b', capacity('2')])),
    );
    expect(result.data?.powerCharges?.map((c) => c.elementId)).toEqual(['a']);
  });

  test('a demand that only counts in some hours is listed over the whole span', () => {
    const evening = { timeWindows: [{ start: '17:00', end: '20:00' }] };
    const result = resolve(
      one(energy, group('power', 'SUM', ['all', demand('3')], ['evening', demand(null), evening])),
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.data?.powerCharges).toMatchObject([
      { elementId: 'all', ...result.data?.period },
      { elementId: 'evening', ...result.data?.period },
    ]);
    expect(result.unmappedFeatures).toMatchObject([
      { code: 'UNKNOWN_POWER_PRICE', category: 'MISSING_DATA', path: '/powerCharges/1' },
    ]);
  });

  test.each<[string, TariffConditions, Contract | undefined]>([
    ['its own window', { timeWindows: [{ start: '02:30', end: '05:00' }] }, undefined],
    [
      'the off-peak windows of the contract',
      { contractTimeBand: 'OFF_PEAK' },
      {
        ...contract('0'),
        parameters: { offPeakWindows: [{ start: '02:30', end: '05:00' }] },
      },
    ],
  ])('%s, read by a demand only, never cuts the energy price', (_, conditions, c) => {
    // 02:30 does not exist on 2026-03-29 in Paris.
    const on = (p: TariffPlan) =>
      resolvePlan({
        plan: p,
        observations: [],
        period: { fromTariffDay: '2026-03-29', toTariffDay: '2026-03-30' },
        ...(c === undefined ? {} : { contract: c }),
      });
    const apart = on(one(energy, group('power', 'SUM', ['peak', demand('1'), conditions])));
    expect(apart.status).toBe('LOSSLESS');
    expect(apart.data?.intervals).toHaveLength(1);

    const shared = one(energy, {
      id: 'extra',
      composition: 'SUM',
      elements: [{ id: 'both', conditions, priceComponents: [flat, demand('1')] }],
    });
    // Read by an energy price too, it cuts at the clock change.
    expect(on(shared).data?.intervals.length).toBeGreaterThan(1);
  });

  test('a plan without one has no powerCharges member', () => {
    expect(resolve(one(energy)).data).not.toHaveProperty('powerCharges');
  });

  test.each([
    ['ETP-SEM-040', group('power', 'EXCLUSIVE', ['peak', demand('1')])],
    ['ETP-SEM-027', group('power', 'EXCLUSIVE', ['a', capacity('1')], ['b', capacity('1')])],
    ['ETP-SEM-013', group('power', 'SUM', ['a', capacity('1'), { daysOfWeek: ['MONDAY'] }])],
  ])('refuses what %s forbids', (code, power) => {
    const result = resolve(one(energy, power));
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringContaining(code)]);
  });
});

describe('consumption tiers (§4.7.2)', () => {
  const steps = [{ upToKwh: '1000', price: '0.30' }, { price: null }];
  const declared = tiered({ selection: 'DECLARED_ANNUAL', steps });

  test.each([
    ['0', undefined, '0.30'],
    ['1000.0', undefined, '0.30'],
    ['1000.1', 'UNKNOWN_PRICE', undefined],
  ])('a declared consumption of %s kWh selects its step', (kwh, gap, price) => {
    const { data } = resolve(declared, contract(kwh));
    expect(data?.gaps[0]?.reason).toBe(gap);
    expect(data?.intervals[0]?.pricePerKwh).toBe(price);
  });

  test.each<[string, ConsumptionTiers, string]>([
    [
      'declared tiers without a contract',
      { selection: 'DECLARED_ANNUAL', steps },
      'MISSING_CONTRACT_PARAMETER',
    ],
    [
      'metered tiers',
      { selection: 'PROGRESSIVE', period: 'MONTH', steps },
      'PRICE_DEPENDS_ON_CONSUMPTION',
    ],
    ['tiers the source does not explain', { steps }, 'PRICE_DEPENDS_ON_CONSUMPTION'],
  ])('%s are a gap', (_, tiers, reason) => {
    const { status, data } = resolve(tiered(tiers));
    expect(status).toBe('UNSUPPORTED');
    expect(data?.intervals).toEqual([]);
    expect(new Set(data?.gaps.map((g) => g.reason))).toEqual(new Set([reason]));
  });

  test('the first price that is not known decides the gap, in document order', () => {
    const unknown = group('tax', 'SUM', ['tax', { dimension: 'ENERGY', price: null }]);
    const [metered] = tiered({ steps }).versions[0]!.componentGroups;
    const reason = (p: TariffPlan) => resolve(p).data?.gaps[0]?.reason;
    expect(reason(one(unknown, metered!))).toBe('UNKNOWN_PRICE');
    expect(reason(one(metered!, unknown))).toBe('PRICE_DEPENDS_ON_CONSUMPTION');
  });

  test.each<[string, ConsumptionTiers['steps'], string]>([
    [
      'bounds that do not increase',
      [{ upToKwh: '10', price: '1' }, { upToKwh: '10.0', price: '1' }, { price: '1' }],
      'ETP-SEM-041',
    ],
    ['a malformed price', [{ upToKwh: '10', price: '1,5' }, { price: '1' }], 'Price 1,5'],
    ['a malformed bound', [{ upToKwh: '1e3', price: '1' }, { price: '1' }], 'Tier bound 1e3'],
  ])('refuses %s', (_, bad, message) => {
    const result = resolve(tiered({ steps: bad }));
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringContaining(message)]);
  });

  test.each(['-1', '4 200'])('refuses a declared consumption of %s', (kwh) => {
    const result = resolve(declared, contract(kwh));
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringContaining('declared annual consumption')]);
  });

  test('a step includes its upper bound, and only the last one has none', () => {
    const tiers = { steps: [{ upToKwh: '10', price: 'a' }, { price: 'b' }] };
    expect(tierOf(tiers, '10.000').price).toBe('a');
    expect(tierOf(tiers, '10.001').price).toBe('b');
    expect(misplacedTiers(tiers)).toEqual([]);
    expect(
      misplacedTiers({ steps: [{ price: 'a' }, { upToKwh: '5', price: 'b' }] }).map((m) => m.step),
    ).toEqual([0, 1]);
  });
});
