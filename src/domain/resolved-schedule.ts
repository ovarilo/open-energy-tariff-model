import type {
  DecimalString,
  LocalDate,
  PriceBasis,
  PriceScopePart,
  PriceValue,
  SpecVersion,
} from './pivot-common.ts';
import type { ConditionalCredit, ProrationPolicy, SubscriptionPeriod } from './tariff-plan.ts';

/**
 * Resolved schedule of the Open Energy Tariff Model 0.1
 * (`spec/schemas/0.1/resolved-schedule.schema.json`, specification §7.5):
 * energy prices and subscription charges of a plan over a bounded period,
 * with every span that could not be resolved. `resolvePlan` emits it; the exporters' `ResolvedSchedule`
 * reuses its interval type.
 */

/** Why a span could not be resolved. */
export const GAP_REASONS = [
  'MISSING_CALENDAR_VALUE',
  'MISSING_PUBLIC_HOLIDAY_CALENDAR',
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
  /** Parts of the bill its plans cover together (§9.6); absent when the plan states none. */
  readonly priceScope?: readonly PriceScopePart[];
  /** Plans added to the resolved one, in the order they are added (§7.6). */
  readonly complementaryPlanIds?: readonly string[];
  /** Requested period as zoned date-times, half-open. */
  readonly period: { readonly start: string; readonly end: string };
  /** Priced intervals, ordered by start, each within one local date. */
  readonly intervals: readonly ScheduleInterval[];
  /** Plan versions that price at least one interval, each once, in the order of the first interval each prices (specification §7.5). */
  readonly versionIds: readonly string[];
  /** Subscription charges of the versions effective in the period, ordered by start; empty when the plan has none. */
  readonly subscriptions: readonly ScheduleSubscription[];
  /** Conditional credits of the versions effective in the period, ordered by start; absent when there are none. */
  readonly conditionalCredits?: readonly ScheduleConditionalCredit[];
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
  /** VAT rate the element states for this price, if any. */
  readonly vatRatePercent?: DecimalString;
  /** The complementary plan and version of the element; both absent for the resolved plan. */
  readonly tariffId?: string;
  readonly versionId?: string;
}

/**
 * A recurring charge while its version is in effect. It is a price, not an
 * amount due: how much a bill charges for the span is computed elsewhere.
 */
export interface ScheduleSubscription {
  /** The complementary plan that makes the charge; absent for the resolved plan. */
  readonly tariffId?: string;
  readonly versionId: string;
  readonly groupId: string;
  readonly elementId: string;
  /** Price per `period`, in the schedule's currency and price basis; `null` when unknown. */
  readonly price: PriceValue;
  /** VAT rate the element states for this price, if any. */
  readonly vatRatePercent?: DecimalString;
  readonly period: SubscriptionPeriod;
  /** Absent when the plan does not state it. */
  readonly proration?: ProrationPolicy;
  /** Subscribed power of the version, when it declares one. */
  readonly subscribedPowerKva?: DecimalString;
  /** Zoned date-times: the version's effective range, clipped to the schedule period. */
  readonly start: string;
  readonly end: string;
}

/** A credit offered while its version is in effect, neither granted nor deducted from a price. */
export interface ScheduleConditionalCredit {
  /** The complementary plan that offers the credit; absent for the resolved plan. */
  readonly tariffId?: string;
  readonly versionId: string;
  /** As the version states it. */
  readonly credit: ConditionalCredit;
  /** Zoned date-times: the version's effective range, clipped to the schedule period. Not when the credit is due. */
  readonly start: string;
  readonly end: string;
}

export interface ScheduleGap {
  readonly reason: GapReason;
  readonly start: string;
  readonly end: string;
  readonly detail: string;
}
