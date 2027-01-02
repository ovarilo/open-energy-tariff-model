// EnergieID energy-cost importer. Upstream references are at
// https://github.com/EnergieID/energy-cost/tree/860a497b3e92f9c34a4673ee05df4734e2feadeb
// (v0.9.1); upstream code is read, never run.
import { describe, expect, test } from 'vite-plus/test';
import {
  ENERGIEID_UPSTREAM_REVISION,
  energieIdReportSource,
  importEnergieIdContract,
  type EnergieIdContractImport,
  importEnergieIdTariff,
  type EnergieIdTariffImportOptions,
} from '../../src/importers/energieid/index.ts';
import {
  resolvePlan,
  toConversionReport,
  validatePivotDocument,
  validatePivotSemantics,
  type ConversionResult,
  type ResolvedScheduleDocument,
  type TariffPlan,
} from '../../src/index.ts';
import { readFixture } from '../support/fixtures.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const options = (
  over: Partial<EnergieIdTariffImportOptions> = {},
): EnergieIdTariffImportOptions => ({
  id: 'energieid-test',
  name: 'EnergieID test tariff',
  timeZone: 'Europe/Brussels',
  sourceId: 'test.json',
  ...over,
});

const scheduledExample = readFixture(
  'sources',
  'energieid',
  'tariff.upstream-scheduled-example.json',
);
/** The same schedule from a naive start, read in the evaluation zone as upstream does. */
const scheduledNaive = (scheduledExample as object[]).map((version) => ({
  ...version,
  start: '2025-01-01T00:00:00',
}));
const fixedExample = readFixture('sources', 'energieid', 'tariff.upstream-fixed-example.json');
const distributor = readFixture('sources', 'energieid', 'tariff.synthetic-distributor.json');

/** The plan of a result, after checking it is schema- and semantically valid. */
function planOf(result: ConversionResult<TariffPlan>): TariffPlan {
  if (result.data === undefined) throw new Error(`no plan: ${result.warnings.join('; ')}`);
  schemaValid('tariff-plan', result.data);
  expect(validatePivotSemantics({ plan: result.data }, consumer)).toEqual([]);
  // Every finding is classified: the report serialises and validates.
  const report = toConversionReport(result, energieIdReportSource({ sourceId: 'test.json' }));
  schemaValid('conversion-report', report);
  return result.data;
}

function resolve(plan: TariffPlan, from: string, to: string): ResolvedScheduleDocument {
  const result = resolvePlan({
    plan,
    observations: [],
    period: { fromTariffDay: from, toTariffDay: to },
  });
  if (result.data === undefined) throw new Error(`not resolved: ${result.warnings.join('; ')}`);
  return result.data;
}

/** The energy price of the interval holding local `time` on `date`. */
function priceAt(schedule: ResolvedScheduleDocument, date: string, time: string): string {
  const interval = schedule.intervals.find(
    (i) => i.date === date && i.startTime <= time && time < i.endTime,
  );
  if (interval === undefined) throw new Error(`no interval at ${date} ${time}`);
  return interval.pricePerKwh;
}

const codes = (result: ConversionResult<unknown>) => [
  ...(result.classifiedWarnings ?? []).map((f) => f.code),
  ...result.unmappedFeatures.map((f) => f.code),
];

const tariff = (versions: object[]): unknown =>
  versions.map((v) => ({ start: '2026-01-01T00:00:00+01:00', ...v }));

