import { contentHash } from '../domain/identity.ts';
import type { PriceObservationStatus, SelectedPrice } from '../domain/price-index.ts';
import type { PriceValue } from '../domain/pivot-common.ts';

/**
 * How the retained price of an interval changed (specification §6.5.4):
 * - `PUBLISHED`: it becomes `CONFIRMED`, from nothing, an estimate or `UNKNOWN`;
 * - `CORRECTED`: a `CONFIRMED` price becomes another one, or `PROVISIONAL`;
 * - `WITHDRAWN`: a `CONFIRMED` or `PROVISIONAL` price becomes `UNKNOWN`, or only a
 *   forecast is left;
 * - `ESTIMATE_CHANGED`: any other change, such as a forecast that replaces another:
 *   no `CONFIRMED` price before nor after.
 */
export type PriceChangeKind = 'PUBLISHED' | 'CORRECTED' | 'WITHDRAWN' | 'ESTIMATE_CHANGED';

/** A retained price, without what moves when the source states it again. */
export interface PriceStatement {
  readonly status: PriceObservationStatus;
  readonly value: PriceValue;
}

/** A change over the half-open interval `[start, end)`, UTC instants. */
export interface PriceChange {
  readonly start: string;
  readonly end: string;
  readonly change: PriceChangeKind;
  /** Absent when no snapshot covered the interval. */
  readonly previous?: PriceStatement;
  readonly current: PriceStatement;
}

export interface PriceIndexDiff {
  /** In time order; adjacent intervals with the same change are one. */
  readonly changes: readonly PriceChange[];
  /** Latest `publishedAt`, else `retrievedAt`, of the prices that changed. */
  readonly occurredAt?: string;
}

const epoch = (instant: string) => Temporal.Instant.from(instant).epochNanoseconds;

const statementOf = ({ status, value }: PriceStatement): PriceStatement => ({ status, value });

const same = (a: PriceStatement | undefined, b: PriceStatement | undefined) =>
  a?.status === b?.status && a?.value === b?.value;

function changeKind(
  previous: PriceStatement | undefined,
  current: PriceStatement,
): PriceChangeKind | undefined {
  const isStated = (price: PriceStatement | undefined) =>
    price?.status === 'CONFIRMED' || price?.status === 'PROVISIONAL';
  if (isStated(previous) && !isStated(current)) return 'WITHDRAWN';
  if (previous?.status === 'CONFIRMED') return 'CORRECTED';
  if (current.status === 'CONFIRMED') return 'PUBLISHED';
  // No price before nor after: nothing to report.
  if (previous === undefined && current.status === 'UNKNOWN') return undefined;
  return 'ESTIMATE_CHANGED';
}

/**
 * What changed from the prices retained before to those retained now, both as
 * `selectPriceObservations` gives them: sorted, without overlap. Only status
 * and value count: a price stated again by a later snapshot is no change.
 */
export function diffPrices(
  previous: readonly SelectedPrice[],
  current: readonly SelectedPrice[],
): PriceIndexDiff {
  const before = previous.map((p) => ({ start: epoch(p.start), end: epoch(p.end), price: p }));
  const changes: PriceChange[] = [];
  let latest: string | undefined;
  let first = 0;
  for (const price of current) {
    const end = epoch(price.end);
    let at = epoch(price.start);
    while (first < before.length && before[first]!.end <= at) first += 1;
    for (let i = first; at < end;) {
      // The part of the price that one earlier price, or none, covers.
      const earlier = before[i];
      const covered = earlier !== undefined && earlier.start <= at;
      const limit = earlier === undefined ? end : covered ? earlier.end : earlier.start;
      const to = limit < end ? limit : end;
      const old = covered ? earlier.price : undefined;
      const change = same(old, price) ? undefined : changeKind(old, price);
      if (change !== undefined) {
        add(changes, {
          start: instant(at),
          end: instant(to),
          change,
          ...(old === undefined ? {} : { previous: statementOf(old) }),
          current: statementOf(price),
        });
        const stated = price.publishedAt ?? price.retrievedAt;
        if (latest === undefined || epoch(stated) > epoch(latest)) latest = stated;
      }
      if (covered && to === earlier.end) i += 1;
      at = to;
    }
  }
  return { changes, ...(latest === undefined ? {} : { occurredAt: latest }) };
}

const instant = (ns: bigint) => Temporal.Instant.fromEpochNanoseconds(ns).toString();

function add(changes: PriceChange[], next: PriceChange): void {
  const last = changes.at(-1);
  if (
    last?.end === next.start &&
    last.change === next.change &&
    same(last.previous, next.previous) &&
    same(last.current, next.current)
  ) {
    changes[changes.length - 1] = { ...last, end: next.end };
  } else changes.push(next);
}

/**
 * Hash of the prices retained for an index: their intervals, statuses and
 * values. Adjacent intervals with the same price count as one, so neither the
 * way snapshots cut them nor when they were retrieved shows.
 */
export function retainedPricesRevision(prices: readonly SelectedPrice[]): string {
  const merged: (PriceStatement & { readonly start: string; end: string })[] = [];
  for (const price of prices) {
    const last = merged.at(-1);
    if (last?.end === price.start && same(last, price)) last.end = price.end;
    else merged.push({ start: price.start, end: price.end, ...statementOf(price) });
  }
  return contentHash(merged);
}
