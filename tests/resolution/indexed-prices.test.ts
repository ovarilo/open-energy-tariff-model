import { describe, expect, test } from 'vite-plus/test';
import {
  type EnergyDimension,
  type PriceBasis,
  type PriceComponent,
  type PriceFormula,
  type PriceIndexObservation,
  exportOcpiTariff221,
  type PriceIndexSnapshot,
  combinePriceSources,
  type PriceSourceRanking,
  type PriceViewChoice,
  priceIndexSnapshotHash,
  resolvePlan,
  SPEC_VERSION,
  type TariffPlan,
  validatePivotDocument,
  validatePivotSemantics,
  viewPriceObservations,
} from '../../src/index.ts';
import { evccForecast } from '../../scripts/evcc/rates.ts';

/** Synthetic indexes and values throughout: none is a published price. */
type Value = readonly [start: string, end: string, value: string | null, status?: 'PROVISIONAL'];

const snapshot = (
  id: string,
  unit: PriceIndexSnapshot['index']['unit'],
  values: readonly Value[],
  index: { currency?: string; priceBasis?: PriceBasis } = {},
): PriceIndexSnapshot => ({
  specVersion: SPEC_VERSION,
  index: { id, currency: 'EUR', unit, priceBasis: 'TAX_EXCLUDED', ...index },
  source: {
    id: 'synthetic',
    authority: 'AUTHORITATIVE',
    licence: 'CC0-1.0',
    attribution: 'Synthetic',
  },
  retrievedAt: '2026-01-01T00:00:00Z',
  observations: values.map(
    ([start, end, value, status = 'CONFIRMED' as const]): PriceIndexObservation =>
      value === null ? { start, end, status: 'UNKNOWN', value } : { start, end, status, value },
  ),
  findings: [],
});

const plan = (
  components: readonly PriceComponent[],
  { priceBasis = 'TAX_EXCLUDED' }: { priceBasis?: PriceBasis } = {},
): TariffPlan => ({
  specVersion: SPEC_VERSION,
  id: 'synthetic',
  name: 'Synthetic',
  currency: 'EUR',
  timeZone: 'Europe/Paris',
  priceBasis,
  calendarReferences: [],
  versions: [
    {
      id: 'v1',
      effective: { from: '2026-01-01' },
      componentGroups: components.map((component, i) => ({
        id: `g${i}`,
        composition: 'EXCLUSIVE',
        elements: [{ id: `e${i}`, priceComponents: [component] }],
      })),
    },
  ],
  provenance: { format: 'synthetic', sourceId: 'synthetic', licence: 'CC0-1.0' },
});

const formula = (indexId: string, factor = '1', constant = '0'): PriceFormula => ({
  constant,
  terms: [{ indexId, factor }],
});
const energy = (priceFormula: PriceFormula): PriceComponent => ({
  dimension: 'ENERGY',
  priceFormula,
});

const resolve = (
  p: TariffPlan,
  priceIndexSnapshots: readonly PriceIndexSnapshot[],
  [fromTariffDay, toTariffDay] = ['2026-06-01', '2026-06-02'],
  dimension: EnergyDimension = 'ENERGY',
) => {
  const result = resolvePlan({
    plan: p,
    observations: [],
    priceIndexSnapshots,
    period: { fromTariffDay, toTariffDay },
    dimension,
  });
  if (result.data !== undefined) {
    const schedule = result.data;
    expect(validatePivotDocument('resolved-schedule', schedule)).toMatchObject({ ok: true });
    expect(
      validatePivotSemantics(
        { schedule },
        { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] },
      ),
    ).toEqual([]);
  }
  return result;
};

const DAY = ['2026-06-01T00:00:00+02:00', '2026-06-02T00:00:00+02:00'] as const;
const NOON = '2026-06-01T12:00:00+02:00';
const all = (value: string, unit: 'KWH' | 'MWH' = 'MWH') =>
  snapshot('spot', unit, [[...DAY, value]]);

