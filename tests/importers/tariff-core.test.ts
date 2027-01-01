import { Decimal } from 'decimal.js';
import { describe, expect, test } from 'vite-plus/test';
import {
  resolvePlan,
  toConversionReport,
  validatePivotSemantics,
  type ConversionResult,
  type ResolvedScheduleDocument,
  type TariffPlan,
} from '../../src/index.ts';
import {
  importTariffCoreContract,
  importTariffCorePlan,
  tariffCoreReportSource,
  TARIFF_CORE_REVISION,
} from '../../src/importers/tariff-core/index.ts';
import { readFixture } from '../support/fixtures.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const fixture = (name: string) => readFixture('sources', 'tariff-core', name);
const cdrTou = () => fixture('plan-version.synthetic-cdr-tou.json') as Record<string, unknown>;
const history = () =>
  fixture('plan-history.synthetic-weekday-tou.json') as Record<string, unknown>[];

function planOf(result: ConversionResult<TariffPlan>): TariffPlan {
  if (result.data === undefined) throw new Error(JSON.stringify(result.warnings));
  return result.data;
}

const codes = (result: ConversionResult<unknown>) => [
  ...(result.classifiedWarnings ?? []).map((f) => `${f.code}:${f.category}:${f.path ?? ''}`),
  ...result.unmappedFeatures.map((f) => `${f.code}:${f.category}:${f.path ?? ''}`),
];

/** Every check a consumer runs before use: both schemas, the semantic rules, the report. */
function valid(result: ConversionResult<TariffPlan>): TariffPlan {
  const plan = schemaValid('tariff-plan', planOf(result));
  const report = schemaValid(
    'conversion-report',
    toConversionReport(result, tariffCoreReportSource(plan)),
  );
  expect(validatePivotSemantics({ plan, report }, consumer)).toEqual([]);
  return plan;
}

function resolve(plan: TariffPlan, fromTariffDay: string, toTariffDay: string) {
  const result = resolvePlan({ plan, observations: [], period: { fromTariffDay, toTariffDay } });
  if (result.data === undefined) throw new Error(JSON.stringify(result.warnings));
  return result.data;
}

/** The price of the interval holding a local time of a date. */
function priceAt(schedule: ResolvedScheduleDocument, date: string, time: string): string {
  const found = schedule.intervals.find(
    (i) => i.date === date && i.startTime <= time && time < i.endTime,
  );
  if (found === undefined) throw new Error(`no interval at ${date} ${time}`);
  return found.pricePerKwh;
}

const subscriptions = (plan: TariffPlan, versionIndex = 0) =>
  plan.versions[versionIndex]!.componentGroups.flatMap((g) =>
    g.elements.flatMap((e) =>
      e.priceComponents.flatMap((c) =>
        c.dimension === 'SUBSCRIPTION' ? [`${e.id}:${c.price}/${c.period}`] : [],
      ),
    ),
  );

