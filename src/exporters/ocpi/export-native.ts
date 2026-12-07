import { Decimal } from 'decimal.js';
import {
  lossless,
  partial,
  withClassifiedWarnings,
  type ConversionResult,
} from '../../domain/conversion.ts';
import type { ConversionFinding } from '../../domain/conversion-report.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';
import type { Tariff221 } from '../../ocpi/v221/types.ts';

/**
 * Returns the tariff of a native OCPI import as a parsed object, in a clone.
 *
 * A tariff imported from its raw text keeps the source lexeme of each
 * price: a price whose parsed number is not that exact value (digits beyond
 * binary64, a lexeme that underflows or overflows) gives a
 * `PRICE_PRECISION_LOST` finding, and the result is PARTIAL with the data
 * still returned. Only prices are checked. For a raw-text import,
 * `exportNativeOcpiTariff221Source` is the lossless path. A tariff imported
 * as a parsed object has no lexemes, so no such loss can be detected.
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
  const findings: ConversionFinding[] = [];
  native.tariff.elements.forEach((element, i) => {
    element.price_components.forEach((component, j) => {
      const path = jsonPointer('elements', i, 'price_components', j, 'price');
      const lexeme = native.source?.priceLexemes.get(path);
      if (lexeme === undefined || holdsExactly(component.price, lexeme)) return;
      findings.push({
        code: 'PRICE_PRECISION_LOST',
        category: 'PRECISION_LOSS',
        path,
        detail: `the source price ${lexeme} parses to ${String(component.price)}; the bytes export keeps it exact`,
      });
    });
  });
  return findings;
}

function holdsExactly(price: number, lexeme: string): boolean {
  return Number.isFinite(price) && new Decimal(lexeme).eq(new Decimal(String(price)));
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
