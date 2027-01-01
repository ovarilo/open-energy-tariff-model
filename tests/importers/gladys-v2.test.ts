import { Decimal } from 'decimal.js';
import { describe, expect, test } from 'vite-plus/test';
import { calendarFixtureSnapshot } from '../../scripts/calendar-fixture.ts';
import {
  detectGladysFormat,
  GLADYS_V1_FORMAT,
  GLADYS_V2_FORMAT,
  importGladysContract,
  projectGladysTariffToOcpi221,
  resolvePlan,
  toConversionReport,
  validatePivotSemantics,
  type CalendarObservationSnapshot,
  type Contract,
  type GladysImport,
  type ResolvedScheduleDocument,
  type TariffPlan,
  type TariffPlanVersion,
  type TimeWindow,
} from '../../src/index.ts';
import { readFixture } from '../support/fixtures.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const v1File = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');
const v2File = readFixture('sources', 'gladys', 'contracts-v2.synthetic-6kva.json');
const KEYS = ['synthetic-base', 'synthetic-peak-off-peak', 'synthetic-tempo'] as const;
/** energy-contracts release whose contracts-v2.json the synthetic file mirrors. */
const RELEASE = 'v2026-11-18-207bf96';
const OFF_PEAK: readonly TimeWindow[] = [
  { start: '00:00', end: '06:00' },
  { start: '22:00', end: '24:00' },
];

function imported(file: unknown, key: string, kva = '6'): GladysImport {
  const result = importGladysContract(file, key, kva);
  if (result.data === undefined) throw new Error(result.warnings.join('\n'));
  return result.data;
}

function version(plan: TariffPlan, from: string): TariffPlanVersion {
  const found = plan.versions.find((v) => v.effective.from === from);
  if (found === undefined) throw new Error(`no version from ${from}`);
  return found;
}

/** `[element id, price, conditions]` of every element of a version, groups in order. */
const elementsOf = (v: TariffPlanVersion) =>
  v.componentGroups.flatMap((g) =>
    g.elements.map((e) => [e.id, e.priceComponents[0]?.price, e.conditions] as const),
  );

const tempoSnapshot = (days: Record<string, string>): CalendarObservationSnapshot =>
  calendarFixtureSnapshot(
    {
      calendar: 'FR_TEMPO',
      timeZone: 'Europe/Paris',
      days,
      provenance: { sourceId: 'synthetic', licence: 'CC0-1.0' },
    },
    { retrievedAt: '2026-12-01T00:00:00Z' },
  );

function contractOf(data: GladysImport, offPeakWindows?: readonly TimeWindow[]): Contract {
  return offPeakWindows === undefined
    ? data.contract
    : { ...data.contract, parameters: { ...data.contract.parameters, offPeakWindows } };
}

function resolved(
  data: GladysImport,
  fromTariffDay: string,
  toTariffDay: string,
  observations: readonly CalendarObservationSnapshot[] = [],
  offPeakWindows?: readonly TimeWindow[],
) {
  return resolvePlan({
    plan: data.plan,
    contract: contractOf(data, offPeakWindows),
    observations,
    period: { fromTariffDay, toTariffDay },
  });
}

const instant = (zoned: string) => Temporal.ZonedDateTime.from(zoned).toInstant();
const covers = (span: { start: string; end: string }, at: string) =>
  Temporal.Instant.compare(instant(span.start), Temporal.Instant.from(at)) <= 0 &&
  Temporal.Instant.compare(Temporal.Instant.from(at), instant(span.end)) < 0;

/** The price of the interval holding `at` (an ISO instant), or the reason of its gap. */
function priceAt(schedule: ResolvedScheduleDocument, at: string): string | undefined {
  const interval = schedule.intervals.find((i) => covers(i, at));
  if (interval !== undefined) return new Decimal(interval.pricePerKwh).toString();
  return schedule.gaps.find((g) => covers(g, at))?.reason;
}

/** Intervals as `[start, end, price]`, prices normalised so `"0.2"` equals `"0.2000"`. */
const pricedSpans = (schedule: ResolvedScheduleDocument | undefined) =>
  (schedule?.intervals ?? []).map((i) => [
    i.start,
    i.end,
    new Decimal(i.pricePerKwh).toString(),
    i.versionId,
  ]);

describe('detectGladysFormat', () => {
  test('tells the v1 and v2 release assets apart', () => {
    expect(detectGladysFormat(v1File)).toBe(GLADYS_V1_FORMAT);
    expect(detectGladysFormat(v2File)).toBe(GLADYS_V2_FORMAT);
  });

  test.each([
    ['null', null],
    ['an array', []],
    ['a string', 'contracts.json'],
  ])('names no format for %s', (_label, input) => {
    expect(detectGladysFormat(input)).toBeUndefined();
  });

  test('reads a v1 file with a key named templates as v1', () => {
    expect(detectGladysFormat({ templates: { '6': [] } })).toBe(GLADYS_V1_FORMAT);
  });

  test('importGladysContract routes a v2 file to the v2 importer', () => {
    expect(imported(v2File, 'synthetic-base').plan.provenance.format).toBe(GLADYS_V2_FORMAT);
    expect(imported(v1File, 'synthetic-base').plan.provenance.format).toBe(GLADYS_V1_FORMAT);
  });
});

describe('Gladys v2: caller provenance options', () => {
  // common.schema.json#/$defs/provenance: retrievedAt is an instant, uri a
  // `format: uri`. Each value below is one the schema rejects (#146).
  test.each([
    ['retrievedAt', '', 'INVALID_RETRIEVED_AT_OPTION'],
    ['retrievedAt', '2026-11-30', 'INVALID_RETRIEVED_AT_OPTION'],
    ['uri', '', 'INVALID_URI_OPTION'],
    ['uri', 'not a uri', 'INVALID_URI_OPTION'],
  ])('refuses the schema-invalid option %s %j', (option, value, code) => {
    const result = importGladysContract(v2File, 'synthetic-base', '6', { [option]: value });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings?.map((f) => f.code)).toEqual([code]);
  });

  test('carries valid retrieval options into a schema-valid plan', () => {
    const result = importGladysContract(v2File, 'synthetic-base', '6', {
      uri: 'https://example.test/contracts-v2.json',
      retrievedAt: '2026-11-30T08:00:00Z',
    });
    const plan = schemaValid('tariff-plan', result.data?.plan);
    expect(plan.provenance).toMatchObject({
      uri: 'https://example.test/contracts-v2.json',
      retrievedAt: '2026-11-30T08:00:00Z',
    });
  });
});

