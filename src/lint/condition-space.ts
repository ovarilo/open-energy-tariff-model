import type { LocalDate, LocalTime, MonthDay } from '../domain/pivot-common.ts';
import {
  PUBLIC_HOLIDAY_STATUSES,
  type PublicHolidayStatus,
} from '../domain/public-holiday-calendar.ts';
import {
  CONTRACT_TIME_BANDS,
  DAYS_OF_WEEK,
  type CalendarReference,
  type ContractTimeBand,
  type TariffConditions,
  type TariffElement,
  type TariffPlanVersion,
} from '../domain/tariff-plan.ts';
import { yearlyPeriodHolds } from '../domain/yearly-period.ts';

/**
 * The combinations of inputs that the conditions of a set of elements tell
 * apart: which elements hold together, without calendar data, holidays or
 * contract. The inputs vary independently of each other, except that a date
 * gives both a season and a day of the week.
 */

/**
 * A moment a finding speaks of: a local date of the version and a span of
 * its hours, with the inputs assumed for it. An input that no element of the
 * group reads is absent.
 */
export interface LintMoment {
  readonly date: LocalDate;
  readonly startTime: LocalTime;
  /** Exclusive; `24:00` is the end of the date. */
  readonly endTime: LocalTime;
  /** Assumed value of each calendar, by `calendarId`. */
  readonly calendarValues?: Readonly<Record<string, string>>;
  readonly publicHoliday?: PublicHolidayStatus;
  readonly contractTimeBand?: ContractTimeBand;
}

/** Elements that hold together, as bits in the order they were given. */
export type ElementSet = bigint;

/** Hours of a local date in which one set of elements holds, for some value of the other inputs. */
export interface HeldSpan {
  readonly held: ElementSet;
  readonly moment: LintMoment;
}

export const holdsElement = (set: ElementSet, index: number): boolean =>
  ((set >> BigInt(index)) & 1n) === 1n;

/** The other inputs than the time of day, all chosen. */
type Context = Omit<LintMoment, 'startTime' | 'endTime'>;

interface TimeSpan {
  readonly startTime: LocalTime;
  readonly endTime: LocalTime;
}

/** One choice of the input an axis stands for. */
interface Point<T> {
  readonly value: T;
  readonly held: ElementSet;
}

const conditionsOf = ({ conditions = {} }: TariffElement) => conditions;

/** The elements whose condition `key` is absent or holds, as a set. */
function holding<K extends keyof TariffConditions>(
  elements: readonly TariffElement[],
  key: K,
  holds: (condition: NonNullable<TariffConditions[K]>) => boolean,
): ElementSet {
  return elements.reduce((set, element, i) => {
    const condition = conditionsOf(element)[key];
    const held = condition === undefined || holds(condition);
    return held ? set | (1n << BigInt(i)) : set;
  }, 0n);
}

/** Keeps one point per set of elements: the others tell the elements apart no better. */
function distinct<T>(points: Iterable<Point<T>>): Point<T>[] {
  const bySet = new Map<ElementSet, Point<T>>();
  for (const point of points) if (!bySet.has(point.held)) bySet.set(point.held, point);
  return [...bySet.values()];
}

/**
 * Years after which the days of the week and the days of the year, 29
 * February included, have met in every way, even across a century year that
 * is not a leap year.
 */
const CALENDAR_CYCLE_YEARS = 40;

/**
 * The dates of the version that its conditions tell apart. Only dates it
 * covers count: a season outside a version that lasts a month never holds.
 */
function datePoints(
  elements: readonly TariffElement[],
  { effective }: TariffPlanVersion,
): Point<LocalDate>[] {
  const from = Temporal.PlainDate.from(effective.from);
  const seasonal = elements.some((e) => conditionsOf(e).yearlyPeriods !== undefined);
  const cycleEnd = from.add(seasonal ? { years: CALENDAR_CYCLE_YEARS } : { days: 7 });
  const to = effective.to === undefined ? cycleEnd : Temporal.PlainDate.from(effective.to);
  const end = Temporal.PlainDate.compare(to, cycleEnd) < 0 ? to : cycleEnd;

  const weekdays = DAYS_OF_WEEK.map((day) =>
    holding(elements, 'daysOfWeek', (days) => days.includes(day)),
  );
  // A season depends on the month and day alone, so each is worked out once.
  const seasons = new Map<MonthDay, ElementSet>();
  const seasonOf = (date: Temporal.PlainDate): ElementSet => {
    const key = `${date.monthCode}-${date.day}`;
    let season = seasons.get(key);
    if (season === undefined) {
      season = holding(elements, 'yearlyPeriods', (periods) =>
        periods.some((period) => yearlyPeriodHolds(period, date)),
      );
      seasons.set(key, season);
    }
    return season;
  };

  const points = new Map<ElementSet, Point<LocalDate>>();
  for (let date = from; Temporal.PlainDate.compare(date, end) < 0; date = date.add({ days: 1 })) {
    const held = weekdays[date.dayOfWeek - 1]! & seasonOf(date);
    if (!points.has(held)) points.set(held, { value: date.toString(), held });
  }
  return [...points.values()];
}