describe('the price of a formula (§4.7.3)', () => {
  test.each([
    ['constant and factor, per MWh', formula('spot', '1.02', '0.01'), '85.40', '0.0971080'],
    ['a negative index', formula('spot', '1', '0.015'), '-20', '-0.005'],
    ['a zero index', formula('spot', '1.02', '0.01'), '0', '0.01000'],
    ['a percentage off', formula('spot', '0.89'), '100', '0.08900'],
    ['under its minimum', { ...formula('spot'), minimum: '0.00' }, '-50', '0.00'],
    ['over its maximum', { ...formula('spot', '2.00', '0.12'), maximum: '0.95' }, '500', '0.95'],
    ['exactly its maximum', { ...formula('spot'), maximum: '0.10' }, '100', '0.100'],
  ])('%s', (_, priceFormula, value, expected) => {
    const { status, data } = resolve(plan([energy(priceFormula)]), [all(value)]);
    expect(status).toBe('LOSSLESS');
    expect(data?.intervals.map((i) => i.pricePerKwh)).toEqual([expected]);
  });

  test('an index per kWh is read as it is', () => {
    const { data } = resolve(plan([energy(formula('spot', '1', '-0.0117'))]), [
      all('0.1500', 'KWH'),
    ]);
    expect(data?.intervals[0]?.pricePerKwh).toBe('0.1383');
  });

  test('adds several indexes, cut at the values of each, beside a fixed price', () => {
    const two = {
      constant: '0',
      terms: [
        { indexId: 'spot', factor: '1' },
        { indexId: 'month', factor: '0.5' },
      ],
    };
    const snapshots = [
      snapshot('spot', 'MWH', [
        [DAY[0], NOON, '10'],
        [NOON, DAY[1], '20'],
      ]),
      snapshot('month', 'KWH', [['2026-06-01T00:00:00+02:00', '2026-07-01T00:00:00+02:00', '0.2']]),
    ];
    const { data } = resolve(
      plan([energy(two), { dimension: 'ENERGY', price: '0.05' }]),
      snapshots,
    );
    expect(data?.intervals.map((i) => [i.startTime, i.endTime, i.pricePerKwh])).toEqual([
      ['00:00', '12:00', '0.160'],
      ['12:00', '24:00', '0.170'],
    ]);
    const [indexed, fixed] = data!.intervals[0]!.contributions;
    expect(indexed?.indexValues).toMatchObject([
      { indexId: 'spot', value: '10' },
      { indexId: 'month', value: '0.2' },
    ]);
    expect(fixed).not.toHaveProperty('indexValues');
  });

  test('a remuneration is the formula with its sign changed', () => {
    const component: PriceComponent = {
      dimension: 'FEED_IN_ENERGY',
      priceFormula: formula('spot', '-1', '0.01188'),
    };
    const { data } = resolve(plan([component]), [all('100')], undefined, 'FEED_IN_ENERGY');
    expect(data?.intervals[0]?.pricePerKwh).toBe('-0.08812');
  });
});

describe('values an index does not have (§7.3)', () => {
  const indexed = plan([energy({ ...formula('spot', '1', '0.01'), maximum: '0.5' })]);

  test.each([
    ['no snapshot', []],
    ['another index', [snapshot('other', 'MWH', [[...DAY, '10']])]],
    ['an unknown value', [snapshot('spot', 'MWH', [[...DAY, null]])]],
    ['a provisional value', [snapshot('spot', 'MWH', [[...DAY, '10', 'PROVISIONAL']])]],
    [
      'an earlier value only',
      [snapshot('spot', 'MWH', [['2026-05-31T00:00:00+02:00', DAY[0], '1']])],
    ],
  ])('%s is one gap over the day', (_, snapshots) => {
    const { status, data } = resolve(indexed, snapshots);
    expect(status).toBe('UNSUPPORTED');
    expect(data?.intervals).toEqual([]);
    expect(data?.gaps.map((g) => g.reason)).toEqual(['MISSING_INDEX_VALUE']);
  });

  test('a missing hour is a gap of that hour', () => {
    const { data } = resolve(indexed, [
      snapshot('spot', 'MWH', [
        [DAY[0], NOON, '10'],
        ['2026-06-01T13:00:00+02:00', DAY[1], '10'],
      ]),
    ]);
    expect(data?.gaps).toMatchObject([
      {
        start: '2026-06-01T12:00:00+02:00[Europe/Paris]',
        end: '2026-06-01T13:00:00+02:00[Europe/Paris]',
      },
    ]);
  });
});

test('a corrected value gives another schedule, and the snapshots of then the first one again', () => {
  const p = plan([energy(formula('spot'))]);
  const first = all('10');
  const corrected = { ...all('12'), retrievedAt: '2026-06-02T08:00:00Z' };
  const price = (snapshots: readonly PriceIndexSnapshot[]) =>
    resolve(p, snapshots).data?.intervals.map((i) => i.pricePerKwh);
  expect(price([corrected, first])).toEqual(['0.012']);
  expect(resolve(p, [first])).toEqual(resolve(p, [first]));
  expect(price([first])).toEqual(['0.010']);
});

