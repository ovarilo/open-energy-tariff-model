import { Decimal } from 'decimal.js';
import { jsonPointer } from '../../domain/json-pointer.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';

/** OCPI 2.2.1 numbers use 4 decimals unless stated otherwise (types.asciidoc, number type). */
const OCPI_DECLARED_DECIMALS = 4;

/**
 * Writes an OCPI price at the scale the format declares: at least 4
 * fractional digits, more when the exact value has more significant ones,
 * never rounded. `0.25` → `0.2500`, `0.25000000` → `0.2500`, `0.12345` →
 * `0.12345`, `2.5e-1` → `0.2500`. Negative zero is written as zero.
 *
 * `lexeme` is a JSON number lexeme or the shortest round-trip form of a
 * number (`String(number)`); `decimal.js` reads it exactly.
 */
export function ocpiPriceAtDeclaredScale(lexeme: string): string {
  const value = new Decimal(lexeme);
  if (value.isZero()) return new Decimal(0).toFixed(OCPI_DECLARED_DECIMALS);
  return value.toFixed(Math.max(OCPI_DECLARED_DECIMALS, value.decimalPlaces()));
}

/**
 * The price of `elements[element].price_components[component]` at the
 * declared scale. Raw input gives its source lexeme, so the value is exact
 * whatever its number of digits. Object input gives the shortest round-trip
 * form of the parsed number: for every value that binary64 represents both
 * inputs give the same string, but digits beyond binary64 were lost before
 * the importer saw the object, and nothing in it tells that they were, so
 * no finding can report it. Callers that hold the bytes pass them.
 */
export function nativeOcpiPrice(
  native: NativeOcpiTariff221,
  element: number,
  component: number,
): string {
  const lexeme = native.source?.priceLexemes.get(
    jsonPointer('elements', element, 'price_components', component, 'price'),
  );
  const price = native.tariff.elements[element]!.price_components[component]!.price;
  return ocpiPriceAtDeclaredScale(lexeme ?? String(price));
}
