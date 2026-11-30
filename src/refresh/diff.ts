import {
  type CalendarDayObservation,
  type CalendarObservationSnapshot,
  mergeObservationSnapshots,
  type ObservationFindingCode,
} from '../domain/calendar-observation.ts';
import type { LocalDate } from '../domain/tariff.ts';
import {
  type CalendarChange,
  type CalendarUpdatedEvent,
  calendarUpdatedEvent,
  dayRevision,
} from './events.ts';

interface EffectiveDay {
  readonly observation: CalendarDayObservation;
  readonly conflict?: ObservationFindingCode;
}

/**
 * The effective observation of each tariff day, as the projection sees it:
 * merged per day, a day whose sources disagree being `UNKNOWN` with the
 * conflict's finding code.
 */
function effectiveDays(snapshot: CalendarObservationSnapshot): Map<LocalDate, EffectiveDay> {
  const merged = mergeObservationSnapshots([snapshot]);
  const conflicts = new Map<LocalDate, ObservationFindingCode>();
  for (const f of merged.findings) {
    if (
      f.tariffDay !== undefined &&
      (f.code === 'SOURCE_CONFLICT' || f.code === 'DUPLICATE_OBSERVATION')
    ) {
      conflicts.set(f.tariffDay, f.code);
    }
  }
  return new Map(
    merged.days.map((observation) => {
      const conflict = conflicts.get(observation.tariffDay);
      return [
        observation.tariffDay,
        conflict === undefined ? { observation } : { observation, conflict },
      ];
    }),
  );
}

const unknownOrAbsent = (o: CalendarDayObservation | undefined) =>
  o === undefined || o.status === 'UNKNOWN';

/** The change from `previous` to `current`, or `undefined` when nothing worth an event changed. */
function changeOf(
  previous: CalendarDayObservation | undefined,
  current: CalendarDayObservation,
): CalendarChange | undefined {
  if (previous !== undefined && dayRevision(previous) === dayRevision(current)) return undefined;
  if (current.status === 'CONFIRMED') {
    if (unknownOrAbsent(previous)) return 'PUBLISHED';
    return previous!.status === 'CONFIRMED' ? 'CORRECTED' : 'STATUS_CHANGED';
  }
  if (previous?.status === 'CONFIRMED') return 'WITHDRAWN';
  // Neither side is billable: only a provisional value is worth reporting.
  if (unknownOrAbsent(previous) && current.status === 'UNKNOWN') return undefined;
  return previous === undefined || previous.status !== current.status
    ? 'STATUS_CHANGED'
    : 'CORRECTED';
}

/**
 * `calendar.updated` events for each tariff day of `next` whose effective
 * observation changed since `previous` (`undefined` for a first state), in
 * tariff day order. A revision is the day's source, status and value (see
 * `dayRevision`): a moved `publishedAt` or `retrievedAt` emits nothing. Days
 * absent from `next` are not observed and emit nothing; a day that stays or
 * becomes `UNKNOWN` without having been `CONFIRMED` emits nothing either.
 * `previousEventIds` holds the id of the last `calendar.updated` event per
 * subject (`<calendar>/<tariffDay>`): each new event chains to it, so a
 * repeat transition gets a new id.
 * @throws RangeError when the states are of different calendars or time zones.
 */
export function diffCalendarStates(
  previous: CalendarObservationSnapshot | undefined,
  next: CalendarObservationSnapshot,
  previousEventIds: Readonly<Record<string, string>> = {},
): CalendarUpdatedEvent[] {
  if (
    previous !== undefined &&
    (previous.calendar !== next.calendar || previous.timeZone !== next.timeZone)
  ) {
    throw new RangeError(
      `cannot diff ${previous.calendar} (${previous.timeZone}) with ${next.calendar} (${next.timeZone}).`,
    );
  }
  const before =
    previous === undefined ? new Map<LocalDate, EffectiveDay>() : effectiveDays(previous);
  const after = effectiveDays(next);

  const events: CalendarUpdatedEvent[] = [];
  for (const tariffDay of [...after.keys()].sort()) {
    const current = after.get(tariffDay)!;
    const prior = before.get(tariffDay);
    const change = changeOf(prior?.observation, current.observation);
    if (change === undefined) continue;
    const subject = `${next.calendar}/${tariffDay}`;
    const previousEventId = Object.hasOwn(previousEventIds, subject)
      ? previousEventIds[subject]
      : undefined;
    events.push(
      calendarUpdatedEvent({
        change,
        current: current.observation,
        ...(current.conflict === undefined ? {} : { conflict: current.conflict }),
        ...(prior === undefined ? {} : { previous: prior.observation }),
        ...(prior?.conflict === undefined ? {} : { previousConflict: prior.conflict }),
        ...(previousEventId === undefined ? {} : { previousEventId }),
      }),
    );
  }
  return events;
}
