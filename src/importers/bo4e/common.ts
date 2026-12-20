import { Decimal } from 'decimal.js';
import type { ConversionFinding, FindingCategory } from '../../domain/conversion-report.ts';
import {
  lossless,
  partial,
  refused,
  withClassifiedWarnings,
  type ConversionResult,
  type UnmappedFeature,
  type UnmappedFeatureCode,
} from '../../domain/conversion.ts';
import type { DecimalString, LocalDate, PriceBasis } from '../../domain/pivot-common.ts';

/**
 * Pieces shared by the BO4E and mako importers: the failure channel, the
 * findings collector, decimal and date readers.
 */

/** BO4E-Schemas release whose shapes the importers read (`_version` series `202607`). */
export const BO4E_SCHEMAS_REVISION = 'v202607.1.0 (fb4a8ab4b54807e3eba50cac37bd2aaa3e261502)';
/** BO4E `_version` series the importers accept, as mako's productd does. */
export const BO4E_VERSION_SERIES = '202607';

export interface Bo4eImportOptions {
  /** Plan id; defaults to the document's `_id`. */
  readonly planId?: string;
  /**
   * IANA zone of the plan. Standard BO4E states none (only fixed offsets), so
   * a standard document is refused without it.
   */
  readonly timeZone?: string;
  /**
   * Whether the prices include taxes. Standard BO4E states it nowhere, so a
   * standard document is refused without it.
   */
  readonly priceBasis?: PriceBasis;
  /** Licence of the data; defaults to "no licence stated". */
  readonly licence?: string;
  /** When the document was retrieved: an RFC 3339 date-time with an offset. */
  readonly retrievedAt?: string;
  /** Where the document was retrieved from. */
  readonly uri?: string;
}

/** Input the importer cannot represent; caught and reported, never thrown to the caller. */
export class UnsupportedInput extends Error {
  constructor(readonly finding: ConversionFinding) {
    super(finding.detail);
  }
}

export type FailCode = readonly [code: string, category: FindingCategory];

export const MALFORMED: FailCode = ['MALFORMED_FIELD', 'UNSUPPORTED_FEATURE'];
export const NOT_SUPPORTED: FailCode = ['UNSUPPORTED_CONSTRUCT', 'UNSUPPORTED_FEATURE'];

export function fail([code, category]: FailCode, detail: string, path?: string): never {
  throw new UnsupportedInput({ code, category, ...(path === undefined ? {} : { path }), detail });
}

/**
 * Runs an import, turning an `UnsupportedInput` into an `UNSUPPORTED` result.
 * Any other error is a reading the importer did not foresee (a getter that
 * throws, a shape no check covers): it is refused as `IMPORT_FAILED` rather
 * than thrown, so an import never throws on its input.
 */
export function guarded<T>(run: () => ConversionResult<T>): ConversionResult<T> {
  try {
    return run();
  } catch (error) {
    if (error instanceof UnsupportedInput) return refused<T>([error.finding]);
    return refused<T>([
      {
        code: 'IMPORT_FAILED',
        category: 'UNSUPPORTED_FEATURE',
        detail: `The document could not be read: ${error instanceof Error ? error.message : String(error)}.`,
      },
    ]);
  }
}

/**
 * Looks `key` up among the own keys of `table`: a key read from the input
 * (`constructor`, `toString`, `__proto__`) never reaches `Object.prototype`.
 */
export function ownKey<V>(table: Readonly<Record<string, V>>, key: unknown): V | undefined {
  return typeof key === 'string' && Object.hasOwn(table, key) ? table[key] : undefined;
}

/**
 * Findings of one import. `warn` records a reading that is not a loss
 * (`ASSUMPTION`); `lose` records a feature the plan does not carry.
 * `priceAffecting` marks an assumption that may change a price, which makes
 * the result `PARTIAL` (specification §12.3).
 */
export class Findings {
  readonly warnings: ConversionFinding[] = [];
  readonly unmapped: UnmappedFeature[] = [];
  private priceAffecting = false;

  warn(code: string, path: string, detail: string, affectsPrice = false): void {
    this.warnings.push({ code, category: 'ASSUMPTION', path, detail });
    this.priceAffecting ||= affectsPrice;
  }

  /** As `warn`, but once per import for a given code: the first path stands for all. */
  warnOnce(code: string, path: string, detail: string, affectsPrice = false): void {
    if (this.warnings.some((w) => w.code === code)) return;
    this.warn(code, path, detail, affectsPrice);
  }

  lose(
    code: UnmappedFeatureCode,
    category: Exclude<FindingCategory, 'ASSUMPTION' | 'LICENSING'>,
    path: string,
    detail: string,
  ): void {
    this.unmapped.push({ code, category, path, source: path, detail });
  }

