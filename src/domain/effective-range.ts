import type { EffectiveBound, EffectiveRange } from './pivot-common.ts';
import { isKnownTimeZone, parseLocalDate } from './tariff-day-range.ts';
import type { TariffPlan } from './tariff-plan.ts';

/** An instant to the minute with its offset (§3.3): local times have no seconds. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * The instant a bound of an effective range denotes: a local date is its first
 * instant in `timeZone`, which is not 00:00 where a clock change skips midnight.
 * `undefined` when the bound is neither a local date nor an instant to the minute.
 * @throws RangeError when `timeZone` is unknown.
 */
export function boundInstant(
  bound: EffectiveBound,
  timeZone: string,
): Temporal.Instant | undefined {
  const date = parseLocalDate(bound);
  if (date !== undefined) return date.toZonedDateTime(timeZone).toInstant();
  if (!INSTANT.test(bound)) return undefined;
  try {
    return Temporal.Instant.from(bound);
  } catch {
    return undefined;
  }
}

/** A half-open range `[start, end)` in epoch milliseconds, infinite where it is open. */
export interface EpochRange {
  readonly start: number;
  readonly end: number;
}

/**
 * An effective range as instants.
 * @throws RangeError when a bound is malformed or `timeZone` unknown: call it on
 * checked documents.
 */
export function epochRange({ from, to }: EffectiveRange, timeZone: string): EpochRange {
  const epoch = (bound: EffectiveBound) => {
    const instant = boundInstant(bound, timeZone);
    if (instant === undefined) throw new RangeError(`${bound} is not a bound of a range.`);
    return instant.epochMilliseconds;
  };
  return {
    start: from === undefined ? -Infinity : epoch(from),
    end: to === undefined ? Infinity : epoch(to),
  };
}

export const isEmpty = ({ start, end }: EpochRange): boolean => start >= end;

/** Whether two ranges share an instant; an empty one shares none. */
export const overlap = (a: EpochRange, b: EpochRange): boolean =>
  !isEmpty(a) && !isEmpty(b) && a.start < b.end && b.start < a.end;

/**
 * The versions of a plan as ranges of instants. A plan whose zone is unknown
 * breaks ETP-SEM-003; its dates are then compared in UTC.
 */
export function versionRanges({ versions, timeZone }: TariffPlan): EpochRange[] {
  const zone = isKnownTimeZone(timeZone) ? timeZone : 'UTC';
  return versions.map(({ effective }) => epochRange(effective, zone));
}