describe('values are used at a stated instant (§4.7.3)', () => {
  const p = plan([energy(formula('spot'))]);
  const expiring: PriceIndexSnapshot = { ...all('10'), expiresAt: '2026-06-01T08:00:00Z' };
  const resolvedAt = (pricesUsedAt: string, ...snapshots: readonly PriceIndexSnapshot[]) =>
    resolvePlan({
      plan: p,
      observations: [],
      priceIndexSnapshots: snapshots,
      pricesUsedAt,
      period: { fromTariffDay: '2026-06-01', toTariffDay: '2026-06-02' },
    });

  test('a confirmed price that has expired is not a current price', () => {
    expect(resolvedAt('2026-06-01T08:00:00Z', expiring).data?.gaps).toEqual([]);
    const stale = resolvedAt('2026-06-01T08:00:01Z', expiring).data;
    expect(stale?.intervals).toEqual([]);
    expect(stale?.gaps.map((g) => g.reason)).toEqual(['MISSING_INDEX_VALUE']);
  });

  test('it remains the price of a time already ended', () => {
    const { data } = resolvedAt('2026-06-05T00:00:00+02:00', expiring);
    expect(data?.gaps).toEqual([]);
    expect(data?.pricesUsedAt).toBe('2026-06-04T22:00:00Z');
  });

  test('a snapshot retrieved later is not known yet', () => {
    const later = { ...all('20'), retrievedAt: '2026-06-01T07:00:00Z' };
    const before = resolvedAt('2026-06-01T06:59:59Z', expiring, later);
    expect(before.data?.priceIndexSnapshotIds).toEqual([priceIndexSnapshotHash(expiring)]);
    expect(before).toEqual(resolvedAt('2026-06-01T06:59:59Z', expiring));
  });

  test('ETP-SEM-079: a price that expires is refused without the instant', () => {
    const { data, warnings } = resolve(p, [expiring]);
    expect(data).toBeUndefined();
    expect(warnings[0]).toMatch(/^ETP-SEM-079 UNSTATED_PRICE_USE_INSTANT: /);
  });

  test('an instant that cannot be read is refused', () => {
    expect(resolvedAt('tomorrow', expiring).data).toBeUndefined();
  });
});

describe('the view of the index values (§6.5.5)', () => {
  const AT = '2026-06-01T06:00:00Z';
  const estimate = (
    id: string,
    unit: PriceIndexSnapshot['index']['unit'],
    status: 'CONFIRMED' | 'PROVISIONAL' | 'FORECAST',
    value = '10',
  ): PriceIndexSnapshot => ({
    ...snapshot(id, unit, []),
    observations: [
      { start: DAY[0], end: DAY[1], status, value, publishedAt: '2025-12-31T00:00:00Z' },
    ],
  });
  const viewed = (
    p: TariffPlan,
    priceIndexSnapshots: readonly PriceIndexSnapshot[],
    priceIndexView: PriceViewChoice,
  ) =>
    resolvePlan({
      plan: p,
      observations: [],
      priceIndexSnapshots,
      pricesUsedAt: AT,
      priceIndexView,
      period: { fromTariffDay: '2026-06-01', toTariffDay: '2026-06-02' },
    });
  const PLANNING = { name: 'PLANNING' } as const;

  test.each([
    ['CONFIRMED', 'PROVISIONAL', 'PROVISIONAL'],
    ['FORECAST', 'PROVISIONAL', 'FORECAST'],
    ['CONFIRMED', 'CONFIRMED', undefined],
  ] as const)('a price read from %s and %s values is %s', (a, b, expected) => {
    const both = { constant: '0', terms: [...formula('a').terms, ...formula('b').terms] };
    const snapshots = [estimate('a', 'MWH', a), estimate('b', 'MWH', b)];
    const { data } = viewed(plan([energy(both)]), snapshots, PLANNING);
    expect(data?.intervals.map((i) => i.priceStatus)).toEqual([expected]);
    expect(validatePivotDocument('resolved-schedule', data)).toMatchObject({ ok: true });
  });

  const fixedEnergy = plan([
    { dimension: 'SUBSCRIPTION', period: 'MONTH', priceFormula: formula('fee') },
    { dimension: 'ENERGY', price: '0.2' },
  ]);

  test('ETP-SEM-062: a forecast subscription with fixed energy is for planning only', () => {
    const fee = [estimate('fee', 'MONTH', 'FORECAST')];
    const { status, data } = viewed(fixedEnergy, fee, PLANNING);
    expect(status).toBe('LOSSLESS');
    expect(data?.intervals.map((i) => i.priceStatus)).toEqual([undefined]);
    expect(data?.subscriptions).toMatchObject([{ price: '10', priceStatus: 'FORECAST' }]);
    const refusal = {
      status: 'UNSUPPORTED',
      classifiedWarnings: [{ code: 'ESTIMATED_PRICE', path: '/subscriptions/0/priceStatus' }],
    };
    expect(evccForecast(data!)).toMatchObject(refusal);
    const exported = exportOcpiTariff221(data!, {
      countryCode: 'FR',
      partyId: 'EXA',
      tariffId: 'synthetic',
      lastUpdated: AT,
      vatRatePercent: '20',
    });
    expect(exported.status).toBe('UNSUPPORTED');
    expect(exported.data).toBeUndefined();

    const confirmed = viewed(fixedEnergy, fee, { name: 'CONFIRMED_ONLY' });
    expect(confirmed.data?.subscriptions).toMatchObject([{ price: null }]);
  });

  test('charges of one price and two statuses are not merged', () => {
    const [start, end] = DAY;
    const publishedAt = '2025-12-31T00:00:00Z';
    const fee: PriceIndexSnapshot = {
      ...snapshot('fee', 'MONTH', []),
      observations: [
        { start, end: NOON, status: 'CONFIRMED', value: '10' },
        { start: NOON, end, status: 'FORECAST', value: '10', publishedAt },
      ],
    };
    const { data } = viewed(fixedEnergy, [fee], PLANNING);
    expect(data?.subscriptions.map((s) => s.priceStatus)).toEqual([undefined, 'FORECAST']);
  });

  test('a schedule replays from the view, the instant and the snapshots it names', () => {
    const p = plan([energy(formula('spot'))]);
    const snapshots = [estimate('spot', 'MWH', 'FORECAST')];
    const view = { name: 'PLANNING', maxForecastAgeSeconds: 3600 } as const;
    const { data } = viewed(p, snapshots, view);
    expect(data).toMatchObject({ intervals: [], priceIndexView: view, pricesUsedAt: AT });
    expect(viewed(p, snapshots, data!.priceIndexView!).data).toEqual(data);
  });

  test('the schedule names the members of the view only', () => {
    const view = { name: 'CONFIRMED_ONLY', at: AT } as PriceViewChoice;
    expect(viewed(plan([energy(formula('spot'))]), [], view).data?.priceIndexView).toEqual({
      name: 'CONFIRMED_ONLY',
    });
  });

  test.each([
    [{ name: 'PLANNING', maxForecastAgeSeconds: -1 }],
    [{ name: 'CONFIRMED-ONLY' } as unknown as PriceViewChoice],
    [{} as PriceViewChoice],
    [null as unknown as PriceViewChoice],
  ] as const)('refuses the view %j', (view) => {
    expect(viewed(fixedEnergy, [], view).data).toBeUndefined();
  });
});