describe('importTariffCorePlan: upstream bill-engine expectations', () => {
  // tariff-core tests/test_bill.py:31-80 (28e9335): the Origin CDR plan converted by from_cdr,
  // billed on 2026-10-07 in Australia/Brisbane, 0.25 kWh of general import per half-hour.
  // The fixture mirrors the from_cdr output of tests/fixtures/plans/cdr/ORI1161031MRE3@EME.json
  // with the golden test's rates; the CDR file itself is not copied (no licence).
  const GOLDEN = {
    peak: '0.923875',
    day: '0.420725',
    night: '1.593690',
    supply: '1.42482',
    total: '4.969030',
    controlledLoad1: '0.605920',
  };

  test('reproduces the golden general-import amounts and the daily supply charge', () => {
    const result = importTariffCorePlan(cdrTou());
    const plan = valid(result);
    const schedule = resolve(plan, '2026-10-07', '2026-10-08');
    expect(schedule.gaps).toEqual([]);

    const byBand = new Map<string, Decimal>();
    for (const interval of schedule.intervals) {
      const hours = new Decimal(
        Temporal.ZonedDateTime.from(interval.start)
          .until(Temporal.ZonedDateTime.from(interval.end))
          .total('minutes'),
      ).dividedBy(60);
      const kwh = hours.times('0.5');
      const band = interval.contributions[0]!.elementId;
      byBand.set(band, (byBand.get(band) ?? new Decimal(0)).plus(kwh.times(interval.pricePerKwh)));
    }
    expect(Object.fromEntries([...byBand].map(([k, v]) => [k, v.toFixed(6)]))).toEqual({
      'usage-0-peak': GOLDEN.peak,
      'usage-1-off_peak': GOLDEN.day,
      'usage-2-shoulder': GOLDEN.night,
    });
    expect(subscriptions(plan)).toEqual([`fixed-3-supply:${GOLDEN.supply}/DAY`]);

    // The golden total adds the controlled load, which OETM 0.1 does not carry (reported).
    const carried = [...byBand.values()].reduce((a, b) => a.plus(b), new Decimal(GOLDEN.supply));
    expect(carried.plus(GOLDEN.controlledLoad1).toFixed(6)).toBe(GOLDEN.total);
  });

  test('reports the controlled load as not carried', () => {
    const result = importTariffCorePlan(cdrTou());
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual([
      'VERSION_ID_DERIVED:ASSUMPTION:/id',
      'OTHER:UNSUPPORTED_FEATURE:/components/4',
    ]);
    expect(planOf(result).versions.map((v) => v.id)).toEqual([
      'au:cdr:SYNTHETIC-TOU@EME@2026-10-01',
    ]);
  });

  test('keeps identity and provenance, never inventing a licence or a publication date', () => {
    const plan = planOf(importTariffCorePlan(cdrTou()));
    expect(plan).toMatchObject({
      id: 'au:cdr:SYNTHETIC-TOU@EME',
      name: 'Synthetic time-of-use with controlled load',
      provider: { id: 'synthetic', name: 'Synthetic Energy' },
      currency: 'AUD',
      timeZone: 'Australia/Brisbane',
      priceBasis: 'TAX_INCLUDED',
      calendarReferences: [],
    });
    expect(plan.provenance).toMatchObject({
      format: 'tariff-core/plan-v1',
      sourceId: 'au:cdr:SYNTHETIC-TOU@EME',
      uri: 'https://example.invalid/cds-au/v1/energy/plans/SYNTHETIC-TOU@EME',
      retrievedAt: '2026-10-09T00:00:00+00:00',
      licence: 'No licence stated by the source; no reuse right is implied',
    });
    expect(plan.provenance).not.toHaveProperty('publishedAt');
    expect(plan.provenance.notes?.join('\n')).toContain('tax.rate 0.1');
    expect(plan.provenance.notes?.join('\n')).toContain('Synthetic sign-up voucher');
    expect(tariffCoreReportSource(plan).revision).toBe(TARIFF_CORE_REVISION);
  });
});

