import { describe, expect, test } from 'vite-plus/test';
import { exportNativeOcpiTariff221 } from '../../src/exporters/ocpi/export-native.ts';
import {
  importNativeOcpiTariff221,
  nativeOcpiToTariffDefinition,
  type NativeOcpiTariff221,
} from '../../src/importers/ocpi/import-native.ts';
import { readFixture, validateAgainst } from '../support/fixtures.ts';

const fixture = () => readFixture('ocpi', 'native-charging-tariff.v221.json');

function importedFixture(): NativeOcpiTariff221 {
  const result = importNativeOcpiTariff221(fixture());
  if (result.data === undefined) throw new Error(result.warnings.join('\n'));
  return result.data;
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
});

describe('nativeOcpiToTariffDefinition', () => {
  const options = { timeZone: 'Europe/Paris', offer: 'Synthetic AC 22 kW' };

  test('maps only the plain ENERGY element and names everything else', () => {
    const result = nativeOcpiToTariffDefinition(importedFixture(), options);
    expect(result.status).toBe('PARTIAL');
    const features = result.unmappedFeatures.map(({ code, source }) => [code, source]);
    expect(features).toEqual(
      expect.arrayContaining([
        ['NON_ENERGY_DIMENSION', 'elements[0].price_components[0]'],
        ['PRICING_RESTRICTION', 'elements[1].price_components[0].step_size'],
        ['PRICING_RESTRICTION', 'elements[2].restrictions.min_kwh'],
        ['PRICING_RESTRICTION', 'elements[2].restrictions.day_of_week'],
        ['PRICING_RESTRICTION', 'elements[3].restrictions.min_kwh'],
        ['PRICING_RESTRICTION', 'elements[3].restrictions.max_kwh'],
        ['NON_ENERGY_DIMENSION', 'elements[4].price_components[0]'],
        ['PRICING_RESTRICTION', 'elements[4].restrictions.min_power'],
        ['PRICING_RESTRICTION', 'elements[4].restrictions.max_duration'],
        ['NON_ENERGY_DIMENSION', 'elements[5].price_components[0]'],
        ['PRICING_RESTRICTION', 'elements[5].restrictions.min_duration'],
        ['OTHER', 'type'],
        ['OTHER', 'tariff_alt_text'],
        ['TAXES', 'elements[*].price_components[*].vat'],
      ]),
    );
    expect(
      result.unmappedFeatures.find((f) => f.source === 'elements[4].price_components[0]'),
    ).toMatchObject({ detail: expect.stringContaining('TIME') });
    expect(
      result.unmappedFeatures.find((f) => f.source === 'elements[5].price_components[0]'),
    ).toMatchObject({ detail: expect.stringContaining('PARKING_TIME') });

    const definition = result.data;
    expect(definition?.priceBasis).toBe('TAX_EXCLUDED');
    expect(definition?.versions).toEqual([
      {
        id: 'FR-OVA-SYNTH-AC-22@1970-01-01',
        effective: { from: '1970-01-01' },
        components: [
          {
            kind: 'ENERGY',
            id: 'elements[1].price_components[0]',
            pricePerKwh: '0.25',
            applicability: {
              timeWindows: [
                { start: '22:00', end: '24:00' },
                { start: '00:00', end: '06:00' },
              ],
            },
          },
        ],
      },
    ]);
    expect(result.warnings.join('\n')).toContain('1970-01-01');
    expect(validateAgainst('tariff-definition', definition).errors).toBe('No errors');
  });

  test('takes the version dates from the validity window in the given time zone', () => {
    const tariff = {
      ...(fixture() as object),
      start_date_time: '2026-03-28T23:00:00Z',
      end_date_time: '2026-04-30T22:00:00Z',
    };
    const native = importNativeOcpiTariff221(tariff).data;
    if (native === undefined) throw new Error('fixture variant should import');
    const result = nativeOcpiToTariffDefinition(native, options);
    expect(result.data?.versions[0]?.effective).toEqual({ from: '2026-03-29', to: '2026-05-01' });
    expect(result.warnings).toEqual([]);
  });

  test('leaves ENERGY elements restricted by date unmapped', () => {
    const tariff = {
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
    };
    const native = importNativeOcpiTariff221(tariff).data;
    if (native === undefined) throw new Error('tariff should import');
    const result = nativeOcpiToTariffDefinition(native, options);
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.unmappedFeatures.map(({ code, source }) => [code, source])).toEqual([
      ['EFFECTIVE_DATES', 'elements[0].restrictions.start_date'],
    ]);
  });
});
