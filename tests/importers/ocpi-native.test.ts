import { describe, expect, test } from 'vite-plus/test';
import { toConversionReport } from '../../src/domain/conversion-report.ts';
import type { ConversionResult } from '../../src/domain/conversion.ts';
import type { TariffPlan } from '../../src/domain/tariff-plan.ts';
import { exportNativeOcpiTariff221 } from '../../src/exporters/ocpi/export-native.ts';
import {
  importNativeOcpiTariff221,
  importNativeOcpiTariff221Source,
  NATIVE_OCPI_221_FORMAT,
  nativeOcpiToTariffPlan,
  type NativeOcpiTariff221,
} from '../../src/importers/ocpi/import-native.ts';
import { resolvePlan } from '../../src/resolution/resolve-tariff.ts';
import { validatePivotSemantics } from '../../src/validation/pivot/semantic.ts';
import { readFixture } from '../support/fixtures.ts';
import { dataOf, nativeFindingRows, nativeReport } from '../support/ocpi-native.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const fixture = () => readFixture('ocpi', 'native-charging-tariff.v221.json');

function imported(json: unknown): NativeOcpiTariff221 {
  return dataOf(importNativeOcpiTariff221(json));
}

const importedFixture = () => imported(fixture());

/** The fixture with a validity window that starts and ends at a local midnight. */
const windowed = () =>
  imported({
    ...(fixture() as object),
    start_date_time: '2026-03-28T23:00:00Z',
    end_date_time: '2026-04-30T22:00:00Z',
  });

/** The fixture with every optional tariff field and a start off local midnight. */
const everyField = () =>
  imported({
    ...(fixture() as object),
    tariff_alt_url: 'https://example.com/tariffs/synth-ac-22',
    min_price: { excl_vat: 1, incl_vat: 1.2 },
    max_price: { excl_vat: 40, incl_vat: 48 },
    energy_mix: { is_green_energy: true },
    start_date_time: '2026-03-28T12:00:00Z',
  });

/** A tariff whose only ENERGY element is restricted by date. */
const dated = () =>
  imported({
    country_code: 'FR',
    party_id: 'OVA',
    id: 'DATED',
    currency: 'EUR',
    elements: [
      {
        price_components: [{ type: 'ENERGY', price: 0.3, step_size: 1 }],
        restrictions: { start_date: '2026-06-01' },
      },
    ],
    last_updated: '2026-11-30T00:00:00Z',
  });

/** A clean tariff: one plain ENERGY element, no VAT, a start at local midnight. */
const minimal = () =>
  imported({
    country_code: 'FR',
    party_id: 'OVA',
    id: 'MIN',
    currency: 'EUR',
    start_date_time: '2026-03-28T23:00:00Z',
    elements: [{ price_components: [{ type: 'ENERGY', price: 0.3, step_size: 1 }] }],
    last_updated: '2026-11-30T00:00:00Z',
  });

/** The semantic findings of a schema-valid plan; fails when the plan is absent. */
function validPlan(plan: TariffPlan | undefined) {
  expect(plan).toBeDefined();
  return validatePivotSemantics({ plan: schemaValid('tariff-plan', plan) }, consumer);
}

