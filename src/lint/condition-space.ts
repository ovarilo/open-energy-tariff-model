import type { LocalDate, LocalTime, MonthDay } from '../domain/pivot-common.ts';
import {
  PUBLIC_HOLIDAY_STATUSES,
  type PublicHolidayStatus,
} from '../domain/public-holiday-calendar.ts';
import {
  type ContractAge,
  CONTRACT_TIME_BANDS,
  DAYS_OF_WEEK,
  type CalendarReference,
  type ContractTimeBand,
  type TariffConditions,
  type TariffElement,
  type TariffPlan,
} from '../domain/tariff-plan.ts';
import { ageRange } from '../domain/standing-conditions.ts';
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
  /** Value assumed for each calendar, by `calendarId`. */
  readonly calendarValues?: Readonly<Record<string, LintCalendarValue>>;
  readonly publicHoliday?: PublicHolidayStatus;
  readonly contractTimeBand?: ContractTimeBand;
  /** Value assumed for each option that the customer chooses, by option id. */
  readonly contractOptions?: Readonly<Record<string, string>>;
  /** Whether the moment lies inside the windows of each named band, by id. */
  readonly namedTimeBands?: Readonly<Record<string, boolean>>;
  /** How long the contract has run, from `from` and before `to`, an absent one being open. */
  readonly contractAge?: ContractAge;
}

