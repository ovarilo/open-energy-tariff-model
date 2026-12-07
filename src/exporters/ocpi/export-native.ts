import { lossless, type ConversionResult } from '../../domain/conversion.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';
import type { Tariff221 } from '../../ocpi/v221/types.ts';

/** Returns the verbatim tariff of a native OCPI import, as a clone. */
export function exportNativeOcpiTariff221(
  native: NativeOcpiTariff221,
): ConversionResult<Tariff221> {
  return lossless(structuredClone(native.tariff));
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