  result<T>(data: T): ConversionResult<T> {
    const isPartial = this.unmapped.length > 0 || this.priceAffecting;
    return withClassifiedWarnings(
      (details) => (isPartial ? partial(data, this.unmapped, details) : lossless(data, details)),
      this.warnings,
    );
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a BO4E optional value is set: BO4E writes absent values as `null`. */
export function isSet(value: unknown): boolean {
  return value !== undefined && value !== null && !(Array.isArray(value) && value.length === 0);
}

/** JSON Pointer segment escaping (RFC 6901). */
export function pointer(base: string, ...segments: readonly (string | number)[]): string {
  return (
    base + segments.map((s) => `/${String(s).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('')
  );
}

export function optionalString(value: unknown, path: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') fail(MALFORMED, `${path} is not a string.`, path);
  return value;
}

export function arrayAt(value: unknown, path: string): readonly unknown[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) fail(MALFORMED, `${path} is not an array.`, path);
  return value;
}

export function recordAt(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(MALFORMED, `${path} is not an object.`, path);
  return value;
}

const DECIMAL = /^-?\d+(\.\d+)?$/;
/**
 * Most digits a decimal may have on either side of the point: no tariff value
 * needs 1e±30, and the bound keeps every shift exact (see `EXACT`).
 */
export const MAX_DECIMAL_DIGITS = 30;

function checkBound(text: string, path: string): void {
  const [integer = '', fraction = ''] = text.replace(/^-/, '').split('.');
  if (integer.replace(/^0+/, '').length > MAX_DECIMAL_DIGITS) {
    fail(MALFORMED, `${path} ${text} has more than ${MAX_DECIMAL_DIGITS} integer digits.`, path);
  }
  if (fraction.length > MAX_DECIMAL_DIGITS) {
    fail(MALFORMED, `${path} ${text} has more than ${MAX_DECIMAL_DIGITS} fractional digits.`, path);
  }
}

/**
 * Reads a BO4E decimal. The schemas type it `number` (`format: decimal`), so
 * a parsed document holds a binary double; it is read back as the shortest
 * decimal that round-trips, which loses trailing zeros the producer wrote
 * (`ASSUMPTION` `DECIMAL_FROM_JSON_NUMBER`, once per import). mako writes
 * decimal strings, which are kept as written.
 */
export function readDecimal(value: unknown, path: string, findings: Findings): DecimalString {
  if (typeof value === 'string') {
    if (!DECIMAL.test(value)) fail(MALFORMED, `${path} "${value}" is not a decimal.`, path);
    checkBound(value, path);
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const text = String(value);
    if (!DECIMAL.test(text)) {
      fail(MALFORMED, `${path} ${text} has no plain decimal form.`, path);
    }
    checkBound(text, path);
    findings.warnOnce(
      'DECIMAL_FROM_JSON_NUMBER',
      path,
      'BO4E decimals are JSON numbers; each is read as the shortest decimal that round-trips ' +
        'the parsed double, so trailing zeros written by the producer are not kept.',
    );
    return text;
  }
  fail(MALFORMED, `${path} is not a decimal.`, path);
}

/**
 * Wide enough for any bounded decimal (2 × `MAX_DECIMAL_DIGITS`) shifted by
 * the largest unit conversion: the global decimal.js precision of 20
 * significant digits would round a long price silently.
 */
const EXACT = Decimal.clone({ precision: 2 * MAX_DECIMAL_DIGITS + 10 });

/**
 * Divides a decimal by `10^shift` (a negative shift multiplies) without
 * rounding, keeping the producer's fractional digits shifted: `"32"` ct is
 * `"0.32"` EUR, `"32.10"` ct is `"0.3210"` EUR.
 */
export function shiftDecimal(value: DecimalString, shift: number): DecimalString {
  const fraction = value.split('.')[1]?.length ?? 0;
  const digits = Math.max(fraction + shift, 0);
  const shifted = new EXACT(value).dividedBy(new EXACT(10).pow(shift));
  if (shifted.decimalPlaces() > digits) {
    throw new RangeError(`Shifting ${value} by ${shift} is not exact.`);
  }
  return shifted.toFixed(digits);
}

const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function localDate(value: unknown, path: string): LocalDate {
  if (typeof value !== 'string' || !LOCAL_DATE.test(value)) {
    fail(MALFORMED, `${path} ${JSON.stringify(value)} is not a YYYY-MM-DD date.`, path);
  }
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
  } catch {
    fail(MALFORMED, `${path} ${value} is not a calendar date.`, path);
  }
}

/** The `enddatum` German systems write for "no end" (SAP's end of time). */
const END_OF_TIME = '9999-12-31';

/**
 * The exclusive end after an inclusive last day. `9999-12-31` has no day
 * after it a 0.1 date can write, and producers use it for "no end": it is read
 * as an open end (`ASSUMPTION END_OF_TIME_AS_OPEN_END`).
 */
export function exclusiveEnd(
  last: LocalDate,
  path: string,
  findings: Findings,
): LocalDate | undefined {
  if (last === END_OF_TIME) {
    findings.warn(
      'END_OF_TIME_AS_OPEN_END',
      path,
      `${path} is ${END_OF_TIME}, read as "no end": the version is open-ended.`,
    );
    return undefined;
  }
  return Temporal.PlainDate.from(last).add({ days: 1 }).toString();
}

export interface Effective {
  readonly from: LocalDate;
  readonly to?: LocalDate;
}

/**
 * Reads a BO4E `Zeitraum` as a half-open effective range. Both `startdatum`
 * and `enddatum` are inclusive (`com/Zeitraum.json`), so `to` is the day after
 * `enddatum`. A range bounded by times of day or by a duration has no 0.1
 * equivalent: versions take effect at local midnight (§4.3).
 */
export function effectiveOf(zeitraum: unknown, path: string, findings: Findings): Effective {
  const range = recordAt(zeitraum, path);
  for (const field of ['startuhrzeit', 'enduhrzeit', 'dauer'] as const) {
    if (isSet(range[field])) {
      fail(
        ['VALIDITY_NOT_DATE_BOUNDED', 'UNSUPPORTED_FEATURE'],
        `${path}/${field} bounds the validity by a time of day or a duration; a 0.1 version ` +
          'takes effect over whole local dates.',
        `${path}/${field}`,
      );
    }
  }
  if (!isSet(range.startdatum)) {
    fail(
      ['MISSING_VALIDITY_START', 'MISSING_DATA'],
      `${path}/startdatum is missing.`,
      `${path}/startdatum`,
    );
  }
  const from = localDate(range.startdatum, `${path}/startdatum`);
  if (!isSet(range.enddatum)) return { from };
  const end = localDate(range.enddatum, `${path}/enddatum`);
  if (Temporal.PlainDate.compare(end, from) < 0) {
    fail(MALFORMED, `${path}/enddatum ${end} is before startdatum ${from}.`, `${path}/enddatum`);
  }
  const to = exclusiveEnd(end, `${path}/enddatum`, findings);
  return to === undefined ? { from } : { from, to };
}

/** Refuses a BO4E `_version` outside the series the importers read. */
export function checkVersion(document: Record<string, unknown>, path: string): void {
  const version = document._version;
  if (version === undefined || version === null) return;
  if (typeof version !== 'string' || !version.replace(/^v/, '').startsWith(BO4E_VERSION_SERIES)) {
    fail(
      ['UNSUPPORTED_BO4E_VERSION', 'UNSUPPORTED_FEATURE'],
      `${path}/_version ${JSON.stringify(version)} is not of the BO4E series ` +
        `${BO4E_VERSION_SERIES} this importer reads.`,
      `${path}/_version`,
    );
  }
}

/**
 * Reports every set field of `object` that the importer did not read, so no
 * field is dropped silently.
 */
export function reportUnread(
  object: Record<string, unknown>,
  read: ReadonlySet<string>,
  path: string,
  findings: Findings,
  codes: Readonly<Record<string, UnmappedFeatureCode>> = {},
): void {
  for (const [field, value] of Object.entries(object)) {
    if (read.has(field) || !isSet(value)) continue;
    findings.lose(
      ownKey(codes, field) ?? 'OTHER',
      'UNMAPPED_FIELD',
      pointer(path, field),
      `${pointer(path, field)} has no Energy Tariff Pivot 0.1 equivalent and is not carried.`,
    );
  }
}

const REGISTER_COUNTS = ['EINTARIF', 'ZWEITARIF', 'MEHRTARIF'] as const;
export type Registeranzahl = (typeof REGISTER_COUNTS)[number];

/**
 * Reads a `Registeranzahl`, whatever its case (mako writes `Eintarif`);
 * an unknown value is refused, not ignored.
 */
export function readRegisteranzahl(value: unknown, path: string): Registeranzahl | undefined {
  const text = optionalString(value, path);
  if (text === undefined) return undefined;
  const normalised = text.toUpperCase();
  const known = REGISTER_COUNTS.find((count) => count === normalised);
  if (known === undefined) fail(MALFORMED, `${path} ${JSON.stringify(text)} is unknown.`, path);
  return known;
}

/** Fields every BO4E object may carry that hold no tariff data. */
export const BO4E_ENVELOPE_FIELDS = ['_id', '_typ', '_version'] as const;