describe('importTariffCorePlan: schedules and precedence', () => {
  test('a window wrapping midnight on weekdays continues on the next morning', () => {
    const plan = valid(importTariffCorePlan(history()[0]));
    const energy = plan.versions[0]!.componentGroups.find((g) => g.id === 'energy')!;
    expect(energy.composition).toBe('FIRST_MATCH');
    expect(energy.elements.map((e) => [e.id, e.conditions])).toEqual([
      [
        'usage-1-off_peak-1',
        { daysOfWeek: ['MONDAY'], timeWindows: [{ start: '22:00', end: '24:00' }] },
      ],
      [
        'usage-1-off_peak-2',
        {
          daysOfWeek: ['TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
          timeWindows: [
            { start: '00:00', end: '07:00' },
            { start: '22:00', end: '24:00' },
          ],
        },
      ],
      [
        'usage-1-off_peak-3',
        { daysOfWeek: ['SATURDAY'], timeWindows: [{ start: '00:00', end: '07:00' }] },
      ],
      ['usage-2-single', undefined],
    ]);
    // 2026-01-02 is a Friday: Friday night runs into Saturday morning, Sunday morning does not.
    const schedule = resolve(plan, '2026-01-02', '2026-01-06');
    expect(schedule.gaps).toEqual([]);
    expect(priceAt(schedule, '2026-01-02', '23:00')).toBe('0.10');
    expect(priceAt(schedule, '2026-01-03', '03:00')).toBe('0.10');
    expect(priceAt(schedule, '2026-01-03', '23:00')).toBe('0.25');
    expect(priceAt(schedule, '2026-01-04', '03:00')).toBe('0.25');
    expect(priceAt(schedule, '2026-01-05', '03:00')).toBe('0.25');
    expect(priceAt(schedule, '2026-01-05', '12:00')).toBe('0.25');
  });

  test('a scheduled component wins over an earlier anytime one, as upstream select_component', () => {
    const doc = history()[0]!;
    const components = doc['components'] as unknown[];
    // Anytime first in document order; upstream still prefers the scheduled component.
    const reordered = { ...doc, components: [components[2], components[1], components[0]] };
    const plan = valid(importTariffCorePlan(reordered));
    expect(priceAt(resolve(plan, '2026-01-05', '2026-01-06'), '2026-01-05', '23:00')).toBe('0.10');
  });

  test('a stacked component is a SUM group added to the selected price', () => {
    const plan = valid(importTariffCorePlan(history()[1]));
    expect(plan.versions[0]!.componentGroups.map((g) => [g.id, g.composition])).toEqual([
      ['energy', 'FIRST_MATCH'],
      ['energy-stack', 'SUM'],
      ['fixed', 'SUM'],
    ]);
    const schedule = resolve(plan, '2026-04-06', '2026-04-07');
    expect(priceAt(schedule, '2026-04-06', '23:00')).toBe('0.13');
    expect(priceAt(schedule, '2026-04-06', '12:00')).toBe('0.29');
  });

  test('a stacked component whose windows overlap is added once where they overlap', () => {
    // Upstream matches_schedule is true when any window matches: the levy applies once.
    const result = importTariffCorePlan({
      ...history()[0],
      components: [
        { kind: 'usage', rate: '0.25' },
        {
          kind: 'usage',
          rate: '0.05',
          stack: true,
          schedule: [
            { days: 'weekdays', time: ['00:00', '12:00'] },
            { days: 'all', time: ['06:00', '18:00'] },
          ],
        },
      ],
    });
    expect(result.status).toBe('LOSSLESS');
    // 2026-01-05 is a Monday, 2026-01-10 a Saturday.
    const schedule = resolve(valid(result), '2026-01-05', '2026-01-11');
    expect(priceAt(schedule, '2026-01-05', '03:00')).toBe('0.30');
    expect(priceAt(schedule, '2026-01-05', '08:00')).toBe('0.30');
    expect(priceAt(schedule, '2026-01-05', '13:00')).toBe('0.30');
    expect(priceAt(schedule, '2026-01-05', '20:00')).toBe('0.25');
    expect(priceAt(schedule, '2026-01-10', '03:00')).toBe('0.25');
    expect(priceAt(schedule, '2026-01-10', '08:00')).toBe('0.30');
  });

  test.each([
    ['an empty inline schedule', { schedule: [] }, '/components/1/schedule'],
    ['an empty named schedule', { schedule: 'never' }, '/components/1/schedule'],
    [
      'a window without days',
      { schedule: [{ days: [], time: ['07:00', '22:00'] }] },
      '/components/1/schedule/0/days',
    ],
  ])('a component with %s, which upstream never applies, is refused', (_, extra, path) => {
    const result = importTariffCorePlan({
      ...history()[0],
      schedules: { never: [] },
      components: [
        { kind: 'usage', rate: '0.25' },
        { kind: 'usage', rate: '0.10', ...extra },
      ],
    });
    expect(codes(result)).toEqual([`EMPTY_SCHEDULE:UNSUPPORTED_FEATURE:${path}`]);
  });

  test('whole-day windows and named schedules', () => {
    const doc = {
      ...history()[1],
      schedules: { weeknight: [{ days: 'weekends', time: ['00:00', '00:00'] }] },
    };
    const plan = valid(importTariffCorePlan(doc));
    const energy = plan.versions[0]!.componentGroups[0]!;
    expect(energy.elements[0]!.conditions).toEqual({ daysOfWeek: ['SATURDAY', 'SUNDAY'] });
  });
});

describe('importTariffCorePlan: immutable versions and historical corrections', () => {
  test('imports a history of versions in effective order', () => {
    const result = importTariffCorePlan([history()[1], history()[0]]);
    expect(result.status).toBe('LOSSLESS');
    const plan = valid(result);
    expect(plan.versions.map((v) => [v.id, v.effective])).toEqual([
      [
        'gb:community:synthetic-weeknight-saver@2026-01-01#1111aaaa',
        { from: '2026-01-01', to: '2026-04-01' },
      ],
      ['gb:community:synthetic-weeknight-saver@2026-04-01#2222bbbb', { from: '2026-04-01' }],
    ]);
    const schedule = resolve(plan, '2026-03-31', '2026-04-02');
    expect(schedule.versionIds).toHaveLength(2);
    expect(priceAt(schedule, '2026-03-31', '12:00')).toBe('0.25');
    expect(priceAt(schedule, '2026-04-01', '12:00')).toBe('0.29');
    expect(subscriptions(plan, 1)).toEqual(['fixed-0-supply:0.47/DAY']);
  });

  test('an open-ended version followed by a newer one ends where it starts (assumed, PARTIAL)', () => {
    const [v1, v2] = history();
    const open = { ...v1, effective: { from: '2026-01-01', to: null } };
    const result = importTariffCorePlan([open, v2]);
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual(['IMPLICIT_VERSION_END:ASSUMPTION:/0/effective/to']);
    expect(valid(result).versions[0]!.effective).toEqual({ from: '2026-01-01', to: '2026-04-01' });
  });

  test('a later harvest that only closes a version replaces the open one (assumed, PARTIAL)', () => {
    const [v1, v2] = history();
    const open = {
      ...v1,
      id: 'gb:community:synthetic-weeknight-saver@2026-01-01#0000ffff',
      effective: { from: '2026-01-01', to: null },
      source: { retrieved_at: '2026-01-01T00:00:00+00:00' },
    };
    // Without v2 the closed harvest alone decides that no price applies after effective.to.
    const alone = importTariffCorePlan([open, v1]);
    expect(alone.status).toBe('PARTIAL');
    expect(codes(alone)).toEqual(['VERSION_CLOSED_BY_LATER_HARVEST:ASSUMPTION:/1/effective/to']);
    const result = importTariffCorePlan([open, v1, v2]);
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual(['VERSION_CLOSED_BY_LATER_HARVEST:ASSUMPTION:/1/effective/to']);
    expect(valid(result).versions.map((v) => v.id)[0]).toBe(
      'gb:community:synthetic-weeknight-saver@2026-01-01#1111aaaa',
    );
  });

  test('identical harvests collapse into one version', () => {
    const [v1] = history();
    const result = importTariffCorePlan([v1, { ...v1, source: { type: 'community' } }]);
    expect(result.status).toBe('LOSSLESS');
    expect(planOf(result).versions).toHaveLength(1);
  });

  test('a correction of a version (same date, other prices) is refused, not guessed', () => {
    const [v1] = history();
    const corrected = {
      ...v1,
      id: 'gb:community:synthetic-weeknight-saver@2026-01-01#9999eeee',
      components: [{ kind: 'usage', rate: '0.26' }],
    };
    const result = importTariffCorePlan([v1, corrected]);
    expect(result.status).toBe('UNSUPPORTED');
    expect(codes(result)).toEqual(['CONFLICTING_VERSIONS:UNSUPPORTED_FEATURE:/1']);
  });

  test('explicitly overlapping versions and mixed plan ids are refused', () => {
    const [v1, v2] = history();
    const late = { ...v1, effective: { from: '2026-01-01', to: '2026-05-01' } };
    expect(codes(importTariffCorePlan([late, v2]))).toEqual([
      'OVERLAPPING_VERSIONS:UNSUPPORTED_FEATURE:/0/effective/to',
    ]);
    expect(codes(importTariffCorePlan([v1, { ...v2, plan_id: 'other' }]))).toEqual([
      'MIXED_PLAN_IDS:UNSUPPORTED_FEATURE:/1/plan_id',
    ]);
    expect(codes(importTariffCorePlan([v1, { ...v2, currency: 'EUR' }]))).toEqual([
      'PLAN_HEADER_CHANGES:UNSUPPORTED_FEATURE:/1/currency',
    ]);
  });
});

describe('importTariffCorePlan: missing fields are never defaulted', () => {
  const without = (key: string) => {
    const doc: Record<string, unknown> = { ...history()[0] };
    delete doc[key];
    return doc;
  };

  test.each([
    ['tax', 'PRICE_BASIS_NOT_STATED:MISSING_DATA:/tax'],
    ['timezone', 'TIME_ZONE_NOT_STATED:MISSING_DATA:/timezone'],
    ['currency', 'CURRENCY_NOT_STATED:MISSING_DATA:/currency'],
    ['plan_id', 'MISSING_PLAN_ID:MISSING_DATA:/plan_id'],
    ['effective', 'MISSING_EFFECTIVE_FROM:MISSING_DATA:/effective/from'],
  ])('without %s the import is refused', (key, code) => {
    const result = importTariffCorePlan(without(key));
    expect(result.status).toBe('UNSUPPORTED');
    expect(codes(result)).toEqual([code]);
  });

  test('an unknown time zone and a non-electricity commodity are refused', () => {
    expect(codes(importTariffCorePlan({ ...history()[0], timezone: '+10:00' }))).toEqual([
      'TIME_ZONE_INVALID:MISSING_DATA:/timezone',
    ]);
    expect(codes(importTariffCorePlan({ ...history()[0], commodity: 'gas' }))).toEqual([
      'UNSUPPORTED_COMMODITY:UNSUPPORTED_FEATURE:/commodity',
    ]);
    expect(codes(importTariffCorePlan({ ...history()[0], colour: 'blue' }))).toEqual([
      'MALFORMED_TARIFF_CORE_DOCUMENT:UNSUPPORTED_FEATURE:/colour',
    ]);
  });

  // §9.1 (#134): a JSON number is read as its shortest round-trip decimal,
  // said once with an assumption that does not lower the status.
  test('reads a JSON-number rate as its shortest round-trip decimal, with one assumption', () => {
    const version = history()[0]!;
    const components = structuredClone(version['components']) as Record<string, unknown>[];
    components[0]!['rate'] = 0.45;
    components[2]!['rate'] = 0.1 + 0.2;
    const result = importTariffCorePlan({ ...version, components });
    const reference = importTariffCorePlan(version);
    expect(result.status).toBe(reference.status);
    expect(codes(result)).toEqual([
      ...codes(reference),
      'DECIMAL_FROM_JSON_NUMBER:ASSUMPTION:/components/0/rate',
    ]);
    const prices = valid(result)
      .versions[0]!.componentGroups.flatMap((g) => g.elements)
      .flatMap((e) => e.priceComponents.map((p) => p.price));
    expect(prices).toContain('0.45');
    expect(prices).toContain('0.30000000000000004');
  });

  // common.schema.json#/$defs/nonEmptyString: an empty plan_id would become an
  // empty plan /id and /provenance/sourceId (#146).
  test('refuses an empty plan_id', () => {
    expect(codes(importTariffCorePlan({ ...history()[0], plan_id: '' }))).toEqual([
      'EMPTY_PLAN_ID:MISSING_DATA:/plan_id',
    ]);
  });

  test.each([
    '1e1000000',
    '1e-1000000',
    '1E999999999',
    '1e99999999999999999',
    '1e-99999999999999999',
    '0e99999999999999999',
  ])('a decimal with an extreme exponent (%s) is refused, never expanded', (rate) => {
    const result = importTariffCorePlan({
      ...history()[0],
      components: [{ kind: 'usage', rate }],
    });
    expect(codes(result)).toEqual([
      'MALFORMED_TARIFF_CORE_DOCUMENT:UNSUPPORTED_FEATURE:/components/0/rate',
    ]);
  });

  test.each([
    `1${'0'.repeat(31)}`,
    `-1${'0'.repeat(31)}`,
    `0.${'0'.repeat(30)}1`,
    `0.${'1'.repeat(31)}`,
    '1.5e-30',
  ])('a decimal past 1e±30 or 30 decimal places (%s) is refused, in any notation', (rate) => {
    const result = importTariffCorePlan({
      ...history()[0],
      components: [{ kind: 'usage', rate }],
    });
    expect(codes(result)).toEqual([
      'MALFORMED_TARIFF_CORE_DOCUMENT:UNSUPPORTED_FEATURE:/components/0/rate',
    ]);
  });

  test('a decimal in exponent notation within bounds is rewritten exactly', () => {
    const plan = valid(
      importTariffCorePlan({ ...history()[0], components: [{ kind: 'usage', rate: '2.5E-1' }] }),
    );
    expect(priceAt(resolve(plan, '2026-01-05', '2026-01-06'), '2026-01-05', '12:00')).toBe('0.25');
  });

  test('a version without a display_name is named after its plan id (assumption)', () => {
    const result = importTariffCorePlan(without('display_name'));
    expect(result.status).toBe('LOSSLESS');
    expect(planOf(result).name).toBe('gb:community:synthetic-weeknight-saver');
    expect(codes(result)).toEqual(['NAME_FROM_PLAN_ID:ASSUMPTION:/display_name']);
  });

  test('an upstream partial document stays a loss', () => {
    const result = importTariffCorePlan({
      ...history()[0],
      partial: true,
      unmapped_features: ['GreenPower option'],
    });
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual(['UPSTREAM_UNMAPPED_FEATURE:MISSING_DATA:/unmapped_features/0']);
  });
});

describe('importTariffCorePlan: features OETM 0.1 cannot express', () => {
  const withComponents = (...components: object[]) => ({
    ...history()[0],
    components: [{ kind: 'usage', rate: '0.25' }, ...components],
  });

  test('seasonal components and holiday treatment on weekday prices are refused', () => {
    expect(
      codes(importTariffCorePlan(withComponents({ kind: 'usage', season: 'summer', rate: '0.3' }))),
    ).toEqual(['SEASONAL_COMPONENT:UNSUPPORTED_FEATURE:/components/1/season']);
    const holidays = { calendar: 'GB-ENG', treatment: 'as_weekend' };
    expect(codes(importTariffCorePlan({ ...history()[0], holidays }))).toEqual([
      'HOLIDAY_TREATMENT:UNSUPPORTED_FEATURE:/holidays/treatment',
    ]);
    // Without a weekday selector a holiday prices like any other day: nothing is lost.
    expect(importTariffCorePlan({ ...withComponents(), holidays }).status).toBe('LOSSLESS');
  });

  test('blocks and dynamic rates become unknown prices, never a tier or a zero', () => {
    const result = importTariffCorePlan({
      ...history()[0],
      components: [
        {
          kind: 'usage',
          schedule: [{ days: 'weekdays', time: ['07:00', '22:00'] }],
          blocks: { period: 'day', tiers: [{ up_to: '10', rate: '0.2' }, { rate: '0.3' }] },
        },
        { kind: 'usage', rate: { entity: 'sensor.price', multiplier: '1.1' } },
      ],
    });
    expect(codes(result)).toEqual([
      'CONSUMPTION_TIERS:UNSUPPORTED_FEATURE:/components/0/blocks',
      'OTHER:UNSUPPORTED_FEATURE:/components/1/rate',
    ]);
    const plan = valid(result);
    const schedule = resolve(plan, '2026-01-05', '2026-01-06');
    expect(new Set(schedule.gaps.map((g) => g.reason))).toEqual(new Set(['UNKNOWN_PRICE']));
  });

  test('a MWh or Wh rate is converted to kWh exactly', () => {
    const plan = valid(
      importTariffCorePlan({
        ...history()[0],
        components: [{ kind: 'usage', quantity_unit: 'MWh', rate: '123.45' }],
      }),
    );
    expect(priceAt(resolve(plan, '2026-01-05', '2026-01-06'), '2026-01-05', '12:00')).toBe(
      '0.12345',
    );
  });

  test.each([
    ['MWh', '0.123456789012345678901234567', '0.000123456789012345678901234567'],
    ['Wh', '1.23456789012345678901234567', '1234.56789012345678901234567'],
  ])('a %s rate past 20 significant digits keeps every digit', (unit, rate, perKwh) => {
    const plan = valid(
      importTariffCorePlan({
        ...history()[0],
        components: [{ kind: 'usage', quantity_unit: unit, rate }],
      }),
    );
    const [component] = plan.versions[0]!.componentGroups[0]!.elements[0]!.priceComponents;
    expect(component!.price).toBe(perKwh);
  });

  test.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'a quantity_unit named like an object property (%s) is refused as an unknown unit',
    (unit) => {
      const result = importTariffCorePlan({
        ...history()[0],
        components: [{ kind: 'usage', quantity_unit: unit, rate: '0.25' }],
      });
      expect(codes(result)).toEqual([
        'UNSUPPORTED_QUANTITY_UNIT:UNSUPPORTED_FEATURE:/components/0/quantity_unit',
      ]);
    },
  );

  test('demand and discounts are reported, fixed charges keep their period', () => {
    const result = importTariffCorePlan(
      withComponents(
        {
          kind: 'demand',
          method: 'max_interval_avg',
          measure: 'kW',
          unit: 'per_kw_per_month',
          rate: '12.5',
        },
        { kind: 'discount', applies_to: ['usage.import'], percent: '10' },
        { kind: 'fixed', label: 'metering', unit: 'per_quarter', rate: '30' },
        {
          kind: 'fixed',
          label: 'supply',
          unit: 'per_year',
          rate: '120',
          register: 'controlled_load_1',
        },
      ),
    );
    expect(codes(result)).toEqual([
      'REGISTER_CHARGE_AS_SUBSCRIPTION:ASSUMPTION:/components/4/register',
      'POWER_BASED_CHARGE:UNSUPPORTED_FEATURE:/components/1',
      'OTHER:UNSUPPORTED_FEATURE:/components/2',
    ]);
    expect(subscriptions(valid(result))).toEqual([
      'fixed-3-metering:30/QUARTER',
      'fixed-4-supply:120/YEAR',
    ]);
  });
});