describe('Gladys v2: BASE', () => {
  const { plan, contract } = imported(v2File, 'synthetic-base');

  test('turns each dated block and the undated rules into versions', () => {
    expect(plan.versions.map((v) => [v.id, v.effective])).toEqual([
      ['synthetic-base/6kVA@2026-02-01', { from: '2026-02-01', to: '2026-08-01' }],
      ['synthetic-base/6kVA@2026-08-01', { from: '2026-08-01' }],
    ]);
  });

  test('keeps the decimal prices as written and the monthly subscriptions', () => {
    expect(elementsOf(version(plan, '2026-02-01'))).toEqual([
      ['energy', '0.18', undefined],
      ['subscription-2026-02-01', '15', undefined],
    ]);
    expect(elementsOf(version(plan, '2026-08-01'))).toEqual([
      ['energy', '0.2', undefined],
      ['subscription', '15.5', undefined],
    ]);
    const periods = plan.versions.flatMap((v) =>
      v.componentGroups.flatMap((g) =>
        g.elements.flatMap((e) =>
          e.priceComponents.flatMap((c) => (c.dimension === 'SUBSCRIPTION' ? [c.period] : [])),
        ),
      ),
    );
    expect(periods).toEqual(['MONTH', 'MONTH']);
  });

  test('describes the template', () => {
    expect(plan).toMatchObject({
      id: 'synthetic-base/6kVA',
      name: 'synthetic-base 6 kVA',
      currency: 'EUR',
      timeZone: 'Europe/Paris',
      priceBasis: 'TAX_INCLUDED',
      calendarReferences: [],
      provenance: { format: GLADYS_V2_FORMAT, sourceId: 'synthetic-base' },
    });
    expect(contract).toEqual({
      specVersion: '0.1',
      tariffPlanId: 'synthetic-base/6kVA',
      parameters: { subscribedPowerKva: '6' },
    });
  });
});

describe('Gladys v2: HP/HC', () => {
  const { plan } = imported(v2File, 'synthetic-peak-off-peak');

  test('binds the off-peak input to the contract time band, the fallback to peak', () => {
    expect(elementsOf(version(plan, '2026-08-01'))).toEqual([
      ['energy-off-peak', '0.162', { contractTimeBand: 'OFF_PEAK' }],
      ['energy-peak', '0.26', { contractTimeBand: 'PEAK' }],
      ['subscription', '16.1', undefined],
    ]);
    expect(elementsOf(version(plan, '2026-02-01'))).toEqual([
      ['energy-off-peak', '0.15', { contractTimeBand: 'OFF_PEAK' }],
      ['energy-peak', '0.24', { contractTimeBand: 'PEAK' }],
      ['subscription-2026-02-01', '15.6', undefined],
    ]);
  });
});

describe('Gladys v2: Tempo', () => {
  const { plan } = imported(v2File, 'synthetic-tempo');
  const peak = [{ start: '06:00', end: '22:00' }];
  const colour = (value: string, timeWindows?: object) => ({
    calendarValue: { calendarId: 'FR_TEMPO', value },
    ...(timeWindows === undefined ? {} : { timeWindows }),
  });

  test('declares the Tempo calendar with the Gladys core definition', () => {
    expect(plan.calendarReferences).toEqual([
      { calendarId: 'FR_TEMPO', dayStartsAt: '06:00', values: ['BLUE', 'WHITE', 'RED'] },
    ]);
  });

  test('keeps the six colour rules in order and drops the fallback no colour reaches', () => {
    expect(elementsOf(version(plan, '2026-08-01'))).toEqual([
      ['energy-red-peak', '0.63', colour('RED', peak)],
      ['energy-red-off-peak', '0.165', colour('RED')],
      ['energy-white-peak', '0.19', colour('WHITE', peak)],
      ['energy-white-off-peak', '0.15', colour('WHITE')],
      ['energy-blue-peak', '0.159', colour('BLUE', peak)],
      ['energy-blue-off-peak', '0.126', colour('BLUE')],
      ['subscription', '15.8', undefined],
    ]);
    expect(elementsOf(version(plan, '2026-02-01')).map(([id, price]) => [id, price])).toEqual([
      ['energy-red-peak', '0.6'],
      ['energy-red-off-peak', '0.156'],
      ['energy-white-peak', '0.185'],
      ['energy-white-off-peak', '0.144'],
      ['energy-blue-peak', '0.15'],
      ['energy-blue-off-peak', '0.12'],
      ['subscription-2026-02-01', '15.3'],
    ]);
  });

  test('selects energy first match wins, as the Gladys rule engine does', () => {
    expect(plan.versions.map((v) => v.componentGroups.map((g) => g.composition))).toEqual([
      ['FIRST_MATCH', 'SUM'],
      ['FIRST_MATCH', 'SUM'],
    ]);
  });
});

const sourceOf = (key: string) => ({
  format: GLADYS_V2_FORMAT,
  sourceId: key,
  revision: RELEASE,
  licence: 'No licence stated by the source; no reuse right is implied',
});

