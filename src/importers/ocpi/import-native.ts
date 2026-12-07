import { lossless, refused, type ConversionResult } from '../../domain/conversion.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';
import type { Tariff221 } from '../../ocpi/v221/types.ts';
import { ocpiSchemaFindings, parseOcpiSource, type OcpiTariffSource } from './protocol.ts';
import { preserveNativeOcpiTariff221, preserveNativeOcpiTariff221Source } from './preservation.ts';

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
export type { NativeOcpiTariff221, OcpiTariffSource };

/**
 * Imports an already parsed OCPI 2.2.1 tariff. A tariff that does not match
 * the OCPI schema is refused with one `OCPI_SCHEMA_INVALID` finding per error.
 */
export function importNativeOcpiTariff221(json: unknown): ConversionResult<NativeOcpiTariff221> {
  const findings = ocpiSchemaFindings(json);
  if (findings.length > 0) return refused(findings);
  return lossless(preserveNativeOcpiTariff221(json as Tariff221));
}

/**
 * Imports an OCPI 2.2.1 tariff from its raw text: UTF-8 bytes, or a string.
 * Prices are read from their source lexemes, so they are exact whatever
 * their number of digits. Bytes that are not UTF-8 and text that is not
 * JSON are refused with an `OCPI_JSON_INVALID` finding; a schema-invalid
 * tariff as by `importNativeOcpiTariff221`.
 */
export function importNativeOcpiTariff221Source(
  source: OcpiTariffSource,
): ConversionResult<NativeOcpiTariff221> {
  const read = parseOcpiSource(source);
  if ('findings' in read) return refused(read.findings);
  const findings = ocpiSchemaFindings(read.parsed.json);
  if (findings.length > 0) return refused(findings);
  return lossless(preserveNativeOcpiTariff221Source(read.parsed));
}
