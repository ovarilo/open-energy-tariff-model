/**
 * Values shared by the Energy Tariff Pivot (ETP) 0.1 documents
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

/** `specVersion` of every ETP 0.1 document. */
export const SPEC_VERSION = '0.1';
export type SpecVersion = typeof SPEC_VERSION;

/** Decimal number serialized as a string, for example `"0.1356"`. */
export type DecimalString = string;
/** ISO 8601 local date, `YYYY-MM-DD`. */
export type LocalDate = string;
/** Local wall-clock time `HH:MM`. */
export type LocalTime = string;

/** Half-open local window `[start, end)`; `end` may be `"24:00"`. */
export interface TimeWindow {
  readonly start: LocalTime;
  readonly end: LocalTime;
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
 * Whether prices include taxes. French regulated tariffs published as TTC
 * include VAT, excise (accise) and CTA; HT excludes all of them.
 */
export type PriceBasis = 'TAX_INCLUDED' | 'TAX_EXCLUDED';

/** Whether prices include taxes (§9.3). */
export const PRICE_BASES = [
  'TAX_INCLUDED',
  'TAX_EXCLUDED',
] as const satisfies readonly PriceBasis[];

/** A decimal price, or `null` when it is unknown: never defaulted to zero (§9.4). */
export type PriceValue = DecimalString | null;

/** Where a plan's data comes from and under which licence (§3.6). */
export interface TariffPlanProvenance extends Provenance {
  /** Instant at which the source published the data (§8.4). */
  readonly publishedAt?: string;
}