describe('native OCPI 2.2.1 passthrough', () => {
  test('imports a valid tariff verbatim', () => {
    const json = fixture();
    const result = importNativeOcpiTariff221(json);
    expect(result.status).toBe('LOSSLESS');
    expect(result.data?.kind).toBe('NATIVE_OCPI_2.2.1');
    expect(result.data?.tariff).toEqual(json);
    expect(result.data?.tariff).not.toBe(json);
  });

  test('round-trips byte-identically, restrictions and step_size included', () => {
    const json = fixture();
    const exported = exportNativeOcpiTariff221(importedFixture());
    expect(exported.status).toBe('LOSSLESS');
    expect(exported.data).toEqual(json);
    expect(JSON.stringify(exported.data)).toBe(JSON.stringify(json));
    expect(exported.data?.elements[2]?.restrictions).toEqual({
      day_of_week: ['SATURDAY', 'SUNDAY'],
      min_kwh: 20,
    });
    expect(exported.data?.elements[5]?.price_components[0]?.step_size).toBe(900);
  });

  test('exports a clone that cannot alter the imported tariff', () => {
    const native = importedFixture();
    const exported = exportNativeOcpiTariff221(native);
    exported.data?.elements.pop();
    expect(native.tariff.elements).toHaveLength(6);
  });

  test('refuses a tariff that does not match the OCPI 2.2.1 schema', () => {
    const result = importNativeOcpiTariff221({ ...(fixture() as object), currency: 'euro' });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings.join('\n')).toContain('currency');
  });

  // Characterization: rating consumers receive these objects as they are, so
  // a parsed-object import and its export keep their exact shape.
  test('keeps the result shape of a parsed-object import and of its export', () => {
    const json = fixture();
    const result = importNativeOcpiTariff221(json);
    expect(result).toStrictEqual({
      status: 'LOSSLESS',
      data: { kind: 'NATIVE_OCPI_2.2.1', tariff: json },
      warnings: [],
      unmappedFeatures: [],
    });
    expect(exportNativeOcpiTariff221(result.data!)).toStrictEqual({
      status: 'LOSSLESS',
      data: json,
      warnings: [],
      unmappedFeatures: [],
    });
  });

  test('reports every schema error as a classified finding with its JSON Pointer', () => {
    const { elements: _elements, ...withoutElements } = fixture() as Record<string, unknown>;
    const result = importNativeOcpiTariff221({ ...withoutElements, currency: 'euro' });
    expect(result.status).toBe('UNSUPPORTED');
    const report = nativeReport(result, 'invalid');
    expect(report.status).toBe('UNSUPPORTED');
    expect(report.findings.length).toBeGreaterThanOrEqual(2);
    for (const finding of report.findings) {
      expect(finding).toMatchObject({ code: 'OCPI_SCHEMA_INVALID', category: 'UNMAPPED_FIELD' });
      expect(finding.path).toBeDefined();
    }
    expect(report.findings.map((finding) => finding.path)).toEqual(
      expect.arrayContaining(['', '/currency']),
    );
  });

  test('reports a non-object input at the document root', () => {
    const result = importNativeOcpiTariff221('not a tariff');
    const report = nativeReport(result, 'invalid');
    expect(report.findings).toEqual([
      expect.objectContaining({
        code: 'OCPI_SCHEMA_INVALID',
        category: 'UNMAPPED_FIELD',
        path: '',
      }),
    ]);
  });
});