describe('importTariffCorePlan: export usage', () => {
  const exported = (...components: object[]) => ({
    ...cdrTou(),
    components: [
      { kind: 'usage', quantity_unit: 'kWh', period: 'single', rate: '0.30' },
      ...components.map((c) => ({
        kind: 'usage',
        direction: 'export',
        quantity_unit: 'kWh',
        period: 'single',
        ...c,
      })),
    ],
  });
  const groups = (input: unknown) =>
    valid(importTariffCorePlan(input)).versions[0]!.componentGroups.map((g) => [
      g.id,
      g.composition,
      g.elements.flatMap((e) => e.priceComponents.map((c) => c.price)),
    ]);

  test('keeps the sign of the source, and adds only stacked rates', () => {
    const evening = { schedule: [{ days: 'all', time: ['16:00', '21:00'] }] };
    expect(
      groups(
        exported({ rate: '-0.05' }, { rate: '-0.10', ...evening }, { rate: '0.012', stack: true }),
      ),
    ).toEqual([
      ['energy', 'FIRST_MATCH', ['0.30']],
      // The scheduled rate goes first, as upstream selects it.
      ['feed-in', 'FIRST_MATCH', ['-0.10', '-0.05']],
      ['feed-in-stack', 'SUM', ['0.012']],
    ]);
  });

  test('a rate above a free amount is unknown, never the first block', () => {
    const blocks = { tiers: [{ up_to: '100', rate: '0' }, { rate: '0.012' }], per: 'month' };
    const input = exported({ blocks });
    expect(importTariffCorePlan(input).unmappedFeatures.map((f) => f.code)).toEqual([
      'CONSUMPTION_TIERS',
    ]);
    expect(groups(input)[1]).toEqual(['feed-in', 'FIRST_MATCH', [null]]);
  });
});