describe('several sources of an index (§6.5.6)', () => {
  const p = plan([energy(formula('spot'))]);
  const from = (id: string, value: string, retrievedAt = '2026-01-01T00:00:00Z') => ({
    ...all(value),
    source: { ...all(value).source, id },
    retrievedAt,
  });
  const ranked = (
    snapshots: readonly PriceIndexSnapshot[],
    priceIndexSources: PriceSourceRanking,
    pricesUsedAt?: string,
  ) =>
    resolvePlan({
      plan: p,
      observations: [],
      priceIndexSnapshots: snapshots,
      priceIndexSources,
      ...(pricesUsedAt === undefined ? {} : { pricesUsedAt }),
      period: { fromTariffDay: '2026-06-01', toTariffDay: '2026-06-02' },
    });
  const both = { ranking: ['a', 'b'], onConflict: 'EXCLUDE' } as const;

  test('a conflict is clipped to the period, and one outside it is not reported', () => {
    const long = (id: string, value: string, start: string, end: string) => ({
      ...from(id, value),
      observations: snapshot('spot', 'MWH', [[start, end, value]]).observations,
    });
    const [before, after] = ['2026-05-30T00:00:00Z', '2026-06-05T00:00:00Z'];
    const { data } = ranked([long('a', '1', before, after), long('b', '2', before, after)], both);
    expect(data?.priceIndexConflicts).toMatchObject([
      { indexId: 'spot', start: '2026-05-31T22:00:00Z', end: '2026-06-01T22:00:00Z' },
    ]);
    const past = [before, '2026-05-31T22:00:00Z'] as const;
    const outside = ranked([long('a', '1', ...past), long('b', '2', ...past)], both).data;
    expect(outside).not.toHaveProperty('priceIndexConflicts');
    expect(outside?.priceIndexSources).toEqual(both);
  });

  test('a source that answers after the instant neither conflicts nor is listed', () => {
    const late = from('b', '2', '2026-06-01T09:00:00Z');
    const { data } = ranked([from('a', '1'), late], both, '2026-06-01T08:00:00Z');
    expect(data?.priceIndexSnapshotIds).toHaveLength(1);
    expect(data).not.toHaveProperty('priceIndexConflicts');
  });

  test.each([
    { ranking: ['a', 'b'] },
    { ranking: ['a', 'b'], onConflict: 'PREFER-RANK' },
    { ranking: ['a', 'a', 'b'], onConflict: 'EXCLUDE' },
    { ranking: [], onConflict: 'EXCLUDE' },
    { ranking: 'ab', onConflict: 'EXCLUDE' },
  ])('refuses %j, here and in the functions that combine', (untyped) => {
    const sources = untyped as unknown as PriceSourceRanking;
    const snapshots = [from('a', '1')];
    expect(ranked(snapshots, sources).data).toBeUndefined();
    expect(() => combinePriceSources(snapshots, sources)).toThrow(RangeError);
    const view = { name: 'PLANNING', at: '2026-06-01T08:00:00Z' } as const;
    expect(() => viewPriceObservations(snapshots, view, sources)).toThrow(RangeError);
  });

  test.each([
    { byIndex: { spot: { ranking: ['a', 'b'] } } },
    { byIndex: { spot: { ranking: [], onConflict: 'EXCLUDE' } } },
    { byIndex: { spot: { ...both, byIndex: {} } } },
    { byIndex: [] },
    { byIndex: null },
    { byIndex: { Spot: both } },
  ])('refuses %j: an index never falls back to the default unseen', (untyped) => {
    const sources = { ...both, ...untyped } as unknown as PriceSourceRanking;
    expect(ranked([from('a', '1')], sources).data).toBeUndefined();
    // A function that reads one index takes its ranking alone.
    expect(() => combinePriceSources([from('a', '1')], sources)).toThrow(RangeError);
  });

  test('a ranking by index is recorded in one order, and applies to that index alone', () => {
    const own = { ranking: ['b', 'a'], onConflict: 'PREFER_RANK' } as const;
    const two = plan([
      energy({ constant: '0', terms: [...formula('spot').terms, ...formula('fee').terms] }),
    ]);
    const all2 = (id: string) => ({
      ...snapshot('fee', 'MWH', [[...DAY, '5']]),
      source: from(id, '5').source,
    });
    const schedules = [
      { spot: own, fee: both },
      { fee: both, spot: own },
    ].map(
      (byIndex) =>
        resolvePlan({
          plan: two,
          observations: [],
          priceIndexSnapshots: [from('a', '1'), from('b', '2'), all2('a')],
          priceIndexSources: { ...both, byIndex },
          period: { fromTariffDay: '2026-06-01', toTariffDay: '2026-06-02' },
        }).data,
    );
    expect(schedules[0]?.priceIndexConflicts).toMatchObject([
      { indexId: 'spot', retainedSourceId: 'b', settledBy: 'RANK' },
    ]);
    expect(JSON.stringify(schedules[1])).toBe(JSON.stringify(schedules[0]));
    // Resolved again with what it records.
    const again = resolvePlan({
      plan: two,
      observations: [],
      priceIndexSnapshots: [all2('a'), from('b', '2'), from('a', '1')],
      priceIndexSources: schedules[0]!.priceIndexSources!,
      period: { fromTariffDay: '2026-06-01', toTariffDay: '2026-06-02' },
    });
    expect(again.data).toEqual(schedules[0]);
  });

  const OPTIONS = {
    countryCode: 'FR',
    partyId: 'EXA',
    tariffId: 'synthetic',
    lastUpdated: '2026-06-01T00:00:00Z',
    vatRatePercent: '20',
  };

  test('conflicts of several indexes come by index then start, whatever arrived first', () => {
    const fee = (id: string, value: string) => ({
      ...snapshot('fee', 'MWH', [[DAY[0], NOON, value]]),
      source: from(id, value).source,
    });
    const rest = (id: string) => ({
      ...snapshot('fee', 'MWH', [[NOON, DAY[1], '3']]),
      source: from(id, '3').source,
      retrievedAt: '2026-01-02T00:00:00Z',
    });
    const both = plan([
      energy({ constant: '0', terms: [...formula('spot').terms, ...formula('fee').terms] }),
    ]);
    const given = [from('a', '1'), from('b', '2'), fee('a', '5'), fee('b', '6'), rest('a')];
    const schedules = [given, given.toReversed(), [2, 0, 4, 3, 1].map((i) => given[i]!)].map(
      (snapshots) =>
        resolvePlan({
          plan: both,
          observations: [],
          priceIndexSnapshots: snapshots,
          priceIndexSources: { ranking: ['a', 'b'], onConflict: 'PREFER_RANK' },
          period: { fromTariffDay: '2026-06-01', toTariffDay: '2026-06-02' },
        }).data,
    );
    expect(schedules[0]?.priceIndexConflicts?.map((c) => c.indexId)).toEqual(['fee', 'spot']);
    expect(schedules[0]?.intervals).toHaveLength(2);
    expect(JSON.stringify(schedules[1])).toBe(JSON.stringify(schedules[0]));
    expect(JSON.stringify(schedules[2])).toBe(JSON.stringify(schedules[0]));
  });

  test('ETP-SEM-065: a price that only the ranking selects needs the consent of who exports', () => {
    const resolved = ranked([from('a', '1'), from('b', '2')], {
      ...both,
      onConflict: 'PREFER_RANK',
    }).data!;
    // As another caller reads it: from a document, without the request.
    const schedule = JSON.parse(JSON.stringify(resolved)) as typeof resolved;
    const disputed = { code: 'DISPUTED_PRICE', path: '/priceIndexConflicts/0' };
    const refusal = { status: 'UNSUPPORTED', classifiedWarnings: [disputed] };
    expect(exportOcpiTariff221(schedule, OPTIONS)).toMatchObject(refusal);
    expect(evccForecast(schedule)).toMatchObject(refusal);
    const accepted = { acceptDisputedPrices: true };
    for (const { status, unmappedFeatures } of [
      exportOcpiTariff221(schedule, { ...OPTIONS, ...accepted }),
      evccForecast(schedule, accepted),
    ]) {
      expect(status).toBe('PARTIAL');
      expect(unmappedFeatures).toContainEqual(expect.objectContaining(disputed));
    }
    const {
      settledBy: _,
      retainedSourceId: __,
      ...unexplained
    } = schedule.priceIndexConflicts![0]!;
    const tampered = { ...schedule, priceIndexConflicts: [unexplained] };
    expect(exportOcpiTariff221(tampered, OPTIONS)).toMatchObject(refusal);
  });

  test('a dispute over an authority and its mirror is exported with a finding', () => {
    const mirror = from('b', '2');
    const { data } = ranked(
      [from('a', '1'), { ...mirror, source: { ...mirror.source, authority: 'MIRROR' } }],
      both,
    );
    expect(data?.priceIndexConflicts).toMatchObject([{ settledBy: 'AUTHORITY' }]);
    for (const { status, unmappedFeatures } of [
      exportOcpiTariff221(data!, OPTIONS),
      evccForecast(data!),
    ]) {
      expect(status).toBe('PARTIAL');
      expect(unmappedFeatures).toContainEqual(expect.objectContaining({ code: 'DISPUTED_PRICE' }));
    }
  });

  test('a disputed subscription counts, and a conflict no price rests on does not', () => {
    const fees = plan([
      { dimension: 'SUBSCRIPTION', period: 'MONTH', priceFormula: formula('fee') },
      { dimension: 'ENERGY', price: '0.2' },
    ]);
    const fee = (id: string, value: string) => ({
      ...snapshot('fee', 'MONTH', [[...DAY, value]]),
      source: from(id, value).source,
    });
    const resolved = (onConflict: 'EXCLUDE' | 'PREFER_RANK') =>
      resolvePlan({
        plan: fees,
        observations: [],
        priceIndexSnapshots: [fee('a', '10'), fee('b', '11')],
        priceIndexSources: { ranking: ['a', 'b'], onConflict },
        period: { fromTariffDay: '2026-06-01', toTariffDay: '2026-06-02' },
      }).data!;
    expect(exportOcpiTariff221(resolved('PREFER_RANK'), OPTIONS).status).toBe('UNSUPPORTED');
    const unsettled = exportOcpiTariff221(resolved('EXCLUDE'), OPTIONS);
    expect(unsettled.data).toBeDefined();
    expect(unsettled.unmappedFeatures.map((f) => f.code)).not.toContain('DISPUTED_PRICE');
  });

  test('ETP-SEM-078: a conflict names listed snapshots only', () => {
    const schedule = ranked([from('a', '1'), from('b', '2')], both).data!;
    const findings = validatePivotSemantics(
      { schedule: { ...schedule, priceIndexSnapshotIds: [] } },
      { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] },
    );
    expect(findings.map((f) => f.code)).toContain('ETP-SEM-078');
    expect(validatePivotDocument('resolved-schedule', schedule)).toMatchObject({ ok: true });
  });
});

