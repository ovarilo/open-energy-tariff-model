import type { ConversionResult, ConversionStatus } from './conversion.ts';
import { SPEC_VERSION, type SpecVersion } from './pivot-common.ts';

/**
 * Conversion report of the Open Energy Tariff Model 0.1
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
  'DISPLAY_FIELD',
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
  /** Same values as `Provenance.licence` (§3.6). */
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

/**
 * Categories that mark a loss, the `Marks a loss` column of the table of
 * §12.2: a LOSSLESS report holds none of them (§12.3, ETP-SEM-022).
 */
const LOSS_CATEGORIES: ReadonlySet<FindingCategory> = new Set([
  'UNSUPPORTED_FEATURE',
  'UNMAPPED_FIELD',
  'MISSING_DATA',
  'PRECISION_LOSS',
]);

/** Whether a value is one of the categories of §12.2. */
export function isFindingCategory(category: unknown): category is FindingCategory {
  return (FINDING_CATEGORIES as readonly unknown[]).includes(category);
}

/**
 * Whether a finding marks a loss (§12.3), the one predicate of the LOSSLESS
 * rule for converters and ETP-SEM-022 alike. A finding whose category is
 * missing or not one of §12.2, which only an in-memory finding can carry,
 * counts as a loss, so that no loss is ever hidden.
 */
export function marksLoss(finding: { readonly category?: FindingCategory }): boolean {
  return !isFindingCategory(finding.category) || LOSS_CATEGORIES.has(finding.category);
}

/**
 * Serializes a conversion result into a 0.1 conversion report: its
 * classified warnings, then its unmapped features, in order. The status is
 * the result's own.
 *
 * @throws RangeError when a warning or an unmapped feature is not
 * classified, when a LOSSLESS result holds a finding that marks a loss, or
 * when a PARTIAL or UNSUPPORTED result holds no finding.
 */
export function toConversionReport(
  result: ConversionResult<unknown>,
  source: ConversionReportSource,
): ConversionReport {
  const classified = result.classifiedWarnings ?? [];
  for (const [i, warning] of result.warnings.entries()) {
    if (classified[i]?.detail !== warning) {
      throw new RangeError(`Warning "${warning}" is not classified.`);
    }
  }
  if (classified.length !== result.warnings.length) {
    throw new RangeError(`Warning "${classified.at(-1)?.detail}" is not classified.`);
  }
  const findings: ConversionFinding[] = [
    ...classified.map(({ code, category, path, detail }) => finding(code, category, path, detail)),
    ...result.unmappedFeatures.map(({ code, category, path, detail }) => {
      if (category === undefined) {
        throw new RangeError(`Unmapped feature ${code} (${detail}) is not classified.`);
      }
      return finding(code, category, path, detail);
    }),
  ];
  const loss = findings.find(marksLoss);
  if (result.status === 'LOSSLESS' && loss !== undefined) {
    throw new RangeError(`A LOSSLESS result holds the ${loss.category} finding ${loss.code}.`);
  }
  if (result.status !== 'LOSSLESS' && findings.length === 0) {
    throw new RangeError(`A ${result.status} result holds no finding (ETP-SEM-023).`);
  }
  return { specVersion: SPEC_VERSION, status: result.status, source, findings };
}

function finding(
  code: string,
  category: FindingCategory,
  path: string | undefined,
  detail: string,
): ConversionFinding {
  return { code, category, ...(path === undefined ? {} : { path }), detail };
}