describe('importTariffCorePlan: network tariffs', () => {
  test('a missing network tariff leaves the feed-in price unknown too', () => {
    const input = structuredClone(retail()) as { components: object[] };
    input.components.push({
      kind: 'usage',
      direction: 'export',
      quantity_unit: 'kWh',
      period: 'single',
      rate: '-0.05',
    });
    const unknown = valid(importTariffCorePlan(input)).versions[0]!.componentGroups.find(
      (g) => g.elements[0]!.id === 'network-energy-unknown',
    );
    expect(unknown!.elements[0]!.priceComponents).toEqual([
      { dimension: 'ENERGY', price: null },
      { dimension: 'FEED_IN_ENERGY', price: null },
    ]);
  });

  const retail = () => fixture('network-pass-through.synthetic-retail.json');
  const network = () => fixture('network-tariff.synthetic-tou1.json') as unknown[];

  test('without its network tariff, a pass_through version has an unknown network price', () => {
    const result = importTariffCorePlan(retail());
    expect(codes(result)).toEqual(['OTHER:MISSING_DATA:/network_tariff_ref']);
    const schedule = resolve(valid(result), '2026-05-01', '2026-05-02');
    expect(schedule.intervals).toEqual([]);
    expect(schedule.gaps.map((g) => g.reason)).toEqual(['UNKNOWN_PRICE']);
  });

  test('the network tariff is added as separate groups over its regulatory year', () => {
    const result = importTariffCorePlan(retail(), { networkTariffs: network() });
    const plan = valid(result);
    expect(plan.versions.map((v) => [v.id, v.effective])).toEqual([
      [
        'au:community:synthetic-pass-through@2026-04-01#3333cccc~2026-04-01',
        { from: '2026-04-01', to: '2026-07-01' },
      ],
      [
        'au:community:synthetic-pass-through@2026-04-01#3333cccc~2026-07-01',
        { from: '2026-07-01', to: '2027-07-01' },
      ],
      [
        'au:community:synthetic-pass-through@2026-04-01#3333cccc~2027-07-01',
        { from: '2027-07-01' },
      ],
    ]);
    expect(codes(result)).toEqual([
      'NETWORK_TARIFF_ADDED:ASSUMPTION:/network_tariff_ref',
      'OTHER:MISSING_DATA:/network_tariff_ref',
      'OTHER:MISSING_DATA:/network_tariff_ref',
    ]);
    const schedule = resolve(plan, '2026-08-03', '2026-08-04');
    expect(schedule.gaps).toEqual([]);
    expect(priceAt(schedule, '2026-08-03', '17:00')).toBe('0.20');
    expect(priceAt(schedule, '2026-08-03', '12:00')).toBe('0.13');
    expect(subscriptions(plan, 1)).toEqual([
      'fixed-0-supply:0.30/DAY',
      'network-fixed-0-supply:0.60/DAY',
    ]);
  });

  test('a supplied network tariff no version uses is reported, never dropped silently', () => {
    const result = importTariffCorePlan(history()[0], { networkTariffs: network() });
    expect(result.status).toBe('LOSSLESS');
    expect(codes(result)).toEqual(['NETWORK_TARIFF_UNUSED:ASSUMPTION:/networkTariffs/0']);
  });
});