describe('importEnergieIdTariff: scheduled (time-of-use) prices', () => {
  const result = importEnergieIdTariff(scheduledExample, options({ timeZone: 'Etc/GMT-1' }));

  test('maps examples/tariffs/scheduled.yml LOSSLESS to one FIRST_MATCH group', () => {
    expect(result.status).toBe('LOSSLESS');
    const plan = planOf(result);
    expect(plan.versions).toHaveLength(1);
    expect(plan.versions[0]!.effective).toEqual({ from: '2025-01-01' });
    const [group] = plan.versions[0]!.componentGroups;
    expect(group!.composition).toBe('FIRST_MATCH');
    expect(group!.elements.map((e) => [e.conditions, e.priceComponents[0]!.price])).toEqual([
      [
        {
          daysOfWeek: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
          timeWindows: [{ start: '06:00', end: '10:00' }],
        },
        '0.3',
      ],
      [
        { daysOfWeek: ['SATURDAY', 'SUNDAY'], timeWindows: [{ start: '07:00', end: '19:00' }] },
        '0.3',
      ],
      [{ timeWindows: [{ start: '10:00', end: '13:00' }] }, '0.15'],
      [{ timeWindows: [{ start: '18:00', end: '22:00' }] }, '0.15'],
      [undefined, '0.1'],
    ]);
  });

  // tests/test_tariff.py::test_tariff_from_yaml_supports_scheduled_formula_dict:
  // 2025-01-06 05:00-11:00 at UTC+01:00, hourly totals 100, 300 ×4, 150 €/MWh.
  test('matches upstream test_tariff_from_yaml_supports_scheduled_formula_dict', () => {
    const schedule = resolve(planOf(result), '2025-01-06', '2025-01-07');
    const hours = ['05:00', '06:00', '07:00', '08:00', '09:00', '10:00'];
    expect(hours.map((h) => priceAt(schedule, '2025-01-06', h))).toEqual([
      '0.1',
      '0.3',
      '0.3',
      '0.3',
      '0.3',
      '0.15',
    ]);
  });

  // tests/formula/test_scheduled.py::test_scheduled_formulas_support_multiple_masks:
  // naive datetimes (UTC), Monday 2026-03-16, rows 6, 10, 13 and 18 are 300,
  // 150, 100 and 150 €/MWh.
  test('matches upstream test_scheduled_formulas_support_multiple_masks', () => {
    const plan = planOf(importEnergieIdTariff(scheduledNaive, options({ timeZone: 'UTC' })));
    const schedule = resolve(plan, '2026-03-16', '2026-03-17');
    expect(
      ['06:00', '10:00', '13:00', '18:00'].map((h) => priceAt(schedule, '2026-03-16', h)),
    ).toEqual(['0.3', '0.15', '0.1', '0.15']);
    // Saturday window 07:00-19:00 of the first entry.
    const weekend = resolve(plan, '2026-03-21', '2026-03-22');
    expect(priceAt(weekend, '2026-03-21', '07:00')).toBe('0.3');
    expect(priceAt(weekend, '2026-03-21', '19:00')).toBe('0.15');
  });

  // tests/formula/test_scheduled.py::test_scheduled_formulas_first_match_wins:
  // Monday 00:00 UTC is 10 €/MWh although the second entry also matches.
  test('matches upstream test_scheduled_formulas_first_match_wins', () => {
    const plan = planOf(
      importEnergieIdTariff(
        tariff([
          {
            start: '2026-01-01T00:00:00',
            consumption: {
              schedule: [
                { when: [{ days: ['monday'] }], formula: { constant_cost: 10.0 } },
                {
                  when: [
                    {
                      days: [
                        'monday',
                        'tuesday',
                        'wednesday',
                        'thursday',
                        'friday',
                        'saturday',
                        'sunday',
                      ],
                    },
                  ],
                  formula: { constant_cost: 99.0 },
                },
                { formula: { constant_cost: 1.0 } },
              ],
            },
          },
        ]),
        options({ timeZone: 'UTC' }),
      ),
    );
    const schedule = resolve(plan, '2026-03-16', '2026-03-17');
    expect(priceAt(schedule, '2026-03-16', '00:00')).toBe('0.01');
  });

  test('a schedule that matches nothing is a NO_APPLICABLE_COMPONENT gap, as upstream NaN', () => {
    const plan = planOf(
      importEnergieIdTariff(
        tariff([
          {
            consumption: {
              schedule: [
                {
                  when: [{ days: ['monday'], start: '08:00', end: '10:00' }],
                  formula: { constant_cost: 10 },
                },
              ],
            },
          },
        ]),
        options(),
      ),
    );
    const schedule = resolve(plan, '2026-03-16', '2026-03-17');
    expect(priceAt(schedule, '2026-03-16', '08:00')).toBe('0.01');
    expect(schedule.gaps.map((g) => g.reason)).toEqual([
      'NO_APPLICABLE_COMPONENT',
      'NO_APPLICABLE_COMPONENT',
    ]);
  });

  test('a when clause with seconds or an empty when list becomes an unknown price', () => {
    for (const when of [[{ start: '06:00:30', end: '10:00:00' }], []]) {
      const result = importEnergieIdTariff(
        tariff([{ consumption: { schedule: [{ when, formula: { constant_cost: 10 } }] } }]),
        options(),
      );
      expect(result.status).toBe('PARTIAL');
      expect(result.unmappedFeatures.map((f) => f.code)).toEqual(['PRICING_RESTRICTION']);
      const element = planOf(result).versions[0]!.componentGroups[0]!.elements[0]!;
      expect(element.priceComponents).toEqual([{ dimension: 'ENERGY', price: null }]);
    }
  });
});

