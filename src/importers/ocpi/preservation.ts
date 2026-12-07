import { jsonNumbers } from '../../domain/json-pointer.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';
import type { Tariff221 } from '../../ocpi/v221/types.ts';
import type { ParsedOcpiSource } from './protocol.ts';

/**
 * Native OCPI 2.2.1 tariffs (charging tariffs published by a CPO) are kept
 * verbatim: they pass through unchanged. The native document holds its own
 * copy, so the caller's input cannot alter it afterwards. A parsed-object
 * input gives exactly `{ kind, tariff }`, with no `source` key.
 */
export function preserveNativeOcpiTariff221(tariff: Tariff221): NativeOcpiTariff221 {
  return { kind: 'NATIVE_OCPI_2.2.1', tariff: structuredClone(tariff) };
}

/**
 * The native document of a raw input: the parsed tariff, its bytes for the
 * passthrough, and the source lexeme of every number (prices, `vat`,
 * `step_size`, restrictions, price bounds), read once at import.
 */
export function preserveNativeOcpiTariff221Source(parsed: ParsedOcpiSource): NativeOcpiTariff221 {
  const tariff = parsed.json as Tariff221;
  const numberLexemes = new Map<string, string>();
  for (const { pointer, holder, key } of jsonNumbers(tariff)) {
    const lexeme = parsed.numberLexeme(holder, key);
    if (lexeme !== undefined) numberLexemes.set(pointer, lexeme);
  }
  return { ...preserveNativeOcpiTariff221(tariff), source: { bytes: parsed.bytes, numberLexemes } };
}
