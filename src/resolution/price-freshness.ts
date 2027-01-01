import type { SelectedPrice } from '../domain/price-index.ts';

/** When prices are used, and how old a forecast may then be (specification §6.5.5). */
export interface PriceFreshness {
  /** RFC 3339 instant the prices are used at. */
  readonly at: string;
  /** A forecast issued longer ago than this is stale. Absent: no limit. */
  readonly maxForecastAgeSeconds?: number;
}

/** Whether a price is stale over a span that ends at `end`, by default its own. */
export function staleAt({
  at: usedAt,
  maxForecastAgeSeconds,
}: PriceFreshness): (
  price: Pick<SelectedPrice, 'status' | 'end' | 'expiresAt' | 'publishedAt'>,
) => boolean {
  const at = Temporal.Instant.from(usedAt);
  // In nanoseconds: a limit may go back further than an instant can.
  const limit =
    maxForecastAgeSeconds === undefined
      ? undefined
      : BigInt(maxForecastAgeSeconds) * 1_000_000_000n;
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

/** Why `limit` is no age limit, if so: the type does not hold for an untyped caller. */
export const forecastAgeFault = (limit: unknown): string | undefined =>
  limit === undefined || (Number.isSafeInteger(limit) && (limit as number) >= 0)
    ? undefined
    : `maxForecastAgeSeconds ${String(limit)} is not a whole number of seconds, 0 or more`;
