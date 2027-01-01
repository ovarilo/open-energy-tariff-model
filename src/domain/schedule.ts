import type {
  ScheduleConditionalCredit,
  ScheduleInterval,
  ScheduleSubscription,
} from './resolved-schedule.ts';
import type { PriceBasis, PriceScopePart } from './pivot-common.ts';

/**
 * Energy prices and subscription charges of a tariff resolved over a bounded period: the output of
 * calendar resolution and the input of exporters. It is a time-bounded
 * projection, not a contract representation. The pivot 0.1
 * `ResolvedScheduleDocument` without its `specVersion` and `gaps`: a
 * `ResolvedSchedule` is only produced when the whole period was priced.
 */
export interface ResolvedSchedule {
  readonly tariffId: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly priceBasis: PriceBasis;
  /** Parts of the bill its plans cover together; absent when the plan states none. */
  readonly priceScope?: readonly PriceScopePart[];
  /** Plans added to `tariffId`, in the order they are added. */
  readonly complementaryPlanIds?: readonly string[];
  /** Requested period as local instants, half-open. */
  readonly period: { readonly start: string; readonly end: string };
  /**
   * Contiguous, non-overlapping intervals ordered by start, each split at
   * local midnight so that it lies within one local date.
   */
  readonly intervals: readonly ResolvedInterval[];
  /** Versions that price at least one interval, each once, in the order of the first interval each prices (specification §7.5). */
  readonly versionIds: readonly string[];
  /** Subscription charges, ordered by start; an exporter that cannot carry them reports each one. */
  readonly subscriptions: readonly ScheduleSubscription[];
  /** Conditional credits, ordered by start, absent when there are none; reported the same way. */
  readonly conditionalCredits?: readonly ScheduleConditionalCredit[];
}

/** A priced interval: summed `pricePerKwh` plus the `contributions` that add up to it. */
export type ResolvedInterval = ScheduleInterval;