describe('nativeOcpiToTariffPlan', () => {
  const options = { timeZone: 'Europe/Paris', offer: 'Synthetic AC 22 kW' };

  test('maps every ENERGY element in OCPI order and names everything else', () => {
    const result = nativeOcpiToTariffPlan(importedFixture(), options);
    expect(result.status).toBe('PARTIAL');
    const features = result.unmappedFeatures.map(({ code, source }) => [code, source]);
    expect(features).toEqual(
      expect.arrayContaining([
        ['NON_ENERGY_DIMENSION', 'elements[0].price_components[0]'],
        ['PRICING_RESTRICTION', 'elements[1].price_components[0].step_size'],
        ['PRICING_RESTRICTION', 'elements[2].restrictions.min_kwh'],
        ['PRICING_RESTRICTION', 'elements[3].restrictions.min_kwh'],
        ['PRICING_RESTRICTION', 'elements[3].restrictions.max_kwh'],
        ['NON_ENERGY_DIMENSION', 'elements[4].price_components[0]'],
        ['PRICING_RESTRICTION', 'elements[4].restrictions.min_power'],
        ['PRICING_RESTRICTION', 'elements[4].restrictions.max_duration'],
        ['NON_ENERGY_DIMENSION', 'elements[5].price_components[0]'],
        ['PRICING_RESTRICTION', 'elements[5].restrictions.min_duration'],
        ['OTHER', 'type'],
        ['TAXES', 'elements[*].price_components[*].vat'],
      ]),
    );
    // A display field is a warning, so that a LOSSLESS result would keep it (RFC §12.1).
    expect(features).not.toContainEqual(['OTHER', 'tariff_alt_text']);
    expect(result.classifiedWarnings).toContainEqual(
      expect.objectContaining({
        code: 'OTHER',
        category: 'DISPLAY_FIELD',
        path: '/tariff_alt_text',
      }),
    );
    expect(features).not.toContainEqual([
      'PRICING_RESTRICTION',
      'elements[2].restrictions.day_of_week',
    ]);
    expect(
      result.unmappedFeatures.find((f) => f.source === 'elements[4].price_components[0]'),
    ).toMatchObject({ detail: expect.stringContaining('TIME') });
    expect(
      result.unmappedFeatures.find((f) => f.source === 'elements[5].price_components[0]'),
    ).toMatchObject({ detail: expect.stringContaining('PARKING_TIME') });

    const plan = result.data;
    expect(plan?.priceBasis).toBe('TAX_EXCLUDED');
    expect(plan?.versions).toEqual([
      {
        id: 'FR-OVA-SYNTH-AC-22@1970-01-01',
        effective: { from: '1970-01-01' },
        componentGroups: [
          {
            id: 'energy-group',
            composition: 'FIRST_MATCH',
            elements: [
              {
                id: 'elements[1].price_components[0]',
                conditions: {
                  timeWindows: [
                    { start: '22:00', end: '24:00' },
                    { start: '00:00', end: '06:00' },
                  ],
                },
                priceComponents: [{ dimension: 'ENERGY', price: '0.2500', vatRatePercent: '20' }],
              },
              {
                // min_kwh cannot be evaluated: unknown price, never a later element's.
                id: 'elements[2].price_components[0]',
                conditions: { daysOfWeek: ['SATURDAY', 'SUNDAY'] },
                priceComponents: [{ dimension: 'ENERGY', price: null, vatRatePercent: '20' }],
              },
              {
                id: 'elements[3].price_components[0]',
                conditions: {
                  daysOfWeek: [
                    'MONDAY',
                    'TUESDAY',
                    'WEDNESDAY',
                    'THURSDAY',
                    'FRIDAY',
                    'SATURDAY',
                    'SUNDAY',
                  ],
                },
                priceComponents: [{ dimension: 'ENERGY', price: null, vatRatePercent: '20' }],
              },
            ],
          },
        ],
      },
    ]);
    expect(result.warnings.join('\n')).toContain('1970-01-01');
    expect(validPlan(plan)).toEqual([]);
  });

  test('prices the fixture at night and leaves the kWh-restricted day price unknown', () => {
    const plan = nativeOcpiToTariffPlan(importedFixture(), options).data!;
    const schedule = resolvePlan({
      plan,
      observations: [],
      period: { fromTariffDay: '2026-08-07', toTariffDay: '2026-08-08' },
    }).data!;

    expect(schedule.intervals.map((i) => [i.startTime, i.endTime, i.pricePerKwh])).toEqual([
      ['00:00', '06:00', '0.2500'],
      ['22:00', '24:00', '0.2500'],
    ]);
    expect(
      schedule.gaps.map((g) => [g.reason, g.start.slice(11, 16), g.end.slice(11, 16)]),
    ).toEqual([['UNKNOWN_PRICE', '06:00', '22:00']]);
  });

  test('takes the version dates from the validity window in the given time zone', () => {
    const result = nativeOcpiToTariffPlan(windowed(), options);
    expect(result.data?.versions[0]?.effective).toEqual({ from: '2026-03-29', to: '2026-05-01' });
    expect(result.classifiedWarnings?.map((w) => w.code)).toEqual([
      'DECIMAL_FROM_JSON_NUMBER',
      'NO_MATCH_IS_FREE',
      'OTHER',
      'LAST_UPDATED_AS_PUBLISHED_AT',
    ]);
    expect(validPlan(result.data)).toEqual([]);
  });

  test('keeps ENERGY elements restricted by date with an unknown price', () => {
    const result = nativeOcpiToTariffPlan(dated(), options);
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures.map(({ code, source }) => [code, source])).toEqual([
      ['EFFECTIVE_DATES', 'elements[0].restrictions.start_date'],
    ]);
    expect(result.data?.versions[0]?.componentGroups[0]?.elements).toEqual([
      {
        id: 'elements[0].price_components[0]',
        priceComponents: [{ dimension: 'ENERGY', price: null }],
      },
    ]);
    expect(validPlan(result.data)).toEqual([]);
  });
});

