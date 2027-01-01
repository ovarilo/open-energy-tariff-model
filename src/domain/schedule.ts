import type {
  ScheduleConditionalCredit,
  ScheduleInterval,
  SchedulePowerCharge,
  SchedulePriceConflict,
  ScheduleSubscription,
} from './resolved-schedule.ts';
import type { PriceBasis, PriceScopePart } from './pivot-common.ts';
import type { PriceSourceRanking, PriceViewChoice } from './price-index.ts';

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
  /** Parts of the bill its plans cover together, those that say nothing of its dimension left out; absent when none is stated. */
  readonly priceScope?: readonly PriceScopePart[];
  /** Plans added to `tariffId`, in the order they are added. */
  readonly complementaryPlanIds?: readonly string[];
  /**
   * `FEED_IN_ENERGY` when the prices are those of energy injected into the
   * grid; absent when they are those of energy consumed (§7.5). A consumer
   * never reads one as the other (ETP-SEM-045).
   */
  readonly dimension?: 'FEED_IN_ENERGY';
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
  /** Prices per unit of power, absent when there are none; reported the same way. */
  readonly powerCharges?: readonly SchedulePowerCharge[];
  /** Conditional credits, ordered by start, absent when there are none; reported the same way. */
  readonly conditionalCredits?: readonly ScheduleConditionalCredit[];
  /** Content hashes of the price index snapshots read, those that gave no price included (§7.5). */
  readonly priceIndexSnapshotIds?: readonly string[];
  /** The instant the index values were used at, when the caller gave it. */
  readonly pricesUsedAt?: string;
  /** The view the index prices were taken through (§6.5.5). */
  readonly priceIndexView?: PriceViewChoice;
  /** How the sources of the indexes were ranked (§6.5.6); absent when the caller did not rank any. */
  readonly priceIndexSources?: PriceSourceRanking;
  /**
   * Where those sources confirm different prices inside the period, by index then
   * start; absent when they agree. Reported whether or not a price was retained.
   */
  readonly priceIndexConflicts?: readonly SchedulePriceConflict[];
}

/** A priced interval: summed `pricePerKwh` plus the `contributions` that add up to it. */
export type ResolvedInterval = ScheduleInterval;
