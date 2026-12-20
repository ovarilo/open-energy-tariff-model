import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import type { ConversionResult } from '../../src/domain/conversion.ts';
import { planContentHash, versionContentHash } from '../../src/domain/identity.ts';
import type { TariffPlan } from '../../src/domain/tariff-plan.ts';
import {
  exportNativeOcpiTariff221,
  exportNativeOcpiTariff221Source,
} from '../../src/exporters/ocpi/export-native.ts';
import {
  importNativeOcpiTariff221,
  importNativeOcpiTariff221Source,
  nativeOcpiToTariffPlan,
  type NativeOcpiTariff221,
} from '../../src/importers/ocpi/import-native.ts';
import {
  OCPI_PRICE_MAX_FRACTION_DIGITS,
  OCPI_PRICE_MAX_INTEGER_DIGITS,
  ocpiPriceAtDeclaredScale,
} from '../../src/importers/ocpi/price.ts';
import { fixturePath } from '../support/fixtures.ts';
import {
  dataOf,
  nativeReport,
  syntheticMappingOptions as options,
} from '../support/ocpi-native.ts';

// Synthetic tariffs written for these tests (CC0-1.0, like fixtures/).

const fixtureBytes = () =>
  new Uint8Array(readFileSync(fixturePath('ocpi', 'native-charging-tariff.v221.json')));

/** A one-element ENERGY tariff whose price is written as `priceLexeme`. */
const tariffText = (priceLexeme: string) =>
  `{"country_code":"FR","party_id":"OVA","id":"SRC","currency":"EUR",` +
  `"start_date_time":"2026-03-28T23:00:00Z",` +
  `"elements":[{"price_components":[{"type":"ENERGY","price":${priceLexeme},"step_size":1}]}],` +
  `"last_updated":"2026-11-30T00:00:00Z"}`;

const native = (result: ConversionResult<NativeOcpiTariff221>) => dataOf(result);

function plan(result: ConversionResult<NativeOcpiTariff221>): TariffPlan {
  return dataOf(nativeOcpiToTariffPlan(native(result), options));
}

const energyPrices = (tariffPlan: TariffPlan) =>
  tariffPlan.versions.flatMap((version) =>
    version.componentGroups.flatMap((group) =>
      group.elements.flatMap((element) => element.priceComponents.map((c) => c.price)),
    ),
  );

const report = (result: ConversionResult<unknown>) => nativeReport(result, 'source-test');

const utf8 = (text: string) => new TextEncoder().encode(text);
const BOM = [0xef, 0xbb, 0xbf];

describe('OCPI price at the declared scale (rule D)', () => {
  test.each([
    ['0.25', '0.2500'],
    ['1', '1.0000'],
    ['0.12345', '0.12345'],
    ['0.25000000', '0.2500'],
    ['0.123450', '0.12345'],
    ['2.5e-1', '0.2500'],
    ['1E2', '100.0000'],
    ['-0.5', '-0.5000'],
    ['-0', '0.0000'],
    ['0', '0.0000'],
    ['0.12345678901234567890', '0.1234567890123456789'],
    ['1.000000000000000000001', '1.000000000000000000001'],
  ])('%s is written %s', (lexeme, expected) => {
    expect(ocpiPriceAtDeclaredScale(lexeme)).toBe(expected);
  });

  test.each([
    [`0.${'1'.repeat(OCPI_PRICE_MAX_FRACTION_DIGITS)}`, `0.${'1'.repeat(30)}`],
    [`${'9'.repeat(OCPI_PRICE_MAX_INTEGER_DIGITS)}.5`, '999999999999999.5000'],
  ])('%s is at the bound and written %s', (lexeme, expected) => {
    expect(ocpiPriceAtDeclaredScale(lexeme)).toBe(expected);
  });

  test.each([
    '1e1000000',
    '1e-1000000',
    '2.5E+20',
    `0.${'1'.repeat(31)}`,
    '1000000000000000',
    String(1e308),
  ])('%s is out of range and not formatted', (lexeme) => {
    expect(ocpiPriceAtDeclaredScale(lexeme)).toBeUndefined();
  });
});