describe('importEnergieIdTariff: versions, cost types and subscriptions', () => {
  test('maps examples/tariffs/fixed.yml: versions, energy and monthly subscription', () => {
    const result = importEnergieIdTariff(fixedExample, options());
    expect(result.status).toBe('LOSSLESS');
    expect(result.unmappedFeatures).toEqual([]);
    const plan = planOf(result);
    expect(plan.versions.map((v) => [v.id, v.effective])).toEqual([
      ['2024-01-01', { from: '2024-01-01', to: '2025-01-01' }],
      ['2025-01-01', { from: '2025-01-01', to: '2026-01-01' }],
      ['2026-01-01', { from: '2026-01-01' }],
    ]);
    expect(plan.versions[1]!.componentGroups).toEqual([
      {
        id: 'consumption.total',
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: 'consumption.total.1',
            priceComponents: [{ dimension: 'ENERGY', price: '0.09' }],
          },
        ],
      },
      {
        id: 'injection.total',
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: 'injection.total.1',
            // A cost of the customer in both models: -15 €/MWh is paid to them.
            priceComponents: [{ dimension: 'FEED_IN_ENERGY', price: '-0.015' }],
          },
        ],
      },
      {
        id: 'fixed.total',
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: 'fixed.total.1',
            priceComponents: [{ dimension: 'SUBSCRIPTION', price: '10', period: 'MONTH' }],
          },
        ],
      },
    ]);
    // The version switch at local midnight of 2025-01-01, Brussels time.
    const schedule = resolve(plan, '2024-12-31', '2025-01-02');
    expect(priceAt(schedule, '2024-12-31', '23:00')).toBe('0.1');
    expect(priceAt(schedule, '2025-01-01', '00:00')).toBe('0.09');
  });

  // tests/integration/test_tarifs.py::test_multiple_named_cost_types: the
  // constant cost types 2.0 and 3.0 €/MWh add up, as upstream's "total".
  test('named cost types are groups that add up', () => {
    const plan = planOf(
      importEnergieIdTariff(
        tariff([
          {
            consumption: {
              chp_certificates: { constant_cost: 2.0 },
              renewable_certificates: { constant_cost: 3.0 },
            },
          },
        ]),
        options(),
      ),
    );
    expect(plan.versions[0]!.componentGroups.map((g) => g.id)).toEqual([
      'consumption.chp_certificates',
      'consumption.renewable_certificates',
    ]);
    expect(priceAt(resolve(plan, '2026-03-08', '2026-03-09'), '2026-03-08', '00:00')).toBe('0.005');
  });

  test('keeps every digit of a float price and scales it exactly to EUR/kWh', () => {
    const result = importEnergieIdTariff(
      tariff([{ consumption: { transmission: { constant_cost: 152.24730000000002 } } }]),
      options(),
    );
    expect(codes(result)).toContain('DECIMAL_FROM_JSON_NUMBER');
    const element = planOf(result).versions[0]!.componentGroups[0]!.elements[0]!;
    expect(element.priceComponents[0]!.price).toBe('0.15224730000000002');
  });

  test('keeps a decimal string price beyond 20 significant digits', () => {
    const result = importEnergieIdTariff(
      tariff([{ consumption: { constant_cost: '123.456789012345678901234567' } }]),
      options(),
    );
    expect(codes(result)).not.toContain('DECIMAL_FROM_JSON_NUMBER');
    const element = planOf(result).versions[0]!.componentGroups[0]!.elements[0]!;
    expect(element.priceComponents[0]!.price).toBe('0.123456789012345678901234567');
  });

  test('states the currency and tax basis it assumes', () => {
    const result = importEnergieIdTariff(fixedExample, options());
    expect(result.classifiedWarnings?.map((f) => [f.code, f.category])).toEqual(
      expect.arrayContaining([
        ['TIME_ZONE_FROM_CALLER', 'ASSUMPTION'],
        ['CURRENCY_FROM_FORMAT', 'ASSUMPTION'],
        ['PRICE_BASIS_FROM_FORMAT', 'ASSUMPTION'],
      ]),
    );
    const plan = planOf(result);
    expect([plan.currency, plan.priceBasis, plan.provenance.licence]).toEqual([
      'EUR',
      'TAX_EXCLUDED',
      'No licence stated by the source; no reuse right is implied',
    ]);
  });

  test.each([
    ['P3M', 'QUARTER'],
    ['P6M', 'HALF_YEAR'],
  ])('a charge per %s is a %s subscription, its proration unstated', (iso, period) => {
    const result = importEnergieIdTariff(
      tariff([{ consumption: { constant_cost: 10 }, fixed: { period: iso, constant_cost: 30 } }]),
      options(),
    );
    expect(result.status).toBe('LOSSLESS');
    expect(
      planOf(result).versions[0]!.componentGroups.flatMap((g) =>
        g.elements.flatMap((e) => e.priceComponents),
      ),
    ).toContainEqual({ dimension: 'SUBSCRIPTION', price: '30', period });
  });

  test('a periodic charge of another length is reported, not approximated', () => {
    const result = importEnergieIdTariff(
      tariff([{ consumption: { constant_cost: 10 }, fixed: { period: 'P2M', constant_cost: 30 } }]),
      options(),
    );
    expect(result.unmappedFeatures.map((f) => [f.code, f.path])).toEqual([
      ['FIXED_SUBSCRIPTION_CHARGE', '/0/fixed/total/period'],
    ]);
    expect(planOf(result).versions[0]!.componentGroups.map((g) => g.id)).toEqual([
      'consumption.total',
    ]);
  });
});

