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

/**
 * The bound an importer writes for an instant of its source: the local date when
 * that is its first instant in the zone, else the instant with its offset.
 * `undefined` when the instant is not on a minute, which no bound can state.
 */
export function effectiveBoundAt(
  instant: Temporal.Instant,
  timeZone: string,
): EffectiveBound | undefined {
  const local = instant.toZonedDateTimeISO(timeZone);
  if (local.equals(local.startOfDay())) return local.toPlainDate().toString();
  const bound = local.toString({ timeZoneName: 'never' });
  return boundInstant(bound, timeZone)?.equals(instant) === true ? bound : undefined;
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

/** The instants that two ranges share, an empty range when there are none. */
export const intersection = (a: EpochRange, b: EpochRange): EpochRange => ({
  start: Math.max(a.start, b.start),
  end: Math.min(a.end, b.end),
});

/** The zone to compare the dates of a plan in: UTC when its own is unknown, which breaks ETP-SEM-003. */
export const zoneOf = ({ timeZone }: Pick<TariffPlan, 'timeZone'>): string =>
  isKnownTimeZone(timeZone) ? timeZone : 'UTC';

/** The versions of a plan as ranges of instants. */
export function versionRanges(plan: TariffPlan): EpochRange[] {
  return plan.versions.map(({ effective }) => epochRange(effective, zoneOf(plan)));
}
