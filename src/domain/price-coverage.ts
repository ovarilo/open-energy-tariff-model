import type { PriceValue } from './pivot-common.ts';
import type { PriceObservationStatus } from './price-index.ts';
import type { ScheduleSpan } from './schedule-coverage.ts';
import { parseLocalDate } from './tariff-day-range.ts';

/**
 * Temporal coverage of price observations (specification §6.6): exact
 * half-open spans of instants, never a count of points nor local time labels.
 */

/**
 * What coverage and aggregation read of a price observation: the price of
 * every instant of `[start, end)`, not a sample taken at `start`. A
 * `PriceIndexObservation` and a `SelectedPrice` are both one.
 */
export interface PriceSpan extends ScheduleSpan {
  readonly status: PriceObservationStatus;
  /** `null` when the price is `UNKNOWN`: never read as zero. */
  readonly value: PriceValue;
}

/** Why a span has no price: no observation covers it, or one says it is unknown. */
export type PriceGapReason = 'ABSENT' | 'UNKNOWN';

/** A span without a price. Bounds are instants in UTC. */
export interface PriceGap extends ScheduleSpan {
  readonly reason: PriceGapReason;
}

export type PriceSeriesFaultCode = 'INVALID_DURATION' | 'OUT_OF_ORDER' | 'DUPLICATE' | 'OVERLAP';

/** A fault of the observation at `index`; the rule it breaks is in §13. */
export interface PriceSeriesFault {
  readonly rule: 'ETP-SEM-070' | 'ETP-SEM-071';
  readonly code: PriceSeriesFaultCode;
  readonly index: number;
  readonly detail: string;
}

export interface PriceCoverage {
  /**
   * `COMPLETE` when every instant of the period has one known price,
   * `INCOMPLETE` when there are gaps, `INVALID` when the observations have
   * faults: the gaps are then indicative only.
   */
  readonly status: 'COMPLETE' | 'INCOMPLETE' | 'INVALID';
  /** Maximal spans of one reason, in order. */
  readonly gaps: readonly PriceGap[];
  readonly faults: readonly PriceSeriesFault[];
}

/** Half-open range of nanoseconds since the epoch. */
export interface InstantRange {
  readonly from: bigint;
  readonly to: bigint;
}

/** @throws RangeError when a bound is not an instant with an offset. */
export const instantRange = ({ start, end }: ScheduleSpan): InstantRange => ({
  from: Temporal.Instant.from(start).epochNanoseconds,
  to: Temporal.Instant.from(end).epochNanoseconds,
});

/** An instant of an {@link InstantRange}, written in UTC. */
export const instantText = (at: bigint): string => new Temporal.Instant(at).toString();

/**
 * The faults of a list of observations: a span that does not last
 * (ETP-SEM-070), then one that starts before, repeats or overlaps an earlier
 * one (ETP-SEM-071). At most one fault per observation.
 */
export function priceSeriesFaults(observations: readonly ScheduleSpan[]): PriceSeriesFault[] {
  const faults: PriceSeriesFault[] = [];
  const seen = new Set<string>();
  let previousStart: bigint | undefined;
  let latestEnd: bigint | undefined;
  for (const [index, span] of observations.entries()) {
    const text = `[${span.start}, ${span.end})`;
    const fault = (rule: PriceSeriesFault['rule'], code: PriceSeriesFaultCode, detail: string) =>
      faults.push({ rule, code, index, detail: `${text} ${detail}` });
    let range: InstantRange;
    try {
      range = instantRange(span);
    } catch {
      fault('ETP-SEM-070', 'INVALID_DURATION', 'is not bounded by two instants');
      continue;
    }
    const { from, to } = range;
    if (from >= to) {
      fault('ETP-SEM-070', 'INVALID_DURATION', 'does not end after it starts');
      continue;
    }
    const key = `${from} ${to}`;
    if (seen.has(key)) fault('ETP-SEM-071', 'DUPLICATE', 'is observed more than once');
    else if (previousStart !== undefined && from < previousStart)
      fault('ETP-SEM-071', 'OUT_OF_ORDER', 'starts before the observation that precedes it');
    else if (latestEnd !== undefined && from < latestEnd)
      fault('ETP-SEM-071', 'OVERLAP', 'starts before an earlier observation ends');
    seen.add(key);
    previousStart = from;
    if (latestEnd === undefined || to > latestEnd) latestEnd = to;
  }
  return faults;
}

