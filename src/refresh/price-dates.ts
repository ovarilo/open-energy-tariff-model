import { priceIndexSnapshotHash } from '../domain/identity.ts';
import type { PriceIndexSnapshot, SelectedPrice } from '../domain/price-index.ts';

/** `[start, end)` in epoch nanoseconds, and since when its retained price is stated. */
interface DatedSpan {
  readonly start: bigint;
  readonly end: bigint;
  readonly statedAt: string;
}

/** The dates of retained prices, by interval. */
export interface PriceDates {
  /** Each date of the prices over `[start, end)`; none where no price is retained. */
  within(span: { readonly start: string; readonly end: string }): readonly string[];
}

const epoch = (instant: string) => Temporal.Instant.from(instant).epochNanoseconds;

/** The position of the first span that ends after `instant`; spans are sorted, without overlap. */
function firstEndingAfter(spans: readonly { readonly end: bigint }[], instant: bigint): number {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (spans[middle]!.end <= instant) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Dates each retained price by the first of the consecutive statements, back from
 * the retained one, that give it: its `publishedAt`, else the `retrievedAt` of its
 * snapshot (specification §6.5.4). A price only stated again keeps its date, so a
 * refresh done again after a lost commit gives the same tariff.
 *
 * `prices` are what `selectPriceObservations` retains of `snapshots`.
 */
export function priceDates(
  prices: readonly SelectedPrice[],
  snapshots: readonly PriceIndexSnapshot[],
): PriceDates {
  const latestFirst = snapshots
    .map((snapshot) => ({ ...snapshot, id: priceIndexSnapshotHash(snapshot) }))
    .map(({ id, retrievedAt, observations }) => ({
      id,
      retrieved: epoch(retrievedAt),
      statements: observations.map((o) => ({
        start: epoch(o.start),
        end: epoch(o.end),
        status: o.status,
        value: o.value,
        statedAt: o.publishedAt ?? retrievedAt,
      })),
    }))
    // The walk below keeps the date it meets last. Among snapshots retrieved together,
    // that is the smallest hash: the one selection retains.
    .sort((a, b) =>
      a.retrieved !== b.retrieved ? (a.retrieved > b.retrieved ? -1 : 1) : a.id > b.id ? -1 : 1,
    );

  const dated: DatedSpan[] = [];
  for (const price of prices) {
    const retrieved = epoch(price.retrievedAt);
    // Parts of the price whose run of statements may go further back.
    let open: DatedSpan[] = [
      {
        start: epoch(price.start),
        end: epoch(price.end),
        statedAt: price.publishedAt ?? price.retrievedAt,
      },
    ];
    const settled: DatedSpan[] = [];
    for (const snapshot of latestFirst) {
      if (open.length === 0) break;
      if (snapshot.retrieved >= retrieved) continue;
      const next: DatedSpan[] = [];
      for (const part of open) {
        let at = part.start;
        const { statements } = snapshot;
        for (
          let i = firstEndingAfter(statements, at);
          i < statements.length && statements[i]!.start < part.end;
          i++
        ) {
          const s = statements[i]!;
          // Forecasts and the other statements are retained apart.
          if ((s.status === 'FORECAST') !== (price.status === 'FORECAST')) continue;
          const start = s.start > at ? s.start : at;
          const end = s.end < part.end ? s.end : part.end;
          if (start > at) next.push({ ...part, start: at, end: start });
          if (s.status === price.status && s.value === price.value) {
            next.push({ start, end, statedAt: s.statedAt });
          } else settled.push({ ...part, start, end });
          at = end;
        }
        if (at < part.end) next.push({ ...part, start: at });
      }
      open = next;
    }
    dated.push(...settled, ...open);
  }
  dated.sort((a, b) => (a.start < b.start ? -1 : 1));

  return {
    within(span) {
      const end = epoch(span.end);
      const dates = new Set<string>();
      for (
        let i = firstEndingAfter(dated, epoch(span.start));
        i < dated.length && dated[i]!.start < end;
        i++
      ) {
        dates.add(dated[i]!.statedAt);
      }
      return [...dates];
    },
  };
}
