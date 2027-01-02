import { multiplyDecimalStrings } from '../domain/decimal-string.ts';
import { priceIndexSnapshotHash } from '../domain/identity.ts';
import type { DecimalString } from '../domain/pivot-common.ts';
import { formulaPrice } from '../domain/price-formula.ts';
import type {
  PriceIndex,
  PriceIndexSnapshot,
  PriceIndexSources,
  PriceSourceRanking,
  PriceViewChoice,
} from '../domain/price-index.ts';
import type {
  EstimatedPriceStatus,
  SchedulePriceConflict,
  ScheduleIndexValue,
} from '../domain/resolved-schedule.ts';
import type { PriceFormula, TariffPlan } from '../domain/tariff-plan.ts';
import {
  combinePriceSources,
  priceIndexSourcesFault,
  sourcesOfIndex,
} from './combine-price-sources.ts';
import { priceView } from './price-view.ts';
import { selectPriceObservations } from './select-price-observations.ts';

/** A value of an index that the view uses, over `[start, end)`, in epoch milliseconds. */
interface IndexSlot {
  readonly start: number;
  readonly end: number;
  readonly value: DecimalString;
  /** Absent for a confirmed value. */
  readonly status?: EstimatedPriceStatus;
  readonly snapshotId: string;
}

/** An index and the values used, by start and without overlap. */
export interface IndexSeries {
  readonly index: PriceIndex;
  readonly slots: readonly IndexSlot[];
}

export type IndexSeriesById = ReadonlyMap<string, IndexSeries>;

/** What the plans read of the indexes they follow. */
export interface FollowedIndexes {
  readonly series: IndexSeriesById;
  /**
   * Every snapshot the values were selected from, sorted: also those that only
   * withdraw a value. Absent when no plan follows an index.
   */
  readonly snapshotIds?: readonly string[];
  /** The instant the values are used at, when the caller gave it. Absent likewise. */
  readonly usedAt?: string;
  /** The view the values were taken through. Absent when no plan follows an index. */
  readonly view?: PriceViewChoice;
  /** How several sources of an index were read, when the caller said so. Absent likewise. */
  readonly sources?: PriceIndexSources;
  /** Where the sources of an index confirm different prices, by index then start. */
  readonly conflicts?: readonly SchedulePriceConflict[];
}

/** A half-open stretch of time, in epoch milliseconds. */
export interface Stretch {
  readonly start: number;
  readonly end: number;
}

export type FormulaPrice =
  | {
      readonly price: DecimalString;
      readonly indexValues: readonly ScheduleIndexValue[];
      /** The weakest status among the values read, absent when all are confirmed. */
      readonly priceStatus?: EstimatedPriceStatus;
    }
  /** The first index of the formula without a value to use. */
  | { readonly missing: string };

/** The first member of an index that does not suit a price following it (ETP-SEM-077). */
export function indexMismatch(
  index: PriceIndex,
  plan: TariffPlan,
): { readonly member: 'currency' | 'priceBasis' | 'unit'; readonly detail: string } | undefined {
  const components = plan.versions
    .flatMap((v) => v.componentGroups)
    .flatMap((g) => g.elements)
    .flatMap((e) => e.priceComponents)
    .filter((c) => c.priceFormula?.terms.some((t) => t.indexId === index.id));
  if (components.length === 0) return undefined;
  for (const member of ['currency', 'priceBasis'] as const) {
    if (index[member] !== plan[member]) {
      return {
        member,
        detail: `index ${index.id} has ${member} ${index[member]}, plan ${plan.id} ${plan[member]}`,
      };
    }
  }
  for (const component of components) {
    const units = component.dimension === 'SUBSCRIPTION' ? [component.period] : ['KWH', 'MWH'];
    if (!units.includes(index.unit)) {
      return {
        member: 'unit',
        detail:
          `index ${index.id} is per ${index.unit}, and a ${component.dimension} price of plan ` +
          `${plan.id} follows it per ${units.join(' or ')}`,
      };
    }
  }
  return undefined;
}

/**
 * The values of the indexes that the plans follow, as the view uses them at `usedAt`
 * (§6.5.5), or why they cannot be used.
 *
 * Without `usedAt` every snapshot is read and no freshness can be judged: only confirmed
 * values that never expire can then be used (ETP-SEM-079).
 */
