import type { ConversionFinding } from '../../domain/conversion-report.ts';
import {
  unsupported,
  withClassifiedWarnings,
  type ConversionResult,
} from '../../domain/conversion.ts';
import { ocpiTariff221SchemaIssues } from '../../validation/ocpi/validate-tariff.ts';

/**
 * OCPI protocol checks of a native tariff: the OCPI 2.2.1 JSON Schema only.
 * Whether the pivot can carry the tariff is the mapping's concern, and the
 * projection coverage checks of `validateOcpiTariff221` stay with the
 * exporter (#35).
 */

/** A value that does not match the OCPI 2.2.1 tariff schema is not carried. */
const SCHEMA_INVALID = ['OCPI_SCHEMA_INVALID', 'UNMAPPED_FIELD'] as const;

/** One classified finding per schema error, located by JSON Pointer; empty when valid. */
export function ocpiSchemaFindings(json: unknown): readonly ConversionFinding[] {
  const [code, category] = SCHEMA_INVALID;
  return ocpiTariff221SchemaIssues(json).map((issue) => ({
    code,
    category,
    path: issue.path,
    detail: issue.message,
  }));
}

/** An `UNSUPPORTED` result whose warnings are the given classified findings. */
export function refused<T>(findings: readonly ConversionFinding[]): ConversionResult<T> {
  return withClassifiedWarnings((details) => unsupported<T>(details), findings);
}