describe('nativeOcpiToTariffPlan: conversion report (D11)', () => {
  const options = { timeZone: 'Europe/Paris', offer: 'Synthetic AC 22 kW' };
  const lossCategories = [
    'UNSUPPORTED_FEATURE',
    'UNMAPPED_FIELD',
    'MISSING_DATA',
    'PRECISION_LOSS',
  ];
  const report = (native: NativeOcpiTariff221) =>
    toConversionReport(nativeOcpiToTariffPlan(native, options), {
      format: NATIVE_OCPI_221_FORMAT,
      sourceId: `${native.tariff.country_code}-${native.tariff.party_id}-${native.tariff.id}`,
      licence: 'No licence stated by the source; no reuse right is implied',
    });
  const findings = (native: NativeOcpiTariff221) =>
    report(native).findings.map(({ code, category, path }) => [code, category, path]);

  test('classifies every finding of the fixture', () => {
    expect(findings(importedFixture())).toEqual([
      ['DECIMAL_FROM_JSON_NUMBER', 'ASSUMPTION', '/elements/1/price_components/0/price'],
      ['NO_MATCH_IS_FREE', 'UNSUPPORTED_FEATURE', '/elements'],
      ['OTHER', 'DISPLAY_FIELD', '/tariff_alt_text'],
      ['OPEN_START_DATE', 'UNSUPPORTED_FEATURE', undefined],
      ['LAST_UPDATED_AS_PUBLISHED_AT', 'ASSUMPTION', '/last_updated'],
      ['NON_ENERGY_DIMENSION', 'UNSUPPORTED_FEATURE', '/elements/0/price_components/0'],
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/1/price_components/0/step_size'],
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/2/restrictions/min_kwh'],
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/2/price_components/0/step_size'],
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/3/restrictions/min_kwh'],
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/3/restrictions/max_kwh'],
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/3/price_components/0/step_size'],
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/4/restrictions/min_power'],
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/4/restrictions/max_duration'],
      ['NON_ENERGY_DIMENSION', 'UNSUPPORTED_FEATURE', '/elements/4/price_components/0'],
      ['PRICING_RESTRICTION', 'UNSUPPORTED_FEATURE', '/elements/5/restrictions/min_duration'],
      ['NON_ENERGY_DIMENSION', 'UNSUPPORTED_FEATURE', '/elements/5/price_components/0'],
      ['TAXES', 'UNMAPPED_FIELD', undefined],
      ['OTHER', 'UNMAPPED_FIELD', '/type'],
    ]);
  });

  test('maps a clean tariff as LOSSLESS, with only assumptions (RFC §9.1, last_updated)', () => {
    const converted = report(minimal());

    expect(converted.status).toBe('LOSSLESS');
    expect(findings(minimal())).toEqual([
      ['DECIMAL_FROM_JSON_NUMBER', 'ASSUMPTION', '/elements/0/price_components/0/price'],
      ['LAST_UPDATED_AS_PUBLISHED_AT', 'ASSUMPTION', '/last_updated'],
    ]);
    expect(
      validatePivotSemantics({ report: schemaValid('conversion-report', converted) }, consumer),
    ).toEqual([]);
  });

  test('classifies the tariff fields, price bounds and a validity window off midnight', () => {
    expect(findings(everyField())).toEqual(
      expect.arrayContaining([
        ['OTHER', 'DISPLAY_FIELD', '/tariff_alt_url'],
        ['OTHER', 'UNSUPPORTED_FEATURE', '/min_price'],
        ['OTHER', 'UNSUPPORTED_FEATURE', '/max_price'],
        ['EFFECTIVE_DATES', 'PRECISION_LOSS', '/start_date_time'],
      ]),
    );
    expect(validPlan(nativeOcpiToTariffPlan(everyField(), options).data)).toEqual([]);
  });

  test('classifies a dated element, mapped with an unknown price', () => {
    expect(findings(dated())).toEqual([
      ['DECIMAL_FROM_JSON_NUMBER', 'ASSUMPTION', '/elements/0/price_components/0/price'],
      ['NO_MATCH_IS_FREE', 'UNSUPPORTED_FEATURE', '/elements'],
      ['OPEN_START_DATE', 'UNSUPPORTED_FEATURE', undefined],
      ['LAST_UPDATED_AS_PUBLISHED_AT', 'ASSUMPTION', '/last_updated'],
      ['EFFECTIVE_DATES', 'UNSUPPORTED_FEATURE', '/elements/0/restrictions/start_date'],
    ]);
  });

  test('classifies the absence of any ENERGY price as unsupported', () => {
    const flatOnly = imported({
      ...(minimal().tariff as object),
      elements: [{ price_components: [{ type: 'FLAT', price: 1, step_size: 1 }] }],
    });
    expect(findings(flatOnly)).toEqual([
      ['NO_ENERGY_COMPONENT', 'UNSUPPORTED_FEATURE', undefined],
      ['NON_ENERGY_DIMENSION', 'UNSUPPORTED_FEATURE', '/elements/0/price_components/0'],
    ]);
    expect(report(flatOnly).status).toBe('UNSUPPORTED');
  });

  test.each([
    ['the fixture', importedFixture, 'PARTIAL'],
    ['the fixture with a validity window', windowed, 'PARTIAL'],
    ['the fixture with every tariff field', everyField, 'PARTIAL'],
    ['a dated tariff', dated, 'PARTIAL'],
  ] as const)('%s reports %s, as its categories require', (_label, native, status) => {
    const converted = report(native());

    expect(converted.status).toBe(status);
    expect(converted.findings.some((f) => lossCategories.includes(f.category))).toBe(true);
    expect(
      validatePivotSemantics({ report: schemaValid('conversion-report', converted) }, consumer),
    ).toEqual([]);
  });
});

