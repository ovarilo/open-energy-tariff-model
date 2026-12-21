import type { ProviderFailure } from './calendar-observation-provider.ts';
import type { DecimalString } from './pivot-common.ts';

/**
 * EXPERIMENTAL, not part of the Open Energy Tariff Model 0.1. The specification
 * only reserves the name `PriceIndex` (Annex D) and defines no schema; dynamic
 * offers priced from a published index are designed in #26. This port exists
 * so that adapters can be sketched against a stable name; any member may
 * change or disappear in a later version.
 */

/** @experimental One published value of a price index over `[start, end)`. */
export interface PriceIndexObservation {
  readonly indexId: string;
  /** Start and end of the period the value covers, RFC 3339 instants with offset. */
  readonly start: string;
  readonly end: string;
  /** Published value, or `null` when the source states none: never defaulted. */
  readonly value: DecimalString | null;
  readonly publishedAt?: string;
  readonly retrievedAt: string;
}

/** @experimental Port implemented by a price index source. */
export interface PriceIndexObservationProvider {
  /** Observations of `indexId` over the half-open period `[start, end)`. */
  fetchObservations(
    indexId: string,
    period: { readonly start: string; readonly end: string },
  ): Promise<
    | { readonly ok: true; readonly observations: readonly PriceIndexObservation[] }
    | { readonly ok: false; readonly failure: ProviderFailure }
  >;
}
