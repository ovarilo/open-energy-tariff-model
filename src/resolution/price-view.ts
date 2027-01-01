import type {
  PriceIndexSnapshot,
  PriceViewChoice,
  PriceViewExclusionReason,
  SelectedPrice,
} from '../domain/price-index.ts';
import type { PriceSelection } from './select-price-observations.ts';
import { selectPriceObservations } from './select-price-observations.ts';

/** A view and the instant it is taken at (specification §6.5.5); there is no default. */
export type PriceViewOptions = {
  /**
   * The instant the prices are used at, which judges their freshness; the
   * instant replayed for a replay. Never read from a clock here.
   */
  readonly at: string;
} & PriceViewChoice;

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

/** The prices of a view, or why the snapshots give none. */
export type PriceViewResult =
  | ({ readonly ok: true } & PriceView)
  | Extract<PriceSelection, { readonly ok: false }>;

/**
 * The prices of one index, from one source, that a reader uses at `view.at`:
 * selects what was known then (`selectPriceObservations`) and applies the view
 * to it. A snapshot retrieved later is not read, so a correction of the future
 * neither shows nor hides the price it corrects.
 *
 * @throws RangeError as `selectPriceObservations` and `priceView` do.
 */
export function viewPriceObservations(
  snapshots: readonly PriceIndexSnapshot[],
  view: PriceViewOptions,
): PriceViewResult {
  const selection = selectPriceObservations(snapshots, { asOf: view.at });
  return selection.ok ? { ok: true, ...priceView(selection.prices, view) } : selection;
}

/**
 * Splits retained prices between those a view uses and those it does not. It
 * changes no price and no status, and looks for no other value: an excluded
 * interval is a gap, as is a time that neither list covers.
 *
 * `prices` are those selected with `asOf: view.at`. This function no longer has
 * the snapshots: it cannot tell a price that a later retrieval already replaced,
 * and refuses it instead. `viewPriceObservations` does both steps at one instant.
 *
 * @throws RangeError when a price was retrieved after `view.at`, or when
 *   `maxForecastAgeSeconds` is not a whole number of seconds, 0 or more.
 */
export function priceView(prices: readonly SelectedPrice[], view: PriceViewOptions): PriceView {
  const isStale = staleAt(view);
  const at = Temporal.Instant.from(view.at);
  const later = prices.find((p) => Temporal.Instant.compare(p.retrievedAt, at) > 0);
  if (later !== undefined) {
    throw new RangeError(
      `the price from ${later.start} was retrieved at ${later.retrievedAt}, after ${view.at}.`,
    );
  }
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

/** Whether a limit is a whole number of seconds, 0 or more, or absent. */
export const isForecastAgeLimit = (seconds: number | undefined): boolean =>
  seconds === undefined || (Number.isSafeInteger(seconds) && seconds >= 0);

function staleAt(view: PriceViewOptions): (price: SelectedPrice) => boolean {
  const maxAge = view.name === 'PLANNING' ? view.maxForecastAgeSeconds : undefined;
  if (!isForecastAgeLimit(maxAge)) {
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
