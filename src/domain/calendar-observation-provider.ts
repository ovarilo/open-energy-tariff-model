import type { CalendarObservationSnapshot, ObservationSource } from './calendar-observation.ts';
import type { LocalDate } from './tariff.ts';

/**
 * Port implemented by every calendar observation source (RTE, Jour Tempo,
 * offline fixtures). Types only: adapters live outside the domain and return
 * failures as values, never as exceptions.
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
}