describe('a schedule names every snapshot it was resolved from (§7.5)', () => {
  /** Resolves again with the snapshots that the schedule names, and no other. */
  const replayed = (p: TariffPlan, archive: readonly PriceIndexSnapshot[]) => {
    const first = resolve(p, archive);
    const named = archive.filter((s) =>
      first.data?.priceIndexSnapshotIds?.includes(priceIndexSnapshotHash(s)),
    );
    return { first, named, again: resolve(p, named) };
  };
  const withdrawn = (s: PriceIndexSnapshot): PriceIndexSnapshot => ({
    ...s,
    retrievedAt: '2026-06-01T09:00:00Z',
    observations: [{ start: NOON, end: DAY[1], status: 'UNKNOWN', value: null }],
  });

  test('a withdrawn price stays a gap', () => {
    const archive = [all('10'), withdrawn(all('10')), snapshot('other', 'MWH', [[...DAY, '1']])];
    const { first, named, again } = replayed(plan([energy(formula('spot'))]), archive);
    expect(first.data?.intervals.map((i) => i.endTime)).toEqual(['12:00']);
    expect(first.data?.gaps.map((g) => g.reason)).toEqual(['MISSING_INDEX_VALUE']);
    expect(named).toEqual(archive.slice(0, 2));
    expect(again).toEqual(first);
  });

  test('a withdrawn subscription stays unknown', () => {
    const fee = snapshot('fee', 'MONTH', [[...DAY, '10']]);
    const p = plan([
      { dimension: 'ENERGY', price: '0.2' },
      { dimension: 'SUBSCRIPTION', period: 'MONTH', priceFormula: formula('fee') },
    ]);
    const { first, again } = replayed(p, [fee, withdrawn(fee)]);
    expect(first.data?.subscriptions.map((s) => s.price)).toEqual(['10', null]);
    expect(again).toEqual(first);
  });

  test('none is named without an index, and an empty list says that none was given', () => {
    const fixed = resolve(plan([{ dimension: 'ENERGY', price: '0.2' }]), [all('1')]);
    expect(fixed.data).not.toHaveProperty('priceIndexSnapshotIds');
    expect(resolve(plan([energy(formula('spot'))]), []).data?.priceIndexSnapshotIds).toEqual([]);
  });
});

