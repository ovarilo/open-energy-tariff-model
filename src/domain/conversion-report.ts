import type { ConversionStatus } from './conversion.ts';
import type { SpecVersion } from './pivot-common.ts';

/**
 * Conversion report of the Energy Tariff Pivot 0.1
 * (`spec/schemas/0.1/conversion-report.schema.json`, specification §12): the
 * outcome of an import or an export and every feature it did not carry,
 * approximated or assumed.
 */

export const REPORT_STATUSES = [
  'LOSSLESS',
  'PARTIAL',
  'UNSUPPORTED',
] as const satisfies readonly ConversionStatus[];

/** Kinds of findings (§12.2). */
export const FINDING_CATEGORIES = [
  'UNSUPPORTED_FEATURE',
  'UNMAPPED_FIELD',
  'ASSUMPTION',
  'MISSING_DATA',
  'PRECISION_LOSS',
  'LICENSING',
] as const;
export type FindingCategory = (typeof FINDING_CATEGORIES)[number];

export interface ConversionReport {
  readonly specVersion: SpecVersion;
  readonly status: ConversionStatus;
  readonly source: ConversionReportSource;
  readonly findings: readonly ConversionFinding[];
}

export interface ConversionReportSource {
  readonly format: string;
  readonly sourceId: string;
  readonly revision?: string;
  readonly licence: string;
}

export interface ConversionFinding {
  /** Stable machine-readable code defined by the converter. */
  readonly code: string;
  readonly category: FindingCategory;
  /** JSON Pointer to the concerned value in the source document. */
  readonly path?: string;
  readonly detail: string;
}