describe('importEnergieIdTariff: features OETM 0.1 cannot carry', () => {
  test('dynamic index prices become unknown prices, never a partial sum', () => {
    const result = importEnergieIdTariff(
      tariff([
        {
          consumption: {
            energy: { constant_cost: 10.0, variable_costs: [{ index: 'spot', scalar: 1.05 }] },
            grid_fees: { constant_cost: 8.0 },
          },
        },
      ]),
      options(),
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures.map((f) => [f.code, f.category, f.path])).toEqual([
      ['OTHER', 'UNSUPPORTED_FEATURE', '/0/consumption/energy/variable_costs'],
    ]);
    const schedule = resolve(planOf(result), '2026-03-08', '2026-03-09');
    expect(schedule.intervals).toEqual([]);
    expect(schedule.gaps.map((g) => g.reason)).toEqual(['UNKNOWN_PRICE']);
  });

  test('tiered, minimum and maximum formulas become unknown prices', () => {
    const result = importEnergieIdTariff(
      tariff([
        {
          consumption: {
            excise: {
              band_period: 'P1Y',
              bands: [
                { up_to: 20, formula: { constant_cost: 13.6 } },
                { formula: { constant_cost: 1 } },
              ],
            },
            floor: { period: 'P1M', minimum: [{ constant_cost: 1 }] },
          },
        },
      ]),
      options(),
    );
    expect(result.unmappedFeatures.map((f) => [f.code, f.path])).toEqual([
      ['CONSUMPTION_TIERS', '/0/consumption/excise'],
      ['OTHER', '/0/consumption/floor'],
    ]);
    const prices = planOf(result).versions[0]!.componentGroups.map(
      (g) => g.elements[0]!.priceComponents[0]!.price,
    );
    expect(prices).toEqual([null, null]);
  });

  test('the synthetic distributor tariff without meter type: PARTIAL with unknown fee', () => {
    const result = importEnergieIdTariff(distributor, options());
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures.map((f) => [f.code, f.category, f.path])).toEqual([
      ['POWER_BASED_CHARGE', 'UNSUPPORTED_FEATURE', '/0/capacity'],
      ['OTHER', 'MISSING_DATA', '/0/consumption/public_service_fee'],
    ]);
    const plan = planOf(result);
    const groups = plan.versions[0]!.componentGroups;
    expect(groups.map((g) => [g.id, g.elements[0]!.priceComponents[0]])).toEqual([
      ['consumption.transmission', { dimension: 'ENERGY', price: '0.020523400000000002' }],
      ['consumption.levies', { dimension: 'ENERGY', price: '0.0015' }],
      ['consumption.public_service_fee', { dimension: 'ENERGY', price: null }],
      ['fixed.data_management', { dimension: 'SUBSCRIPTION', price: '15.5', period: 'YEAR' }],
    ]);
    const schedule = resolve(plan, '2026-03-08', '2026-03-09');
    expect(schedule.gaps.map((g) => g.reason)).toEqual(['UNKNOWN_PRICE']);
  });

  test('the synthetic distributor tariff for a night-only meter prices every kWh', () => {
    const result = importEnergieIdTariff(distributor, options({ meterType: 'night_only' }));
    expect(codes(result)).toContain('METER_TYPE_SELECTED');
    const schedule = resolve(planOf(result), '2026-03-08', '2026-03-09');
    // 20.523400000000002 + 1.5 + 20.75 €/MWh.
    expect(priceAt(schedule, '2026-03-08', '12:00')).toBe('0.042773400000000002');
    // A single-rate meter has no entry of its own and takes "default".
    const single = planOf(
      importEnergieIdTariff(distributor, options({ meterType: 'single_rate' })),
    );
    expect(priceAt(resolve(single, '2026-03-08', '2026-03-09'), '2026-03-08', '12:00')).toBe(
      '0.052273400000000002',
    );
  });

  test('a capacity-based consumption formula is reported, not priced per kWh', () => {
    const result = importEnergieIdTariff(
      tariff([
        {
          consumption: {
            energy: { constant_cost: 10 },
            peak: { capacity_based: true, constant_cost: 2 },
          },
        },
      ]),
      options(),
    );
    expect(result.unmappedFeatures.map((f) => [f.code, f.path])).toEqual([
      ['POWER_BASED_CHARGE', '/0/consumption/peak'],
    ]);
  });

  test('an injection price it cannot state is unknown, and a periodic charge there is reported', () => {
    const result = importEnergieIdTariff(
      tariff([
        {
          consumption: { constant_cost: 10 },
          injection: {
            market: { constant_cost: 5, variable_costs: [{ index: 'spot', scalar: -1 }] },
            fee: { period: 'P1M', constant_cost: 2 },
          },
        },
      ]),
      options(),
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures.map((f) => [f.code, f.path])).toContainEqual([
      'FIXED_SUBSCRIPTION_CHARGE',
      '/0/injection/fee',
    ]);
    const groups = planOf(result).versions[0]!.componentGroups;
    expect(groups.map((g) => [g.id, g.elements[0]!.priceComponents])).toEqual([
      ['consumption.total', [{ dimension: 'ENERGY', price: '0.01' }]],
      ['injection.market', [{ dimension: 'FEED_IN_ENERGY', price: null }]],
    ]);
  });

  test('a version with nothing the pivot can carry leaves its dates without a version', () => {
    const result = importEnergieIdTariff(
      [
        { start: '2026-01-01T00:00:00+01:00', consumption: { constant_cost: 10 } },
        { start: '2026-02-01T00:00:00+01:00', capacity: { period: 'P1M', constant_cost: 5 } },
      ],
      options(),
    );
    expect(result.unmappedFeatures.map((f) => [f.code, f.path])).toEqual([
      ['POWER_BASED_CHARGE', '/1/capacity'],
      ['OTHER', '/1'],
    ]);
    const plan = planOf(result);
    expect(plan.versions.map((v) => v.effective)).toEqual([
      { from: '2026-01-01', to: '2026-02-01' },
    ]);
  });
});