describe('OCPI prices out of range', () => {
  const outOfRange = (result: ConversionResult<NativeOcpiTariff221>) => {
    const started = performance.now();
    const mapped = nativeOcpiToTariffPlan(native(result), options);
    const elapsed = performance.now() - started;
    expect(mapped.status).toBe('PARTIAL');
    expect(energyPrices(mapped.data!)).toEqual([null]);
    expect(report(mapped).findings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'PRICE_OUT_OF_RANGE',
          category: 'UNSUPPORTED_FEATURE',
          path: '/elements/0/price_components/0/price',
        }),
      ]),
    );
    // No price is expanded into a huge string, so the mapping stays fast.
    expect(JSON.stringify(mapped).length).toBeLessThan(5000);
    expect(elapsed).toBeLessThan(1000);
  };

  test.each(['1e-1000000', '2.5E+20', `0.${'1'.repeat(31)}`])(
    'raw %s gives an unknown price and a finding',
    (lexeme) => {
      const result = importNativeOcpiTariff221Source(tariffText(lexeme));
      expect(result.status).toBe('LOSSLESS');
      outOfRange(result);
    },
  );

  // JSON.parse reads this lexeme as Infinity, which the OCPI schema refuses
  // before any mapping: the import itself is UNSUPPORTED, with a classified
  // finding on the price.
  test('raw 1e1000000 is refused at import, on the price', () => {
    const started = performance.now();
    const result = importNativeOcpiTariff221Source(tariffText('1e1000000'));
    expect(performance.now() - started).toBeLessThan(1000);
    expect(result.status).toBe('UNSUPPORTED');
    expect(report(result).findings).toEqual([
      expect.objectContaining({
        code: 'OCPI_SCHEMA_INVALID',
        category: 'UNMAPPED_FIELD',
        path: '/elements/0/price_components/0/price',
      }),
    ]);
  });

  test('an object price of 1e308 gives an unknown price and a finding', () => {
    const result = importNativeOcpiTariff221(JSON.parse(tariffText('1e308')));
    expect(result.status).toBe('LOSSLESS');
    outOfRange(result);
  });
});

