import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import {
  SPEC_VERSION,
  confirmedCalendarObservations,
  readSelectraEjpHistory,
  resolvePlan,
  type SelectraEjpHistoryOptions,
  type TariffPlan,
} from '../../../src/index.ts';
import { schemaValid } from '../../validation/pivot-semantic-fixtures.ts';

// Synthetic CC0 rows in the columns of the real file: no day here is a real peak day.

const HEADER = 'date,saison,jour_semaine,est_jour_ejp,jours_ejp_ecoules_saison';
const ROWS = [
  '2025-12-30,2025-2026,mardi,0,0',
  '2025-12-31,2025-2026,mercredi,1,1',
  '2026-01-01,2025-2026,jeudi,0,1',
  '2026-01-02,2025-2026,vendredi,1,2',
  '2026-01-03,2025-2026,samedi,0,2',
];
const csv = (rows: readonly string[] = ROWS) => [HEADER, ...rows, ''].join('\r\n');

const OPTIONS: SelectraEjpHistoryOptions = {
  range: { fromTariffDay: '2025-12-30', toTariffDay: '2026-01-05' },
  retrievedAt: '2026-01-03T19:00:00+01:00',
  normalDaysBefore: '2026-01-03',
  sourceRevision: 'synthetic',
};

function read(text = csv(), override: Partial<SelectraEjpHistoryOptions> = {}) {
  const result = readSelectraEjpHistory(text, { ...OPTIONS, ...override });
  if (!result.ok) throw new Error(result.message);
  return result.snapshot;
}
const values = (snapshot: ReturnType<typeof read>) => snapshot.days.map((d) => d.value ?? d.status);

describe('readSelectraEjpHistory', () => {
  test('gives one observation per day, from a mirror and without a publication time', () => {
    const snapshot = read();
    expect(values(snapshot)).toEqual([
      'NORMAL',
      'PEAK',
      'NORMAL',
      'PEAK',
      'UNKNOWN', // a 0 on the day of the download: perhaps not announced yet
      'UNKNOWN', // not listed
    ]);
    expect(snapshot).toMatchObject({
      calendar: 'FR_EJP',
      timeZone: 'Europe/Paris',
      source: { authority: 'MIRROR', licence: 'etalab-2.0' },
    });
    expect(snapshot.days[1]).toMatchObject({ status: 'CONFIRMED', sourceRevision: 'synthetic' });
    expect(snapshot.days.some((d) => d.publishedAt !== undefined)).toBe(false);
  });

  test('trusts an announced peak day at once, a 0 only before normalDaysBefore', () => {
    expect(values(read(csv(), { normalDaysBefore: '2026-01-01' }))).toEqual([
      'NORMAL',
      'PEAK',
      'UNKNOWN',
      'PEAK',
      'UNKNOWN',
      'UNKNOWN',
    ]);
  });

  test('leaves a lost row and a summer day unknown', () => {
    expect(values(read(csv(ROWS.filter((row) => !row.startsWith('2026-01-01')))))[2]).toBe(
      'UNKNOWN',
    );
    const range = { fromTariffDay: '2025-07-01', toTariffDay: '2025-07-02' };
    expect(values(read(csv(), { range }))).toEqual(['UNKNOWN']);
  });

  test('restarts the count with each season', () => {
    const rows = ['2025-03-31,2024-2025,lundi,1,1', '2025-11-01,2025-2026,samedi,1,1'];
    const range = { fromTariffDay: '2025-03-31', toTariffDay: '2025-04-01' };
    expect(values(read(csv(rows), { range }))).toEqual(['PEAK']);
  });

  test.each<[string, readonly string[]]>([
    ['a lost peak day', ROWS.filter((row) => !row.startsWith('2025-12-31'))],
    ['a day listed twice', [ROWS[0]!, ROWS[0]!]],
    ['days out of order', [ROWS[2]!, ROWS[0]!]],
    ['an impossible date', ['2025-02-29,2024-2025,samedi,0,0']],
    ['a day outside the season', ['2025-04-01,2024-2025,mardi,0,0']],
    ['the season of another year', ['2026-01-01,2026-2027,jeudi,0,0']],
    ['the wrong weekday', ['2026-01-01,2025-2026,lundi,0,0']],
    ['an empty flag', ['2026-01-01,2025-2026,jeudi,,0']],
    ['a day that could not be announced yet', ['2026-01-05,2025-2026,lundi,0,0']],
    ['a day of the four zones, before November 2016', ['2016-03-31,2015-2016,jeudi,1,1']],
    ['a missing column', ['2026-01-01,2025-2026,jeudi,0']],
    ['no row', []],
  ])('refuses the whole file for %s', (_, rows) => {
    expect(readSelectraEjpHistory(csv(rows), OPTIONS).ok).toBe(false);
  });

  test('accepts 22 peak days in a season and refuses a 23rd', () => {
    const weekdays = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
    const peaks = (count: number) =>
      Array.from({ length: count }, (_, i) => {
        const date = Temporal.PlainDate.from('2025-11-01').add({ days: i });
        return `${date},2025-2026,${weekdays[date.dayOfWeek - 1]},1,${i + 1}`;
      });
    expect(readSelectraEjpHistory(csv(peaks(22)), OPTIONS).ok).toBe(true);
    expect(readSelectraEjpHistory(csv(peaks(23)), OPTIONS)).toMatchObject({
      ok: false,
      message: expect.stringContaining('more than 22 peak days'),
    });
  });

  test('refuses the short file, which does not say that the other days are normal', () => {
    const short = 'date,saison,jour_semaine,mois,rang_dans_saison,jours_restants_saison\r\n';
    expect(readSelectraEjpHistory(short, OPTIONS).ok).toBe(false);
  });

  test.each<[string, Partial<SelectraEjpHistoryOptions>]>([
    ['a retrievedAt without an offset', { retrievedAt: '2026-01-03T19:00:00' }],
    ['a normalDaysBefore that is not a date', { normalDaysBefore: '2026-02-30' }],
    ['the day in progress as settled', { normalDaysBefore: '2026-01-04' }],
    // Before 07:00 the day of 2 January is still in progress.
    ['a day that has not ended', { retrievedAt: '2026-01-03T06:59:00+01:00' }],
    ['a reversed range', { range: { fromTariffDay: '2026-01-02', toTariffDay: '2026-01-01' } }],
  ])('refuses %s', (_, override) => {
    expect(readSelectraEjpHistory(csv(), { ...OPTIONS, ...override }).ok).toBe(false);
  });
});

