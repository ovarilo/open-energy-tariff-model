import type { ConversionFinding, FindingCategory } from './conversion-report.ts';

/**
 * Outcome of an import, a resolution or an export.
 *
 * - `LOSSLESS`: every feature of the input is represented in `data`.
 * - `PARTIAL`: `data` is usable but some features were not represented or were
 *   approximated; each one is named in `unmappedFeatures` or `warnings`.
 * - `UNSUPPORTED`: no usable `data` could be produced; `warnings` says why.
 */
export type ConversionStatus = 'LOSSLESS' | 'PARTIAL' | 'UNSUPPORTED';

/** A feature of the input that the output does not carry. */
export interface UnmappedFeature {
  /** Stable machine-readable code, for example `FIXED_SUBSCRIPTION_CHARGE`. */
  readonly code: UnmappedFeatureCode;
  /** Where the feature lives in the input, for example a component id. */
  readonly source: string;
  readonly detail: string;
  /** Finding category, set where the feature is reported (needed by `toConversionReport`). */
  readonly category?: FindingCategory;
  /** JSON Pointer to the feature in the input document. */
  readonly path?: string;
}

export type UnmappedFeatureCode =
  | 'FIXED_SUBSCRIPTION_CHARGE'
  | 'DISPUTED_PRICE'
  | 'UNKNOWN_SUBSCRIPTION_PRICE'
  | 'UNKNOWN_POWER_PRICE'
  | 'CONDITIONAL_CREDIT'
  | 'TAXES'
  | 'PRICE_SCOPE'
  | 'POWER_BASED_CHARGE'
  | 'EXTERNAL_CALENDAR_DEPENDENCY'
  | 'EXTERNAL_INDEX_DEPENDENCY'
  | 'CONSUMPTION_TIERS'
  | 'PRICING_RESTRICTION'
  | 'SOURCE_IDENTIFIER'
  | 'EFFECTIVE_DATES'
  | 'PRICE_PRECISION'
  | 'NON_ENERGY_DIMENSION'
  | 'OTHER';

export interface ConversionResult<T> {
  readonly status: ConversionStatus;
  readonly data?: T;
  readonly warnings: readonly string[];
  readonly unmappedFeatures: readonly UnmappedFeature[];
  /**
   * The finding of each warning, in the order of `warnings`, when the step
   * that emitted them classified them. Not carried by `withFindingsOf`.
   */
  readonly classifiedWarnings?: readonly ConversionFinding[];
}

/**
 * A result whose warnings are the details of `classified`, which it keeps;
 * each finding's `detail` is the warning.
 */
export function withClassifiedWarnings<T>(
  build: (warnings: readonly string[]) => ConversionResult<T>,
  classified: readonly ConversionFinding[],
): ConversionResult<T> {
  return { ...build(classified.map((w) => w.detail)), classifiedWarnings: classified };
}

export function lossless<T>(data: T, warnings: readonly string[] = []): ConversionResult<T> {
  return { status: 'LOSSLESS', data, warnings, unmappedFeatures: [] };
}

export function partial<T>(
  data: T,
  unmappedFeatures: readonly UnmappedFeature[],
  warnings: readonly string[] = [],
): ConversionResult<T> {
  return { status: 'PARTIAL', data, warnings, unmappedFeatures };
}

export function unsupported<T>(
  warnings: readonly string[],
  unmappedFeatures: readonly UnmappedFeature[] = [],
): ConversionResult<T> {
  return { status: 'UNSUPPORTED', warnings, unmappedFeatures };
}

/** An `UNSUPPORTED` result whose warnings are the given classified findings. */
export function refused<T>(findings: readonly ConversionFinding[]): ConversionResult<T> {
  return withClassifiedWarnings((details) => unsupported<T>(details), findings);
}

/**
 * Combines a result with the findings of an earlier step: the status is the
 * worst of both and the findings accumulate.
 */
export function withFindingsOf<T>(
  earlier: ConversionResult<unknown>,
  later: ConversionResult<T>,
): ConversionResult<T> {
  const rank: Record<ConversionStatus, number> = { LOSSLESS: 0, PARTIAL: 1, UNSUPPORTED: 2 };
  const status = rank[earlier.status] > rank[later.status] ? earlier.status : later.status;
  const merged = {
    status,
    warnings: [...earlier.warnings, ...later.warnings],
    unmappedFeatures: [...earlier.unmappedFeatures, ...later.unmappedFeatures],
  };
  return status === 'UNSUPPORTED' || later.data === undefined
    ? merged
    : { ...merged, data: later.data };
}
