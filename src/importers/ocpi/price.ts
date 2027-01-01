import { Decimal } from 'decimal.js';
import { isPercentage } from '../../domain/decimal-string.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';

/** OCPI 2.2.1 numbers use 4 decimals unless stated otherwise (types.asciidoc, number type). */
const OCPI_DECLARED_DECIMALS = 4;

/** Most significant fractional digits a mapped price may have. */
export const OCPI_PRICE_MAX_FRACTION_DIGITS = 30;
/** Most digits the integer part of a mapped price may have. */
export const OCPI_PRICE_MAX_INTEGER_DIGITS = 15;

/**
 * Writes an OCPI price at the scale the format declares: at least 4
 * fractional digits, more when the exact value has more significant ones,
 * never rounded. `0.25` → `0.2500`, `0.25000000` → `0.2500`, `0.12345` →
 * `0.12345`, `2.5e-1` → `0.2500`. Negative zero is written as zero.
 *
 * `lexeme` is a JSON number lexeme or the shortest round-trip form of a
 * number (`String(number)`); `decimal.js` reads it exactly.
 *
 * Returns `undefined` for a price outside the bounds (not finite, more than
 * `OCPI_PRICE_MAX_FRACTION_DIGITS` significant fractional digits, or more
 * than `OCPI_PRICE_MAX_INTEGER_DIGITS` integer digits). The bounds are
 * checked on the exponent before any formatting: a valid JSON number such as
 * `1e-1000000` would otherwise expand into a million-digit string.
 */
export function ocpiPriceAtDeclaredScale(lexeme: string): string | undefined {
  const value = new Decimal(lexeme);
  if (!value.isFinite()) return undefined;
  if (value.isZero()) return new Decimal(0).toFixed(OCPI_DECLARED_DECIMALS);
  const fractionDigits = value.decimalPlaces();
  // `e` is the exponent of the leading digit: 15 means 16 integer digits.
  if (fractionDigits > OCPI_PRICE_MAX_FRACTION_DIGITS) return undefined;
  if (value.e >= OCPI_PRICE_MAX_INTEGER_DIGITS) return undefined;
  return value.toFixed(Math.max(OCPI_DECLARED_DECIMALS, fractionDigits));
}

/** A price component's price, read for the mapping. */
export interface NativeOcpiPrice {
  /** The price at the declared scale; `undefined` when out of range. */
  readonly price: string | undefined;
  /** The text the price was read from: its source lexeme, or `String(number)`. */
  readonly lexeme: string;
}

/**
 * The price of `elements[element].price_components[component]`. Raw input
 * gives its source lexeme, so the value is exact whatever its number of
 * digits. Object input gives the shortest round-trip form of the parsed
 * number: for every value that binary64 represents both inputs give the
 * same string, but digits beyond binary64 were lost before the importer saw
 * the object, which the mapping reports as the RFC §9.1 assumption
 * `DECIMAL_FROM_JSON_NUMBER`. Callers that hold the bytes pass them.
 */
export function nativeOcpiPrice(
  native: NativeOcpiTariff221,
  element: number,
  component: number,
): NativeOcpiPrice {
  const sourced = native.source?.numberLexemes.get(
    jsonPointer('elements', element, 'price_components', component, 'price'),
  );
  const lexeme =
    sourced ?? String(native.tariff.elements[element]!.price_components[component]!.price);
  return { price: ocpiPriceAtDeclaredScale(lexeme), lexeme };
}

/** A component's `vat`, when it has one. */
export interface NativeOcpiVat {
  /** The rate as an OETM percentage; `undefined` when it is not one (RFC §9.3). */
  readonly ratePercent: string | undefined;
  /** The text the rate was read from: its source lexeme, or `String(number)`. */
  readonly lexeme: string;
}

/** The `vat` of a price component, read as {@link nativeOcpiPrice} reads its price. */
export function nativeOcpiVat(
  native: NativeOcpiTariff221,
  element: number,
  component: number,
): NativeOcpiVat | undefined {
  const { vat } = native.tariff.elements[element]!.price_components[component]!;
  if (vat === undefined) return undefined;
  const lexeme =
    native.source?.numberLexemes.get(
      jsonPointer('elements', element, 'price_components', component, 'vat'),
    ) ?? String(vat);
  const value = new Decimal(lexeme);
  // Bounded before it is written out, like a price.
  const isBounded =
    value.isFinite() && value.lte(100) && value.decimalPlaces() <= OCPI_PRICE_MAX_FRACTION_DIGITS;
  const text = isBounded && !value.isNegative() ? value.toFixed() : '';
  return { ratePercent: value.isZero() ? '0' : isPercentage(text) ? text : undefined, lexeme };
}
