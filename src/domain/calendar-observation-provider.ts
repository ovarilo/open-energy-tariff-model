import type { CalendarObservationSnapshot, ObservationSource } from './calendar-observation.ts';
import type { LocalDate } from './pivot-common.ts';

/**
 * Port implemented by every calendar observation source (RTE, Jour Tempo,
 * offline fixtures). Types only: adapters live outside the domain and return
 * failures as values, never as exceptions.
 *
 * A provider whose answer expires sets that expiry on every day it returns
 * (`CalendarDayObservation.expiresAt`) as well as on the snapshot. The
 * snapshot-level `expiresAt` is for reporting and the cache, never a per-day
 * gate: a projection made directly from the snapshot reads only each day's
 * own expiry.
 */
export interface CalendarObservationProvider {
  readonly source: ObservationSource;
  /** Observations for the tariff days `[fromTariffDay, toTariffDay)`. */
  fetchObservations(range: TariffDayRange): Promise<ProviderResult>;
}

/** Half-open range of tariff days, `toTariffDay` exclusive. */
export interface TariffDayRange {
  readonly fromTariffDay: LocalDate;
  readonly toTariffDay: LocalDate;
}

export type ProviderResult =
  | {
      readonly ok: true;
      readonly snapshot: CalendarObservationSnapshot;
      /** The source answered "not modified" (HTTP 304): observations unchanged. */
      readonly notModified: boolean;
    }
  | { readonly ok: false; readonly failure: ProviderFailure };

export type ProviderFailureCode =
  | 'auth_missing'
  | 'auth_invalid'
  | 'not_subscribed'
  | 'rate_limited'
  | 'timeout'
  | 'network_error'
  | 'server_error'
  | 'invalid_response'
  | 'rejected_request';

export interface ProviderFailure {
  readonly code: ProviderFailureCode;
  /** HTTP status of the last attempt, 0 when no HTTP response was received. */
  readonly status: number;
  readonly message: string;
  readonly attempts: number;
  readonly retryAfterSeconds?: number;
  /**
   * Error code documented by the source for a `rejected_request`, for
   * example `TMPLIKSUPCON_TMPLIKCAL_F04` from RTE; only codes the adapter
   * validated against the documented list, never raw server text.
   */
  readonly sourceErrorCode?: string;
}
