import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  importGladysContract,
  toConversionReport,
  validatePivotSemantics,
  type ConversionResult,
  type GladysImport,
  type TariffElement,
  type TariffPlan,
  type TariffPlanVersion,
} from '../../src/index.ts';
import { exampleDir, readFixture, readJson } from '../support/fixtures.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const file = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');

function imported(key: string): TariffPlan {
  const result = importGladysContract(file, key, '6', {});
  expect(result.status).toBe('LOSSLESS');
  if (result.data === undefined) throw new Error('no data');
  return result.data.plan;
}

function version(plan: TariffPlan, from: string): TariffPlanVersion {
  const found = plan.versions.find((v) => v.effective.from === from);
  if (found === undefined) throw new Error(`no version from ${from}`);
  return found;
}

const elements = (v: TariffPlanVersion, dimension: 'ENERGY' | 'SUBSCRIPTION') =>
  v.componentGroups
    .flatMap((group) => group.elements)
    .filter((element) => element.priceComponents.some((c) => c.dimension === dimension));
const energy = (v: TariffPlanVersion) =>
  elements(v, 'ENERGY').map((element) => ({
    price: element.priceComponents[0]!.price,
    conditions: element.conditions,
  }));
const fixed = (v: TariffPlanVersion) =>
  elements(v, 'SUBSCRIPTION').flatMap((element: TariffElement) =>
    element.priceComponents.flatMap((c) =>
      c.dimension === 'SUBSCRIPTION' ? [{ amount: c.price, period: c.period }] : [],
    ),
  );

/** A single-key Gladys file whose rows are the given overrides of a base row. */
function fileWith(contract: string, rows: object[]): unknown {
  const row = {
    contract,
    price_type: 'consumption',
    currency: 'euro',
    start_date: '2026-08-01',
    end_date: null,
    price: 2001,
    hour_slots: null,
    day_type: null,
  };
  return { key: { '6': rows.map((override) => ({ ...row, ...override })) } };
}

