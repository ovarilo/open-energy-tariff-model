/** What a local clock shows over one date, clock changes included (§8.7). */

const MILLISECONDS_PER_MINUTE = 60_000;

/** Minutes from local midnight, as the clock shows them. */
export const minuteOfDay = ({
  hour,
  minute,
}: Pick<Temporal.PlainTime, 'hour' | 'minute'>): number => hour * 60 + minute;

/** A part of a local date, `[start, end)` in epoch milliseconds, in which the clock runs forward. */
export interface ClockRun {
  readonly start: number;
  readonly end: number;
  /** What the clock shows at `start`, in minutes from midnight. */
  readonly startMinute: number;
}

/**
 * The parts of a date between two clock changes, in order: one on most dates,
 * two where the clock skips or repeats an hour, none for a date that the zone
 * skipped.
 */
export function clockRunsOf(date: Temporal.PlainDate, timeZone: string): ClockRun[] {
  const end = date.add({ days: 1 }).toZonedDateTime(timeZone).epochMilliseconds;
  const runs: ClockRun[] = [];
  let at = date.toZonedDateTime(timeZone);
  while (at.epochMilliseconds < end) {
    const change = at.getTimeZoneTransition('next')?.epochMilliseconds ?? Infinity;
    const run = {
      start: at.epochMilliseconds,
      end: Math.min(change, end),
      startMinute: minuteOfDay(at),
    };
    runs.push(run);
    at = Temporal.Instant.fromEpochMilliseconds(run.end).toZonedDateTimeISO(timeZone);
  }
  return runs;
}

/** The instant of a run at which the clock shows `minute`, which may lie outside the run. */
export const instantInRun = ({ start, startMinute }: ClockRun, minute: number): number =>
  start + (minute - startMinute) * MILLISECONDS_PER_MINUTE;

/**
 * The first instant of the date at which the clock shows `minute` or later:
 * the clock change for a time it skips, the first of two for a time it
 * repeats. The next date when the clock never shows it.
 */
export function firstInstantAt(
  date: Temporal.PlainDate,
  minute: number,
  timeZone: string,
): Temporal.Instant {
  const reached = clockRunsOf(date, timeZone).find((run) => instantInRun(run, minute) < run.end);
  return reached === undefined
    ? date.add({ days: 1 }).toZonedDateTime(timeZone).toInstant()
    : Temporal.Instant.fromEpochMilliseconds(
        Math.max(reached.start, instantInRun(reached, minute)),
      );
}
