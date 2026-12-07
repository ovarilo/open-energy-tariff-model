import { lossless, type ConversionResult } from '../../domain/conversion.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';
import type { Tariff221 } from '../../ocpi/v221/types.ts';
import { ocpiSchemaFindings, refused } from './protocol.ts';
import { preserveNativeOcpiTariff221 } from './preservation.ts';

/**
 * Entry points of the native OCPI 2.2.1 importer. The module is split into
 * `protocol.ts` (OCPI checks), `preservation.ts` (the native document kept
 * for passthrough) and `mapping.ts` (native tariff → pivot plan).
 */

export {
  NATIVE_OCPI_221_FORMAT,
  nativeOcpiToTariffPlan,
  type NativeOcpiMappingOptions,
} from './mapping.ts';
export type { NativeOcpiTariff221 };

/**
 * Imports an already parsed OCPI 2.2.1 tariff. A tariff that does not match
 * the OCPI schema is refused with one `OCPI_SCHEMA_INVALID` finding per error.
 */
export function importNativeOcpiTariff221(json: unknown): ConversionResult<NativeOcpiTariff221> {
  const findings = ocpiSchemaFindings(json);
  if (findings.length > 0) return refused(findings);
  return lossless(preserveNativeOcpiTariff221(json as Tariff221));
}