describe('importEnergieIdTariff: refusals', () => {
  const refusal = (input: unknown, over: Partial<EnergieIdTariffImportOptions> = {}) => {
    const result = importEnergieIdTariff(input, options(over));
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    toConversionReport(result, energieIdReportSource({ sourceId: 'test.json' }));
    return result.classifiedWarnings?.map((f) => [f.code, f.path]);
  };

  test('refuses a missing or unknown time zone rather than defaulting to UTC', () => {
    expect(refusal(fixedExample, { timeZone: '' })).toEqual([['TIME_ZONE_NOT_STATED', undefined]]);
    expect(refusal(fixedExample, { timeZone: '+01:00' })).toEqual([
      ['TIME_ZONE_NOT_STATED', undefined],
    ]);
  });

  // tests/test_tariff.py::test_get_values_uses_correct_segment_for_time_range
  test('a version that starts within a day keeps its instant', () => {
    const importTariff = (input: unknown) => importEnergieIdTariff(input, options());
    const plan = planOf(
      importTariff([
        { start: '2025-01-01T00:00:00', consumption: { energy: { constant_cost: 1.0 } } },
        { start: '2025-01-01T00:30:00', consumption: { energy: { constant_cost: 2.0 } } },
      ]),
    );
    expect(plan.versions.map((v) => v.effective)).toEqual([
      { from: '2025-01-01', to: '2025-01-01T00:30:00+01:00' },
      { from: '2025-01-01T00:30:00+01:00' },
    ]);
    // Midnight at +01:00 is 01:00 in Brussels summer time.
    const summer = planOf(
      importTariff(
        tariff([{ start: '2026-07-01T00:00:00+01:00', consumption: { constant_cost: 1 } }]),
      ),
    );
    expect(summer.versions[0]!.effective).toEqual({ from: '2026-07-01T01:00:00+02:00' });
  });

  test('refuses a version that starts within a minute', () => {
    expect(
      refusal(tariff([{ start: '2026-07-01T00:00:30', consumption: { constant_cost: 1 } }])),
    ).toEqual([['BOUND_NOT_ON_A_MINUTE', '/0/start']]);
  });

  // common.schema.json#/$defs/nonEmptyString (minLength 1) types the plan id,
  // its name and provenance.sourceId: an empty value would be a LOSSLESS
  // import of a plan the schema rejects.
  test.each(['id', 'name', 'sourceId'] as const)('refuses an empty %s option', (key) => {
    const result = importEnergieIdTariff(fixedExample, options({ [key]: '' }));
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.classifiedWarnings).toEqual([
      expect.objectContaining({ code: 'IMPORT_OPTIONS_REQUIRED', category: 'MISSING_DATA' }),
    ]);
    expect(result.classifiedWarnings![0]!.detail).toContain(`"${key}"`);
  });

  test('refuses a non-string id, name or sourceId', () => {
    for (const key of ['id', 'name', 'sourceId'] as const) {
      const over = { [key]: 42 } as unknown as Partial<EnergieIdTariffImportOptions>;
      expect(refusal(fixedExample, over)).toEqual([['IMPORT_OPTIONS_REQUIRED', undefined]]);
    }
  });

  test('accepts one-character id, name and sourceId, the schema minimum', () => {
    const plan = planOf(
      importEnergieIdTariff(fixedExample, options({ id: 'x', name: 'y', sourceId: 'z' })),
    );
    expect([plan.id, plan.name, plan.provenance.sourceId]).toEqual(['x', 'y', 'z']);
  });

  // common.schema.json#/$defs/provenance and tariff-plan.schema.json#/properties/provider:
  // licence (nonEmptyString, not NONE or NOASSERTION), retrievedAt (instant,
  // format date-time), uri (format uri), provider.name and provider.id
  // (nonEmptyString). Each value below is one the schema rejects.
  test.each([
    ['licence', '', 'INVALID_LICENCE_OPTION'],
    ['licence', 'NONE', 'INVALID_LICENCE_OPTION'],
    ['licence', 'NOASSERTION', 'INVALID_LICENCE_OPTION'],
    ['retrievedAt', '', 'INVALID_RETRIEVED_AT_OPTION'],
    ['retrievedAt', '2026-01-01', 'INVALID_RETRIEVED_AT_OPTION'],
    ['retrievedAt', '2026-01-01T00:00:00', 'INVALID_RETRIEVED_AT_OPTION'],
    ['retrievedAt', '2026-01-01T00:00Z', 'INVALID_RETRIEVED_AT_OPTION'],
    ['retrievedAt', '2026-02-30T00:00:00Z', 'INVALID_RETRIEVED_AT_OPTION'],
    ['retrievedAt', '2026-01-01T12:00:60Z', 'INVALID_RETRIEVED_AT_OPTION'],
    ['retrievedAt', '2026-01-01T00:00:00Z[Europe/Brussels]', 'INVALID_RETRIEVED_AT_OPTION'],
    ['uri', '', 'INVALID_URI_OPTION'],
    ['uri', 'not a uri', 'INVALID_URI_OPTION'],
    ['uri', 'example.com/tariff.json', 'INVALID_URI_OPTION'],
    ['uri', 'https://example.com/a b', 'INVALID_URI_OPTION'],
    ['uri', 'https://exämple.com/', 'INVALID_URI_OPTION'],
    ['provider', { name: '' }, 'INVALID_PROVIDER_OPTION'],
    ['provider', { id: '', name: 'x' }, 'INVALID_PROVIDER_OPTION'],
    ['provider', {}, 'INVALID_PROVIDER_OPTION'],
    ['provider', { name: 'x', url: 'y' }, 'INVALID_PROVIDER_OPTION'],
    ['attribution', 42, 'INVALID_ATTRIBUTION_OPTION'],
  ] as const)('refuses the %s option %j', (key, value, code) => {
    // The sample is one the schema itself rejects, not only the importer.
    const valid = planOf(importEnergieIdTariff(fixedExample, options()));
    const edited =
      key === 'provider'
        ? { ...valid, provider: value }
        : { ...valid, provenance: { ...valid.provenance, [key]: value } };
    expect(validatePivotDocument('tariff-plan', edited).ok).toBe(false);
    const over = { [key]: value } as Partial<EnergieIdTariffImportOptions>;
    const result = importEnergieIdTariff(fixedExample, options(over));
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.classifiedWarnings?.map((f) => f.code)).toEqual([code]);
    expect(result.classifiedWarnings![0]!.detail).toContain(`"${key}"`);
    const contract = importEnergieIdContract(
      { supplier: fixedExample, timezone: 'Europe/Brussels' },
      { id: 'c', name: 'c', sourceId: 'contract.json', ...over },
    );
    expect(contract.status).toBe('UNSUPPORTED');
    expect(contract.classifiedWarnings?.map((f) => f.code)).toEqual([code]);
  });

  test('accepts provenance options at the edge of each schema rule', () => {
    const plan = planOf(
      importEnergieIdTariff(
        fixedExample,
        options({
          licence: 'x',
          retrievedAt: '2026-01-01T23:59:59.5+01:00',
          uri: 'urn:x',
          provider: { id: 'p', name: 'q' },
        }),
      ),
    );
    expect(plan.provenance).toMatchObject({
      licence: 'x',
      retrievedAt: '2026-01-01T23:59:59.5+01:00',
      uri: 'urn:x',
    });
    expect(plan.provider).toEqual({ id: 'p', name: 'q' });
    const utc = planOf(
      importEnergieIdTariff(
        fixedExample,
        options({
          retrievedAt: '2026-01-01T00:00:00Z',
          uri: 'https://example.com/t.json?v=1#a',
          provider: { name: 'q' },
        }),
      ),
    );
    expect(utc.provenance.uri).toBe('https://example.com/t.json?v=1#a');
  });

  test('refuses unordered versions, an end date and a non-list', () => {
    expect(
      refusal([
        { start: '2026-02-01T00:00:00+01:00', consumption: { constant_cost: 1 } },
        { start: '2026-01-01T00:00:00+01:00', consumption: { constant_cost: 1 } },
      ]),
    ).toEqual([['VERSIONS_NOT_ORDERED', '/1/start']]);
    expect(refusal(tariff([{ end: '2026-02-01T00:00:00+01:00' }]))).toEqual([
      ['VERSION_END_FORBIDDEN', '/0/end'],
    ]);
    expect(refusal({ consumption: {} })).toEqual([['NOT_AN_ENERGIEID_TARIFF', '']]);
    expect(refusal(tariff([{ consumption: { constant_cost: 'ten' } }]))).toEqual([
      ['MALFORMED_NUMBER', '/0/consumption/total/constant_cost'],
    ]);
  });
});

