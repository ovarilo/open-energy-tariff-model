import { multiplyDecimalStrings } from '../domain/decimal-string.ts';
import { priceIndexSnapshotHash } from '../domain/identity.ts';
import type { DecimalString } from '../domain/pivot-common.ts';
import { formulaPrice } from '../domain/price-formula.ts';
import type { PriceIndex, PriceIndexSnapshot } from '../domain/price-index.ts';
import type { ScheduleIndexValue } from '../domain/resolved-schedule.ts';
import type { PriceFormula, TariffPlan } from '../domain/tariff-plan.ts';
import { selectPriceObservations } from './select-price-observations.ts';

/** A confirmed value of an index over `[start, end)`, in epoch milliseconds. */
interface IndexSlot {
  readonly start: number;
  readonly end: number;
  readonly value: DecimalString;
  readonly snapshotId: string;
}

/** An index and its confirmed values, by start and without overlap. */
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
}

/** A half-open stretch of time, in epoch milliseconds. */
export interface Stretch {
  readonly start: number;
  readonly end: number;
}

export type FormulaPrice =
  | { readonly price: DecimalString; readonly indexValues: readonly ScheduleIndexValue[] }
  /** The first index of the formula without a confirmed value. */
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
 * The confirmed values of the indexes that the plans follow, or why they cannot be used.
 *
 * At `usedAt`, a snapshot retrieved later is not known yet, and an expired value is not
 * used (§6.5.4), unless it is the history of a time already ended.
 */
export function indexSeries(
  plans: readonly TariffPlan[],
  snapshots: readonly PriceIndexSnapshot[],
  usedAt?: Temporal.Instant,
): FollowedIndexes | { readonly refusal: string } {
  const followed = new Set(
    plans
      .flatMap((p) => p.versions)
      .flatMap((v) => v.componentGroups)
      .flatMap((g) => g.elements)
      .flatMap((e) => e.priceComponents)
      .flatMap((c) => c.priceFormula?.terms.map((t) => t.indexId) ?? []),
  );
  if (followed.size === 0) return { series: new Map() };
  const series = new Map<string, IndexSeries>();
  const snapshotIds = new Set<string>();
  const known = snapshots.filter(
    ({ retrievedAt }) => usedAt === undefined || Temporal.Instant.compare(retrievedAt, usedAt) <= 0,
  );
  for (const [id, group] of Map.groupBy(known, (s) => s.index.id)) {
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
    const sources = new Set(group.map((s) => s.source.id));
    if (sources.size > 1) {
      return { refusal: `Index ${id} has several sources: ${[...sources].sort().join(', ')}.` };
    }
    const selection = selectPriceObservations(group);
    if (!selection.ok) {
      const { rule, detail } = selection;
      return { refusal: `${rule} ${id}: ${detail}` };
    }
    const slots: IndexSlot[] = [];
    for (const { status, value, snapshotId, expiresAt, ...span } of selection.prices) {
      if (status !== 'CONFIRMED' || value === null) continue;
      if (expiresAt !== undefined) {
        if (usedAt === undefined) {
          return {
            refusal:
              `ETP-SEM-079 UNSTATED_PRICE_USE_INSTANT: the value of ${id} from ${span.start} ` +
              `expires at ${expiresAt}, and pricesUsedAt does not say when it is used.`,
          };
        }
        const isHistory = Temporal.Instant.compare(span.end, usedAt) <= 0;
        if (!isHistory && Temporal.Instant.compare(expiresAt, usedAt) < 0) continue;
      }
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
        snapshotId,
      });
    }
    series.set(id, { index, slots });
  }
  return {
    series,
    snapshotIds: [...snapshotIds].sort(),
    ...(usedAt === undefined ? {} : { usedAt: usedAt.toString() }),
  };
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
  for (const { indexId, factor } of formula.terms) {
    const found = series.get(indexId);
    const slot = found?.slots[firstSlotAfter(found.slots, start)];
    if (found === undefined || slot === undefined || slot.start > start) {
      return { missing: indexId };
    }
    // An index per MWh is brought to the kWh: the only conversion there is.
    products.push(multiplyDecimalStrings(factor, slot.value, found.index.unit === 'MWH' ? 3 : 0));
    indexValues.push({ indexId, value: slot.value, snapshotId: slot.snapshotId });
  }
  return { price: formulaPrice(formula, products), indexValues };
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