describe('importTariffCoreContract', () => {
  const contract = () => fixture('contract.synthetic-two-segments.json') as Record<string, unknown>;

  test('each segment is a frozen plan and a contract naming it, with the segment dates beside', () => {
    const result = importTariffCoreContract(contract());
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual([
      'VERSION_ID_DERIVED:ASSUMPTION:/segments/1/plan/id',
      'EFFECTIVE_DATES:UNSUPPORTED_FEATURE:/segments',
    ]);
    const segments = result.data!.segments;
    expect(
      segments.map((s) => [s.from, s.to, s.catalogueRef, s.plan.id, s.plan.versions[0]!.id]),
    ).toEqual([
      [
        '2026-01-01',
        '2026-04-01',
        'gb:community:synthetic-weeknight-saver@2026-01-01#1111aaaa',
        'gb:community:synthetic-weeknight-saver',
        'gb:community:synthetic-weeknight-saver@2026-01-01#1111aaaa',
      ],
      [
        '2026-04-01',
        undefined,
        undefined,
        'user:00000000-0000-4000-8000-000000000000',
        'user:00000000-0000-4000-8000-000000000000@2026-04-01',
      ],
    ]);
    for (const segment of segments) {
      const plan = schemaValid('tariff-plan', segment.plan);
      const terms = schemaValid('contract', segment.contract);
      expect(validatePivotSemantics({ plan, contract: terms }, consumer)).toEqual([]);
    }
  });

  test('overrides, overlapping segments and non-midnight bounds', () => {
    const base = contract();
    const [first, second] = base['segments'] as Record<string, unknown>[];
    const patched = { ...base, segments: [{ ...first, overrides: [{ op: 'replace' }] }, second] };
    expect(codes(importTariffCoreContract(patched))).toContain(
      'OTHER:UNSUPPORTED_FEATURE:/segments/0/overrides',
    );
    const open = { ...base, segments: [{ ...first, to: null }, second] };
    expect(codes(importTariffCoreContract(open))).toEqual([
      'OVERLAPPING_SEGMENTS:UNSUPPORTED_FEATURE:/segments/0/to',
    ]);
    const noon = { ...base, segments: [first, { ...second, from: '2026-04-01T12:00:00+01:00' }] };
    expect(codes(importTariffCoreContract(noon))).toEqual([
      'SEGMENT_BOUNDARY_NOT_A_DATE:UNSUPPORTED_FEATURE:/segments/1/from',
    ]);
    expect(codes(importTariffCoreContract({ ...base, commodity: 'gas' }))).toEqual([
      'UNSUPPORTED_COMMODITY:UNSUPPORTED_FEATURE:/commodity',
    ]);
  });
});