describe('importEnergieIdContract', () => {
  test('imports an inline supplier tariff in the contract zone', () => {
    const result = importEnergieIdContract(
      { supplier: fixedExample, timezone: 'Europe/Brussels' },
      { id: 'c', name: 'c', sourceId: 'contract.json' },
    );
    expect(result.status).toBe('LOSSLESS');
    expect(result.data?.plan.timeZone).toBe('Europe/Brussels');
  });

  const dated = (extra: object) =>
    importEnergieIdContract(
      { supplier: fixedExample, timezone: 'Europe/Brussels', ...extra },
      { id: 'c', name: 'c', sourceId: 'contract.json' },
    );

  test('the contract names the plan, and has no dates when upstream leaves the default start', () => {
    const expected = { specVersion: '0.1', tariffPlanId: 'c', parameters: {} };
    expect(dated({}).data?.contract).toEqual(expected);
    expect(dated({ start: '1970-01-01T00:00:00Z', end: null }).data?.contract).toEqual(expected);
  });

  test.each([
    ['dates', '2026-03-01T00:00:00', '2027-03-01T00:00:00+01:00', '2026-03-01', '2027-03-01'],
    ['a start alone', '2026-03-01T00:00:00', null, '2026-03-01', undefined],
    ['an end alone', undefined, '2027-03-01T00:00:00', undefined, '2027-03-01'],
    ['an instant', '2026-03-01T00:00:00Z', null, '2026-03-01T01:00:00+01:00', undefined],
    // pandas: ambiguous=False, nonexistent='shift_forward'.
    ['a repeated time', '2026-10-25T02:30:00', null, '2026-10-25T02:30:00+01:00', undefined],
    ['a skipped time', '2026-03-29T02:30:00', null, '2026-03-29T03:00:00+02:00', undefined],
  ])('start and end become the effective range: %s', (_, start, end, from, to) => {
    const result = dated({ start, end });
    expect(result.status).toBe('LOSSLESS');
    expect(result.data?.contract.effective).toEqual({
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
    });
    expect(result.data?.contract.commencement).toBeUndefined();
    expect(validatePivotSemantics(result.data!, consumer)).toEqual([]);
  });

  test.each([
    [
      'ends before it starts',
      { start: '2026-03-01T00:00:00', end: '2026-02-01T00:00:00' },
      'CONTRACT_NEVER_APPLIES',
      '/end',
    ],
    ['starts within a minute', { start: '2026-03-01T00:00:30' }, 'BOUND_NOT_ON_A_MINUTE', '/start'],
    [
      'has a start that is not a date-time',
      { start: 'March' },
      'MALFORMED_CONTRACT_DATE',
      '/start',
    ],
  ])('refuses a contract that %s', (_, extra, code, path) => {
    expect(dated(extra).classifiedWarnings?.map((f) => [f.code, f.path])).toEqual([[code, path]]);
  });

  // ADR 0004: upstream's UTC default is not a stated zone (RFC §3.4).
  test('refuses a contract without timezone instead of reading it in UTC', () => {
    const result = importEnergieIdContract(
      { supplier: scheduledNaive },
      { id: 'c', name: 'c', sourceId: 'contract.json' },
    );
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings?.map((f) => [f.code, f.category, f.path])).toEqual([
      ['TIME_ZONE_NOT_STATED', 'MISSING_DATA', '/timezone'],
    ]);
  });

  test('reads a contract without timezone in the zone the caller supplies, and says so', () => {
    const result = importEnergieIdContract(
      { supplier: scheduledNaive },
      { id: 'c', name: 'c', sourceId: 'contract.json', timeZone: 'Europe/Brussels' },
    );
    expect(codes(result)).toContain('TIME_ZONE_FROM_CALLER');
    expect(result.data?.plan.timeZone).toBe('Europe/Brussels');
  });

  test('a contract timezone needs no caller zone and reports no assumption about it', () => {
    const result = importEnergieIdContract(
      { supplier: scheduledNaive, timezone: 'Europe/Brussels' },
      { id: 'c', name: 'c', sourceId: 'contract.json' },
    );
    expect(codes(result).filter((c) => c.startsWith('TIME_ZONE'))).toEqual([]);
    expect(result.data?.plan.timeZone).toBe('Europe/Brussels');
  });

  test('refuses a caller zone that contradicts the contract timezone', () => {
    const result = importEnergieIdContract(
      { supplier: scheduledNaive, timezone: 'Europe/Brussels' },
      { id: 'c', name: 'c', sourceId: 'contract.json', timeZone: 'Europe/Paris' },
    );
    expect(result.classifiedWarnings?.map((f) => [f.code, f.path])).toEqual([
      ['TIME_ZONE_CONFLICT', '/timezone'],
    ]);
  });

  // examples/contracts/inline.yml: the supplier is inline, the rest comes from
  // the be_flanders registry.
  test('refuses a contract billing more than its supplier tariff', () => {
    const result = importEnergieIdContract(
      {
        supplier: tariff([{ consumption: { constant_cost: 90.0 } }]),
        region: 'be_flanders',
        connection_type: 'electricity',
        customer_type: 'residential',
        distributor_key: 'fluvius_imewo',
        taxes: [{ start: '2022-01-01T00:00:00+01:00', default: 0.06 }],
      },
      { id: 'c', name: 'c', sourceId: 'inline.yml' },
    );
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings?.map((f) => f.path)).toEqual([
      '/region',
      '/connection_type',
      '/customer_type',
      '/distributor_key',
      '/taxes',
      '/timezone',
    ]);
  });

  test.each(['id', 'name', 'sourceId'] as const)('refuses an empty %s option', (key) => {
    const result = importEnergieIdContract(
      { supplier: fixedExample, timezone: 'Europe/Brussels' },
      { id: 'c', name: 'c', sourceId: 'contract.json', [key]: '' },
    );
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.classifiedWarnings?.map((f) => f.code)).toEqual(['IMPORT_OPTIONS_REQUIRED']);
  });

  test('pins the upstream revision it reads', () => {
    expect(ENERGIEID_UPSTREAM_REVISION).toMatch(/^[0-9a-f]{40}$/);
    const plan = planOf(importEnergieIdTariff(fixedExample, options()));
    expect(plan.provenance.notes?.[0]).toContain(ENERGIEID_UPSTREAM_REVISION);
    // The upstream example fixtures come from that revision; a user's file
    // has none, so the report's revision is the caller's.
    const source = energieIdReportSource({
      sourceId: 'examples/tariffs/fixed.yml',
      revision: ENERGIEID_UPSTREAM_REVISION,
      licence: 'MIT',
    });
    expect(source).toEqual({
      format: 'energieid-energy-cost/tariff',
      sourceId: 'examples/tariffs/fixed.yml',
      revision: ENERGIEID_UPSTREAM_REVISION,
      licence: 'MIT',
    });
    expect(energieIdReportSource({ sourceId: 'mine.json' })).not.toHaveProperty('revision');
  });
});