describe('Gladys v2: conversion report', () => {
  const findings = (key: string) => {
    const report = toConversionReport(importGladysContract(v2File, key, '6'), sourceOf(key));
    return { report, codes: report.findings.map((f) => [f.code, f.category]) };
  };

  test.each(KEYS)('%s is PARTIAL and names every dropped or assumed feature', (key) => {
    const { report, codes } = findings(key);
    expect(report.status).toBe('PARTIAL');
    expect(report.source.revision).toBe(RELEASE);
    expect(codes).toEqual([
      ['KEY_IS_NOT_A_SUPPLIER', 'ASSUMPTION'],
      ['PRICE_BASIS_FROM_FORMAT', 'ASSUMPTION'],
      ['DECIMAL_FROM_JSON_NUMBER', 'ASSUMPTION'],
      ['LATEST_VERSION_RANGE', 'ASSUMPTION'],
      ...(key === 'synthetic-peak-off-peak' ? [['CONTRACT_TIME_BANDS', 'ASSUMPTION']] : []),
      ...(key === 'synthetic-tempo' ? [['TEMPO_CALENDAR_DEFINITION', 'ASSUMPTION']] : []),
      ['DISPLAY_FIELDS_NOT_CARRIED', 'DISPLAY_FIELD'],
      ['EFFECTIVE_DATES', 'UNSUPPORTED_FEATURE'],
      ...(key === 'synthetic-tempo'
        ? [['EXTERNAL_CALENDAR_DEPENDENCY', 'UNSUPPORTED_FEATURE']]
        : []),
    ]);
    expect(
      validatePivotSemantics({ report: schemaValid('conversion-report', report) }, consumer),
    ).toEqual([]);
  });

  test('names the back-filled span and its copied subscription', () => {
    const detail = findings('synthetic-base').report.findings.find(
      (f) => f.code === 'EFFECTIVE_DATES',
    )?.detail;
    expect(detail).toMatch(/before 2026-02-01/);
    expect(detail).toMatch(/subscription-1970-01-01/);
  });

  test.each(KEYS)('%s produces a schema- and semantics-valid plan and contract', (key) => {
    const { plan, contract } = imported(v2File, key);
    schemaValid('tariff-plan', plan);
    schemaValid('contract', contract);
    expect(validatePivotSemantics({ plan, contract }, consumer)).toEqual([]);
  });
});

describe('Gladys v2 agrees with v1 on the same synthetic prices', () => {
  // The v2 fixture is the v1 fixture translated by hand with the algorithm of
  // energy-contracts process-v2.js: both must price every span alike.
  const days: Record<string, string> = {
    '2026-07-30': 'RED',
    '2026-07-31': 'WHITE',
    '2026-08-01': 'BLUE',
    '2026-08-02': 'RED',
  };
  const cases = [
    ['synthetic-base', [], undefined],
    ['synthetic-peak-off-peak', [], OFF_PEAK],
    ['synthetic-tempo', [tempoSnapshot(days)], undefined],
  ] as const;

  test.each(cases)('%s across the 2026-08-01 version change', (key, observations, windows) => {
    const v1 = resolved(imported(v1File, key), '2026-07-30', '2026-08-03', observations, windows);
    const v2 = resolved(imported(v2File, key), '2026-07-30', '2026-08-03', observations, windows);
    expect(v1.status).toBe('LOSSLESS');
    expect(v2.status).toBe('LOSSLESS');
    expect(v2.data?.gaps).toEqual([]);
    expect(pricedSpans(v2.data)).toEqual(pricedSpans(v1.data));
    expect(new Set(pricedSpans(v2.data).map(([, , , id]) => id))).toEqual(
      new Set([`${key}/6kVA@2026-02-01`, `${key}/6kVA@2026-08-01`]),
    );
  });

  test.each(KEYS)('%s has the same subscriptions per version', (key) => {
    const subscriptions = (data: GladysImport) =>
      data.plan.versions.map((v) =>
        v.componentGroups.flatMap((g) =>
          g.elements.flatMap((e) =>
            e.priceComponents.flatMap((c) =>
              c.dimension === 'SUBSCRIPTION' && typeof c.price === 'string'
                ? [[v.effective, new Decimal(c.price).toString(), c.period]]
                : [],
            ),
          ),
        ),
      );
    expect(subscriptions(imported(v2File, key))).toEqual(subscriptions(imported(v1File, key)));
  });
});

