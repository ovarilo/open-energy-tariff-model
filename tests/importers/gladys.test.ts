import { describe, expect, test } from 'vite-plus/test';
import { importGladysContract } from '../../src/index.ts';
import type {
  EnergyCharge,
  FixedCharge,
  TariffDefinition,
  TariffVersion,
} from '../../src/index.ts';
import { readFixture, validateAgainst } from '../support/fixtures.ts';

const file = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');

function imported(key: string): TariffDefinition {
  const result = importGladysContract(file, key, '6', {});
  expect(result.status).toBe('LOSSLESS');
  if (result.data === undefined) throw new Error('no data');
  return result.data;
}

function version(tariff: TariffDefinition, from: string): TariffVersion {
  const found = tariff.versions.find((v) => v.effective.from === from);
  if (found === undefined) throw new Error(`no version from ${from}`);
  return found;
}

const energy = (v: TariffVersion) =>
  v.components.filter((c): c is EnergyCharge => c.kind === 'ENERGY');
const fixed = (v: TariffVersion) =>
  v.components.filter((c): c is FixedCharge => c.kind === 'FIXED');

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
    const tariff = imported('synthetic-base');
    expect(tariff.versions.map((v) => v.id)).toEqual([
      'synthetic-base/6kVA@2026-02-01',
      'synthetic-base/6kVA@2026-08-01',
    ]);
    const prices = tariff.versions.map((v) =>
      energy(v).map((c) => [c.pricePerKwh, c.applicability]),
    );
    expect(prices).toEqual([[['0.1800', {}]], [['0.2000', {}]]]);
  });

  test('converts the inclusive Gladys end_date into an exclusive effective.to', () => {
    const tariff = imported('synthetic-base');
    expect(tariff.versions.map((v) => v.effective)).toEqual([
      { from: '2026-02-01', to: '2026-08-01' },
      { from: '2026-08-01' },
    ]);
  });

  test('keeps the subscription as a monthly fixed charge with a rounding note', () => {
    const tariff = imported('synthetic-base');
    const subscriptions = tariff.versions.map((v) => fixed(v));
    expect(subscriptions.map((list) => list.map((c) => [c.amount, c.period]))).toEqual([
      [['15.0000', 'MONTH']],
      [['15.5000', 'MONTH']],
    ]);
    expect(subscriptions[1]?.[0]?.notes?.join(' ')).toMatch(/annual.*12.*round/i);
  });

  test('describes the source and its limits', () => {
    const tariff = imported('synthetic-base');
    expect(tariff).toMatchObject({
      id: 'synthetic-base/6kVA',
      offer: 'synthetic-base',
      currency: 'EUR',
      timeZone: 'Europe/Paris',
      priceBasis: 'TAX_INCLUDED',
      calendarDependencies: [],
      provenance: {
        format: 'gladys-energy-contracts/v1',
        sourceId: 'synthetic-base',
        licence: 'NOASSERTION',
      },
    });
    expect(tariff.supplier).toBeUndefined();
    expect(tariff.versions.every((v) => v.subscribedPowerKva === '6')).toBe(true);
    expect(tariff.provenance.notes?.join(' ')).toMatch(/Europe\/Paris/);
  });

  test('warns that the key does not identify a supplier', () => {
    const result = importGladysContract(file, 'synthetic-base', '6', {});
    expect(result.warnings.join(' ')).toMatch(/supplier/i);
  });

  test('carries the retrieval options into the provenance', () => {
    const result = importGladysContract(file, 'synthetic-base', '6', {
      uri: 'https://example.test/contracts.json',
      retrievedAt: '2026-11-30',
    });
    expect(result.data?.provenance).toMatchObject({
      uri: 'https://example.test/contracts.json',
      retrievedAt: '2026-11-30',
    });
  });

  test.each([
    [3, '0.0003'],
    [0, '0.0000'],
    [1234567, '123.4567'],
    [Number.MAX_SAFE_INTEGER, '900719925474.0991'],
  ])('converts the integer price %d to %s exactly', (price, expected) => {
    const result = importGladysContract(fileWith('base', [{ price }]), 'key', '6', {});
    const [first] = result.data?.versions ?? [];
    expect(first && energy(first)[0]?.pricePerKwh).toBe(expected);
  });
});

describe('importGladysContract: HP/HC', () => {
  test('imports peak and off-peak prices bound to contract time bands', () => {
    const tariff = imported('synthetic-peak-off-peak');
    const bands = (from: string) =>
      energy(version(tariff, from)).map((c) => [c.applicability.contractTimeBand, c.pricePerKwh]);
    expect(bands('2026-02-01')).toEqual([
      ['OFF_PEAK', '0.1500'],
      ['PEAK', '0.2400'],
    ]);
    expect(bands('2026-08-01')).toEqual([
      ['OFF_PEAK', '0.1620'],
      ['PEAK', '0.2600'],
    ]);
    expect(fixed(version(tariff, '2026-08-01')).map((c) => c.amount)).toEqual(['16.1000']);
  });

  test('warns that the windows come from the contract parameters', () => {
    const result = importGladysContract(file, 'synthetic-peak-off-peak', '6', {});
    expect(result.status).toBe('LOSSLESS');
    expect(result.warnings.join(' ')).toMatch(/ContractParameters/);
  });
});

describe('importGladysContract: Tempo', () => {
  const tariff = imported('synthetic-tempo');
  const offPeak = [
    { start: '00:00', end: '06:00' },
    { start: '22:00', end: '24:00' },
  ];
  const peak = [{ start: '06:00', end: '22:00' }];

  function priceFor(from: string, colour: string, windows: object[]): string | undefined {
    return energy(version(tariff, from)).find(
      (c) =>
        c.applicability.calendarValue?.calendar === 'FR_TEMPO' &&
        c.applicability.calendarValue.value === colour &&
        JSON.stringify(c.applicability.timeWindows) === JSON.stringify(windows),
    )?.pricePerKwh;
  }

  test('declares the Tempo calendar dependency', () => {
    expect(tariff.calendarDependencies).toEqual([
      { calendar: 'FR_TEMPO', dayStartsAt: '06:00', values: ['BLUE', 'WHITE', 'RED'] },
    ]);
  });

  test('has six energy prices per version', () => {
    expect(tariff.versions.map((v) => energy(v).length)).toEqual([6, 6]);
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
    expect(tariff.versions.map((v) => fixed(v).map((c) => c.amount))).toEqual([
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

describe('importGladysContract: golden files', () => {
  test.each(['synthetic-base', 'synthetic-peak-off-peak', 'synthetic-tempo'])('%s', (key) => {
    const tariff = imported(key);
    expect(tariff).toEqual(readFixture('ir', `${key}.6kva.json`));
    const result = validateAgainst('tariff-definition', tariff);
    expect(result.errors).toBe('No errors');
  });
});
