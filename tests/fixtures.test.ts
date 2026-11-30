// Cross-checks the derived Gladys fixture against the verbatim CRE excerpts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import { Decimal } from 'decimal.js';
import { fixturePath, readFixture } from './support/fixtures.ts';

type CreRow = Record<string, string>;

function readCre(file: string): CreRow[] {
  const text = readFileSync(fixturePath('sources', 'cre', file), 'latin1');
  const [header = '', ...lines] = text.split('\r\n').filter((line) => line !== '');
  const columns = header.split(';');
  return lines.map((line) => {
    const cells = line.split(';');
    return Object.fromEntries(columns.map((column, i) => [column, cells[i] ?? '']));
  });
}

function isoDate(creDate: string | undefined): string | null {
  if (creDate === undefined || creDate === '') return null;
  const [day, month, year] = creDate.split('/');
  return `${year}-${month}-${day}`;
}

const euros = (value: string | undefined) => new Decimal((value ?? '').replace(',', '.'));
/** Gladys stores a consumption price as EUR/kWh x 10 000. */
const consumption = (value: string | undefined) => euros(value).times(10_000).toNumber();
/** Gladys stores the annual subscription as a monthly amount x 10 000, rounded half up. */
const monthlySubscription = (value: string | undefined) =>
  euros(value).dividedBy(12).times(10_000).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

interface GladysRow {
  contract: string;
  price_type: string;
  start_date: string;
  end_date: string | null;
  price: number;
  hour_slots: string | null;
  day_type: string | null;
}

const gladys = readFixture('sources', 'gladys', 'contracts-v1.edf-6kva.json') as Record<
  string,
  Record<string, GladysRow[]>
>;

function rowsOf(key: string, start: string): GladysRow[] {
  return (gladys[key]?.['6'] ?? []).filter((row) => row.start_date === start);
}

function priceOf(rows: GladysRow[], predicate: (row: GladysRow) => boolean): number | undefined {
  return rows.find(predicate)?.price;
}

const isSubscription = (row: GladysRow) => row.price_type === 'subscription';

describe('CRE excerpts', () => {
  test.each(['Option_Base', 'Option_HPHC', 'Option_Tempo'])(
    '%s keeps the CRE CSV layout (CRLF, semicolons, 6 kVA rows of 2026)',
    (option) => {
      const bytes = readFileSync(
        fixturePath('sources', 'cre', `${option}.6kva-2026.csv`),
        'latin1',
      );
      expect(bytes.split('\r\n')).toHaveLength(4);
      const rows = readCre(`${option}.6kva-2026.csv`);
      expect(rows.map((row) => [row['DATE_DEBUT'], row['DATE_FIN'], row['P_SOUSCRITE']])).toEqual([
        ['01/02/2026', '31/07/2026', '6'],
        ['01/08/2026', '', '6'],
      ]);
    },
  );
});

describe('derived Gladys fixture matches the CRE TTC values', () => {
  test.each(readCre('Option_Base.6kva-2026.csv'))('edf-base from $DATE_DEBUT', (cre) => {
    const rows = rowsOf('edf-base', isoDate(cre['DATE_DEBUT']) ?? '');
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.end_date === isoDate(cre['DATE_FIN']))).toBe(true);
    expect(priceOf(rows, (row) => row.price_type === 'consumption')).toBe(
      consumption(cre['PART_VARIABLE_TTC']),
    );
    expect(priceOf(rows, isSubscription)).toBe(monthlySubscription(cre['PART_FIXE_TTC']));
  });

  test.each(readCre('Option_HPHC.6kva-2026.csv'))('edf-peak-off-peak from $DATE_DEBUT', (cre) => {
    const rows = rowsOf('edf-peak-off-peak', isoDate(cre['DATE_DEBUT']) ?? '');
    expect(rows).toHaveLength(3);
    expect(priceOf(rows, (row) => row.hour_slots === 'TO_REPLACE_OFF_PEAK')).toBe(
      consumption(cre['PART_VARIABLE_HC_TTC']),
    );
    expect(priceOf(rows, (row) => row.hour_slots === 'TO_REPLACE_PEAK')).toBe(
      consumption(cre['PART_VARIABLE_HP_TTC']),
    );
    expect(priceOf(rows, isSubscription)).toBe(monthlySubscription(cre['PART_FIXE_TTC']));
  });

  test.each(readCre('Option_Tempo.6kva-2026.csv'))('edf-tempo from $DATE_DEBUT', (cre) => {
    const rows = rowsOf('edf-tempo', isoDate(cre['DATE_DEBUT']) ?? '');
    expect(rows).toHaveLength(7);
    const colours = { blue: 'Bleu', white: 'Blanc', red: 'Rouge' } as const;
    for (const [dayType, creColour] of Object.entries(colours)) {
      const offPeak = (row: GladysRow) =>
        row.day_type === dayType && row.hour_slots?.startsWith('00:00') === true;
      const peak = (row: GladysRow) =>
        row.day_type === dayType && row.hour_slots?.startsWith('06:00') === true;
      expect(priceOf(rows, offPeak)).toBe(consumption(cre[`PART_VARIABLE_HC${creColour}_TTC`]));
      expect(priceOf(rows, peak)).toBe(consumption(cre[`PART_VARIABLE_HP${creColour}_TTC`]));
    }
    expect(priceOf(rows, isSubscription)).toBe(monthlySubscription(cre['PART_FIXE_TTC']));
  });
});