describe('importGladysContract: BASE', () => {
  test('imports both versions with exact decimal prices', () => {
    const plan = imported('synthetic-base');
    expect(plan.versions.map((v) => v.id)).toEqual([
      'synthetic-base/6kVA@2026-02-01',
      'synthetic-base/6kVA@2026-08-01',
    ]);
    const prices = plan.versions.map((v) => energy(v).map((c) => [c.price, c.conditions]));
    expect(prices).toEqual([[['0.1800', undefined]], [['0.2000', undefined]]]);
  });

  test('converts the inclusive Gladys end_date into an exclusive effective.to', () => {
    const plan = imported('synthetic-base');
    expect(plan.versions.map((v) => v.effective)).toEqual([
      { from: '2026-02-01', to: '2026-08-01' },
      { from: '2026-08-01' },
    ]);
  });

  test('keeps the subscription as a monthly price with a rounding note', () => {
    const plan = imported('synthetic-base');
    const subscriptions = plan.versions.map((v) => fixed(v));
    expect(subscriptions.map((list) => list.map((c) => [c.amount, c.period]))).toEqual([
      [['15.0000', 'MONTH']],
      [['15.5000', 'MONTH']],
    ]);
    expect(plan.provenance.notes?.join(' ')).toMatch(/annual.*12.*round/i);
  });

  test('describes the source and its limits', () => {
    const plan = imported('synthetic-base');
    expect(plan).toMatchObject({
      specVersion: '0.1',
      id: 'synthetic-base/6kVA',
      name: 'synthetic-base',
      currency: 'EUR',
      timeZone: 'Europe/Paris',
      priceBasis: 'TAX_INCLUDED',
      calendarReferences: [],
      provenance: {
        format: 'gladys-energy-contracts/v1',
        sourceId: 'synthetic-base',
        licence: 'No licence stated by the source; no reuse right is implied',
      },
    });
    expect(plan.provider).toBeUndefined();
    expect(plan.versions.every((v) => v.parameters?.subscribedPowerKva === '6')).toBe(true);
    expect(plan.provenance.notes?.join(' ')).toMatch(/Europe\/Paris/);
  });

  test('pairs the plan with a contract at the imported subscribed power', () => {
    expect(importGladysContract(file, 'synthetic-base', '6', {}).data?.contract).toEqual({
      specVersion: '0.1',
      tariffPlanId: 'synthetic-base/6kVA',
      parameters: { subscribedPowerKva: '6' },
    });
  });

  test('warns that the key does not identify a supplier', () => {
    const result = importGladysContract(file, 'synthetic-base', '6', {});
    expect(result.warnings.join(' ')).toMatch(/supplier/i);
  });

  test('carries the retrieval options into the provenance', () => {
    const result = importGladysContract(file, 'synthetic-base', '6', {
      uri: 'https://example.test/contracts.json',
      retrievedAt: '2026-11-30T08:00:00Z',
    });
    expect(result.data?.plan.provenance).toMatchObject({
      uri: 'https://example.test/contracts.json',
      retrievedAt: '2026-11-30T08:00:00Z',
    });
  });

  // common.schema.json#/$defs/provenance: retrievedAt is an instant, uri a
  // `format: uri`. Each value below is one the schema rejects (#146).
  test.each([
    ['retrievedAt', '', 'INVALID_RETRIEVED_AT_OPTION'],
    ['retrievedAt', '2026-11-30', 'INVALID_RETRIEVED_AT_OPTION'],
    ['retrievedAt', '2026-02-30T00:00:00Z', 'INVALID_RETRIEVED_AT_OPTION'],
    ['uri', '', 'INVALID_URI_OPTION'],
    ['uri', 'not a uri', 'INVALID_URI_OPTION'],
    ['uri', 'https://example.com/a b', 'INVALID_URI_OPTION'],
  ])('refuses the schema-invalid option %s %j', (option, value, code) => {
    const result = importGladysContract(file, 'synthetic-base', '6', { [option]: value });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings?.map((f) => f.code)).toEqual([code]);
  });

  test.each([
    [3, '0.0003'],
    [0, '0.0000'],
    [1234567, '123.4567'],
    [Number.MAX_SAFE_INTEGER, '900719925474.0991'],
  ])('converts the integer price %d to %s exactly', (price, expected) => {
    const result = importGladysContract(fileWith('base', [{ price }]), 'key', '6', {});
    const [first] = result.data?.plan.versions ?? [];
    expect(first && energy(first)[0]?.price).toBe(expected);
  });
});

describe('importGladysContract: HP/HC', () => {
  test('imports peak and off-peak prices bound to contract time bands', () => {
    const plan = imported('synthetic-peak-off-peak');
    const bands = (from: string) =>
      energy(version(plan, from)).map((c) => [c.conditions?.contractTimeBand, c.price]);
    expect(bands('2026-02-01')).toEqual([
      ['OFF_PEAK', '0.1500'],
      ['PEAK', '0.2400'],
    ]);
    expect(bands('2026-08-01')).toEqual([
      ['OFF_PEAK', '0.1620'],
      ['PEAK', '0.2600'],
    ]);
    expect(fixed(version(plan, '2026-08-01')).map((c) => c.amount)).toEqual(['16.1000']);
  });

  test('warns that the windows come from the contract parameters', () => {
    const result = importGladysContract(file, 'synthetic-peak-off-peak', '6', {});
    expect(result.status).toBe('LOSSLESS');
    expect(result.warnings.join(' ')).toMatch(/Contract\.parameters\.offPeakWindows/);
  });
});