/** An assumed calendar value and the day whose observation would carry it. */
export interface LintCalendarValue {
  /**
   * Tariff day of the span: the day before `date` when the span lies before
   * the calendar's `dayStartsAt` (§8.3). A span never crosses that time.
   */
  readonly tariffDay: LocalDate;
  readonly value: string;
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
interface Context extends Pick<
  LintMoment,
  | 'date'
  | 'publicHoliday'
  | 'contractOptions'
  | 'contractTimeBand'
  | 'namedTimeBands'
  | 'contractAge'
> {
  readonly calendarValues?: Readonly<Record<string, string>>;
}

interface TimeSpan {
  readonly startTime: LocalTime;
  readonly endTime: LocalTime;
}

/** The local dates of a version: from `first` to `last`, both included, or without end. */
export interface LintDates {
  readonly first: Temporal.PlainDate;
  readonly last?: Temporal.PlainDate;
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

const monthDay = (date: Temporal.PlainDate): MonthDay => date.toString().slice(-5);

/** The 366 days a yearly period may hold. */
const daysOfLeapYear = (): Temporal.PlainDate[] => {
  const first = Temporal.PlainDate.from('2000-01-01');
  return Array.from({ length: first.daysInYear }, (_, days) => first.add({ days }));
};

/**
 * The dates of the version that its conditions tell apart. Only dates it
 * covers count: a season outside a version that lasts a month never holds.
 *
 * The walk stops as soon as every set that some season and some day of the
 * week can give has been met, since no later date gives another one. It ends
 * for an open version too: the Gregorian calendar repeats every 400 years, a
 * whole number of weeks, and in that time every day of the year, 29 February
 * included, falls on every day of the week. In practice that takes at most
 * some decades, for 29 February.
 */
function datePoints(
  elements: readonly TariffElement[],
  { first, last }: LintDates,
): Point<LocalDate>[] {
  const weekdays = DAYS_OF_WEEK.map((day) =>
    holding(elements, 'daysOfWeek', (days) => days.includes(day)),
  );
  // A season depends on the month and day alone, so each day of the year is worked out once.
  const seasonal = elements.some((e) => conditionsOf(e).yearlyPeriods !== undefined);
  const seasons = new Map(
    (seasonal ? daysOfLeapYear() : []).map((day) => [
      monthDay(day),
      holding(elements, 'yearlyPeriods', (periods) =>
        periods.some((period) => yearlyPeriodHolds(period, day)),
      ),
    ]),
  );
  const everyDay = holding(elements, 'yearlyPeriods', () => true);
  const possible = new Set(
    [...new Set(seasonal ? seasons.values() : [everyDay])].flatMap((season) =>
      weekdays.map((weekday) => season & weekday),
    ),
  );

  const points = new Map<ElementSet, Point<LocalDate>>();
  for (
    let date = first;
    points.size < possible.size &&
    (last === undefined || Temporal.PlainDate.compare(date, last) <= 0);
    date = date.add({ days: 1 })
  ) {
    const held =
      weekdays[date.dayOfWeek - 1]! & (seasonal ? seasons.get(monthDay(date))! : everyDay);
    if (!points.has(held)) points.set(held, { value: date.toString(), held });
  }
  return [...points.values()];
}

/**
 * The spans of a local date between two bounds of the time windows, or the
 * time a calendar's day starts, in order.
 */
function timePoints(
  elements: readonly TariffElement[],
  calendars: readonly CalendarReference[],
): Point<TimeSpan>[] {
  const windows = elements.flatMap((e) => conditionsOf(e).timeWindows ?? []);
  const bounds = [
    ...new Set([
      '00:00',
      '24:00',
      ...windows.flatMap(({ start, end }) => [start, end]),
      ...calendars.map(({ dayStartsAt }) => dayStartsAt),
    ]),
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
  declared: LintDeclarations,
) => readonly Point<Context>[];

/** The inputs of a plan whose values it declares. */
export type LintDeclarations = Pick<TariffPlan, 'calendarReferences' | 'contractOptions'>;

/**
 * How each condition besides the date and time ones enters the combinations.
 * The type lists every condition of a plan: a new one does not compile until
 * it is given an input here.
 */
const INPUTS: Readonly<Record<keyof TariffConditions, AddInput | 'DATE' | 'TIME'>> = {
  yearlyPeriods: 'DATE',
  daysOfWeek: 'DATE',
  timeWindows: 'TIME',
  calendarValue: (contexts, elements, { calendarReferences }) =>
    calendarReferences.reduce<readonly Point<Context>[]>((combined, { calendarId, values }) => {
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
  contractOption: (contexts, elements, { contractOptions = [] }) =>
    contractOptions
      .filter(({ id }) => elements.some((e) => conditionsOf(e).contractOption?.optionId === id))
      .reduce<readonly Point<Context>[]>((combined, { id, values }) => {
        const points = values.map((value) => ({
          value,
          held: holding(
            elements,
            'contractOption',
            (condition) => condition.optionId !== id || condition.value === value,
          ),
        }));
        return crossed(combined, points, (context, value) => ({
          ...context,
          contractOptions: { ...context.contractOptions, [id]: value },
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
  namedTimeBand: (contexts, elements) =>
    [...new Set(elements.flatMap((e) => conditionsOf(e).namedTimeBand ?? []))].reduce<
      readonly Point<Context>[]
    >(
      (combined, id) =>
        crossed(
          combined,
          [true, false].map((value) => ({
            value,
            held: holding(elements, 'namedTimeBand', (band) => band !== id || value),
          })),
          (context, inside) => ({
            ...context,
            namedTimeBands: { ...context.namedTimeBands, [id]: inside },
          }),
        ),
      contexts,
    ),
  contractAge: (contexts, elements) => {
    const ages = elements.flatMap((e) => conditionsOf(e).contractAge ?? []);
    if (ages.length === 0) return contexts;
    const bounds = new Map(
      ages
        .flatMap(({ from, to }) => [from, to])
        .flatMap((age) =>
          age === undefined ? [] : [[ageRange({ from: age }).from, age] as const],
        ),
    );
    const ordered = [...bounds].sort(([a], [b]) => a - b);
    const points = [[0, undefined] as const, ...ordered].map(([months, from], i) => {
      const to = ordered[i]?.[1];
      return {
        value: { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) },
        held: holding(elements, 'contractAge', (age) => {
          const range = ageRange(age);
          return range.from <= months && months < range.to;
        }),
      };
    });
    return crossed(contexts, points, (context, contractAge) => ({ ...context, contractAge }));
  },
};

/**
 * Every set of `elements` that can hold at once in the version, span of the
 * day by span of the day, each with a first example. Empty when the version
 * covers no date.
 */
export function heldSpans(
  elements: readonly TariffElement[],
  dates: LintDates,
  declared: LintDeclarations,
): HeldSpan[] {
  const read = declared.calendarReferences.filter(({ calendarId }) =>
    elements.some((e) => conditionsOf(e).calendarValue?.calendarId === calendarId),
  );
  let contexts: readonly Point<Context>[] = datePoints(elements, dates).map(
    ({ value: date, held }) => ({ value: { date }, held }),
  );
  for (const input of Object.values(INPUTS)) {
    if (typeof input === 'function') {
      contexts = input(contexts, elements, { ...declared, calendarReferences: read });
    }
  }
  return timePoints(elements, read).flatMap(({ value: time, held }) =>
    distinct(contexts.map((context) => ({ ...context, held: context.held & held }))).map(
      (point) => ({ held: point.held, moment: momentOf(point.value, time, read) }),
    ),
  );
}

/** The moment of a context at some hours, each calendar value with its tariff day. */
function momentOf(
  { calendarValues, ...context }: Context,
  time: TimeSpan,
  calendars: readonly CalendarReference[],
): LintMoment {
  if (calendarValues === undefined) return { ...context, ...time };
  const date = Temporal.PlainDate.from(context.date);
  const dated = calendars.map(({ calendarId, dayStartsAt }) => {
    const tariffDay = time.startTime < dayStartsAt ? date.subtract({ days: 1 }) : date;
    return [
      calendarId,
      { tariffDay: tariffDay.toString(), value: calendarValues[calendarId]! },
    ] as const;
  });
  return { ...context, ...time, calendarValues: Object.fromEntries(dated) };
}