describe('Gladys v2: resolution edge cases', () => {
  test('Tempo across the spring DST change: a 23-hour day, priced without gaps', () => {
    const days = { '2026-03-28': 'BLUE', '2026-03-29': 'RED', '2026-03-30': 'WHITE' };
    const result = resolved(imported(v2File, 'synthetic-tempo'), '2026-03-29', '2026-03-30', [
      tempoSnapshot(days),
    ]);
    const schedule = result.data!;
    expect(schedule.gaps).toEqual([]);
    const minutes = schedule.intervals.reduce(
      (sum, i) => sum + instant(i.start).until(instant(i.end)).total('minutes'),
      0,
    );
    // Tariff day 2026-03-29 runs from 06:00 on the 29th to 06:00 on the 30th: 24 h,
    // the DST change (02:00 -> 03:00 on the 29th) falls in the previous tariff day.
    expect(minutes).toBe(24 * 60);
    expect(priceAt(schedule, '2026-03-29T10:00:00Z')).toBe('0.6'); // 12:00 CEST, red peak
    expect(priceAt(schedule, '2026-03-30T02:00:00Z')).toBe('0.156'); // 04:00 on the 30th, red off-peak
  });

  test('Tempo tariff day holding the spring DST change lasts 23 hours', () => {
    const days = { '2026-03-28': 'BLUE', '2026-03-29': 'RED' };
    const result = resolved(imported(v2File, 'synthetic-tempo'), '2026-03-28', '2026-03-29', [
      tempoSnapshot(days),
    ]);
    const schedule = result.data!;
    expect(schedule.gaps).toEqual([]);
    const minutes = schedule.intervals.reduce(
      (sum, i) => sum + instant(i.start).until(instant(i.end)).total('minutes'),
      0,
    );
    expect(minutes).toBe(23 * 60);
    expect(priceAt(schedule, '2026-03-29T00:30:00Z')).toBe('0.12'); // 01:30 CET, blue off-peak
    expect(priceAt(schedule, '2026-03-29T01:30:00Z')).toBe('0.12'); // 03:30 CEST, blue off-peak
  });

  test('HP/HC across the autumn DST change: a 25-hour day', () => {
    const result = resolved(
      imported(v2File, 'synthetic-peak-off-peak'),
      '2026-10-25',
      '2026-10-26',
      [],
      OFF_PEAK,
    );
    const schedule = result.data!;
    expect(schedule.gaps).toEqual([]);
    const minutes = schedule.intervals.reduce(
      (sum, i) => sum + instant(i.start).until(instant(i.end)).total('minutes'),
      0,
    );
    expect(minutes).toBe(25 * 60);
    expect(priceAt(schedule, '2026-10-25T00:30:00Z')).toBe('0.162'); // 02:30 CEST, off-peak
    expect(priceAt(schedule, '2026-10-25T01:30:00Z')).toBe('0.162'); // 02:30 CET, off-peak
    expect(priceAt(schedule, '2026-10-25T11:00:00Z')).toBe('0.26'); // 12:00 CET, peak
  });

  test('a missing Tempo colour is a gap, never the Gladys fallback price', () => {
    const days = { '2026-08-01': 'BLUE', '2026-08-03': 'RED' };
    const result = resolved(imported(v2File, 'synthetic-tempo'), '2026-08-01', '2026-08-04', [
      tempoSnapshot(days),
    ]);
    expect(result.status).toBe('UNSUPPORTED');
    const schedule = result.data!;
    // The whole tariff day 2026-08-02 (06:00 to 06:00), split at the local midnight.
    expect(schedule.gaps.map((g) => [g.reason, g.start, g.end])).toEqual([
      [
        'MISSING_CALENDAR_VALUE',
        '2026-08-02T06:00:00+02:00[Europe/Paris]',
        '2026-08-03T00:00:00+02:00[Europe/Paris]',
      ],
      [
        'MISSING_CALENDAR_VALUE',
        '2026-08-03T00:00:00+02:00[Europe/Paris]',
        '2026-08-03T06:00:00+02:00[Europe/Paris]',
      ],
    ]);
    // Gladys prices that day at its fallback, blue off-peak 0.126, peak hours included.
    expect(priceAt(schedule, '2026-08-02T10:00:00Z')).toBe('MISSING_CALENDAR_VALUE');
  });

  test('HP/HC without the contract off-peak windows is a gap', () => {
    const result = resolved(
      imported(v2File, 'synthetic-peak-off-peak'),
      '2026-08-01',
      '2026-08-02',
    );
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data?.gaps.map((g) => g.reason)).toEqual(['MISSING_CONTRACT_PARAMETER']);
  });

  test('a date before the first price range has no version, unlike the Gladys back-fill', () => {
    const result = resolved(imported(v2File, 'synthetic-base'), '2026-01-31', '2026-02-02');
    expect(result.status).toBe('UNSUPPORTED');
    const schedule = result.data!;
    // Gladys prices 2026-01-31 at the latest price (0.2) through its back-filled rules.
    expect(priceAt(schedule, '2026-01-31T12:00:00Z')).toBe('NO_EFFECTIVE_VERSION');
    expect(priceAt(schedule, '2026-02-01T12:00:00Z')).toBe('0.18');
  });
});

/**
 * The Gladys core test vectors of the French tariff families
 * (GladysAssistant/Gladys at fe3e6dc3ea96e38cfa5eb9416f08349977553e88,
 * server/test/lib/energy-contract/tariffs/, Apache-2.0): the same tariff, the
 * same instants, the prices the Gladys engine expects. Each tariff is wrapped
 * in a v2 template as process-v2.js would publish it.
 */
