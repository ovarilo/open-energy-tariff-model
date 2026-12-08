import type { ConversionResult } from '../../domain/conversion.ts';
import { isRecord, type GladysImport, type GladysImportOptions } from './shared.ts';
import { GLADYS_V1_FORMAT, importGladysV1Contract } from './v1.ts';
import { GLADYS_V2_FORMAT, importGladysV2Template } from './v2.ts';

/**
 * Entry point of the Gladys Assistant energy-contracts importer: detects the
 * release asset format (`contracts.json` v1 or `contracts-v2.json` v2) and
 * imports one contract key at one subscribed power from it.
 */

export type GladysFormat = typeof GLADYS_V1_FORMAT | typeof GLADYS_V2_FORMAT;

/**
 * The format of a parsed Gladys release asset, or `undefined` when it is not a
 * JSON object. A `templates` array marks v2 (`{ templates, calendars }`); any
 * other object is read as v1 (`{ "<key>": { "<kVA>": [row, …] } }`), whose
 * values are objects, so a v1 key named `templates` is never mistaken for v2.
 */
export function detectGladysFormat(file: unknown): GladysFormat | undefined {
  if (!isRecord(file)) return undefined;
  return Array.isArray(file.templates) ? GLADYS_V2_FORMAT : GLADYS_V1_FORMAT;
}

/**
 * Imports one contract key at one subscribed power (`kva`, the v1 power key or
 * the v2 template `variant`) from a Gladys v1 or v2 file, detected by
 * {@link detectGladysFormat}. Never throws: malformed or unknown input yields
 * an `UNSUPPORTED` result. Every warning is classified (`classifiedWarnings`).
 */
export function importGladysContract(
  file: unknown,
  key: string,
  kva: string,
  options: GladysImportOptions = {},
): ConversionResult<GladysImport> {
  return detectGladysFormat(file) === GLADYS_V2_FORMAT
    ? importGladysV2Template(file, key, kva, options)
    : importGladysV1Contract(file, key, kva, options);
}