describe('an EJP plan priced from a downloaded history', () => {
  const plan = JSON.parse(
    readFileSync('conformance/qualifications/edf-ejp/documents/tariff-plan-ejp.json', 'utf8'),
  ) as TariffPlan;

  function prices(snapshot: ReturnType<typeof read>, acceptMirror: boolean) {
    const confirmed = confirmedCalendarObservations(snapshot, {
      acceptMirror,
      freshness: { mode: 'historical-replay' },
    });
    const document = schemaValid('calendar-observation-snapshot', {
      specVersion: SPEC_VERSION,
      ...confirmed.snapshot,
    });
    const { data } = resolvePlan({
      plan,
      observations: [document],
      period: { fromTariffDay: '2025-12-31', toTariffDay: '2026-01-02' },
    });
    return {
      peaks: data!.intervals
        .filter((i) => i.calendarValue?.value === 'PEAK')
        .map((i) => [i.start, i.end]),
      gaps: data!.gaps.map((g) => [g.start, g.end]),
    };
  }

  test('prices the peak hours from 07:00 to 01:00 once the mirror is accepted', () => {
    const { peaks, gaps } = prices(read(), true);
    expect(peaks[0]![0]).toBe('2025-12-31T07:00:00+01:00[Europe/Paris]');
    expect(peaks.at(-1)![1]).toBe('2026-01-01T01:00:00+01:00[Europe/Paris]');
    expect(gaps).toEqual([]);
  });

  test('leaves the possible peak hours without a price while the mirror is not accepted', () => {
    const { peaks, gaps } = prices(read(), false);
    expect(peaks).toEqual([]);
    expect(gaps.length).toBeGreaterThan(0);
  });
});