describe('importGladysContract: Tempo', () => {
  const plan = imported('synthetic-tempo');
  const offPeak = [
    { start: '00:00', end: '06:00' },
    { start: '22:00', end: '24:00' },
  ];
  const peak = [{ start: '06:00', end: '22:00' }];

  function priceFor(from: string, colour: string, windows: object[]) {
    return energy(version(plan, from)).find(
      (c) =>
        c.conditions?.calendarValue?.calendarId === 'FR_TEMPO' &&
        c.conditions.calendarValue.value === colour &&
        JSON.stringify(c.conditions.timeWindows) === JSON.stringify(windows),
    )?.price;
  }

  test('declares the Tempo calendar reference', () => {
    expect(plan.calendarReferences).toEqual([
      { calendarId: 'FR_TEMPO', dayStartsAt: '06:00', values: ['BLUE', 'WHITE', 'RED'] },
    ]);
  });

  test('has six energy prices per version', () => {
    expect(plan.versions.map((v) => energy(v).length)).toEqual([6, 6]);
  });

  test('BLUE off-peak', () => {
    expect(priceFor('2026-08-01', 'BLUE', offPeak)).toBe('0.1260');
    expect(priceFor('2026-02-01', 'BLUE', offPeak)).toBe('0.1200');
  });

  test('BLUE peak', () => {
    expect(priceFor('2026-08-01', 'BLUE', peak)).toBe('0.1590');
    expect(priceFor('2026-02-01', 'BLUE', peak)).toBe('0.1500');
  });

  test('WHITE off-peak', () => {
    expect(priceFor('2026-08-01', 'WHITE', offPeak)).toBe('0.1500');
    expect(priceFor('2026-02-01', 'WHITE', offPeak)).toBe('0.1440');
  });

  test('WHITE peak', () => {
    expect(priceFor('2026-08-01', 'WHITE', peak)).toBe('0.1900');
    expect(priceFor('2026-02-01', 'WHITE', peak)).toBe('0.1850');
  });

  test('RED off-peak', () => {
    expect(priceFor('2026-08-01', 'RED', offPeak)).toBe('0.1650');
    expect(priceFor('2026-02-01', 'RED', offPeak)).toBe('0.1560');
  });

  test('RED peak', () => {
    expect(priceFor('2026-08-01', 'RED', peak)).toBe('0.6300');
    expect(priceFor('2026-02-01', 'RED', peak)).toBe('0.6000');
  });

  test('keeps the subscription', () => {
    expect(plan.versions.map((v) => fixed(v).map((c) => c.amount))).toEqual([
      ['15.3000'],
      ['15.8000'],
    ]);
  });
});

