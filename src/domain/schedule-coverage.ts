/**
 * A half-open span `[start, end)` of a resolved schedule: its period, an
 * interval or a gap. Bounds are ISO 8601 instants or zoned date-times,
 * compared as `Temporal.Instant`.
 */
export interface ScheduleSpan {
  readonly start: string;
  readonly end: string;
}

/** A bound kept as written, with the instant it is compared by. */
interface Bound {
  readonly text: string;
  readonly at: Temporal.Instant;
}

const bound = (text: string): Bound => ({ text, at: Temporal.Instant.from(text) });

const before = (a: Bound, b: Bound) => Temporal.Instant.compare(a.at, b.at) < 0;

/**
 * Whether the period is not empty: its start is earlier than its end
 * (ETP-SEM-025). An empty or inverted period is invalid, though it leaves
 * no span uncovered.
 * @throws RangeError when a bound is not a valid ISO 8601 instant or zoned date-time.
 */
export function isNonEmptyPeriod(period: ScheduleSpan): boolean {
  return before(bound(period.start), bound(period.end));
}

/**
 * The maximal spans of `period` that no entry covers, in order (ETP-SEM-025).
 * Each entry is clipped to the period; an entry whose start is not earlier
 * than its end covers nothing; overlapping and adjacent entries merge. A
 * period whose start is not earlier than its end has nothing to cover and
 * yields no span. Each returned bound is written as the period or the entry
 * it comes from writes it.
 * @throws RangeError when a bound is not a valid ISO 8601 instant or zoned date-time.
 */
export function uncoveredSpans(
  period: ScheduleSpan,
  entries: readonly ScheduleSpan[],
): ScheduleSpan[] {
  const start = bound(period.start);
  const end = bound(period.end);
  if (!before(start, end)) return [];
  const covered = entries
    .map((entry) => {
      const from = bound(entry.start);
      const to = bound(entry.end);
      return { from: before(from, start) ? start : from, to: before(end, to) ? end : to };
    })
    .filter(({ from, to }) => before(from, to))
    .sort((a, b) => Temporal.Instant.compare(a.from.at, b.from.at));
  const holes: ScheduleSpan[] = [];
  let cursor = start;
  for (const { from, to } of covered) {
    if (before(cursor, from)) holes.push({ start: cursor.text, end: from.text });
    if (before(cursor, to)) cursor = to;
  }
  if (before(cursor, end)) holes.push({ start: cursor.text, end: end.text });
  return holes;
}