describe('impossible OCPI DateTime values', () => {
  // The schema pattern bounds each part, not the calendar: 30 February and
  // 31 April match it but name no instant.
  const fields = [
    ['last_updated', '2024-02-30T00:00:00Z'],
    ['start_date_time', '2024-04-31T00:00:00Z'],
    ['end_date_time', '2024-02-30T00:00:00'],
  ] as const;
  const withField = (field: string, value: string) => ({
    ...(minimal().tariff as object),
    [field]: value,
  });
  const findingsOf = (result: ConversionResult<unknown>) =>
    nativeFindingRows(result, 'impossible-date-time');

  test.each(fields)('refuses %s = %s in a parsed object', (field, value) => {
    const result = importNativeOcpiTariff221(withField(field, value));
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(findingsOf(result)).toEqual([['OCPI_SCHEMA_INVALID', 'UNMAPPED_FIELD', `/${field}`]]);
  });

  test.each(fields)('refuses %s = %s in a raw source', (field, value) => {
    const result = importNativeOcpiTariff221Source(JSON.stringify(withField(field, value)));
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(findingsOf(result)).toEqual([['OCPI_SCHEMA_INVALID', 'UNMAPPED_FIELD', `/${field}`]]);
  });

  test('reports one finding per impossible field', () => {
    const tariff = Object.fromEntries(fields.map(([field, value]) => [field, value]));
    const result = importNativeOcpiTariff221({ ...(minimal().tariff as object), ...tariff });
    expect(findingsOf(result)).toEqual(
      fields.map(([field]) => ['OCPI_SCHEMA_INVALID', 'UNMAPPED_FIELD', `/${field}`]),
    );
  });

  test.each(fields)(
    'nativeOcpiToTariffPlan refuses %s = %s in a hand-built native tariff, without throwing',
    (field, value) => {
      const native = {
        kind: 'NATIVE_OCPI_2.2.1',
        tariff: withField(field, value),
      } as unknown as NativeOcpiTariff221; // built by hand, bypassing the import
      const result = nativeOcpiToTariffPlan(native, {
        timeZone: 'Europe/Paris',
        offer: 'Synthetic offer',
      });
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(findingsOf(result)).toEqual([['OCPI_SCHEMA_INVALID', 'UNMAPPED_FIELD', `/${field}`]]);
    },
  );
});

describe('nativeOcpiToTariffPlan: VAT rates (RFC §9.3)', () => {
  const converted = (...vats: readonly (number | undefined)[]) =>
    nativeOcpiToTariffPlan(
      imported({
        country_code: 'FR',
        party_id: 'OVA',
        id: 'VAT',
        currency: 'EUR',
        start_date_time: '2026-03-28T23:00:00Z',
        elements: [
          {
            price_components: vats.map((vat) => ({
              type: 'ENERGY',
              price: 0.3,
              ...(vat === undefined ? {} : { vat }),
              step_size: 1,
            })),
          },
        ],
        last_updated: '2026-11-30T00:00:00Z',
      }),
      { timeZone: 'Europe/Paris', offer: 'VAT' },
    );
  const component = (result: ReturnType<typeof converted>) =>
    result.data?.versions[0]?.componentGroups[0]?.elements[0]?.priceComponents[0];
  const taxes = (result: ReturnType<typeof converted>) =>
    result.unmappedFeatures.find(({ code }) => code === 'TAXES')?.detail;

  test.each([
    [0, '0'],
    [5.5, '5.5'],
    [100, '100'],
  ])('carries %d %% and reports nothing', (vat, vatRatePercent) => {
    const result = converted(vat);
    expect(result.status).toBe('LOSSLESS');
    expect(component(result)).toMatchObject({ price: '0.3000', vatRatePercent });
  });

  test('leaves an absent rate out', () => {
    expect(component(converted(undefined))).not.toHaveProperty('vatRatePercent');
  });

  test('reports a rate above 100 %, which is no percentage', () => {
    const result = converted(120);
    expect(component(result)).not.toHaveProperty('vatRatePercent');
    expect(taxes(result)).toContain('120 %');
  });

  test('chooses no rate when OCPI does not say which component applies', () => {
    const result = converted(5.5, 20);
    expect(component(result)).toEqual({ dimension: 'ENERGY', price: null });
    expect(taxes(result)).toContain('5.5 %, 20 %');
  });
});