/**
 * Whether the observations give one known price to every instant of `period`.
 * An observation that runs past the period counts for the part inside it.
 * Nothing is repaired: a hole stays a hole whatever surrounds it.
 *
 * @throws RangeError when the period is not two instants, the first earlier.
 */
export function assessPriceCoverage(
  period: ScheduleSpan,
  observations: readonly PriceSpan[],
): PriceCoverage {
  const { from, to } = instantRange(period);
  if (from >= to) throw new RangeError(`Period [${period.start}, ${period.end}) is empty.`);
  const faults = priceSeriesFaults(observations);
  const unreadable = new Set(
    faults.filter(({ code }) => code === 'INVALID_DURATION').map(({ index }) => index),
  );
  const ranges = observations
    .filter((_, index) => !unreadable.has(index))
    .map((observation) => ({ ...instantRange(observation), known: observation.value !== null }))
    .filter((range) => range.to > from && range.from < to)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const gaps: { from: bigint; to: bigint; reason: PriceGapReason }[] = [];
  const add = (start: bigint, end: bigint, reason: PriceGapReason) => {
    const last = gaps.at(-1);
    if (last?.reason === reason && last.to === start) last.to = end;
    else gaps.push({ from: start, to: end, reason });
  };
  let cursor = from;
  for (const range of ranges) {
    if (range.from > cursor) add(cursor, range.from, 'ABSENT');
    const start = range.from > cursor ? range.from : cursor;
    const end = range.to < to ? range.to : to;
    if (end <= start) continue;
    if (!range.known) add(start, end, 'UNKNOWN');
    cursor = end;
  }
  if (cursor < to) add(cursor, to, 'ABSENT');
  return {
    status: faults.length > 0 ? 'INVALID' : gaps.length > 0 ? 'INCOMPLETE' : 'COMPLETE',
    gaps: gaps.map((gap) => ({
      start: instantText(gap.from),
      end: instantText(gap.to),
      reason: gap.reason,
    })),
    faults,
  };
}

/**
 * The instants of the local dates `[from, to)` of a zone: 23, 24 or 25 hours
 * for one date of `Europe/Paris`. Local dates only bound the period; what
 * lies inside it is compared as instants, so both passes of a repeated local
 * hour stay distinct.
 *
 * @throws RangeError when a date or the zone is unknown, or the range is empty.
 */
export function localDatesPeriod(range: {
  readonly from: string;
  readonly to: string;
  readonly timeZone: string;
}): ScheduleSpan {
  const bounds = [range.from, range.to].map((text) => {
    const date = parseLocalDate(text);
    if (date === undefined) throw new RangeError(`${text} is not a local date.`);
    return date.toZonedDateTime({ timeZone: range.timeZone }).epochNanoseconds;
  });
  const [from, to] = bounds as [bigint, bigint];
  if (from >= to) throw new RangeError(`Local dates [${range.from}, ${range.to}) are empty.`);
  return { start: instantText(from), end: instantText(to) };
}

/**
 * Consecutive slots of `minutes` elapsed minutes that fill `period` exactly.
 *
 * @throws RangeError when the period is empty or not a whole number of slots,
 *   or when `minutes` is not a positive integer.
 */
export function slotsOf(period: ScheduleSpan, minutes: number): ScheduleSpan[] {
  const { from, to } = instantRange(period);
  if (!Number.isSafeInteger(minutes) || minutes <= 0)
    throw new RangeError(`A slot of ${minutes} minutes is not a positive whole number of minutes.`);
  const step = BigInt(minutes) * 60_000_000_000n;
  if (from >= to || (to - from) % step !== 0n)
    throw new RangeError(
      `Period [${period.start}, ${period.end}) is not a whole number of ${minutes}-minute slots.`,
    );
  return Array.from({ length: Number((to - from) / step) }, (_, i) => ({
    start: instantText(from + BigInt(i) * step),
    end: instantText(from + BigInt(i + 1) * step),
  }));
}