export function indexSeries(
  plans: readonly TariffPlan[],
  snapshots: readonly PriceIndexSnapshot[],
  {
    view,
    usedAt,
    sources,
  }: {
    readonly view: PriceViewChoice;
    readonly usedAt?: Temporal.Instant;
    readonly sources?: PriceIndexSources;
  },
): FollowedIndexes | { readonly refusal: string } {
  const followed = new Set(
    plans
      .flatMap((p) => p.versions)
      .flatMap((v) => v.componentGroups)
      .flatMap((g) => g.elements)
      .flatMap((e) => e.priceComponents)
      .flatMap((c) => c.priceFormula?.terms.map((t) => t.indexId) ?? []),
  );
  const fault = sources === undefined ? undefined : priceIndexSourcesFault(sources, followed);
  if (fault !== undefined) {
    return {
      refusal: fault.startsWith('ETP-SEM-')
        ? `${fault}.`
        : `priceIndexSources: ${fault} (specification §6.5.6).`,
    };
  }
  if (followed.size === 0) return { series: new Map() };
  if (view.name === 'PLANNING' && usedAt === undefined) {
    return {
      refusal:
        'ETP-SEM-079 UNSTATED_PRICE_USE_INSTANT: the PLANNING view uses prices at an instant, ' +
        'and pricesUsedAt does not give it.',
    };
  }
  const series = new Map<string, IndexSeries>();
  const snapshotIds = new Set<string>();
  const conflicts: SchedulePriceConflict[] = [];
  const known = snapshots.filter(
    ({ retrievedAt }) => usedAt === undefined || Temporal.Instant.compare(retrievedAt, usedAt) <= 0,
  );
  // By id, not by arrival: the conflicts of a schedule, or the refusal, come in this order.
  const groups = [...Map.groupBy(known, (s) => s.index.id)].sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [id, group] of groups) {
    if (!followed.has(id)) continue;
    const { index } = group[0]!;
    for (const plan of plans) {
      const mismatch = indexMismatch(index, plan);
      if (mismatch !== undefined) {
        return { refusal: `ETP-SEM-077 INDEX_MISMATCH: ${mismatch.detail}.` };
      }
    }
    for (const snapshot of group) {
      snapshotIds.add(priceIndexSnapshotHash(snapshot));
    }
    const sourceIds = new Set(group.map((s) => s.source.id));
    if (sources === undefined && sourceIds.size > 1) {
      return {
        refusal:
          `ETP-SEM-063 UNRANKED_PRICE_SOURCE: index ${id} has several sources, which ` +
          `priceIndexSources does not rank: ${[...sourceIds].sort().join(', ')}.`,
      };
    }
    const combined =
      sources === undefined
        ? undefined
        : combinePriceSources(group, {
            ...sourcesOfIndex(sources, id),
            ...(usedAt === undefined ? {} : { asOf: usedAt.toString() }),
            ...(view.name === 'PLANNING' && view.maxForecastAgeSeconds !== undefined
              ? { maxForecastAgeSeconds: view.maxForecastAgeSeconds }
              : {}),
          });
    const selection = combined ?? selectPriceObservations(group);
    if (!selection.ok) {
      const { rule, detail } = selection;
      return { refusal: `${rule} ${id}: ${detail}` };
    }
    if (combined?.ok) {
      conflicts.push(...combined.conflicts.map((c) => ({ indexId: id, ...c })));
    }
    const expiring =
      usedAt === undefined
        ? selection.prices.find((p) => p.status === 'CONFIRMED' && p.expiresAt !== undefined)
        : undefined;
    if (expiring !== undefined) {
      return {
        refusal:
          `ETP-SEM-079 UNSTATED_PRICE_USE_INSTANT: the value of ${id} from ${expiring.start} ` +
          `expires at ${expiring.expiresAt}, and pricesUsedAt does not say when it is used.`,
      };
    }
    // Without an instant nothing used expires, so any instant that knows every snapshot does.
    const at = usedAt ?? latestRetrieval(group);
    const slots: IndexSlot[] = [];
    for (const { status, value, snapshotId, ...span } of priceView(selection.prices, {
      ...view,
      at: at.toString(),
    }).prices) {
      if (status === 'UNKNOWN' || value === null) continue;
      const bounds = [Temporal.Instant.from(span.start), Temporal.Instant.from(span.end)] as const;
      // In nanoseconds: milliseconds would drop the fraction that is refused here.
      if (bounds.some((b) => b.epochNanoseconds % 60_000_000_000n !== 0n)) {
        return {
          refusal: `Index ${id} has a value from ${span.start} to ${span.end}: a schedule holds whole minutes.`,
        };
      }
      const [start, end] = bounds;
      slots.push({
        start: start.epochMilliseconds,
        end: end.epochMilliseconds,
        value,
        ...(status === 'CONFIRMED' ? {} : { status }),
        snapshotId,
      });
    }
    series.set(id, { index, slots });
  }
  return {
    series,
    snapshotIds: [...snapshotIds].sort(),
    ...(usedAt === undefined ? {} : { usedAt: usedAt.toString() }),
    // Its own members only: a caller may pass an object that has others.
    view:
      view.name === 'PLANNING' && view.maxForecastAgeSeconds !== undefined
        ? { name: view.name, maxForecastAgeSeconds: view.maxForecastAgeSeconds }
        : { name: view.name },
    ...(sources === undefined ? {} : { sources: recorded(sources), conflicts }),
  };
}