describe('Gladys v2: the Gladys core test vectors', () => {
  const template = (tariff: object, extra: object = {}) => ({
    templates: [
      {
        key: 'vector',
        variant: '6',
        name: { en: 'vector 6 kVA' },
        country: 'FR',
        currency: 'EUR',
        timezone: 'Europe/Paris',
        pricing_mode: 'rules',
        version: '2026-01-01',
        contract_type: 'base',
        subscribed_power: 6,
        power_unit: 'kVA',
        calendars: [],
        inputs: [],
        tariff,
        ...extra,
      },
    ],
    calendars: [],
  });

  test('fr-edf-base.test.js: one price and a monthly subscription', () => {
    // fr-edf-base.test.js:5-12, 21-24
    const file = template({
      tariff_version: 1,
      components: [
        { key: 'energy', kind: 'consumption', fallback: { label: 'Base', price: 0.2516 } },
        { key: 'subscription', kind: 'fixed', amount: 17.11, per: 'month' },
      ],
    });
    const data = imported(file, 'vector');
    expect(elementsOf(data.plan.versions[0]!)).toEqual([
      ['energy-base', '0.2516', undefined],
      ['subscription', '17.11', undefined],
    ]);
    const schedule = resolved(data, '2026-01-12', '2026-01-15').data!;
    expect(priceAt(schedule, '2026-01-12T11:00:00Z')).toBe('0.2516');
    expect(priceAt(schedule, '2026-01-13T23:00:00Z')).toBe('0.2516');
  });

  test('fr-peak-off-peak.test.js: the off-peak input, midnight crossing included', () => {
    // fr-peak-off-peak.test.js:5-15, 19-45. The subscription amount is the template
    // input {{input:subscription}} there; the vector's 19.16 is written in.
    const file = template(
      {
        tariff_version: 1,
        components: [
          {
            key: 'energy',
            kind: 'consumption',
            rules: [
              { label: 'Off-peak', when: { time: '{{input:off_peak_slots}}' }, price: 0.2068 },
            ],
            fallback: { label: 'Peak', price: 0.27 },
          },
          { key: 'subscription', kind: 'fixed', amount: 19.16, per: 'month' },
        ],
      },
      { inputs: [{ key: 'off_peak_slots', type: 'time_intervals', required: true }] },
    );
    // off_peak_slots [["22:00","06:00"],["14:00","16:00"]], as OETM windows.
    const windows = [
      { start: '00:00', end: '06:00' },
      { start: '14:00', end: '16:00' },
      { start: '22:00', end: '24:00' },
    ];
    const schedule = resolved(
      imported(file, 'vector'),
      '2026-01-12',
      '2026-01-14',
      [],
      windows,
    ).data!;
    expect(
      [
        '2026-01-12T22:00:00Z', // 23:00 Paris
        '2026-01-13T04:30:00Z', // 05:30
        '2026-01-13T05:00:00Z', // 06:00: peak starts
        '2026-01-13T11:00:00Z', // noon
        '2026-01-13T13:00:00Z', // 14:00, the second off-peak slot
      ].map((at) => priceAt(schedule, at)),
    ).toEqual(['0.2068', '0.2068', '0.27', '0.27', '0.2068']);
  });

  test('fr-edf-tempo.test.js: colour and time, the colour lasting until 06:00', () => {
    // fr-edf-tempo.test.js:5-31, 34-56. Five rules: blue off-peak is the fallback.
    const file = template(
      {
        tariff_version: 1,
        calendars: ['tempo'],
        components: [
          {
            key: 'energy',
            kind: 'consumption',
            rules: [
              {
                label: 'Red peak',
                when: { calendar: { tempo: 'red' }, time: [['06:00', '22:00']] },
                price: 0.7562,
              },
              { label: 'Red off-peak', when: { calendar: { tempo: 'red' } }, price: 0.1568 },
              {
                label: 'White peak',
                when: { calendar: { tempo: 'white' }, time: [['06:00', '22:00']] },
                price: 0.1894,
              },
              { label: 'White off-peak', when: { calendar: { tempo: 'white' } }, price: 0.1486 },
              {
                label: 'Blue peak',
                when: { calendar: { tempo: 'blue' }, time: [['06:00', '22:00']] },
                price: 0.1609,
              },
            ],
            fallback: { label: 'Blue off-peak', price: 0.1296 },
          },
          { key: 'subscription', kind: 'fixed', amount: 17.11, per: 'month' },
        ],
      },
      { calendars: ['tempo'], contract_type: 'edf-tempo' },
    );
    const data = imported(file, 'vector');
    // The fallback is reached by a known blue day: it stays, as the last element.
    expect(elementsOf(data.plan.versions[0]!).at(-2)).toEqual([
      'energy-blue-off-peak',
      '0.1296',
      undefined,
    ]);
    const observations = [tempoSnapshot({ '2026-01-12': 'RED', '2026-01-13': 'WHITE' })];
    const schedule = resolved(data, '2026-01-12', '2026-01-15', observations).data!;
    expect(
      [
        '2026-01-12T11:00:00Z', // 12:00, red peak
        '2026-01-12T22:00:00Z', // 23:00, red off-peak
        '2026-01-13T02:00:00Z', // 03:00 on the 13th: still red
        '2026-01-13T11:00:00Z', // white peak
      ].map((at) => priceAt(schedule, at)),
    ).toEqual(['0.7562', '0.1568', '0.1568', '0.1894']);
    // Gladys expects 0.1296, the fallback, for this day of unknown colour.
    expect(priceAt(schedule, '2026-01-14T11:00:00Z')).toBe('MISSING_CALENDAR_VALUE');

    const blueDay = [tempoSnapshot({ '2026-01-14': 'BLUE' })];
    const blue = resolved(data, '2026-01-14', '2026-01-15', blueDay).data!;
    expect(priceAt(blue, '2026-01-14T11:00:00Z')).toBe('0.1609');
    expect(priceAt(blue, '2026-01-14T22:00:00Z')).toBe('0.1296');
  });
});

describe('Gladys v2: rule mapping', () => {
  const withRules = (rules: object[], extra: object = {}) => ({
    templates: [
      {
        key: 'k',
        variant: '6',
        name: { en: 'k' },
        country: 'FR',
        currency: 'EUR',
        timezone: 'Europe/Paris',
        pricing_mode: 'rules',
        version: '2026-01-01',
        contract_type: 'base',
        subscribed_power: 6,
        power_unit: 'kVA',
        calendars: [],
        inputs: [],
        tariff: {
          tariff_version: 1,
          components: [{ key: 'energy', kind: 'consumption', rules, fallback: { price: 0.1 } }],
        },
        ...extra,
      },
    ],
    calendars: [],
  });
  const conditionsOf = (file: unknown) =>
    elementsOf(imported(file, 'k').plan.versions[0]!).map(([, , conditions]) => conditions);

  test('a time interval ending before its start crosses midnight', () => {
    const file = withRules([{ when: { time: [['22:00', '06:00']] }, price: 0.2 }]);
    expect(conditionsOf(file)[0]).toEqual({
      timeWindows: [
        { start: '22:00', end: '24:00' },
        { start: '00:00', end: '06:00' },
      ],
    });
  });

  test('a time interval ending at its start covers the whole day', () => {
    const file = withRules([{ when: { time: [['06:00', '06:00']] }, price: 0.2 }]);
    expect(conditionsOf(file)[0]).toEqual({ timeWindows: [{ start: '00:00', end: '24:00' }] });
  });

  test('an interval ending at 00:00 or 24:00 ends at midnight', () => {
    const file = withRules([
      { when: { time: [['20:00', '00:00']] }, price: 0.2 },
      { when: { time: [['18:00', '24:00']] }, price: 0.3 },
    ]);
    expect(conditionsOf(file).slice(0, 2)).toEqual([
      { timeWindows: [{ start: '20:00', end: '24:00' }] },
      { timeWindows: [{ start: '18:00', end: '24:00' }] },
    ]);
  });

  test('weekdays become days of the week', () => {
    const file = withRules([{ when: { weekdays: ['sat', 'sun'] }, price: 0.2 }]);
    expect(conditionsOf(file)[0]).toEqual({ daysOfWeek: ['SATURDAY', 'SUNDAY'] });
  });

  test('a list of calendar values becomes one element per value', () => {
    const file = withRules([{ when: { calendar: { tempo: ['white', 'red'] } }, price: 0.2 }], {
      calendars: ['tempo'],
    });
    const plan = imported(file, 'k').plan;
    expect(elementsOf(plan.versions[0]!).map(([id, price, c]) => [id, price, c])).toEqual([
      ['energy-white', '0.2', { calendarValue: { calendarId: 'FR_TEMPO', value: 'WHITE' } }],
      ['energy-red', '0.2', { calendarValue: { calendarId: 'FR_TEMPO', value: 'RED' } }],
      ['energy', '0.1', undefined],
    ]);
  });

  test('a price is carried as the shortest decimal of its JSON number', () => {
    const file = withRules([{ when: { weekdays: ['mon'] }, price: 1e-7 }]);
    expect(elementsOf(imported(file, 'k').plan.versions[0]!)[0]?.[1]).toBe('0.0000001');
  });
});