describe('importGladysContract: unsupported input', () => {
  test.each([
    ['a non-object file', 'not json'],
    ['null', null],
    ['an array', []],
    ['a missing key', { other: { '6': [] } }],
    ['a missing kVA', { key: { '9': [] } }],
    ['an empty row list', { key: { '6': [] } }],
    ['rows that are not an array', { key: { '6': {} } }],
    ['a row that is not an object', { key: { '6': [42] } }],
  ])('%s', (_label, input) => {
    const result = importGladysContract(input, 'key', '6', {});
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  test.each([
    ['a decimal price', { price: 20.01 }],
    ['a string price', { price: '2001' }],
    ['a negative price', { price: -1 }],
    ['a malformed start_date', { start_date: '01/08/2026' }],
    ['an impossible end_date', { end_date: '2026-02-30' }],
    ['an end_date before start_date', { end_date: '2026-07-31' }],
    ['a missing field', { day_type: undefined }],
    ['an extra field', { comment: 'x' }],
    ['another currency', { currency: 'pound' }],
    ['an unknown price_type', { price_type: 'injection' }],
    ['hour slots on a BASE row', { hour_slots: '22:00' }],
  ])('a row with %s', (_label, override) => {
    const result = importGladysContract(fileWith('base', [override]), 'key', '6', {});
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
  });

  test('an unknown contract type is named in the warning', () => {
    const result = importGladysContract(fileWith('ejp', [{}]), 'key', '6', {});
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.warnings.join(' ')).toMatch(/ejp/);
  });

  test('an unknown Tempo day type is named in the warning', () => {
    const rows = [{ hour_slots: '06:00,06:30', day_type: 'purple' }];
    const result = importGladysContract(fileWith('edf-tempo', rows), 'key', '6', {});
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.warnings.join(' ')).toMatch(/purple/);
  });

  test('a Tempo row without explicit slots', () => {
    const rows = [{ hour_slots: 'TO_REPLACE_PEAK', day_type: 'blue' }];
    const result = importGladysContract(fileWith('edf-tempo', rows), 'key', '6', {});
    expect(result.status).toBe('UNSUPPORTED');
  });

  test('overlapping Tempo slots for one colour', () => {
    const rows = [
      { hour_slots: '06:00,06:30', day_type: 'blue' },
      { hour_slots: '06:30,07:00', day_type: 'blue', price: 1 },
    ];
    const result = importGladysContract(fileWith('edf-tempo', rows), 'key', '6', {});
    expect(result.status).toBe('UNSUPPORTED');
  });

  test('a peak-off-peak row without its placeholder', () => {
    const result = importGladysContract(fileWith('peak-off-peak', [{}]), 'key', '6', {});
    expect(result.status).toBe('UNSUPPORTED');
  });

  test('two consumption rows for one BASE version', () => {
    const result = importGladysContract(fileWith('base', [{}, { price: 1 }]), 'key', '6', {});
    expect(result.status).toBe('UNSUPPORTED');
  });

  test('overlapping versions', () => {
    const rows = [
      { start_date: '2026-02-01', end_date: '2026-08-15' },
      { start_date: '2026-08-01', end_date: null, price: 1 },
    ];
    const result = importGladysContract(fileWith('base', rows), 'key', '6', {});
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.warnings.join(' ')).toMatch(/overlap/i);
  });

  test('an open-ended version followed by another one overlaps', () => {
    const rows = [
      { start_date: '2026-02-01', end_date: null },
      { start_date: '2026-08-01', end_date: null, price: 1 },
    ];
    expect(importGladysContract(fileWith('base', rows), 'key', '6', {}).status).toBe('UNSUPPORTED');
  });

  test('mixed contract types within one key', () => {
    const rows = [{}, { contract: 'peak-off-peak', hour_slots: 'TO_REPLACE_PEAK' }];
    expect(importGladysContract(fileWith('base', rows), 'key', '6', {}).status).toBe('UNSUPPORTED');
  });
});

const keys = ['synthetic-base', 'synthetic-peak-off-peak', 'synthetic-tempo'] as const;
const example = (name: string) => readJson(join(exampleDir, name));
const sourceOf = (key: string) => ({
  format: 'gladys-energy-contracts/v1',
  sourceId: key,
  licence: 'No licence stated by the source; no reuse right is implied',
});

describe('importGladysContract: the pivot examples are its output', () => {
  test.each(keys)('%s is its tariff-plan example, valid', (key) => {
    const { plan, contract } = importGladysContract(file, key, '6', {}).data!;

    expect(plan).toEqual(example(`tariff-plan.gladys-${key}-6kva.json`));
    schemaValid('tariff-plan', plan);
    schemaValid('contract', contract);
    expect(validatePivotSemantics({ plan, contract }, consumer)).toEqual([]);
  });

  test('the HP/HC contract and conversion report are the examples', () => {
    const result = importGladysContract(file, 'synthetic-peak-off-peak', '6', {});
    const report = toConversionReport(result, sourceOf('synthetic-peak-off-peak'));

    expect(result.data?.contract).toEqual(
      example('contract.gladys-synthetic-peak-off-peak-6kva.json'),
    );
    expect(report).toEqual(example('conversion-report.gladys-synthetic-peak-off-peak-6kva.json'));
    expect(
      validatePivotSemantics({ report: schemaValid('conversion-report', report) }, consumer),
    ).toEqual([]);
  });
});