/** What a schedule records: own members only, and the indexes by id. */
const recorded = ({ byIndex, ...common }: PriceIndexSources): PriceIndexSources => {
  const own = ({ ranking, onConflict }: PriceSourceRanking) => ({
    ranking: [...ranking],
    onConflict,
  });
  const entries = Object.entries(byIndex ?? {}).sort(([a], [b]) => (a < b ? -1 : 1));
  return entries.length === 0
    ? own(common)
    : { ...own(common), byIndex: Object.fromEntries(entries.map(([id, o]) => [id, own(o)])) };
};

const latestRetrieval = (snapshots: readonly PriceIndexSnapshot[]): Temporal.Instant =>
  snapshots
    .map(({ retrievedAt }) => Temporal.Instant.from(retrievedAt))
    .reduce((a, b) => (Temporal.Instant.compare(a, b) >= 0 ? a : b));

/** `FORECAST` when one of the prices added up is, else `PROVISIONAL`, else none (§7.5). */
export function weakestStatus(
  statuses: readonly (EstimatedPriceStatus | undefined)[],
): EstimatedPriceStatus | undefined {
  return (['FORECAST', 'PROVISIONAL'] as const).find((s) => statuses.includes(s));
}

/** The position of the first slot that ends after `instant`. */
function firstSlotAfter(slots: readonly IndexSlot[], instant: number): number {
  let low = 0;
  let high = slots.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (slots[middle]!.end <= instant) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** The stretch, cut wherever an index of one of the formulas starts or stops having a value. */
export function cutAtIndexValues(
  { start, end }: Stretch,
  formulas: readonly PriceFormula[],
  series: IndexSeriesById,
): Stretch[] {
  const cuts = new Set([start, end]);
  for (const id of new Set(formulas.flatMap(({ terms }) => terms.map((t) => t.indexId)))) {
    const slots = series.get(id)?.slots ?? [];
    for (let i = firstSlotAfter(slots, start); i < slots.length && slots[i]!.start < end; i++) {
      for (const cut of [slots[i]!.start, slots[i]!.end]) {
        if (cut > start && cut < end) cuts.add(cut);
      }
    }
  }
  const points = [...cuts].sort((a, b) => a - b);
  return points.slice(1).map((point, i) => ({ start: points[i]!, end: point }));
}

/** The price of a formula over a stretch that {@link cutAtIndexValues} gave for it (§4.7.3). */
export function priceOfFormula(
  formula: PriceFormula,
  { start }: Stretch,
  series: IndexSeriesById,
): FormulaPrice {
  const indexValues: ScheduleIndexValue[] = [];
  const products: DecimalString[] = [];
  const statuses: (EstimatedPriceStatus | undefined)[] = [];
  for (const { indexId, factor } of formula.terms) {
    const found = series.get(indexId);
    const slot = found?.slots[firstSlotAfter(found.slots, start)];
    if (found === undefined || slot === undefined || slot.start > start) {
      return { missing: indexId };
    }
    // An index per MWh is brought to the kWh: the only conversion there is.
    products.push(multiplyDecimalStrings(factor, slot.value, found.index.unit === 'MWH' ? 3 : 0));
    statuses.push(slot.status);
    indexValues.push({ indexId, value: slot.value, snapshotId: slot.snapshotId });
  }
  const priceStatus = weakestStatus(statuses);
  return {
    price: formulaPrice(formula, products),
    indexValues,
    ...(priceStatus === undefined ? {} : { priceStatus }),
  };
}

/** Whether two prices were read from the same values of the same snapshots. */
export const sameIndexValues = (
  a: readonly ScheduleIndexValue[] = [],
  b: readonly ScheduleIndexValue[] = [],
): boolean =>
  a.length === b.length &&
  a.every(
    (v, i) =>
      v.indexId === b[i]!.indexId && v.value === b[i]!.value && v.snapshotId === b[i]!.snapshotId,
  );