describe('Gladys v2 through the Gladys to OCPI pipeline', () => {
  test('a v2 Tempo template projects to the OCPI tariff of its v1 rows', () => {
    const input = (gladysFile: unknown) => ({
      gladysFile,
      key: 'synthetic-tempo',
      kva: '6',
      observations: [tempoSnapshot({ '2026-03-24': 'RED', '2026-03-25': 'WHITE' })],
      period: { fromTariffDay: '2026-03-24', toTariffDay: '2026-03-26' },
      ocpi: {
        countryCode: 'FR',
        partyId: 'OVA',
        tariffId: 'SYNTHETIC-V2',
        lastUpdated: '2026-11-30T00:00:00Z',
        vatRatePercent: '20',
      },
    });
    const v1 = projectGladysTariffToOcpi221(input(v1File));
    const v2 = projectGladysTariffToOcpi221(input(v2File));
    expect(v2.status).toBe('PARTIAL');
    expect(v2.data).toBeDefined();
    expect(v2.data).toEqual(v1.data);
  });
});

describe('Gladys v2: inherited object members are not source values', () => {
  const inherited = ['constructor', '__proto__', 'toString', 'hasOwnProperty'];
  const edited = (edit: (template: Record<string, any>) => void) => {
    const file = structuredClone(v2File) as { templates: Record<string, any>[] };
    edit(file.templates[0]!);
    return file;
  };
  const codes = (file: unknown) => {
    const result = importGladysContract(file, 'synthetic-base', '6');
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    return result.classifiedWarnings?.map((f) => f.code);
  };

  test.each(inherited)('a Tempo calendar value %s is unknown', (value) => {
    const file = edited((t) => {
      t.calendars = ['tempo'];
      t.tariff.components[0].rules.unshift({ when: { calendar: { tempo: value } }, price: 0.1 });
    });
    expect(codes(file)).toEqual(['UNKNOWN_CALENDAR_VALUE']);
  });

  test.each(inherited)('a weekday %s is malformed', (day) => {
    const file = edited((t) =>
      t.tariff.components[0].rules.unshift({ when: { weekdays: [day] }, price: 0.1 }),
    );
    expect(codes(file)).toEqual(['MALFORMED_FIELD']);
  });

  test.each(inherited)('a fixed period %s is malformed', (per) => {
    const file = edited((t) => (t.tariff.components[1].per = per));
    expect(codes(file)).toEqual(['MALFORMED_FIELD']);
  });
});

describe('Gladys v2: fields that do not reach the plan', () => {
  const edited = (edit: (template: Record<string, any>) => void) => {
    const file = structuredClone(v2File) as { templates: Record<string, any>[] };
    edit(file.templates.find((t) => t.key === 'synthetic-peak-off-peak')!);
    return file;
  };
  const findingsOf = (file: unknown) => {
    const result = importGladysContract(file, 'synthetic-peak-off-peak', '6');
    expect(result.status).toBe('PARTIAL');
    return toConversionReport(result, sourceOf('synthetic-peak-off-peak')).findings;
  };
  const display = (file: unknown) =>
    findingsOf(file).find((f) => f.code === 'DISPLAY_FIELDS_NOT_CARRIED');

  test('display texts get their own finding code, not OTHER', () => {
    const file = edited((t) => {
      t.tariff.components[0].label = { en: 'Energy' };
      t.tariff.components[1].label = { en: 'Subscription' };
      t.inputs[0].description = { en: 'Off-peak hours' };
      t.inputs[0].unit = 'h';
    });
    const finding = display(file);
    expect(finding?.category).toBe('DISPLAY_FIELD');
    expect(finding?.detail).toMatch(/components\[\]\.label/);
    expect(finding?.detail).toMatch(/inputs\[\]\.description/);
    expect(finding?.detail).toMatch(/inputs\[\]\.unit/);
    expect(findingsOf(file).map((f) => f.code)).not.toContain('OTHER');
  });

  test('a default of the off-peak input is reported, never put in the contract', () => {
    const file = edited((t) => (t.inputs[0].default = [['22:00', '06:00']]));
    const finding = findingsOf(file).find((f) => f.code === 'INPUT_DEFAULT_NOT_CARRIED');
    expect(finding?.category).toBe('UNMAPPED_FIELD');
    expect(finding?.path).toBe('/templates/1/inputs/0/default');
    expect(imported(file, 'synthetic-peak-off-peak').contract.parameters).toEqual({
      subscribedPowerKva: '6',
    });
  });

  test('a subscription with an empty when is undated', () => {
    const file = edited((t) => {
      t.tariff.components = t.tariff.components.filter(
        (c: Record<string, any>) => c.kind !== 'fixed',
      );
      t.tariff.components.push({
        key: 'subscription',
        kind: 'fixed',
        amount: 9,
        per: 'month',
        when: {},
      });
    });
    const { plan } = imported(file, 'synthetic-peak-off-peak');
    for (const v of plan.versions) {
      expect(elementsOf(v).filter(([id]) => id === 'subscription')).toEqual([
        ['subscription', '9', undefined],
      ]);
    }
  });
});

