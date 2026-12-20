import {
  marksLoss,
  type ConversionFinding,
  type FindingCategory,
} from '../../domain/conversion-report.ts';
import {
  lossless,
  partial,
  unsupported,
  withClassifiedWarnings,
  type ConversionResult,
  type UnmappedFeature,
  type UnmappedFeatureCode,
} from '../../domain/conversion.ts';
import { DECIMAL_FROM_JSON_NUMBER, decimalFromJsonNumber } from '../../domain/json-number.ts';

/**
 * Input the importer cannot represent, with its finding; caught at the public
 * entry points and reported, never thrown to the caller.
 */
export class UnsupportedInput extends Error {
  constructor(readonly finding: ConversionFinding) {
    super(finding.detail);
  }
}

export function fail(
  code: string,
  category: FindingCategory,
  path: string | undefined,
  detail: string,
): never {
  throw new UnsupportedInput({ code, category, ...(path === undefined ? {} : { path }), detail });
}

/** A value that is not shaped as the tariff-core schema v1 says. */
export function malformed(path: string, detail: string): never {
  return fail('MALFORMED_TARIFF_CORE_DOCUMENT', 'UNSUPPORTED_FEATURE', path, detail);
}

/** Findings of one import, in the order they were met. */
export class Findings {
  readonly warnings: ConversionFinding[] = [];
  readonly unmapped: UnmappedFeature[] = [];
  /** Set by a reading that changes which price applies (§12.3 SHOULD). */
  private priceAssumption = false;

  /** A finding carried as a classified warning (assumptions, refusals, upstream losses). */
  warn(code: string, category: FindingCategory, path: string | undefined, detail: string): void {
    this.warnings.push({ code, category, ...(path === undefined ? {} : { path }), detail });
  }

  /** The §9.1 `ASSUMPTION` of a decimal read from a JSON number, once per import. */
  noteJsonNumber(path: string): void {
    if (this.warnings.some((w) => w.code === DECIMAL_FROM_JSON_NUMBER)) return;
    this.warnings.push(decimalFromJsonNumber('tariff-core', path));
  }

  /** An assumption that decides which price applies: the import is then `PARTIAL`. */
  assumePrice(code: string, path: string | undefined, detail: string): void {
    this.warn(code, 'ASSUMPTION', path, detail);
    this.priceAssumption = true;
  }

  /** A feature of the input that the plan does not carry. */
  drop(
    code: UnmappedFeatureCode,
    category: FindingCategory,
    path: string,
    detail: string,
    source = path,
  ): void {
    this.unmapped.push({ code, category, path, source, detail });
  }

  /** `LOSSLESS` when nothing marks a loss, `PARTIAL` otherwise. */
  result<T>(data: T): ConversionResult<T> {
    const loss =
      this.priceAssumption || this.unmapped.length > 0 || this.warnings.some((w) => marksLoss(w));
    return withClassifiedWarnings(
      (details) => (loss ? partial(data, this.unmapped, details) : lossless(data, details)),
      this.warnings,
    );
  }
}

/** Runs an import; an {@link UnsupportedInput} becomes an `UNSUPPORTED` result. */
export function guarded<T>(run: () => ConversionResult<T>): ConversionResult<T> {
  try {
    return run();
  } catch (error) {
    if (error instanceof UnsupportedInput) {
      return withClassifiedWarnings<T>(unsupported, [error.finding]);
    }
    throw error;
  }
}
