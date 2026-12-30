import type { ConversionFinding, FindingCategory } from '../../domain/conversion-report.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import type { LocalDate } from '../../domain/pivot-common.ts';

/**
 * Reads the household file of the Boncourant offer survey
 * (`offres-particuliers.csv`): one row per reading date and offer. Every value
 * stays the text of the file, so a price keeps the digits it is written with.
 */

/** Columns of the file, in the order the publisher's table schema gives them. */
export const COLUMNS = [
  'date_releve',
  'reseau',
  'puissance_kva',
  'option',
  'fournisseur',
  'offre',
  'type_prix',
  'offre_verte',
  'part_verte_pct',
  'abonnement_mensuel_ttc_eur',
  'prix_kwh_base_ttc_eur',
  'prix_kwh_hp_ttc_eur',
  'prix_kwh_hc_ttc_eur',
  'trv_grille_date_effet',
  'trv_abonnement_mensuel_ttc_eur',
  'trv_prix_kwh_base_ttc_eur',
  'trv_prix_kwh_hp_ttc_eur',
  'trv_prix_kwh_hc_ttc_eur',
  'ecart_abonnement_vs_trv_pct',
  'ecart_kwh_base_vs_trv_pct',
  'ecart_kwh_hp_vs_trv_pct',
  'ecart_kwh_hc_vs_trv_pct',
] as const;
export type Column = (typeof COLUMNS)[number];

/** The columns that together name one offer; the file has no offer identifier. */
export interface BoncourantOfferSelection {
  /** `reseau`: the distribution network, for example `enedis`. */
  readonly network: string;
  /** `puissance_kva`: the subscribed power, as the file writes it. */
  readonly subscribedPowerKva: string;
  /** `option`: `base` (one price) or `hp_hc` (peak and off-peak prices). */
  readonly option: string;
  /** `fournisseur`: the supplier. */
  readonly supplier: string;
  /** `offre`: the offer name. */
  readonly offer: string;
}

export interface SurveyRow {
  /** Position among the data rows, from 0: the first segment of a finding's path. */
  readonly index: number;
  readonly date: LocalDate;
  readonly value: (column: Column) => string;
}

export interface SurveyedOffer {
  readonly selection: BoncourantOfferSelection;
  readonly rows: readonly SurveyRow[];
}

export interface Survey {
  /** Offers by {@link selectionKey}, in the order the file first names them. */
  readonly offers: ReadonlyMap<string, SurveyedOffer>;
  /** Reading dates of each network, in ascending order. */
  readonly readings: ReadonlyMap<string, readonly LocalDate[]>;
}

/** Input the importer refuses, with its finding; never thrown to the caller. */
export class Refusal extends Error {
  constructor(readonly finding: ConversionFinding) {
    super(finding.detail);
  }
}

export function refuse(
  code: string,
  category: FindingCategory,
  detail: string,
  path?: string,
): never {
  throw new Refusal({ code, category, ...(path === undefined ? {} : { path }), detail });
}

/** Path of a cell, the file read as an array of row objects. */
export const cellPath = (row: SurveyRow, column: Column): string =>
  jsonPointer(String(row.index), column);

export const selectionKey = (s: BoncourantOfferSelection): string =>
  JSON.stringify([s.network, s.subscribedPowerKva, s.option, s.supplier, s.offer]);

export function readSurvey(csv: unknown): Survey {
  if (typeof csv !== 'string' || !csv.isWellFormed()) {
    refuse('NOT_A_BONCOURANT_FILE', 'UNSUPPORTED_FEATURE', 'The input is not the text of a file.');
  }
  const [header, ...records] = parseCsv(csv.replace(/^\uFEFF/, ''));
  const positions = columnPositions(header ?? []);

  const offers = new Map<string, { selection: BoncourantOfferSelection; rows: SurveyRow[] }>();
  const readings = new Map<string, Set<LocalDate>>();
  records.forEach((cells, index) => {
    if (cells.length !== COLUMNS.length) {
      refuse(
        'MALFORMED_ROW',
        'UNSUPPORTED_FEATURE',
        `Row ${index} has ${cells.length} cells instead of ${COLUMNS.length}.`,
        jsonPointer(String(index)),
      );
    }
    const value = (column: Column) => cells[positions.get(column)!]!;
    const row: SurveyRow = { index, date: readingDate(value('date_releve'), index), value };
    const selection: BoncourantOfferSelection = {
      network: value('reseau'),
      subscribedPowerKva: value('puissance_kva'),
      option: value('option'),
      supplier: value('fournisseur'),
      offer: value('offre'),
    };
    const key = selectionKey(selection);
    const known = offers.get(key);
    if (known === undefined) offers.set(key, { selection, rows: [row] });
    else known.rows.push(row);
    const dates = readings.get(selection.network) ?? new Set();
    readings.set(selection.network, dates.add(row.date));
  });
  return {
    offers,
    readings: new Map([...readings].map(([network, dates]) => [network, [...dates].sort()])),
  };
}

/**
 * The position of each column. The set of columns must be the known one: the
 * professional file, and a column added later, may change what a price means.
 */
function columnPositions(header: readonly string[]): ReadonlyMap<string, number> {
  const names = new Set(header);
  if (header.length !== COLUMNS.length || !COLUMNS.every((column) => names.has(column))) {
    refuse(
      'NOT_A_BONCOURANT_HOUSEHOLD_FILE',
      'UNSUPPORTED_FEATURE',
      `The header does not hold exactly the columns ${COLUMNS.join(', ')}.`,
    );
  }
  return new Map(header.map((name, position) => [name, position]));
}

function readingDate(value: string, index: number): LocalDate {
  try {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
    }
  } catch {
    // Not a calendar date: refused below.
  }
  refuse(
    'MALFORMED_FIELD',
    'UNMAPPED_FIELD',
    `date_releve ${JSON.stringify(value)} is not a YYYY-MM-DD date.`,
    jsonPointer(String(index), 'date_releve'),
  );
}

/** Records of an RFC 4180 text: quoted cells may hold commas, quotes and line breaks. */
function parseCsv(text: string): string[][] {
  const records: string[][] = [];
  let cells: string[] = [];
  // A cell and the separator that ends it; the unquoted form refuses a stray quote.
  const cell = /(?:"([^"]*(?:""[^"]*)*)"|([^",\r\n]*))(,|\r?\n|$)/y;
  while (cell.lastIndex < text.length || cells.length > 0) {
    const start = cell.lastIndex;
    const match = cell.exec(text);
    if (match === null) {
      refuse(
        'MALFORMED_CSV',
        'UNSUPPORTED_FEATURE',
        `The text is not CSV at character ${start}, in record ${records.length}.`,
      );
    }
    const [, quoted, plain, separator] = match;
    cells.push(quoted === undefined ? plain! : quoted.replaceAll('""', '"'));
    if (separator !== ',') {
      records.push(cells);
      cells = [];
    }
  }
  return records;
}