describe('importNativeOcpiTariff221Source', () => {
  test('reads prices from their source lexemes, string or UTF-8 bytes', () => {
    const text = tariffText('0.12345678901234567890');
    expect(energyPrices(plan(importNativeOcpiTariff221Source(text)))).toEqual([
      '0.1234567890123456789',
    ]);
    expect(energyPrices(plan(importNativeOcpiTariff221Source(utf8(text))))).toEqual([
      '0.1234567890123456789',
    ]);
  });

  // Digits beyond binary64 survive only in raw text: a parsed object already
  // lost them, and nothing in it tells that it did, so no finding is emitted.
  test('object input of digits beyond binary64 keeps only its shortest round-trip form', () => {
    const text = tariffText('0.12345678901234567890');
    const result = importNativeOcpiTariff221(JSON.parse(text));
    expect(result.status).toBe('LOSSLESS');
    const mapped = nativeOcpiToTariffPlan(native(result), options);
    expect(energyPrices(mapped.data!)).toEqual(['0.12345678901234568']);
    expect(mapped.unmappedFeatures.map((f) => f.code)).not.toContain('PRICE_PRECISION');
  });

  test.each(['0.25', '0.250', '0.25000000', '2.5e-1', '25E-2'])(
    'raw %s and its parsed object give the same plan and hashes',
    (lexeme) => {
      const text = tariffText(lexeme);
      const fromText = plan(importNativeOcpiTariff221Source(text));
      const fromObject = plan(importNativeOcpiTariff221(JSON.parse(text)));
      expect(energyPrices(fromText)).toEqual(['0.2500']);
      expect(fromText).toStrictEqual(fromObject);
      expect(planContentHash(fromText)).toBe(planContentHash(fromObject));
      expect(versionContentHash(fromText.versions[0]!)).toBe(
        versionContentHash(fromObject.versions[0]!),
      );
    },
  );

  test('the fixture gives the same plan and hashes from its bytes and its parsed object', () => {
    const bytes = fixtureBytes();
    const fromBytes = nativeOcpiToTariffPlan(
      native(importNativeOcpiTariff221Source(bytes)),
      options,
    );
    const fromObject = nativeOcpiToTariffPlan(
      native(importNativeOcpiTariff221(JSON.parse(new TextDecoder().decode(bytes)))),
      options,
    );
    // Only the object input says it read parsed numbers (RFC §9.1).
    expect(fromBytes.data).toStrictEqual(fromObject.data);
    expect(fromBytes.status).toBe(fromObject.status);
    expect(fromObject.classifiedWarnings).toStrictEqual([
      expect.objectContaining({ code: 'DECIMAL_FROM_JSON_NUMBER', category: 'ASSUMPTION' }),
      ...(fromBytes.classifiedWarnings ?? []),
    ]);
    expect(planContentHash(fromBytes.data!)).toBe(planContentHash(fromObject.data!));
    expect(versionContentHash(fromBytes.data!.versions[0]!)).toBe(
      versionContentHash(fromObject.data!.versions[0]!),
    );
  });

  test('ignores a leading BOM for parsing, in bytes and in text', () => {
    const text = tariffText('0.3');
    const fromBytes = importNativeOcpiTariff221Source(new Uint8Array([...BOM, ...utf8(text)]));
    const fromText = importNativeOcpiTariff221Source(`${String.fromCodePoint(0xfeff)}${text}`);
    expect(fromBytes.status).toBe('LOSSLESS');
    expect(fromText.status).toBe('LOSSLESS');
    expect(native(fromBytes).tariff).toEqual(JSON.parse(text));
    expect(native(fromText).tariff).toEqual(JSON.parse(text));
  });

  test.each([
    ['invalid UTF-8', new Uint8Array([0x7b, 0xff, 0x7d])],
    ['invalid JSON bytes', utf8('{"id": ')],
    ['invalid JSON text', '{"id": '],
    ['an empty input', ''],
  ])('refuses %s with one classified OCPI_JSON_INVALID finding', (_name, source) => {
    const result = importNativeOcpiTariff221Source(source);
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(report(result).findings).toEqual([
      expect.objectContaining({ code: 'OCPI_JSON_INVALID', category: 'UNMAPPED_FIELD', path: '' }),
    ]);
  });

  test('refuses a schema-invalid source with located findings', () => {
    const result = importNativeOcpiTariff221Source(tariffText('"0.25"'));
    expect(report(result).findings).toEqual([
      expect.objectContaining({
        code: 'OCPI_SCHEMA_INVALID',
        category: 'UNMAPPED_FIELD',
        path: '/elements/0/price_components/0/price',
      }),
    ]);
  });

  describe('on a runtime without the source text of numbers', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    test('refuses the source rather than reading prices through binary floating point', () => {
      const parse = JSON.parse;
      vi.spyOn(JSON, 'parse').mockImplementation((text, reviver) =>
        parse(
          text,
          reviver === undefined
            ? undefined
            : function (this: unknown, key: string, value: unknown) {
                return reviver.call(this, key, value);
              },
        ),
      );
      const result = importNativeOcpiTariff221Source(tariffText('0.25'));
      expect(result.status).toBe('UNSUPPORTED');
      expect(report(result).findings).toEqual([
        expect.objectContaining({
          code: 'OCPI_NUMBER_SOURCE_UNAVAILABLE',
          category: 'UNSUPPORTED_FEATURE',
        }),
      ]);
    });
  });
});

