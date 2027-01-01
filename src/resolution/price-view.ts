import type {
  PriceConflict,
  PriceIndexSnapshot,
  PriceSourceRanking,
  PriceViewChoice,
  PriceViewExclusionReason,
  SelectedPrice,
} from '../domain/price-index.ts';
import { combinePriceSources } from './combine-price-sources.ts';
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
  | ({
      readonly ok: true;
      /** Where sources disagree, whatever the view uses of them; present when `sources` is given. */
      readonly conflicts?: readonly PriceConflict[];
    } & PriceView)
  | Extract<PriceSelection, { readonly ok: false }>;

/**
 * The prices of one index that a reader uses at `view.at`: selects what was
 * known then (`selectPriceObservations`, or `combinePriceSources` when `sources`
 * ranks several of them) and applies the view to it. A snapshot retrieved later is not read, so a correction of the future
 * neither shows nor hides the price it corrects.
 *
 * @throws RangeError as the function that selects and `priceView` do.
 */
export function viewPriceObservations(
  snapshots: readonly PriceIndexSnapshot[],
  view: PriceViewOptions,
  sources?: PriceSourceRanking,
): PriceViewResult {
  assertPriceView(view);
  const asOf = view.at;
  if (sources === undefined) {
    const selection = selectPriceObservations(snapshots, { asOf });
    return selection.ok ? { ok: true, ...priceView(selection.prices, view) } : selection;
  }
  const combined = combinePriceSources(snapshots, { ...sources, asOf });
  return combined.ok
    ? { ok: true, ...priceView(combined.prices, view), conflicts: combined.conflicts }
    : combined;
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
 * @throws RangeError when the view is unknown or its age limit is not a whole
 *   number of seconds, 0 or more, and when a price was retrieved after `view.at`.
 */
export function priceView(prices: readonly SelectedPrice[], view: PriceViewOptions): PriceView {
  assertPriceView(view);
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

/**
 * Why `view` names no view, if so. The type does not hold for a caller in
 * JavaScript or one that read JSON, and a name that is mistyped must not fall back
 * to a view that uses estimates.
 */
export function priceViewFault(view: unknown): string | undefined {
  const { name, maxForecastAgeSeconds: limit } = Object(view) as Record<string, unknown>;
  if (name !== 'CONFIRMED_ONLY' && name !== 'PLANNING') {
    return `view ${JSON.stringify(name)} is not CONFIRMED_ONLY or PLANNING`;
  }
  if (limit === undefined) return undefined;
  if (name === 'CONFIRMED_ONLY') return 'maxForecastAgeSeconds is for the PLANNING view only';
  return Number.isSafeInteger(limit) && (limit as number) >= 0
    ? undefined
    : `maxForecastAgeSeconds ${String(limit)} is not a whole number of seconds, 0 or more`;
}

function assertPriceView(view: PriceViewOptions): void {
  const fault = priceViewFault(view);
  if (fault !== undefined) throw new RangeError(`${fault}.`);
}

function staleAt(view: PriceViewOptions): (price: SelectedPrice) => boolean {
  const maxAge = view.name === 'PLANNING' ? view.maxForecastAgeSeconds : undefined;
  const at = Temporal.Instant.from(view.at);
  // In nanoseconds: a limit may go back further than an instant can.
  const limit = maxAge === undefined ? undefined : BigInt(maxAge) * 1_000_000_000n;
  const age = (issued: string) =>
    at.epochNanoseconds - Temporal.Instant.from(issued).epochNanoseconds;
  return ({ status, end, expiresAt, publishedAt }) => {
    // What was confirmed for a time now past is history, not a current price.
    if (status === 'CONFIRMED' && Temporal.Instant.compare(end, at) <= 0) return false;
    if (expiresAt !== undefined && Temporal.Instant.compare(expiresAt, at) < 0) return true;
    return (
      status === 'FORECAST' &&
      limit !== undefined &&
      publishedAt !== undefined &&
      age(publishedAt) > limit
    );
  };
}