describe('tariff-core importers: hostile input', () => {
  const base = () => history()[0]!;
  const usage = (extra: object) => ({ ...base(), components: [{ kind: 'usage', ...extra }] });
  const deep = (depth: number) => {
    let value: unknown = [];
    for (let i = 0; i < depth; i += 1) value = [value];
    return value;
  };
  const PROTO_KEYS = ['constructor', '__proto__', 'toString', 'hasOwnProperty'];

  const plans: [string, unknown, unknown?][] = [
    ['null', null],
    ['a number', 42],
    ['a string', 'plan'],
    ['an empty list', []],
    ['a list holding null', [null]],
    ['an empty object', {}],
    ['a JSON __proto__ key', JSON.parse('{"__proto__": {"plan_id": "x"}}')],
    ['null options', base(), null],
    ['a null network tariff', base(), { networkTariffs: [null] }],
    ['networkTariffs as a string', base(), { networkTariffs: 'x' }],
    ['a deeply nested schedule', usage({ rate: '0.1', schedule: deep(100_000) })],
    ['a deeply nested rate', usage({ rate: deep(100_000) })],
    ['a list as rate', usage({ rate: ['0.1'] })],
    ['an empty object as tax', { ...base(), tax: {} }],
    ['a time of 24:60', usage({ rate: '0.1', schedule: { time: ['00:00', '24:60'] } })],
    ...PROTO_KEYS.flatMap((key): [string, unknown][] => [
      [`kind ${key}`, { ...base(), components: [{ kind: key }] }],
      [`quantity_unit ${key}`, usage({ rate: '0.1', quantity_unit: key })],
      [`schedule name ${key}`, usage({ rate: '0.1', schedule: key })],
      [`day ${key}`, usage({ rate: '0.1', schedule: { days: key, time: ['00:00', '01:00'] } })],
      [
        `day list [${key}]`,
        usage({ rate: '0.1', schedule: { days: [key], time: ['00:00', '01:00'] } }),
      ],
      [
        `fixed unit ${key}`,
        { ...base(), components: [{ kind: 'fixed', label: 'x', unit: key, rate: '1' }] },
      ],
      [`holidays treatment ${key}`, { ...base(), holidays: { treatment: key } }],
      [`effective.from ${key}`, { ...base(), effective: { from: key } }],
      [`rate ${key}`, usage({ rate: key })],
      [`kind (version) ${key}`, { ...base(), kind: key }],
    ]),
  ];

  test.each(plans)('importTariffCorePlan never throws on %s', (_, input, options) => {
    const result = importTariffCorePlan(input, options as never);
    if (result.status === 'UNSUPPORTED') expect(result.data).toBeUndefined();
    else schemaValid('tariff-plan', planOf(result));
  });

  const contract = () => fixture('contract.synthetic-two-segments.json') as Record<string, unknown>;
  const contracts: [string, unknown, unknown?][] = [
    ['null', null],
    ['an empty object', {}],
    ['no segments', { commodity: 'electricity' }],
    ['segments as a string', { commodity: 'electricity', segments: 'x' }],
    ['a null segment', { commodity: 'electricity', segments: [null] }],
    ['null options', contract(), null],
    ...PROTO_KEYS.map((key): [string, unknown] => [
      `a segment key ${key}`,
      { commodity: 'electricity', segments: [JSON.parse(`{"${key}": 1}`)] },
    ]),
    ...PROTO_KEYS.map((key): [string, unknown] => [
      `commodity ${key}`,
      { ...contract(), commodity: key },
    ]),
  ];

  test.each(contracts)('importTariffCoreContract never throws on %s', (_, input, options) => {
    const result = importTariffCoreContract(input, options as never);
    if (result.status === 'UNSUPPORTED') expect(result.data).toBeUndefined();
    else
      for (const segment of result.data!.segments) {
        schemaValid('tariff-plan', segment.plan);
        schemaValid('contract', segment.contract);
      }
  });
});