/** The spans of a local date between two bounds of the time windows, in order. */
function timePoints(elements: readonly TariffElement[]): Point<TimeSpan>[] {
  const windows = elements.flatMap((e) => conditionsOf(e).timeWindows ?? []);
  const bounds = [
    ...new Set(['00:00', '24:00', ...windows.flatMap(({ start, end }) => [start, end])]),
  ].sort();
  // `HH:MM` times compare as text, `24:00` after every other.
  return bounds.slice(1).map((endTime, i) => {
    const startTime = bounds[i]!;
    return {
      value: { startTime, endTime },
      held: holding(elements, 'timeWindows', (own) =>
        own.some(({ start, end }) => start <= startTime && endTime <= end),
      ),
    };
  });
}

/** Combines every context with every point of one more input. */
const crossed = <T>(
  contexts: readonly Point<Context>[],
  points: readonly Point<T>[],
  withValue: (context: Context, value: T) => Context,
): Point<Context>[] =>
  distinct(
    contexts.flatMap((context) =>
      points.map(({ value, held }) => ({
        value: withValue(context.value, value),
        held: context.held & held,
      })),
    ),
  );

/** Adds one input to the contexts, or leaves them as they are when no element reads it. */
type AddInput = (
  contexts: readonly Point<Context>[],
  elements: readonly TariffElement[],
  calendars: readonly CalendarReference[],
) => readonly Point<Context>[];

/**
 * How each condition besides the date and time ones enters the combinations.
 * The type lists every condition of a plan: a new one does not compile until
 * it is given an input here.
 */
const INPUTS: Readonly<Record<keyof TariffConditions, AddInput | 'DATE' | 'TIME'>> = {
  yearlyPeriods: 'DATE',
  daysOfWeek: 'DATE',
  timeWindows: 'TIME',
  calendarValue: (contexts, elements, calendars) =>
    calendars.reduce<readonly Point<Context>[]>((combined, { calendarId, values }) => {
      const read = elements.some((e) => conditionsOf(e).calendarValue?.calendarId === calendarId);
      if (!read) return combined;
      const points = values.map((value) => ({
        value,
        held: holding(
          elements,
          'calendarValue',
          (condition) => condition.calendarId !== calendarId || condition.value === value,
        ),
      }));
      return crossed(combined, points, (context, value) => ({
        ...context,
        calendarValues: { ...context.calendarValues, [calendarId]: value },
      }));
    }, contexts),
  publicHoliday: (contexts, elements) =>
    elements.every((e) => conditionsOf(e).publicHoliday === undefined)
      ? contexts
      : crossed(
          contexts,
          PUBLIC_HOLIDAY_STATUSES.toReversed().map((value) => ({
            value,
            held: holding(elements, 'publicHoliday', (status) => status === value),
          })),
          (context, publicHoliday) => ({ ...context, publicHoliday }),
        ),
  contractTimeBand: (contexts, elements) =>
    elements.every((e) => conditionsOf(e).contractTimeBand === undefined)
      ? contexts
      : crossed(
          contexts,
          CONTRACT_TIME_BANDS.map((value) => ({
            value,
            held: holding(elements, 'contractTimeBand', (band) => band === value),
          })),
          (context, contractTimeBand) => ({ ...context, contractTimeBand }),
        ),
};

/**
 * Every set of `elements` that can hold at once in the version, span of the
 * day by span of the day, each with a first example. Empty when the version
 * covers no date.
 */
export function heldSpans(
  elements: readonly TariffElement[],
  version: TariffPlanVersion,
  calendars: readonly CalendarReference[],
): HeldSpan[] {
  let contexts: readonly Point<Context>[] = datePoints(elements, version).map(
    ({ value: date, held }) => ({ value: { date }, held }),
  );
  for (const input of Object.values(INPUTS)) {
    if (typeof input === 'function') contexts = input(contexts, elements, calendars);
  }
  return timePoints(elements).flatMap(({ value: time, held }) =>
    distinct(contexts.map((context) => ({ ...context, held: context.held & held }))).map(
      (point) => ({ held: point.held, moment: { ...point.value, ...time } }),
    ),
  );
}
