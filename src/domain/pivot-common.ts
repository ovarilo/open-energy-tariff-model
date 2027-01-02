/**
 * Values shared by the Open Energy Tariff Model (OETM) 0.1 documents
 * (`spec/schemas/0.1/common.schema.json`, specification §3); tests tie them
 * to the schemas.
 *
 * Conventions:
 * - Monetary amounts are decimal strings (`"0.1356"`), never numbers.
 * - Dates are ISO local dates (`YYYY-MM-DD`) in the plan's time zone.
 *   Ranges are half-open: `from` inclusive, `to` exclusive.
 * - Times of day are `HH:MM` local wall-clock times; `"24:00"` is only allowed
 *   as the end of a window.
 */

/** `specVersion` of every OETM 0.1 document. */
export const SPEC_VERSION = '0.1';
export type SpecVersion = typeof SPEC_VERSION;

const SPEC_VERSION_FORM = /^(\d+)\.(\d+)$/;

const parseSpecVersion = (value: unknown) => {
  const match = typeof value === 'string' ? SPEC_VERSION_FORM.exec(value) : null;
  return match === null ? undefined : { major: BigInt(match[1]!), minor: BigInt(match[2]!) };
};

/**
 * Whether a consumer implementing `implemented` reads a document whose
 * `specVersion` is `specVersion` (specification §10.2, ETP-SEM-001): the same
 * major, and a minor no newer than the implemented one. `specVersion` is read
 * as found, so a document the 0.1 types cannot describe is judged too; a value
 * that is not `MAJOR.MINOR` names no implemented version.
 *
 * @throws Error when `implemented` is not `MAJOR.MINOR`.
 */
export function isImplementedSpecVersion(specVersion: unknown, implemented: string): boolean {
  const found = parseSpecVersion(specVersion);
  const consumer = parseSpecVersion(implemented);
  if (consumer === undefined) {
    throw new Error(`Implemented specification version is not MAJOR.MINOR: ${implemented}`);
  }
  return found !== undefined && found.major === consumer.major && found.minor <= consumer.minor;
}

/** Decimal number serialized as a string, for example `"0.1356"`. */
export type DecimalString = string;
/** ISO 8601 local date, `YYYY-MM-DD`. */
export type LocalDate = string;
/**
 * A bound of an effective range (§3.3): a local date, which means the start of
 * that date, or an instant to the minute with its offset. Never read one with
 * `Temporal.PlainDate.from`, which drops the time of an instant without a word:
 * use `boundInstant`.
 */
export type EffectiveBound = LocalDate | string;
/** Half-open range `[from, to)`; an absent bound is open. */
export interface EffectiveRange {
  readonly from?: EffectiveBound;
  readonly to?: EffectiveBound;
}
/** Local wall-clock time `HH:MM`. */
export type LocalTime = string;

/** Half-open local window `[start, end)`; `end` may be `"24:00"`. */
export interface TimeWindow {
  readonly start: LocalTime;
  readonly end: LocalTime;
}

/** Day of the year without a year, `MM-DD`; `02-29` is allowed. */
export type MonthDay = string;

/**
 * Half-open range of local dates `[from, to)` that recurs every year; it runs
 * over the end of the year when `from` is later than `to`.
 */
export interface YearlyPeriod {
  readonly from: MonthDay;
  readonly to: MonthDay;
}

/**
 * The `licence` this project's importers write when the source states no
 * licence (§3.6): it grants nothing, and no right to reuse or redistribute
 * the data follows from the source being publicly readable.
 */
export const LICENCE_NOT_STATED = 'No licence stated by the source; no reuse right is implied';

/** SPDX keywords a `licence` must not be (§3.6): they blur the three cases it keeps apart. */
export const REFUSED_LICENCE_KEYWORDS = ['NOASSERTION', 'NONE'] as const;

/** Where a document's data comes from and under which licence (§3.6). */
export interface Provenance {
  /** Source format identifier, for example `gladys-energy-contracts/v1`. */
  readonly format: string;
  /** Identifier of the data in the source, for example `synthetic-tempo`. */
  readonly sourceId: string;
  readonly uri?: string;
  readonly retrievedAt?: string;
  /**
   * An SPDX license expression, words naming terms SPDX does not list, or,
   * when the source states no licence, words that say so
   * ({@link LICENCE_NOT_STATED}). Never `NOASSERTION` or `NONE` (§3.6).
   */
  readonly licence: string;
  readonly attribution?: string;
  readonly notes?: readonly string[];
}

/**
 * Whether prices include taxes; only VAT for a plan that states its
 * `priceScope`, whose `LEVIES` say whether the other taxes are in. French regulated tariffs published as TTC
 * include VAT, excise (accise) and CTA; HT excludes all of them.
 */
export type PriceBasis = 'TAX_INCLUDED' | 'TAX_EXCLUDED';

/** Whether prices include taxes (§9.3). */
export const PRICE_BASES = [
  'TAX_INCLUDED',
  'TAX_EXCLUDED',
] as const satisfies readonly PriceBasis[];

/**
 * Parts of an electricity bill that plans of different parties may price
 * (§9.6). `LEVIES` holds every tax or contribution other than VAT.
 */
export const PRICE_SCOPE_PARTS = [
  'SUPPLY',
  'TRANSMISSION',
  'DISTRIBUTION',
  'METERING',
  'LEVIES',
] as const;
export type PriceScopePart = (typeof PRICE_SCOPE_PARTS)[number];

/** A decimal price, or `null` when it is unknown: never defaulted to zero (§9.4). */
export type PriceValue = DecimalString | null;

/** Where a plan's data comes from and under which licence (§3.6). */
export interface TariffPlanProvenance extends Provenance {
  /** Instant at which the source published the data (§8.4). */
  readonly publishedAt?: string;
}
