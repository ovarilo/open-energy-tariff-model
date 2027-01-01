import type {
  DecimalString,
  LocalDate,
  PriceBasis,
  PriceScopePart,
  PriceValue,
  SpecVersion,
} from './pivot-common.ts';
import type { PriceConflict, PriceSourceRanking, PriceViewChoice } from './price-index.ts';
import type {
  ConditionalCredit,
  PowerUnit,
  ProrationPolicy,
  SubscriptionPeriod,
} from './tariff-plan.ts';

/**
 * Resolved schedule of the Open Energy Tariff Model 0.1
 * (`spec/schemas/0.1/resolved-schedule.schema.json`, specification §7.5):
 * prices of the energy consumed, or injected, and subscription charges of a plan over a bounded period,
 * with every span that could not be resolved. `resolvePlan` emits it; the exporters' `ResolvedSchedule`
 * reuses its interval type.
 */

/** Why a span could not be resolved. */
export const GAP_REASONS = [
  'MISSING_CALENDAR_VALUE',
  'MISSING_PUBLIC_HOLIDAY_CALENDAR',
  'NO_EFFECTIVE_CONTRACT',
  'NO_EFFECTIVE_VERSION',
  'NO_APPLICABLE_COMPONENT',
  'AMBIGUOUS_COMPONENTS',
  'MISSING_CONTRACT_PARAMETER',
  'AMBIGUOUS_LOCAL_TIME',
  'UNKNOWN_PRICE',
  'PRICE_DEPENDS_ON_CONSUMPTION',
  'MISSING_INDEX_VALUE',
] as const;
export type GapReason = (typeof GAP_REASONS)[number];

/** Statuses that keep the price of an interval from being confirmed, the least certain last. */
export const ESTIMATED_PRICE_STATUSES = ['PROVISIONAL', 'FORECAST'] as const;
export type EstimatedPriceStatus = (typeof ESTIMATED_PRICE_STATUSES)[number];

export interface ResolvedScheduleDocument {
  readonly specVersion: SpecVersion;
  /** The resolved plan's id. */
  readonly tariffId: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly priceBasis: PriceBasis;
  /** Parts of the bill its plans cover together (§9.6), those that say nothing of its dimension left out; absent when none is stated. */
  readonly priceScope?: readonly PriceScopePart[];
  /** Plans added to the resolved one, in the order they are added (§7.6). */
  readonly complementaryPlanIds?: readonly string[];
  /**
   * `FEED_IN_ENERGY` when the prices are those of energy injected into the
   * grid; absent when they are those of energy consumed (§7.5). A consumer
   * never reads one as the other (ETP-SEM-045).
   */
  readonly dimension?: 'FEED_IN_ENERGY';
  /** Requested period as zoned date-times, half-open. */
  readonly period: { readonly start: string; readonly end: string };
  /** Priced intervals, ordered by start, each within one local date. */
  readonly intervals: readonly ScheduleInterval[];
  /** Plan versions that price at least one interval, each once, in the order of the first interval each prices (specification §7.5). */
  readonly versionIds: readonly string[];
  /** Subscription charges of the versions effective in the period, ordered by start; empty when the plan has none. */
  readonly subscriptions: readonly ScheduleSubscription[];
  /** CAPACITY and DEMAND prices of those versions, ordered by start; absent exactly when there are none. */
  readonly powerCharges?: readonly SchedulePowerCharge[];
  /** Conditional credits of the versions effective in the period, ordered by start; absent when there are none. */
  readonly conditionalCredits?: readonly ScheduleConditionalCredit[];
  /**
   * Content hashes of every price index snapshot the indexed prices were
   * selected from, sorted, those that gave no price included: with the plans,
   * enough to compute the prices and the gaps again (§7.5). Absent when no plan
   * follows an index, empty when none was given.
   */
  readonly priceIndexSnapshotIds?: readonly string[];
  /**
   * The instant the index values were used at, which judged their freshness; a
   * replay gives it again. Absent when no plan follows an index, or when the
   * caller gave none.
   */
  readonly pricesUsedAt?: string;
  /**
   * The view the index prices were taken through (§6.5.5). Absent exactly when
   * `priceIndexSnapshotIds` is.
   */
  readonly priceIndexView?: PriceViewChoice;
  /** How the sources of the indexes were ranked (§6.5.6); absent when the caller did not rank any. */
  readonly priceIndexSources?: PriceSourceRanking;
  /**
   * Where those sources confirm different prices inside the period, by index then
   * start; absent when they agree. Reported whether or not a price was retained.
   */
  readonly priceIndexConflicts?: readonly SchedulePriceConflict[];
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
  /** Price per kWh of the schedule's dimension, summed over the component groups. */
  readonly pricePerKwh: DecimalString;
  /**
   * Least certain status of the index prices `pricePerKwh` is derived from;
   * absent when none is an estimate. Such an interval is for planning only
   * (ETP-SEM-062).
   */
  readonly priceStatus?: EstimatedPriceStatus;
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
  /** What a formula read, one per term; absent for a price the plan states itself (§4.7.3). */
  readonly indexValues?: readonly ScheduleIndexValue[];
  /** VAT rate the element states for this price, if any. */
  readonly vatRatePercent?: DecimalString;
  /** The complementary plan and version of the element; both absent for the resolved plan. */
  readonly tariffId?: string;
  readonly versionId?: string;
}

/** An interval for which the sources of an index confirm different prices (§6.5.6). */
export interface SchedulePriceConflict extends PriceConflict {
  readonly indexId: string;
}

/** The value of an index that a price follows, and the snapshot it was read from. */
export interface ScheduleIndexValue {
  readonly indexId: string;
  /** As the snapshot gives it, in the unit of the index. */
  readonly value: DecimalString;
  /** Content identity of the price index snapshot (§10.1). */
  readonly snapshotId: string;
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
  /** As for an {@link IntervalContribution}. */
  readonly indexValues?: readonly ScheduleIndexValue[];
  /** As for a {@link ScheduleInterval}: an estimated charge is for planning only (ETP-SEM-062). */
  readonly priceStatus?: EstimatedPriceStatus;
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

/**
 * A price per unit of power while its version is in effect, never multiplied
 * by a power. How a `DEMAND` peak is measured, and when, stays in the plan's
 * element.
 */
export interface SchedulePowerCharge extends ScheduleSubscription {
  readonly dimension: 'CAPACITY' | 'DEMAND';
  readonly powerUnit: PowerUnit;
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
