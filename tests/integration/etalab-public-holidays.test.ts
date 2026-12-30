// Compares the French public holidays published by Etalab with dates computed
// here from the law. Skipped unless ETALAB_HOLIDAYS_DIR names data/csv of a
// clone of https://github.com/etalab/jours-feries-france-data; run it with
// `bun run test:etalab-holidays`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { readEtalabPublicHolidays, validatePivotSemantics } from '../../src/index.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const directory = process.env.ETALAB_HOLIDAYS_DIR;

/** Easter Sunday of the Gregorian calendar (Meeus, Jones and Butcher). */
function easter(year: number): Temporal.PlainDate {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const g = Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return Temporal.PlainDate.from({ year, month: Math.floor(n / 31), day: (n % 31) + 1 });
}

/** Code du travail, art. L3133-1: the days after Easter are its Monday, Ascension and Whit Monday. */
const NATIONAL = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'];
const AFTER_EASTER = [1, 39, 50];

describe.skipIf(!directory)('Etalab public holidays', () => {
  test.each([
    ['metropole', 'FR', [], []],
    ['saint-pierre-et-miquelon', 'FR-PM', [], []],
    // Art. L3134-13.
    ['alsace-moselle', 'FR-ALSACE-MOSELLE', ['12-26'], [-2], true],
    ['alsace-moselle', 'FR-ALSACE-MOSELLE-WITHOUT-GOOD-FRIDAY', ['12-26'], [], false],
    // Art. L3422-2.
    ['guadeloupe', 'FR-971', ['05-27'], []],
    ['martinique', 'FR-972', ['05-22'], []],
    ['guyane', 'FR-973', ['06-10'], []],
    ['la-reunion', 'FR-974', ['12-20'], []],
    ['mayotte', 'FR-976', ['04-27'], []],
    ['saint-barthelemy', 'FR-BL', ['10-09'], []],
  ] as const)('%s lists the holidays of %s', (file, id, fixed, afterEaster, goodFriday?) => {
    const csv = readFileSync(join(directory!, `jours_feries_${file}.csv`), 'utf8');
    const { data } = readEtalabPublicHolidays(csv, goodFriday === undefined ? {} : { goodFriday });
    schemaValid('public-holiday-calendar', data);
    expect(validatePivotSemantics({ publicHolidayCalendar: data! }, consumer)).toEqual([]);
    expect(data!.id).toBe(id);

    const expected = new Set<string>();
    const last = Temporal.PlainDate.from(data!.coverage.to).year;
    for (let year = Temporal.PlainDate.from(data!.coverage.from).year; year < last; year++) {
      for (const monthDay of [...NATIONAL, ...fixed]) expected.add(`${year}-${monthDay}`);
      for (const days of [...AFTER_EASTER, ...afterEaster]) {
        expected.add(easter(year).add({ days }).toString());
      }
    }
    expect(data!.holidays.map(({ date }) => date)).toEqual([...expected].sort());
  });
});