describe('days of a clock change (§7.1)', () => {
  const quarters = (from: string, to: string): Value[] => {
    const end = Temporal.Instant.from(to);
    const values: Value[] = [];
    for (let t = Temporal.Instant.from(from), i = 0; Temporal.Instant.compare(t, end) < 0; i++) {
      const next = t.add({ minutes: 15 });
      values.push([t.toString(), next.toString(), String(i)]);
      t = next;
    }
    return values;
  };

  test.each([
    ['autumn', '2026-10-25', '2026-10-26', '2026-10-24T22:00:00Z', '2026-10-25T23:00:00Z', 100],
    ['spring', '2026-03-29', '2026-03-30', '2026-03-28T23:00:00Z', '2026-03-29T22:00:00Z', 92],
  ])('%s prices every quarter of an hour', (_, day, next, from, to, count) => {
    const { status, data } = resolve(
      plan([energy(formula('spot'))]),
      [snapshot('spot', 'MWH', quarters(from, to))],
      [day, next],
    );
    expect(status).toBe('LOSSLESS');
    expect(data?.intervals).toHaveLength(count);
  });

  test('the quarter before the clock goes back ends at the time it would have read', () => {
    const { data } = resolve(
      plan([energy(formula('spot'))]),
      [snapshot('spot', 'MWH', quarters('2026-10-24T22:00:00Z', '2026-10-25T23:00:00Z'))],
      ['2026-10-25', '2026-10-26'],
    );
    expect(data?.intervals[11]).toMatchObject({
      startTime: '02:45',
      endTime: '03:00',
      start: '2026-10-25T02:45:00+02:00[Europe/Paris]',
      end: '2026-10-25T02:00:00+01:00[Europe/Paris]',
    });
  });
});