describe('Gladys v2: hostile input never throws', () => {
  const template = () =>
    structuredClone(readFixture('sources', 'gladys', 'contracts-v2.synthetic-6kva.json')) as {
      templates: Record<string, any>[];
    };
  const withBase = (edit: (t: Record<string, any>) => void) => {
    const file = template();
    edit(file.templates[0]!);
    return file;
  };
  test.each([
    ['null', null],
    ['a string', 'templates'],
    ['templates null', { templates: null }],
    ['a template array', { templates: [[]] }],
    ['a 1e308 price', withBase((t) => (t.tariff.components[0].fallback.price = 1e308))],
    ['a NaN-like price', withBase((t) => (t.tariff.components[0].fallback.price = 'NaN'))],
    [
      'a parsed __proto__ member',
      JSON.parse(
        JSON.stringify(template()).replace('"pricing_mode"', '"__proto__":{"x":1},"pricing_mode"'),
      ),
    ],
    [
      'a parsed __proto__ condition',
      withBase((t) =>
        t.tariff.components[0].rules.unshift(
          JSON.parse('{"when":{"__proto__":{"weekdays":["mon"]}},"price":0.1}'),
        ),
      ),
    ],
    ['a null rule', withBase((t) => t.tariff.components[0].rules.unshift(null))],
    ['a null when', withBase((t) => (t.tariff.components[0].rules[0].when = null))],
    ['null inputs', withBase((t) => (t.inputs = [null]))],
    ['a null component', withBase((t) => t.tariff.components.push(null))],
  ] as const)('%s: UNSUPPORTED or a schema-valid plan', (_label, file) => {
    const result = importGladysContract(file, 'synthetic-base', '6');
    if (result.status === 'UNSUPPORTED') {
      expect(result.data).toBeUndefined();
      expect(result.classifiedWarnings?.length).toBeGreaterThan(0);
    } else {
      schemaValid('tariff-plan', result.data!.plan);
      schemaValid('contract', result.data!.contract);
    }
  });
});

