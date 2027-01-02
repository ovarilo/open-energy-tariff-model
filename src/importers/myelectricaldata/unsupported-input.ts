import type { ConversionFinding, FindingCategory } from '../../domain/conversion-report.ts';

/** Input the importer cannot represent; caught and reported, never thrown to the caller. */
export class UnsupportedInput extends Error {
  constructor(readonly finding: ConversionFinding) {
    super(finding.detail);
  }
}

export const MALFORMED = ['MALFORMED_FIELD', 'UNMAPPED_FIELD'] as const;

export function fail(
  [code, category]: readonly [string, FindingCategory],
  detail: string,
  path?: string,
): never {
  throw new UnsupportedInput({ code, category, ...(path === undefined ? {} : { path }), detail });
}
