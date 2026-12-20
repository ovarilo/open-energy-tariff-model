import type { ConversionFinding } from './conversion-report.ts';

/**
 * The plan fields every source must give and some sources leave unstated:
 * how an importer fills them is ADR 0004 (#141).
 */
export type ContextField = 'timeZone' | 'currency' | 'priceBasis';

const PREFIX: Readonly<Record<ContextField, string>> = {
  timeZone: 'TIME_ZONE',
  currency: 'CURRENCY',
  priceBasis: 'PRICE_BASIS',
};

/** `ASSUMPTION`: the format's own documentation fixes the value (ADR 0004 rule 2). */
export function contextFromFormat(
  field: ContextField,
  detail: string,
  path?: string,
): ConversionFinding {
  return finding(`${PREFIX[field]}_FROM_FORMAT`, 'ASSUMPTION', detail, path);
}

/** `ASSUMPTION`: the caller supplied the value through an import option (ADR 0004 rule 3). */
export function contextFromCaller(
  field: ContextField,
  value: string,
  source: string,
): ConversionFinding {
  return finding(
    `${PREFIX[field]}_FROM_CALLER`,
    'ASSUMPTION',
    `The ${field} ${value} is supplied by the caller, not by the ${source}.`,
    undefined,
  );
}

/** `MISSING_DATA` refusal: no rule gives the value (ADR 0004 rule 4). */
export function contextNotStated(
  field: ContextField,
  detail: string,
  path?: string,
): ConversionFinding {
  return finding(`${PREFIX[field]}_NOT_STATED`, 'MISSING_DATA', detail, path);
}

/** `MISSING_DATA` refusal: the document and the caller disagree (ADR 0004). */
export function contextConflict(
  field: ContextField,
  stated: string,
  supplied: string,
  path?: string,
): ConversionFinding {
  return finding(
    `${PREFIX[field]}_CONFLICT`,
    'MISSING_DATA',
    `The document states ${field} ${stated} and the caller supplies ${supplied}.`,
    path,
  );
}

function finding(
  code: string,
  category: ConversionFinding['category'],
  detail: string,
  path: string | undefined,
): ConversionFinding {
  return { code, category, ...(path === undefined ? {} : { path }), detail };
}
