import type { ResolvedScheduleDocument, SchedulePriceConflict } from './resolved-schedule.ts';

/** A conflict between sources that a price or a charge of the schedule rests on. */
export interface DisputedPrice {
  /** JSON Pointer of the conflict. */
  readonly path: string;
  readonly conflict: SchedulePriceConflict;
  /** Only the order the resolving caller gave its sources settles it: nothing in the prices does. */
  readonly byRankOnly: boolean;
  /** What a finding says of it. */
  readonly detail: string;
}

interface Span {
  readonly start: bigint;
  end: bigint;
}

const nanoseconds = (time: string) => Temporal.Instant.from(time).epochNanoseconds;

/**
 * The conflicts of a schedule that one of its prices or subscriptions depends
 * on. Whoever bills it or publishes its prices reports them, and refuses those
 * settled by rank only unless its own caller accepts them (ETP-SEM-065): the
 * one who ranked the sources may have been planning.
 *
 * A conflict that left a gap is not one of them: no price rests on it. Should a
 * price be there all the same, nothing says why it was chosen, which counts as by
 * rank only.
 */
export function disputedPrices({
  intervals,
  subscriptions,
  priceIndexConflicts = [],
}: Pick<
  ResolvedScheduleDocument,
  'intervals' | 'subscriptions' | 'priceIndexConflicts'
>): DisputedPrice[] {
  if (priceIndexConflicts.length === 0) return [];
  // When each index is read, merged: one year of quarters of an hour is 35 040 spans.
  const read = new Map<string, Span[]>();
  const users = [
    ...intervals.map(({ start, end, contributions }) => ({
      start,
      end,
      values: contributions.flatMap((c) => c.indexValues ?? []),
    })),
    ...subscriptions.map(({ start, end, indexValues = [] }) => ({
      start,
      end,
      values: indexValues,
    })),
  ]
    .filter(({ values }) => values.length > 0)
    .map(({ start, end, values }) => ({
      start: nanoseconds(start),
      end: nanoseconds(end),
      values,
    }))
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  for (const { start, end, values } of users) {
    for (const indexId of new Set(values.map((v) => v.indexId))) {
      const spans = read.get(indexId) ?? [];
      read.set(indexId, spans);
      const last = spans.at(-1);
      if (last === undefined || last.end < start) spans.push({ start, end });
      else if (last.end < end) last.end = end;
    }
  }
  return priceIndexConflicts.flatMap((conflict, i) => {
    const start = nanoseconds(conflict.start);
    const end = nanoseconds(conflict.end);
    const spans = read.get(conflict.indexId) ?? [];
    if (!spans.some((s) => s.start < end && start < s.end)) return [];
    const byRankOnly = conflict.settledBy !== 'AUTHORITY' && conflict.settledBy !== 'FRESHNESS';
    const stated = conflict.statements.map((s) => `${s.value} by ${s.sourceId}`).join(', ');
    return [
      {
        path: `/priceIndexConflicts/${i}`,
        conflict,
        byRankOnly,
        detail:
          `from ${conflict.start} to ${conflict.end} the sources of ${conflict.indexId} confirm ` +
          `different prices (${stated}); the one used is that of ` +
          `${conflict.retainedSourceId ?? 'a source the schedule does not name'}`,
      },
    ];
  });
}