describe('Gladys v2: unsupported input', () => {
  const base = () =>
    structuredClone(readFixture('sources', 'gladys', 'contracts-v2.synthetic-6kva.json')) as {
      templates: Record<string, unknown>[];
      calendars: unknown[];
    };
  /** The synthetic BASE template, changed by `edit`. */
  const edited = (edit: (template: Record<string, any>) => void) => {
    const file = base();
    edit(file.templates[0]!);
    return file;
  };
  const energy = (t: Record<string, any>) => t.tariff.components[0];

  test.each([
    ['a missing key', base(), 'other', 'MISSING_CONTRACT_KEY'],
    ['a missing variant', base(), 'synthetic-base', 'MISSING_SUBSCRIBED_POWER', '9'],
    [
      'a duplicated template',
      { templates: [base().templates[0], base().templates[0]], calendars: [] },
      'synthetic-base',
      'DUPLICATED_TEMPLATE',
    ],
    [
      'a template that is not an object',
      { templates: [42], calendars: [] },
      'x',
      'NOT_A_GLADYS_V2_FILE',
    ],
    [
      'another pricing mode',
      edited((t) => (t.pricing_mode = 'spot')),
      'synthetic-base',
      'UNSUPPORTED_PRICING_MODE',
    ],
    [
      'another tariff version',
      edited((t) => (t.tariff.tariff_version = 2)),
      'synthetic-base',
      'UNSUPPORTED_TARIFF_VERSION',
    ],
    [
      'a power in kW',
      edited((t) => (t.power_unit = 'kW')),
      'synthetic-base',
      'UNSUPPORTED_POWER_UNIT',
    ],
    [
      'a power that is not the variant',
      edited((t) => (t.subscribed_power = 9)),
      'synthetic-base',
      'SUBSCRIBED_POWER_MISMATCH',
    ],
    [
      'a malformed version',
      edited((t) => (t.version = '08/2026')),
      'synthetic-base',
      'MALFORMED_FIELD',
    ],
    [
      'an unknown time zone',
      edited((t) => (t.timezone = 'Mars/Olympus')),
      'synthetic-base',
      'MALFORMED_FIELD',
    ],
    [
      'a lowercase currency',
      edited((t) => (t.currency = 'euro')),
      'synthetic-base',
      'MALFORMED_FIELD',
    ],
    [
      'a tax component',
      edited((t) =>
        t.tariff.components.push({ key: 'vat', kind: 'tax', rate: 20, applies_to: ['energy'] }),
      ),
      'synthetic-base',
      'UNSUPPORTED_COMPONENT',
    ],
    [
      'two consumption components',
      edited((t) => t.tariff.components.push({ ...energy(t), key: 'energy-2' })),
      'synthetic-base',
      'UNSUPPORTED_COMPONENT',
    ],
    [
      'a months condition',
      edited((t) => energy(t).rules.unshift({ when: { months: [1] }, price: 0.1 })),
      'synthetic-base',
      'UNSUPPORTED_CONDITION',
    ],
    [
      'a not_calendar condition',
      edited((t) =>
        energy(t).rules.unshift({ when: { not_calendar: { tempo: 'red' } }, price: 0.1 }),
      ),
      'synthetic-base',
      'UNSUPPORTED_CONDITION',
    ],
    [
      'a price read from a calendar',
      edited((t) => (energy(t).fallback = { price_from_calendar: 'spot' })),
      'synthetic-base',
      'UNSUPPORTED_PRICE',
    ],
    [
      'a negative price',
      edited((t) => (energy(t).fallback.price = -0.1)),
      'synthetic-base',
      'MALFORMED_FIELD',
    ],
    [
      'a string price',
      edited((t) => (energy(t).fallback.price = '0.2')),
      'synthetic-base',
      'MALFORMED_FIELD',
    ],
    [
      'no consumption rule and no fallback',
      edited((t) => {
        energy(t).rules = [];
        delete energy(t).fallback;
      }),
      'synthetic-base',
      'MISSING_ENERGY_PRICE',
    ],
    [
      'only dated rules and no fallback: the latest version has no energy price',
      edited((t) => delete energy(t).fallback),
      'synthetic-base',
      'MISSING_ENERGY_PRICE',
    ],
    [
      'a zero fallback price, the upstream mark of a range without consumption row',
      edited((t) => (energy(t).fallback.price = 0)),
      'synthetic-base',
      'MISSING_ENERGY_PRICE',
    ],
    [
      'a zero rule price',
      edited((t) => (energy(t).rules[0].price = 0)),
      'synthetic-base',
      'MISSING_ENERGY_PRICE',
    ],
    [
      'a price above 1e30',
      edited((t) => (energy(t).fallback.price = 1e31)),
      'synthetic-base',
      'MALFORMED_FIELD',
    ],
    [
      'a price below 1e-30',
      edited((t) => (energy(t).fallback.price = 1e-31)),
      'synthetic-base',
      'MALFORMED_FIELD',
    ],
    [
      'a subscription amount of the largest JSON number',
      edited((t) => (t.tariff.components[1].amount = Number.MAX_VALUE)),
      'synthetic-base',
      'MALFORMED_FIELD',
    ],
    [
      'a rule priced per MWh',
      edited((t) => (energy(t).rules[0].unit = 'MWh')),
      'synthetic-base',
      'UNKNOWN_MEMBER',
    ],
    [
      'a rule price multiplier',
      edited((t) => (energy(t).rules[0].multiplier = 1.2)),
      'synthetic-base',
      'UNSUPPORTED_PRICE',
    ],
    [
      'a fallback price offset',
      edited((t) => (energy(t).fallback.offset = 0.01)),
      'synthetic-base',
      'UNSUPPORTED_PRICE',
    ],
    [
      'an unknown member of the consumption component',
      edited((t) => (energy(t).unit = 'MWh')),
      'synthetic-base',
      'UNKNOWN_MEMBER',
    ],
    [
      'a subscription in another currency',
      edited((t) => (t.tariff.components[1].currency = 'USD')),
      'synthetic-base',
      'UNKNOWN_MEMBER',
    ],
    ['a template VAT rate', edited((t) => (t.vat = 20)), 'synthetic-base', 'UNKNOWN_MEMBER'],
    [
      'an unknown member of the tariff',
      edited((t) => (t.tariff.rounding = 2)),
      'synthetic-base',
      'UNKNOWN_MEMBER',
    ],
    [
      'an unknown member of a date range',
      edited((t) => (energy(t).rules[0].when.dates.until = '2026-07-31')),
      'synthetic-base',
      'UNKNOWN_MEMBER',
    ],
    [
      'an unknown member of the off-peak input',
      edited((t) =>
        t.inputs.push({ key: 'off_peak_slots', type: 'time_intervals', grid_minutes: 15 }),
      ),
      'synthetic-base',
      'UNKNOWN_MEMBER',
    ],
    [
      'an offset time zone',
      edited((t) => (t.timezone = '+01:00')),
      'synthetic-base',
      'MALFORMED_FIELD',
    ],
    ['an empty contract key', edited((t) => (t.key = '')), '', 'INVALID_CONTRACT_KEY'],
    [
      'an off-peak input the template does not declare',
      edited((t) =>
        energy(t).rules.unshift({ when: { time: '{{input:off_peak_slots}}' }, price: 0.1 }),
      ),
      'synthetic-base',
      'MALFORMED_FIELD',
    ],
    [
      'overlapping dated blocks',
      edited((t) =>
        energy(t).rules.push({
          price: 0.3,
          when: { dates: { from: '2026-07-01', to: '2026-07-31' } },
        }),
      ),
      'synthetic-base',
      'OVERLAPPING_VERSIONS',
    ],
    [
      'a dated block reaching into the latest version',
      edited((t) => (energy(t).rules[0].when.dates.to = '2026-08-15')),
      'synthetic-base',
      'OVERLAPPING_VERSIONS',
    ],
    [
      'a subscription priced by weekday',
      edited((t) => (t.tariff.components[1].when = { weekdays: ['mon'] })),
      'synthetic-base',
      'UNSUPPORTED_CONDITION',
    ],
    [
      'a subscription straddling two versions',
      edited((t) => (t.tariff.components[3].when.dates.to = '2026-09-30')),
      'synthetic-base',
      'SUBSCRIPTION_DATES_MISMATCH',
    ],
    [
      'a subscription from a template input',
      edited((t) => (t.tariff.components[1].amount = '{{input:subscription}}')),
      'synthetic-base',
      'UNSUPPORTED_TEMPLATE_INPUT',
    ],
    [
      'another template input',
      edited((t) => t.inputs.push({ key: 'subscription', type: 'number', required: true })),
      'synthetic-base',
      'UNSUPPORTED_TEMPLATE_INPUT',
    ],
    [
      'an unknown calendar',
      edited((t) => {
        t.calendars = ['ejp'];
        energy(t).rules.unshift({ when: { calendar: { ejp: 'peak' } }, price: 0.1 });
      }),
      'synthetic-base',
      'UNKNOWN_CALENDAR',
    ],
    [
      'an unknown Tempo colour',
      edited((t) => {
        t.calendars = ['tempo'];
        energy(t).rules.unshift({ when: { calendar: { tempo: 'purple' } }, price: 0.1 });
      }),
      'synthetic-base',
      'UNKNOWN_CALENDAR_VALUE',
    ],
  ] as const)('%s', (_label, file, key, code, kva?: string) => {
    const result = importGladysContract(file, key, kva ?? '6');
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    const report = toConversionReport(result, sourceOf(key));
    expect(report.findings.map((f) => f.code)).toEqual([code]);
  });
});
