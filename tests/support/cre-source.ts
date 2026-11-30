// Test-only transform of the CRE regulated tariff CSV files into the Gladys
// energy-contracts v1 shape. It runs in memory: nothing derived from the CRE
// files is written to the repository.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Decimal } from 'decimal.js';
import { repositoryRoot } from './fixtures.ts';

/** The three CRE option files, as named on cre.fr. */
export const CRE_FILES = {
  base: 'Option_Base.csv',
  hphc: 'Option_HPHC.csv',
  tempo: 'Option_Tempo.csv',
} as const;

export type CreRow = Readonly<Record<string, string>>;

/** Parses a CRE CSV: ASCII, CRLF, `;`-separated, decimal comma, one header line. */
export function parseCreCsv(bytes: Buffer): CreRow[] {
  const text = bytes.toString('latin1');
  const [header = '', ...lines] = text.split('\r\n').filter((line) => line !== '');
  const columns = header.split(';');
  return lines.map((line) => {
    const cells = line.split(';');
    return Object.fromEntries(columns.map((column, i) => [column, cells[i] ?? '']));
  });
}

/** Rows of the 6 kVA subscription whose version starts in 2026, in file order. */
export function creRows2026At6kva(rows: readonly CreRow[]): CreRow[] {
  return rows.filter(
    (row) => row['P_SOUSCRITE'] === '6' && (row['DATE_DEBUT'] ?? '').endsWith('/2026'),
  );
}

/** The sha256 recorded for a CRE file in the research notes' source table. */
export function recordedCreSha256(file: string): string {
  const notes = readFileSync(
    join(repositoryRoot, 'docs', 'research', 'french-tariff-data.md'),
    'utf8',
  );
  const line = notes.split('\n').find((candidate) => candidate.includes(`| \`${file}\` |`));
  const sha256 = line?.match(/`([0-9a-f]{64})`/)?.[1];
  if (sha256 === undefined) {
    throw new Error(`docs/research/french-tariff-data.md records no sha256 for ${file}`);
  }
  return sha256;
}

interface GladysRow {
  readonly contract: string;
  readonly price_type: 'consumption' | 'subscription';
  readonly currency: 'euro';
  readonly start_date: string;
  readonly end_date: string | null;
  readonly price: number;
  readonly hour_slots: string | null;
  readonly day_type: string | null;
}

const isoDate = (creDate: string | undefined): string | null => {
  if (creDate === undefined || creDate === '') return null;
  const [day, month, year] = creDate.split('/');
  return `${year}-${month}-${day}`;
};

const euros = (value: string | undefined) => new Decimal((value ?? '').replace(',', '.'));
/** Gladys stores a consumption price as EUR/kWh x 10 000. */
const consumption = (value: string | undefined) => euros(value).times(10_000).toNumber();
/** Gladys stores the annual subscription as a monthly amount x 10 000, rounded half up. */
const monthlySubscription = (value: string | undefined) =>
  euros(value).dividedBy(12).times(10_000).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toNumber();

/** Half-hour slots as Gladys lists them for Tempo: off-peak 22:00-06:00, peak 06:00-22:00. */
const halfHours = (fromHour: number, toHour: number) =>
  Array.from({ length: (toHour - fromHour) * 2 }, (_, i) => {
    const minutes = fromHour * 60 + i * 30;
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${minutes % 60 === 0 ? '00' : '30'}`;
  });
const TEMPO_OFF_PEAK = [...halfHours(0, 6), ...halfHours(22, 24)].join(',');
const TEMPO_PEAK = halfHours(6, 22).join(',');
const TEMPO_COLOURS = { blue: 'Bleu', white: 'Blanc', red: 'Rouge' } as const;

function rowsOf(
  contract: string,
  cre: CreRow,
  consumptions: readonly { price: string | undefined; hourSlots?: string; dayType?: string }[],
): GladysRow[] {
  const common = {
    contract,
    currency: 'euro',
    start_date: isoDate(cre['DATE_DEBUT']) ?? '',
    end_date: isoDate(cre['DATE_FIN']),
  } as const;
  return [
    ...consumptions.map((entry): GladysRow => ({
      ...common,
      price_type: 'consumption',
      price: consumption(entry.price),
      hour_slots: entry.hourSlots ?? null,
      day_type: entry.dayType ?? null,
    })),
    {
      ...common,
      price_type: 'subscription',
      price: monthlySubscription(cre['PART_FIXE_TTC']),
      hour_slots: null,
      day_type: null,
    },
  ];
}

/**
 * Builds a Gladys v1 `contracts.json` holding `edf-base`, `edf-peak-off-peak`
 * and `edf-tempo` at 6 kVA from CRE rows, using the TTC columns. HP/HC rows
 * carry Gladys's `TO_REPLACE_*` placeholders, as in the released asset.
 */
export function creToGladysV1(cre: {
  readonly base: readonly CreRow[];
  readonly hphc: readonly CreRow[];
  readonly tempo: readonly CreRow[];
}): Record<string, Record<string, GladysRow[]>> {
  return {
    'edf-base': {
      '6': cre.base.flatMap((row) => rowsOf('base', row, [{ price: row['PART_VARIABLE_TTC'] }])),
    },
    'edf-peak-off-peak': {
      '6': cre.hphc.flatMap((row) =>
        rowsOf('peak-off-peak', row, [
          { price: row['PART_VARIABLE_HC_TTC'], hourSlots: 'TO_REPLACE_OFF_PEAK' },
          { price: row['PART_VARIABLE_HP_TTC'], hourSlots: 'TO_REPLACE_PEAK' },
        ]),
      ),
    },
    'edf-tempo': {
      '6': cre.tempo.flatMap((row) =>
        rowsOf(
          'edf-tempo',
          row,
          Object.entries(TEMPO_COLOURS).flatMap(([dayType, creColour]) => [
            {
              price: row[`PART_VARIABLE_HC${creColour}_TTC`],
              hourSlots: TEMPO_OFF_PEAK,
              dayType,
            },
            { price: row[`PART_VARIABLE_HP${creColour}_TTC`], hourSlots: TEMPO_PEAK, dayType },
          ]),
        ),
      ),
    },
  };
}
