import type { SpecVersion } from './pivot-common.ts';
import type { DecimalString, LocalDate, PriceBasis } from './tariff.ts';

/**
 * Resolved schedule of the Energy Tariff Pivot 0.1
 * (`spec/schemas/0.1/resolved-schedule.schema.json`, specification §7.5):
 * energy prices of a plan over a bounded period, with every span that could
 * not be resolved. Differs from the resolver's current `ResolvedSchedule`
 * (per-element contributions, gap ends, `UNKNOWN_PRICE`) until the resolver
 * emits it (#58).
 */

/** Why a span could not be resolved. */
export const GAP_REASONS = [
  'MISSING_CALENDAR_VALUE',
  'NO_EFFECTIVE_VERSION',
  'NO_APPLICABLE_COMPONENT',
  'AMBIGUOUS_COMPONENTS',
  'MISSING_CONTRACT_PARAMETER',
  'AMBIGUOUS_LOCAL_TIME',
  'UNKNOWN_PRICE',
] as const;
export type GapReason = (typeof GAP_REASONS)[number];

export interface ResolvedScheduleDocument {
  readonly specVersion: SpecVersion;
  /** The resolved plan's id. */
  readonly tariffId: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly priceBasis: PriceBasis;
  /** Requested period as zoned date-times, half-open. */
  readonly period: { readonly start: string; readonly end: string };
  /** Priced intervals, ordered by start, each within one local date. */
  readonly intervals: readonly ScheduleInterval[];
  /** Plan versions used, in order of first use. */
  readonly versionIds: readonly string[];
  /** Unresolved spans, half-open, ordered by start. */
  readonly gaps: readonly ScheduleGap[];
}

export interface ScheduleInterval {
  readonly date: LocalDate;
  /** Local wall-clock start `HH:MM` on `date`. */
  readonly startTime: string;
  /** Local wall-clock end `HH:MM`; `"24:00"` for the end of `date`. */
  readonly endTime: string;
  /** Zoned date-times, `2026-08-01T06:00:00+02:00[Europe/Paris]`. */
  readonly start: string;
  readonly end: string;
  /** Energy price per kWh, summed over the component groups. */
  readonly pricePerKwh: DecimalString;
  readonly versionId: string;
  /** One entry per matching element, groups in document order. */
  readonly contributions: readonly IntervalContribution[];
  /** Calendar observation that selected the price, if any. */
  readonly calendarValue?: {
    readonly calendar: string;
    readonly calendarDay: LocalDate;
    readonly value: string;
  };
}

export interface IntervalContribution {
  readonly groupId: string;
  readonly elementId: string;
  readonly price: DecimalString;
}

export interface ScheduleGap {
  readonly reason: GapReason;
  readonly start: string;
  readonly end: string;
  readonly detail: string;
}
