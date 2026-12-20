import type { FindingCategory } from './conversion-report.ts';
import { REFUSED_LICENCE_KEYWORDS } from './pivot-common.ts';

/**
 * RFC 3339 date-time with seconds and an offset, uppercase `T` and `Z`. Narrower
 * than the schema's `format: date-time` (no lowercase, space or `hhmm`
 * offset, no leap second): never accepts a value the schema rejects.
 */
const INSTANT =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * An absolute URI in RFC 3986 characters only, with well-formed percent
 * escapes. Narrower than the schema's `format: uri` once the WHATWG URL parser
 * also reads it: never accepts a value the schema rejects.
 */
const URI = /^[A-Za-z][A-Za-z0-9+.-]*:(?:[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})*$/;

/** A value the schema's `instant` (common.schema.json) accepts: a real instant with an offset. */
export function isInstant(value: unknown): value is string {
  if (typeof value !== 'string' || !INSTANT.test(value)) return false;
  try {
    Temporal.Instant.from(value);
    return true;
  } catch {
    return false;
  }
}

/** A value the schema's `format: uri` accepts. */
export function isAbsoluteUri(value: unknown): value is string {
  return typeof value === 'string' && URI.test(value) && URL.canParse(value);
}

/** A value the schema's `licence` accepts: non-empty, and neither NONE nor NOASSERTION (§3.6). */
export function isUsableLicence(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value !== '' &&
    !(REFUSED_LICENCE_KEYWORDS as readonly string[]).includes(value)
  );
}

/** Provenance fields an importer copies from its caller into the plan. */
export interface CallerProvenanceOptions {
  readonly licence?: unknown;
  readonly retrievedAt?: unknown;
  readonly uri?: unknown;
}

/** Why a caller provenance option is refused: the finding code, the option and its rule. */
export interface ProvenanceOptionViolation {
  readonly code: 'INVALID_LICENCE_OPTION' | 'INVALID_RETRIEVED_AT_OPTION' | 'INVALID_URI_OPTION';
  readonly category: Extract<FindingCategory, 'LICENSING' | 'MISSING_DATA'>;
  readonly option: 'licence' | 'retrievedAt' | 'uri';
  readonly detail: string;
}

/**
 * The first caller provenance option the 0.1 schema would reject
 * (common.schema.json#/$defs/provenance), or `undefined`. An importer refuses
 * the import on it, so a usable result never carries an invalid provenance.
 */
export function provenanceOptionViolation(
  options: CallerProvenanceOptions,
): ProvenanceOptionViolation | undefined {
  const { licence, retrievedAt, uri } = options;
  if (licence !== undefined && !isUsableLicence(licence)) {
    return violation(
      'INVALID_LICENCE_OPTION',
      'licence',
      'a non-empty licence other than NONE or NOASSERTION',
    );
  }
  if (retrievedAt !== undefined && !isInstant(retrievedAt)) {
    return violation(
      'INVALID_RETRIEVED_AT_OPTION',
      'retrievedAt',
      'an RFC 3339 date-time with an offset',
    );
  }
  if (uri !== undefined && !isAbsoluteUri(uri)) {
    return violation('INVALID_URI_OPTION', 'uri', 'an absolute URI');
  }
  return undefined;
}

function violation(
  code: ProvenanceOptionViolation['code'],
  option: ProvenanceOptionViolation['option'],
  rule: string,
): ProvenanceOptionViolation {
  return {
    code,
    category: option === 'licence' ? 'LICENSING' : 'MISSING_DATA',
    option,
    detail: `The import option "${option}" is not ${rule}.`,
  };
}