describe('an indexed subscription (§7.5)', () => {
  const indexed = plan([
    { dimension: 'ENERGY', price: '0.2' },
    { dimension: 'SUBSCRIPTION', period: 'MONTH', priceFormula: formula('fee', '1', '1') },
  ]);
  const august = '2026-08-01T00:00:00+02:00';
  const values: Value[] = [
    ['2026-02-01T00:00:00+01:00', august, '12.50'],
    [august, '2027-02-01T00:00:00+01:00', '13'],
  ];

  test('one charge per value, which energy does not see', () => {
    const { status, data } = resolve(
      indexed,
      [snapshot('fee', 'MONTH', values)],
      ['2026-07-31', '2026-08-02'],
    );
    expect(status).toBe('LOSSLESS');
    expect(data?.subscriptions).toMatchObject([
      { price: '13.50', end: '2026-08-01T00:00:00+02:00[Europe/Paris]' },
      { price: '14', start: '2026-08-01T00:00:00+02:00[Europe/Paris]' },
    ]);
  });

  test('a span without a value has an unknown price and is reported', () => {
    const { status, data, unmappedFeatures } = resolve(
      indexed,
      [snapshot('fee', 'MONTH', values.slice(0, 1))],
      ['2026-07-31', '2026-08-02'],
    );
    expect(status).toBe('PARTIAL');
    expect(data?.subscriptions.map((s) => s.price)).toEqual(['13.50', null]);
    expect(unmappedFeatures).toMatchObject([
      { code: 'UNKNOWN_SUBSCRIPTION_PRICE', path: '/subscriptions/1' },
    ]);
  });
});