describe('importEnergieIdTariff: input keys that name Object.prototype members', () => {
  test('a day named "constructor" is an unknown day, not a matching day', () => {
    const result = importEnergieIdTariff(
      tariff([
        {
          consumption: {
            schedule: [{ when: [{ days: ['constructor'] }], formula: { constant_cost: 10 } }],
          },
        },
      ]),
      options(),
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures.map((f) => [f.code, f.path])).toEqual([
      ['PRICING_RESTRICTION', '/0/consumption/total/schedule/0/when/0'],
    ]);
    planOf(result);
  });

  test.each(['toString', 'constructor', '__proto__', 'hasOwnProperty'])(
    'a periodic charge every %j matches no subscription period',
    (period) => {
      const result = importEnergieIdTariff(
        tariff([{ consumption: { constant_cost: 10 }, fixed: { period, constant_cost: 5 } }]),
        options(),
      );
      expect(result.unmappedFeatures.map((f) => [f.code, f.path])).toEqual([
        ['FIXED_SUBSCRIPTION_CHARGE', '/0/fixed/total/period'],
      ]);
      expect(planOf(result).versions[0]!.componentGroups.map((g) => g.id)).toEqual([
        'consumption.total',
      ]);
    },
  );

  test('a meter type option outside energy-cost MeterType is refused', () => {
    const result = importEnergieIdTariff(
      distributor,
      options({ meterType: 'constructor' as unknown as 'single_rate' }),
    );
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings?.map((f) => f.code)).toEqual(['METER_TYPE_UNKNOWN']);
  });

  test('a by_meter_type entry is looked up among its own keys only', () => {
    const result = importEnergieIdTariff(
      tariff([
        {
          consumption: {
            by_meter_type: { constructor: { constant_cost: 1 }, default: { constant_cost: 2 } },
          },
        },
      ]),
      options({ meterType: 'single_rate' }),
    );
    expect(planOf(result).versions[0]!.componentGroups[0]!.elements[0]!.priceComponents).toEqual([
      { dimension: 'ENERGY', price: '0.002' },
    ]);
  });
});

describe('importEnergieIdTariff: members energy-cost ignores', () => {
  test('an unknown member of a formula or a schedule entry is reported', () => {
    const result = importEnergieIdTariff(
      tariff([
        {
          consumption: {
            energy: { constant_cost: 10, discount: 0.5 },
            night: {
              schedule: [
                { when: [{ start: '22:00' }], formula: { constant_cost: 5 }, priority: 1 },
              ],
            },
          },
          fixed: { period: 'P1M', constant_cost: 5, unit: 'EUR' },
        },
      ]),
      options(),
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures.map((f) => [f.code, f.category, f.path])).toEqual([
      ['OTHER', 'UNMAPPED_FIELD', '/0/consumption/energy/discount'],
      ['OTHER', 'UNMAPPED_FIELD', '/0/consumption/night/schedule/0/priority'],
      ['OTHER', 'UNMAPPED_FIELD', '/0/fixed/total/unit'],
    ]);
    planOf(result);
  });

  test('capacity_based on a periodic charge is reported; the charge is kept', () => {
    // formula/periodic.py: PeriodicFormula._apply ignores the capacity series,
    // but FormulaBase.apply refuses a meter without capacity.
    const result = importEnergieIdTariff(
      tariff([
        {
          consumption: { constant_cost: 10 },
          fixed: { period: 'P1M', constant_cost: 5, capacity_based: true },
        },
      ]),
      options(),
    );
    expect(result.unmappedFeatures.map((f) => [f.code, f.category, f.path])).toEqual([
      ['OTHER', 'UNSUPPORTED_FEATURE', '/0/fixed/total/capacity_based'],
    ]);
    expect(planOf(result).versions[0]!.componentGroups[1]!.elements[0]!.priceComponents).toEqual([
      { dimension: 'SUBSCRIPTION', price: '5', period: 'MONTH' },
    ]);
  });
});

/** A scheduled formula nesting `depth` scheduled formulas. */
function nestedSchedule(depth: number): unknown {
  let formula: unknown = { constant_cost: 1 };
  for (let i = 0; i < depth; i += 1) formula = { schedule: [{ formula }] };
  return formula;
}

