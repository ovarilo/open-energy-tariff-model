import {
  instantRange,
  instantText,
  priceSeriesFaults,
  type PriceGapReason,
  type PriceSpan,
} from '../domain/price-coverage.ts';
import type { ScheduleSpan } from '../domain/schedule-coverage.ts';

/** What one series says over an aligned span: its observation, or why it has no price. */
export type AlignedPrice =
  | { readonly observation: number; readonly price: PriceSpan }
  | { readonly gap: PriceGapReason };

/** A span over which every series is constant. Bounds are instants in UTC. */
export interface AlignedSpan extends ScheduleSpan {
  /** One entry per series, in the order given. */
  readonly prices: readonly AlignedPrice[];
}

/**
 * Cuts `period` at every bound of every series (specification §6.7), so that
 * prices of different resolutions are read together without averaging: an
 * hourly price holds in each quarter of its hour. The spans fill the period;
 * a series without a price over one says so. No price is added, converted or
 * compared here: each series keeps its own currency and unit.
 *
 * @throws RangeError when the period is empty or a series has faults: see
 *   `priceSeriesFaults`.
 */
export function alignPriceSeries(
  period: ScheduleSpan,
  series: readonly (readonly PriceSpan[])[],
): AlignedSpan[] {
  const { from, to } = instantRange(period);
  if (from >= to) throw new RangeError(`Period [${period.start}, ${period.end}) is empty.`);
  const ranges = series.map((observations, s) => {
    const [fault] = priceSeriesFaults(observations);
    if (fault !== undefined)
      throw new RangeError(
        `${fault.rule ?? fault.code}: observation ${fault.index} of series ${s}: ${fault.detail}.`,
      );
    return observations.map(instantRange);
  });
  const inside = ranges.flat().flatMap((range) => [range.from, range.to]);
  const bounds = [...new Set([from, to, ...inside.filter((at) => at > from && at < to)])].sort(
    (a, b) => (a < b ? -1 : 1),
  );
  const next = ranges.map(() => 0);
  return bounds.slice(0, -1).map((start, i) => ({
    start: instantText(start),
    end: instantText(bounds[i + 1]!),
    prices: series.map((observations, s): AlignedPrice => {
      const own = ranges[s]!;
      while (next[s]! < own.length && own[next[s]!]!.to <= start) next[s]!++;
      const observation = next[s]!;
      const range = own[observation];
      if (range === undefined || range.from > start) return { gap: 'ABSENT' };
      const price = observations[observation]!;
      return price.value === null ? { gap: 'UNKNOWN' } : { observation, price };
    }),
  }));
}
