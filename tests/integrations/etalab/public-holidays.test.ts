import { describe, expect, test } from 'vite-plus/test';
import {
  type EtalabPublicHolidaysOptions,
  readEtalabPublicHolidays,
  validatePivotSemantics,
} from '../../../src/index.ts';
import { consumer, schemaValid } from '../../validation/pivot-semantic-fixtures.ts';

const HEADER = 'date,annee,zone,nom_jour_ferie';
const YEAR = [
  ['2026-01-01', '1er janvier'],
  ['2026-04-06', 'Lundi de Pâques'],
  ['2026-12-25', 'Jour de Noël'],
] as const;
const ALSACE_MOSELLE = [
  YEAR[0],
  ['2026-04-03', 'Vendredi saint'],
  YEAR[1],
  YEAR[2],
  ['2026-12-26', '2ème jour de Noël'],
] as const;

const csv = (zone: string, rows: readonly (readonly [string, string])[] = YEAR) =>
  [HEADER, ...rows.map(([d, name]) => `${d},${d.slice(0, 4)},${zone},${name}`), ''].join('\n');

const code = (text: string, options?: EtalabPublicHolidaysOptions) => {
  const result = readEtalabPublicHolidays(text, options);
  expect(result.status).toBe('UNSUPPORTED');
  expect(result.data).toBeUndefined();
  return [...(result.classifiedWarnings ?? []), ...result.unmappedFeatures].map((f) => f.code);
};

describe('readEtalabPublicHolidays', () => {
  test('reads a zone as a calendar of whole years', () => {
    const result = readEtalabPublicHolidays(csv('Métropole'), {
      uri: 'https://example.org/jours_feries_metropole.csv',
      retrievedAt: '2026-12-30T00:00:00Z',
      sourceRevision: 'r1',
    });
    expect(result.status).toBe('LOSSLESS');
    schemaValid('public-holiday-calendar', result.data);
    expect(validatePivotSemantics({ publicHolidayCalendar: result.data! }, consumer)).toEqual([]);
    expect(result.data).toMatchObject({
      id: 'FR',
      coverage: { from: '2026-01-01', to: '2027-01-01' },
      sourceRevision: 'r1',
      provenance: {
        uri: 'https://example.org/jours_feries_metropole.csv',
        retrievedAt: '2026-12-30T00:00:00Z',
        licence: 'etalab-2.0',
      },
    });
    expect(result.data!.holidays).toEqual(YEAR.map(([date, name]) => ({ date, name })));
  });

  test.each([
    [true, 'FR-ALSACE-MOSELLE', true],
    [false, 'FR-ALSACE-MOSELLE-WITHOUT-GOOD-FRIDAY', false],
  ])('keeps Good Friday in Alsace-Moselle as the caller states it: %s', (goodFriday, id, kept) => {
    const { data, classifiedWarnings } = readEtalabPublicHolidays(
      csv('Alsace-Moselle', ALSACE_MOSELLE),
      { goodFriday },
    );
    const dates = data!.holidays.map(({ date }) => date);
    expect(data!.id).toBe(id);
    expect(dates.includes('2026-04-03')).toBe(kept);
    expect(dates).toContain('2026-12-26');
    expect(classifiedWarnings).toMatchObject([
      { code: 'GOOD_FRIDAY_FROM_CALLER', category: 'ASSUMPTION' },
    ]);
  });

  test('keeps one entry with both names when two holidays share a date', () => {
    const rows = [
      YEAR[0],
      ['2026-05-01', '1er mai'],
      ['2026-05-01', 'Ascension'],
      YEAR[2],
    ] as const;
    expect(readEtalabPublicHolidays(csv('Métropole', rows)).data!.holidays[1]).toEqual({
      date: '2026-05-01',
      name: '1er mai, Ascension',
    });
  });

  test('refuses to choose for Good Friday, and the option elsewhere', () => {
    expect(code(csv('Alsace-Moselle', ALSACE_MOSELLE))).toEqual(['GOOD_FRIDAY_NOT_STATED']);
    expect(code(csv('Métropole'), { goodFriday: true })).toEqual(['GOOD_FRIDAY_NOT_STATED']);
  });

  test.each(['Nouvelle-Calédonie', 'Polynésie Française', 'Saint-Martin', 'Wallis-et-Futuna'])(
    'refuses the list of %s',
    (zone) => expect(code(csv(zone))).toEqual(['UNSUPPORTED_ZONE']),
  );

  test.each([
    ['cut at its end', YEAR.slice(0, 2)],
    ['cut at its start', YEAR.slice(1)],
    ['without a year', [...YEAR, ['2028-01-01', '1er janvier'], ['2028-12-25', 'Jour de Noël']]],
  ] as [string, [string, string][]][])('refuses a file %s', (_, rows) => {
    expect(code(csv('Métropole', rows))).toEqual(['INCOMPLETE_YEAR']);
  });

  test.each([
    ['another header', csv('Métropole').replace('annee', 'year')],
    ['no row', `${HEADER}\n`],
    ['a missing value', csv('Métropole', [['2026-01-01', '']])],
    ['a fifth value', csv('Métropole', [['2026-01-01', 'a,b']])],
    ['an impossible date', csv('Métropole', [['2026-02-30', 'a']])],
    ['another year than its date', csv('Métropole').replace(',2026,', ',2025,')],
    ['two zones', csv('Métropole').replace(/Métropole(?=,Jour)/, 'Guyane')],
    ['dates out of order', csv('Métropole', [YEAR[1], YEAR[0]])],
  ])('refuses a file with %s', (_, text) => expect(code(text)).toEqual(['MALFORMED_FILE']));

  test('refuses an invalid retrieval instant', () => {
    expect(code(csv('Métropole'), { retrievedAt: 'yesterday' })).toHaveLength(1);
  });
});