describe('importEnergieIdTariff: bounds', () => {
  test('refuses formulas nested deeper than the bound instead of overflowing the stack', () => {
    const result = importEnergieIdTariff(
      tariff([{ consumption: nestedSchedule(300_000) }]),
      options(),
    );
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings?.map((f) => f.code)).toEqual(['FORMULA_TOO_DEEP']);
  });

  test.each([
    ['a float beyond 1e30', 1e31],
    ['a subnormal float', 5e-324],
    ['an integer string beyond 1e30', `1${'0'.repeat(31)}`],
    ['a fraction string below 1e-30', `0.${'0'.repeat(31)}1`],
    ['a lexeme longer than 64 characters', `1.${'0'.repeat(70)}`],
  ])('refuses %s as a malformed number', (_, value) => {
    const result = importEnergieIdTariff(
      tariff([{ consumption: { constant_cost: value } }]),
      options(),
    );
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings?.map((f) => [f.code, f.path])).toEqual([
      ['MALFORMED_NUMBER', '/0/consumption/total/constant_cost'],
    ]);
  });

  test('keeps a price at the bounds exact', () => {
    const result = importEnergieIdTariff(
      tariff([{ consumption: { constant_cost: `0.${'0'.repeat(29)}1` } }]),
      options(),
    );
    expect(planOf(result).versions[0]!.componentGroups[0]!.elements[0]!.priceComponents).toEqual([
      { dimension: 'ENERGY', price: `0.${'0'.repeat(32)}1` },
    ]);
  });
});

const throwingToString = { toString: 1 };

/** Inputs that must never throw: each yields UNSUPPORTED or a valid plan. */
const hostileTariffs: [string, unknown][] = [
  ['undefined', undefined],
  ['a string', 'tariff'],
  ['a list of nulls', [null]],
  ['a version with a non-string start', [{ start: throwingToString }]],
  ['a formula with an object kind', tariff([{ consumption: { kind: throwingToString } }])],
  [
    'an index with an object index name',
    tariff([{ consumption: { variable_costs: [{ index: throwingToString }] } }]),
  ],
  ['a prototype-named cost type', tariff([{ consumption: { __proto__: { constant_cost: 1 } } }])],
  ['a prototype-named version member', tariff([{ constructor: 1, consumption: {} }])],
  ['a deep meter_type chain', tariff([{ consumption: deepMeterType(100) }])],
  ['a non-list schedule', tariff([{ consumption: { kind: 'scheduled', schedule: 'x' } }])],
  ['a non-list when', tariff([{ consumption: { schedule: [{ when: 3, formula: {} }] } }])],
];

function deepMeterType(depth: number): unknown {
  let formula: unknown = { constant_cost: 1 };
  for (let i = 0; i < depth; i += 1) formula = { by_meter_type: { default: formula } };
  return formula;
}

describe('hostile input never throws', () => {
  const settled = (run: () => ConversionResult<TariffPlan | EnergieIdContractImport>) => {
    const result = run();
    if (result.status === 'UNSUPPORTED') {
      expect(result.data).toBeUndefined();
      schemaValid(
        'conversion-report',
        toConversionReport(result, energieIdReportSource({ sourceId: 'test.json' })),
      );
    } else {
      const data = result.data!;
      planOf({ ...result, data: 'plan' in data ? data.plan : data });
    }
  };

  test.each(hostileTariffs)('importEnergieIdTariff: %s', (_, input) => {
    settled(() => importEnergieIdTariff(input, options({ meterType: 'single_rate' })));
  });

  test.each(hostileTariffs)('importEnergieIdContract: supplier is %s', (_, input) => {
    settled(() =>
      importEnergieIdContract(
        { supplier: input, timezone: 'Europe/Brussels' },
        { id: 'c', name: 'c', sourceId: 'contract.json', meterType: 'single_rate' },
      ),
    );
  });

  test.each([
    ['undefined options', undefined],
    ['null options', null],
    ['options without id', { name: 'n', timeZone: 'Europe/Brussels', sourceId: 's' }],
    [
      'options with a numeric name',
      { id: 'i', name: 1, timeZone: 'Europe/Brussels', sourceId: 's' },
    ],
  ])('%s are refused', (_, opts) => {
    const tariffResult = importEnergieIdTariff(
      fixedExample,
      opts as unknown as EnergieIdTariffImportOptions,
    );
    expect(tariffResult.status).toBe('UNSUPPORTED');
    const contractResult = importEnergieIdContract(
      { supplier: fixedExample, timezone: 'Europe/Brussels' },
      opts as unknown as EnergieIdTariffImportOptions,
    );
    expect(contractResult.status).toBe('UNSUPPORTED');
  });

  test.each([
    ['a contract start with a throwing toString', { start: throwingToString }],
    ['a prototype-named contract member', { constructor: 1 }],
  ])('importEnergieIdContract: %s', (_, extra) => {
    const result = importEnergieIdContract(
      { supplier: fixedExample, ...extra },
      { id: 'c', name: 'c', sourceId: 'contract.json' },
    );
    expect(result.status).toBe('UNSUPPORTED');
    for (const finding of result.classifiedWarnings ?? []) {
      expect(finding.detail).not.toContain('native code');
    }
  });
});

describe('importEnergieIdContract: timezone', () => {
  test.each([[123], [true], [{}], [[]]])('refuses a present non-string timezone %j', (timezone) => {
    const result = importEnergieIdContract(
      { supplier: fixedExample, timezone },
      { id: 'c', name: 'c', sourceId: 'contract.json' },
    );
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings?.map((f) => [f.code, f.path])).toEqual([
      ['MALFORMED_TIME_ZONE', '/timezone'],
    ]);
  });
});
