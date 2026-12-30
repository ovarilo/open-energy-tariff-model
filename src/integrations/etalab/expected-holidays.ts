/**
 * The dates each file must list for one year, computed from the law and the
 * date of Easter. A file is complete only when it holds exactly these: a row
 * that is lost in the middle of a year leaves no other trace.
 */

/** Code du travail, art. L3133-1. */
const NATIONAL = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'];
/** The same article: Easter Monday, Ascension Day and Whit Monday, in days after Easter. */
const NATIONAL_AFTER_EASTER = [1, 39, 50];

/** The holidays a zone has besides the national ones. */
export interface LocalHolidays {
  /** `MM-DD` dates. */
  readonly fixed?: readonly string[];
  /** Days after Easter Sunday. */
  readonly afterEaster?: readonly number[];
}

/**
 * Years {@link easter} holds for. This bounds the computation only: the lists
 * above are those of the law in force, which was not the same all along.
 */
export const FIRST_YEAR = 1900;
export const LAST_YEAR = 2099;

export function expectedHolidays(
  year: number,
  { fixed = [], afterEaster = [] }: LocalHolidays,
): ReadonlySet<string> {
  const sunday = easter(year);
  return new Set([
    ...[...NATIONAL, ...fixed].map((monthDay) => `${year}-${monthDay}`),
    ...[...NATIONAL_AFTER_EASTER, ...afterEaster].map((days) => sunday.add({ days }).toString()),
  ]);
}

/** Good Friday, which Alsace-Moselle has in some communes only. */
export function goodFridayOf(year: number): string {
  return easter(year).subtract({ days: 2 }).toString();
}

/** Easter Sunday from 1900 to 2099 (Gauss, with its two exceptions). */
function easter(year: number): Temporal.PlainDate {
  const a = year % 19;
  const d = (19 * a + 24) % 30;
  const e = (2 * (year % 4) + 4 * (year % 7) + 6 * d + 5) % 7;
  const isLate = e === 6 && (d === 29 || (d === 28 && a > 10));
  return Temporal.PlainDate.from({ year, month: 3, day: 22 }).add({
    days: d + e - (isLate ? 7 : 0),
  });
}