describe('refusals', () => {
  test.each([
    ['another currency', all('1'), { currency: 'GBP' }],
    ['another tax basis', all('1'), { priceBasis: 'TAX_INCLUDED' as const }],
    ['a unit that is not of energy', snapshot('spot', 'MONTH', [[...DAY, '1']]), {}],
  ])('ETP-SEM-077: %s', (_, { index, ...rest }, change) => {
    const { data, warnings } = resolve(plan([energy(formula('spot'))]), [
      { ...rest, index: { ...index, ...change } },
    ]);
    expect(data).toBeUndefined();
    expect(warnings[0]).toMatch(/^ETP-SEM-077 INDEX_MISMATCH/);
  });

  test.each([
    [
      'two sources',
      { source: { ...all('1').source, id: 'mirror' } },
      /^ETP-SEM-063 .*several sources.*: mirror, s/,
    ],
    ['two definitions', { index: { ...all('1').index, market: 'X' } }, /^ETP-SEM-060/],
    ['two values retrieved at once', { observations: all('2').observations }, /^ETP-SEM-061/],
  ])('snapshots of %s', (_, change, expected) => {
    const { data, warnings } = resolve(plan([energy(formula('spot'))]), [
      all('1'),
      { ...all('1'), ...change },
    ]);
    expect(data).toBeUndefined();
    expect(warnings[0]).toMatch(expected);
  });

  const [start, end] = DAY;
  test.each<[string, string, readonly PriceIndexObservation[]]>([
    [
      'ETP-SEM-071',
      'a forecast over a confirmed price',
      [
        { start, end, status: 'CONFIRMED', value: '1' },
        { start: NOON, end, status: 'FORECAST', value: '2', publishedAt: start },
      ],
    ],
    [
      'ETP-SEM-071',
      'observations out of order',
      [
        { start: NOON, end, status: 'CONFIRMED', value: '1' },
        { start, end: NOON, status: 'CONFIRMED', value: '1' },
      ],
    ],
    [
      'ETP-SEM-070',
      'an observation that does not last',
      [{ start, end: start, status: 'CONFIRMED', value: '1' }],
    ],
  ])('%s: a snapshot with %s, before any price is selected', (rule, _, observations) => {
    const { data, warnings } = resolve(plan([energy(formula('spot'))]), [
      { ...all('1'), observations },
    ]);
    expect(data).toBeUndefined();
    expect(warnings[0]).toMatch(new RegExp(`^${rule} `));
  });

  test.each([
    ['ends inside a minute', DAY[0], '2026-06-01T12:00:30+02:00'],
    ['ends a nanosecond late', DAY[0], '2026-06-01T12:00:00.000000001+02:00'],
    ['starts a nanosecond late', '2026-06-01T00:00:00.000000001+02:00', DAY[1]],
  ])('a value that %s', (_, start, end) => {
    const { data, warnings } = resolve(plan([energy(formula('spot'))]), [
      snapshot('spot', 'MWH', [[start, end, '1']]),
    ]);
    expect(data).toBeUndefined();
    expect(warnings[0]).toMatch(/whole minutes/);
  });

  test('ETP-SEM-061: two snapshots of one instant that expire differently', () => {
    const p = plan([energy(formula('spot'))]);
    const expiring = (expiresAt?: string): PriceIndexSnapshot => ({
      ...all('1'),
      ...(expiresAt === undefined ? {} : { expiresAt }),
    });
    const at = '2026-06-01T09:00:00Z';
    const resolved = (...priceIndexSnapshots: readonly PriceIndexSnapshot[]) =>
      resolvePlan({
        plan: p,
        observations: [],
        priceIndexSnapshots,
        pricesUsedAt: at,
        period: { fromTariffDay: '2026-06-01', toTariffDay: '2026-06-02' },
      });
    for (const other of ['2026-06-01T10:00:00Z', undefined]) {
      const { data, warnings } = resolved(expiring('2026-06-01T08:00:00Z'), expiring(other));
      expect(data).toBeUndefined();
      expect(warnings[0]).toMatch(/^ETP-SEM-061 /);
    }
    const same = resolved(expiring('2026-06-01T10:00:00Z'), expiring('2026-06-01T12:00:00+02:00'));
    expect(same.data?.gaps).toEqual([]);
  });

  test('ETP-SEM-077: a yearly index for a monthly subscription', () => {
    const { warnings } = resolve(
      plan([
        { dimension: 'SUBSCRIPTION', period: 'MONTH', priceFormula: formula('fee') },
        { dimension: 'ENERGY', price: '0.2' },
      ]),
      [snapshot('fee', 'YEAR', [[...DAY, '120']])],
    );
    expect(warnings[0]).toMatch(/^ETP-SEM-077/);
  });

  test.each([
    ['ETP-SEM-075', { constant: '0', terms: [...formula('a').terms, ...formula('a').terms] }],
    ['ETP-SEM-076', { ...formula('a'), minimum: '0.2', maximum: '0.1' }],
    ['Price 1e3', formula('a', '1e3')],
  ])('%s refuses the plan, in the resolver too', (code, priceFormula) => {
    const { data, warnings } = resolve(plan([energy(priceFormula)]), []);
    expect(data).toBeUndefined();
    expect(warnings[0]).toMatch(new RegExp(`^${code}`));
  });
});
