import type { DecimalString, LocalDate, PriceBasis } from './tariff.ts';

/**
 * Energy prices of a tariff resolved over a bounded period: the output of
 * calendar resolution and the input of exporters. It is a time-bounded
 * projection, not a contract representation.
 */
export interface ResolvedSchedule {
  readonly tariffId: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly priceBasis: PriceBasis;
  /** Requested period as local instants, half-open. */
  readonly period: { readonly start: string; readonly end: string };
  /**
   * Contiguous, non-overlapping intervals ordered by start, each split at
   * local midnight so that it lies within one local date.
   */
  readonly intervals: readonly ResolvedInterval[];
  /** Tariff versions used, in order of first use. */
  readonly versionIds: readonly string[];
}

export interface ResolvedInterval {
  /** Local date the interval lies in. */
  readonly date: LocalDate;
  /** Local wall-clock start `HH:MM` on `date`. */
  readonly startTime: string;
  /** Local wall-clock end `HH:MM`; `"24:00"` for the end of `date`. */
  readonly endTime: string;
  /** Start and end as ISO zoned date-times, which carry the DST offset. */
  readonly start: string;
  readonly end: string;
  readonly pricePerKwh: DecimalString;
  readonly versionId: string;
  readonly componentId: string;
  /** Calendar observation that selected the price, if any. */
  readonly calendarValue?: {
    readonly calendar: string;
    readonly calendarDay: LocalDate;
    readonly value: string;
  };
}

/** Why a period could not be resolved. */
export interface ResolutionGap {
  readonly reason:
    | 'MISSING_CALENDAR_VALUE'
    | 'NO_EFFECTIVE_VERSION'
    | 'NO_APPLICABLE_COMPONENT'
    | 'AMBIGUOUS_COMPONENTS'
    | 'MISSING_CONTRACT_PARAMETER'
    /** A boundary falls in a nonexistent or repeated local time (DST change). */
    | 'AMBIGUOUS_LOCAL_TIME';
  readonly start: string;
  readonly detail: string;
}