describe('importGladysContract: conversion report (D11)', () => {
  const lossCategories = [
    'UNSUPPORTED_FEATURE',
    'UNMAPPED_FIELD',
    'MISSING_DATA',
    'PRECISION_LOSS',
  ];
  const failures: [string, unknown, string][] = [
    ['a non-object file', null, 'NOT_A_GLADYS_V1_FILE'],
    ['a missing key', { other: {} }, 'MISSING_CONTRACT_KEY'],
    ['a missing kVA', { key: { '9': [] } }, 'MISSING_SUBSCRIBED_POWER'],
    ['an empty row list', { key: { '6': [] } }, 'NO_ROWS'],
    ['a row with an extra field', fileWith('base', [{ comment: 'x' }]), 'MALFORMED_ROW'],
    ['a string price', fileWith('base', [{ price: '2001' }]), 'MALFORMED_FIELD'],
    ['another currency', fileWith('base', [{ currency: 'pound' }]), 'UNSUPPORTED_CURRENCY'],
    ['an unknown contract type', fileWith('ejp', [{}]), 'UNKNOWN_CONTRACT_TYPE'],
    ['two BASE prices', fileWith('base', [{}, { price: 1 }]), 'UNSUPPORTED_ROW_LAYOUT'],
    [
      'a Tempo row without slots',
      fileWith('edf-tempo', [{ hour_slots: 'TO_REPLACE_PEAK', day_type: 'blue' }]),
      'MISSING_HOUR_SLOTS',
    ],
  ];

  const status = (result: ConversionResult<GladysImport>, key: string) => {
    const report = toConversionReport(result, sourceOf(key));
    const lost = report.findings.some((f) => lossCategories.includes(f.category));
    return { report, lost };
  };

  test.each(keys)('%s is LOSSLESS with ASSUMPTION findings only', (key) => {
    const { report, lost } = status(importGladysContract(file, key, '6', {}), key);

    expect(report.status).toBe('LOSSLESS');
    expect(lost).toBe(false);
    expect(report.findings.map((f) => [f.code, f.category])).toEqual([
      ['KEY_IS_NOT_A_SUPPLIER', 'ASSUMPTION'],
      ['TIME_ZONE_FROM_FORMAT', 'ASSUMPTION'],
      ['PRICE_BASIS_FROM_FORMAT', 'ASSUMPTION'],
      ...(key === 'synthetic-peak-off-peak' ? [['CONTRACT_TIME_BANDS', 'ASSUMPTION']] : []),
    ]);
  });

  test.each(failures)('%s is UNSUPPORTED with a %s loss', (_label, input, code) => {
    const { report, lost } = status(importGladysContract(input, 'key', '6', {}), 'key');

    expect(report.status).toBe('UNSUPPORTED');
    expect(lost).toBe(true);
    expect(report.findings.map((f) => f.code)).toEqual([code]);
  });

  test('an invalid subscribed power is reported as missing data', () => {
    const { report } = status(importGladysContract(file, 'synthetic-base', 'six', {}), 'key');

    expect(report.findings.map((f) => [f.code, f.category])).toEqual([
      ['INVALID_SUBSCRIBED_POWER', 'MISSING_DATA'],
    ]);
  });
});

describe('importGladysContract: inherited object members are not source values', () => {
  const inherited = ['constructor', '__proto__', 'toString', 'hasOwnProperty'];

  test.each(inherited)('a Tempo day_type %s is an unknown day type', (dayType) => {
    const rows = [{ hour_slots: '06:00,06:30', day_type: dayType }];
    const result = importGladysContract(fileWith('edf-tempo', rows), 'key', '6', {});
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings?.map((f) => f.code)).toEqual(['UNKNOWN_TEMPO_DAY_TYPE']);
  });

  test.each(inherited)('a contract key %s is missing from the file', (key) => {
    const result = importGladysContract(file, key, '6', {});
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings?.map((f) => f.code)).toEqual(['MISSING_CONTRACT_KEY']);
  });
});
