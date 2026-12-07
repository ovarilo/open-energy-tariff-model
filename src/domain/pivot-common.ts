import type { DecimalString, PriceBasis, Provenance } from './tariff.ts';

/**
 * Values shared by the Energy Tariff Pivot (ETP) 0.1 documents
 * (`spec/schemas/0.1/common.schema.json`, specification §3). The pivot model
 * coexists with the legacy IR until the importers emit it (#58); unions whose
 * members are identical in both (price basis, local dates and times, time
 * windows) are reused rather than duplicated, and tests tie them to the
 * schemas.
 */

/** `specVersion` of every ETP 0.1 document. */
export const SPEC_VERSION = '0.1';
export type SpecVersion = typeof SPEC_VERSION;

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