describe('exportNativeOcpiTariff221Source (passthrough of the original bytes)', () => {
  /** Indented text with non-ASCII characters and a price written `0.250`. */
  const prettyText = [
    '{',
    '  "country_code": "FR", "party_id": "OVA", "id": "BYTES", "currency": "EUR",',
    '  "tariff_alt_text": [{ "language": "fr", "text": "Tarif nuit été – €/kWh" }],',
    '  "elements": [',
    '    { "price_components": [{ "type": "ENERGY", "price": 0.250, "step_size": 1 }] }',
    '  ],',
    '  "last_updated": "2026-11-30T00:00:00Z"',
    '}',
    '',
  ].join('\n');

  test('returns the original bytes, byte order mark included', () => {
    const bytes = new Uint8Array([...BOM, ...utf8(prettyText)]);
    const exported = exportNativeOcpiTariff221Source(
      native(importNativeOcpiTariff221Source(bytes)),
    );
    expect(exported.status).toBe('LOSSLESS');
    expect(exported.data).toEqual(bytes);
    expect(new TextDecoder('utf-8', { ignoreBOM: true }).decode(exported.data)).toContain(
      '"price": 0.250,',
    );
  });

  test('keeps its own copy of the bytes, on import and on export', () => {
    const bytes = utf8(prettyText);
    const original = bytes.slice();
    const imported = native(importNativeOcpiTariff221Source(bytes));
    bytes.fill(0x20);
    const first = exportNativeOcpiTariff221Source(imported).data!;
    expect(first).toEqual(original);
    first.fill(0x20);
    expect(exportNativeOcpiTariff221Source(imported).data).toEqual(original);
    expect(imported.tariff.id).toBe('BYTES');
  });

  test('re-emits a string input as its UTF-8 encoding', () => {
    const exported = exportNativeOcpiTariff221Source(
      native(importNativeOcpiTariff221Source(prettyText)),
    );
    expect(exported.data).toEqual(utf8(prettyText));
  });

  // No byte promise for object input: the original text is not known.
  test('serializes a parsed-object input as the UTF-8 of its JSON', () => {
    const json = JSON.parse(prettyText);
    const exported = exportNativeOcpiTariff221Source(native(importNativeOcpiTariff221(json)));
    expect(exported.status).toBe('LOSSLESS');
    expect(exported.data).toEqual(utf8(JSON.stringify(json)));
  });

  test.each(['0.2500', '1e-1', '2.5E+20'])(
    'a raw price of %s parses to its exact value: the object export is LOSSLESS',
    (lexeme) => {
      const exported = exportNativeOcpiTariff221(
        native(importNativeOcpiTariff221Source(tariffText(lexeme))),
      );
      expect(exported.status).toBe('LOSSLESS');
      expect(exported.classifiedWarnings ?? []).toEqual([]);
    },
  );

  // JSON.parse reads 1e400 as Infinity, which the import refuses: it never
  // reaches the object export. 1e-400 is the closest reachable out-of-range
  // lexeme: it parses to 0.
  test('a raw price of 1e400 is refused at import', () => {
    expect(importNativeOcpiTariff221Source(tariffText('1e400')).status).toBe('UNSUPPORTED');
  });

  test.each(['0.123456789012345678', '1e-400'])(
    'a raw price of %s that its number does not hold makes the object export PARTIAL',
    (lexeme) => {
      const parsed = Number(lexeme);
      const exported = exportNativeOcpiTariff221(
        native(importNativeOcpiTariff221Source(tariffText(lexeme))),
      );
      expect(exported.status).toBe('PARTIAL');
      expect(exported.data!.elements[0]!.price_components[0]!.price).toBe(parsed);
      expect(report(exported).findings).toEqual([
        {
          code: 'NUMBER_PRECISION_LOST',
          category: 'PRECISION_LOSS',
          path: '/elements/0/price_components/0/price',
          detail: expect.stringContaining(lexeme),
        },
      ]);
    },
  );

  /** A tariff whose `vat`, `min_kwh`, `max_duration` and `min_price.excl_vat` are the given lexemes. */
  const numbersText = ({ vat = '20', minKwh = '1', maxDuration = '3600', minPrice = '0.5' }) =>
    `{"country_code":"FR","party_id":"OVA","id":"NUM","currency":"EUR",` +
    `"min_price":{"excl_vat":${minPrice},"incl_vat":0.6},` +
    `"elements":[{"price_components":[{"type":"ENERGY","price":0.25,"vat":${vat},"step_size":1}],` +
    `"restrictions":{"min_kwh":${minKwh},"max_duration":${maxDuration}}}],` +
    `"last_updated":"2026-11-30T00:00:00Z"}`;

  test.each([
    ['max_duration', { maxDuration: '9007199254740993' }, '/elements/0/restrictions/max_duration'],
    ['min_kwh', { minKwh: '1.12345678901234567890' }, '/elements/0/restrictions/min_kwh'],
    ['vat', { vat: '20.000000000000000001' }, '/elements/0/price_components/0/vat'],
    ['min_price.excl_vat', { minPrice: '0.123456789012345678' }, '/min_price/excl_vat'],
  ])(
    'a raw %s that its number does not hold makes the object export PARTIAL',
    (_label, lexemes, path) => {
      const exported = exportNativeOcpiTariff221(
        native(importNativeOcpiTariff221Source(numbersText(lexemes))),
      );
      const lexeme = Object.values(lexemes)[0]!;
      expect(exported.status).toBe('PARTIAL');
      expect(report(exported).findings).toEqual([
        {
          code: 'NUMBER_PRECISION_LOST',
          category: 'PRECISION_LOSS',
          path,
          detail: expect.stringContaining(lexeme),
        },
      ]);
    },
  );

  test('numbers that differ from their lexeme only in scale give no finding', () => {
    const exported = exportNativeOcpiTariff221(
      native(
        importNativeOcpiTariff221Source(
          numbersText({
            vat: '20.0000',
            minKwh: '1.2500',
            maxDuration: '3600.0',
            minPrice: '5e-1',
          }),
        ),
      ),
    );
    expect(exported.status).toBe('LOSSLESS');
    expect(exported.classifiedWarnings ?? []).toEqual([]);
  });

  test('an object input has no lexemes: no number is reported, the export is LOSSLESS', () => {
    const text = numbersText({ maxDuration: '9007199254740993', vat: '20.000000000000000001' });
    const exported = exportNativeOcpiTariff221(native(importNativeOcpiTariff221(JSON.parse(text))));
    expect(exported.status).toBe('LOSSLESS');
    expect(exported.classifiedWarnings ?? []).toEqual([]);
  });

  test('the raw import keeps the lexeme of every number, keyed by JSON Pointer', () => {
    const imported = native(
      importNativeOcpiTariff221Source(numbersText({ maxDuration: '9007199254740993' })),
    );
    expect(Object.fromEntries(imported.source!.numberLexemes)).toEqual({
      '/min_price/excl_vat': '0.5',
      '/min_price/incl_vat': '0.6',
      '/elements/0/price_components/0/price': '0.25',
      '/elements/0/price_components/0/vat': '20',
      '/elements/0/price_components/0/step_size': '1',
      '/elements/0/restrictions/min_kwh': '1',
      '/elements/0/restrictions/max_duration': '9007199254740993',
    });
  });

  test('a non-finite parsed price of a raw input is a precision loss', () => {
    const imported = native(importNativeOcpiTariff221Source(tariffText('1')));
    const broken: NativeOcpiTariff221 = {
      ...imported,
      tariff: {
        ...imported.tariff,
        elements: [{ price_components: [{ type: 'ENERGY', price: Infinity, step_size: 1 }] }],
      },
    };
    expect(exportNativeOcpiTariff221(broken).status).toBe('PARTIAL');
  });

  test('an object input has no lexemes: its object export is LOSSLESS', () => {
    const exported = exportNativeOcpiTariff221(
      native(importNativeOcpiTariff221(JSON.parse(tariffText('0.123456789012345678')))),
    );
    expect(exported.status).toBe('LOSSLESS');
  });

  test('leaves the parsed-object passthrough of a raw input unchanged', () => {
    const exported = exportNativeOcpiTariff221(native(importNativeOcpiTariff221Source(prettyText)));
    expect(exported).toStrictEqual({
      status: 'LOSSLESS',
      data: JSON.parse(prettyText),
      warnings: [],
      unmappedFeatures: [],
    });
  });
});
