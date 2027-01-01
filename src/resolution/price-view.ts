import type { PriceViewExclusionReason, SelectedPrice } from '../domain/price-index.ts';

/** What a reader wants of retained prices (specification §6.5.5); there is no default. */
export type PriceViewOptions = {
  /**
   * The instant the prices are used at, which judges their freshness; the
   * instant replayed for a replay. Never read from a clock here.
   */
  readonly at: string;
} & (
  | { readonly name: 'CONFIRMED_ONLY' }
  | {
      readonly name: 'PLANNING';
      /** A forecast issued longer ago than this is stale. Absent: no limit. */
      readonly maxForecastAgeSeconds?: number;
    }
);

/** An interval whose retained price the view does not use. */
export interface ExcludedPrice {
  readonly start: string;
  readonly end: string;
  readonly reason: PriceViewExclusionReason;
  readonly sourceId: string;
  readonly snapshotId: string;
}

export interface PriceView {
  /** The prices to use, each with the status it was retained with. */
  readonly prices: readonly SelectedPrice[];
  /** Intervals that have no price in this view, in time order. */
  readonly excluded: readonly ExcludedPrice[];
}

/**
 * Splits retained prices (`selectPriceObservations`) between those a view uses
 * and those it does not. It changes no price and no status, and looks for no
 * other value: an excluded interval is a gap, as is a time that neither list covers.
 *
 * @throws RangeError when `maxForecastAgeSeconds` is not a whole number of
 *   seconds, 0 or more.
 */
export function priceView(prices: readonly SelectedPrice[], view: PriceViewOptions): PriceView {
  const isStale = staleAt(view);
  const used: SelectedPrice[] = [];
  const excluded: ExcludedPrice[] = [];
  for (const price of prices) {
    const { status } = price;
    const reason =
      status === 'UNKNOWN' || (status !== 'CONFIRMED' && view.name === 'CONFIRMED_ONLY')
        ? status
        : isStale(price)
          ? 'STALE'
          : undefined;
    if (reason === undefined) used.push(price);
    else {
      const { start, end, sourceId, snapshotId } = price;
      excluded.push({ start, end, reason, sourceId, snapshotId });
    }
  }
  return { prices: used, excluded };
}

function staleAt(view: PriceViewOptions): (price: SelectedPrice) => boolean {
  const maxAge = view.name === 'PLANNING' ? view.maxForecastAgeSeconds : undefined;
  if (maxAge !== undefined && !(Number.isSafeInteger(maxAge) && maxAge >= 0)) {
    throw new RangeError(`maxForecastAgeSeconds is ${maxAge}.`);
  }
  const at = Temporal.Instant.from(view.at);
  const oldestIssue = maxAge === undefined ? undefined : at.subtract({ seconds: maxAge });
  const isBefore = (a: string, b: Temporal.Instant) => Temporal.Instant.compare(a, b) < 0;
  return ({ status, end, expiresAt, publishedAt }) => {
    // What was confirmed for a time now past is history, not a current price.
    if (status === 'CONFIRMED' && Temporal.Instant.compare(end, at) <= 0) return false;
    if (expiresAt !== undefined && isBefore(expiresAt, at)) return true;
    return (
      status === 'FORECAST' &&
      oldestIssue !== undefined &&
      publishedAt !== undefined &&
      isBefore(publishedAt, oldestIssue)
    );
  };
}
