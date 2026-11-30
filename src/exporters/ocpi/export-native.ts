import { lossless, type ConversionResult } from '../../domain/conversion.ts';
import type { NativeOcpiTariff221 } from '../../importers/ocpi/import-native.ts';
import type { Tariff221 } from '../../ocpi/v221/types.ts';

/** Returns the verbatim tariff of a native OCPI import, as a clone. */
export function exportNativeOcpiTariff221(
  native: NativeOcpiTariff221,
): ConversionResult<Tariff221> {
  return lossless(structuredClone(native.tariff));
}
