import { Decimal } from 'decimal.js';
import {
  lossless,
  partial,
  withClassifiedWarnings,
  type ConversionResult,
} from '../../domain/conversion.ts';
import type { ConversionFinding } from '../../domain/conversion-report.ts';
import { jsonNumbers } from '../../domain/json-pointer.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';
import type { Tariff221 } from '../../ocpi/v221/types.ts';

/**
 * Returns the tariff of a native OCPI import as a parsed object, in a clone.
 *
 * A tariff imported from its raw text keeps the source lexeme of every JSON
 * number: prices, `vat`, `step_size`, the restriction numbers and the price
 * bounds alike. A number whose parsed value is not that exact value (digits
 * beyond binary64, an integer above 2^53, a lexeme that underflows or
 * overflows) gives a `NUMBER_PRECISION_LOST` finding at its JSON Pointer,
 * and the result is PARTIAL with the data still returned. A lexeme that
 * differs only in scale or notation (`0.2500`, `5e-1`) is the same value
 * and gives none. For a raw-text import, `exportNativeOcpiTariff221Source`
 * is the lossless path.
 *
 * Limit: a tariff imported as a parsed object has no lexemes. Its digits
 * beyond binary64 were lost before the importer saw it, so no loss can be
 * detected and its object export is always LOSSLESS.
 */
export function exportNativeOcpiTariff221(
  native: NativeOcpiTariff221,
): ConversionResult<Tariff221> {
  const tariff = structuredClone(native.tariff);
  const findings = precisionLosses(native);
  return findings.length === 0
    ? lossless(tariff)
    : withClassifiedWarnings((details) => partial(tariff, [], details), findings);
}

function precisionLosses(native: NativeOcpiTariff221): ConversionFinding[] {
  const lexemes = native.source?.numberLexemes;
  if (lexemes === undefined) return [];
  return jsonNumbers(native.tariff).flatMap(({ pointer, value }) => {
    const lexeme = lexemes.get(pointer);
    if (lexeme === undefined || holdsExactly(value, lexeme)) return [];
    return [
      {
        code: 'NUMBER_PRECISION_LOST',
        category: 'PRECISION_LOSS',
        path: pointer,
        detail: `the source number ${lexeme} parses to ${String(value)}; the bytes export keeps it exact`,
      },
    ];
  });
}

function holdsExactly(value: number, lexeme: string): boolean {
  return Number.isFinite(value) && new Decimal(lexeme).eq(new Decimal(String(value)));
}

/**
 * Returns the tariff of a native OCPI import as UTF-8 bytes, in a copy the
 * caller may change. A tariff imported from its raw text gives back the
 * bytes it was read from, byte order mark included; for a string input,
 * those are the string's UTF-8 encoding. A tariff imported as a parsed
 * object gives the UTF-8 of its JSON: its original text is not known, so
 * there is no byte promise.
 */
export function exportNativeOcpiTariff221Source(
  native: NativeOcpiTariff221,
): ConversionResult<Uint8Array> {
  const bytes = native.source?.bytes;
  return lossless(
    bytes === undefined ? new TextEncoder().encode(JSON.stringify(native.tariff)) : bytes.slice(),
  );
}
