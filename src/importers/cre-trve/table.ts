import type { ConversionFinding, FindingCategory } from '../../domain/conversion-report.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import type { LocalDate, PriceValue } from '../../domain/pivot-common.ts';

/**
 * Reads the tables of the regulated tariffs that the CRE publishes, one CSV
 * file per option. Every value stays the text of the file until it is checked,
 * so a price keeps the digits it is written with.
 */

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

export interface Row {
  /** Position among the data rows, from 0: the first segment of a finding's path. */
  readonly index: number;
  readonly value: (column: string) => string;
}

/** Path of a cell, the file read as an array of row objects. */
export const cellPath = (row: Row, column: string): string =>
  jsonPointer(String(row.index), column);

/** The rows of a table whose header holds exactly `columns`, in any order. */
export function readTable(csv: unknown, columns: readonly string[]): readonly Row[] {
  if (typeof csv !== 'string' || !csv.isWellFormed()) {
    refuse('NOT_A_CRE_TABLE', 'UNSUPPORTED_FEATURE', 'The input is not the text of a file.');
  }
  const [header, ...lines] = csv
    .replace(/^\uFEFF/, '')
    .replace(/(?:\r?\n)+$/, '')
    .split(/\r?\n/)
    .map((line) => line.split(';'));
  const positions = new Map(header!.map((name, position) => [name, position]));
  // Another option has other columns, and a new column may change what a price means.
  if (header!.length !== columns.length || !columns.every((column) => positions.has(column))) {
    refuse(
      'NOT_THE_TABLE_OF_THE_OPTION',
      'UNSUPPORTED_FEATURE',
      `The header does not hold exactly the columns ${columns.join(', ')}.`,
    );
  }
  return lines.map((cells, index) => {
    if (cells.length !== columns.length) {
      refuse(
        'MALFORMED_ROW',
        'UNSUPPORTED_FEATURE',
        `Row ${index} has ${cells.length} cells instead of ${columns.length}.`,
        jsonPointer(String(index)),
      );
    }
    return { index, value: (column) => cells[positions.get(column)!]! };
  });
}

/** Whole kVA, as in the files. Checked on every row, so that none is skipped unseen. */
export function powerOf(row: Row): string {
  const value = row.value('P_SOUSCRITE');
  return /^[1-9]\d{0,2}$/.test(value) ? value : malformed(row, 'P_SOUSCRITE');
}

/** A `DD/MM/YYYY` date; an empty one is absent. */
export function dateOf(row: Row, column: string): LocalDate | undefined {
  const value = row.value(column);
  if (value === '') return undefined;
  const [, day, month, year] = /^(\d{2})\/(\d{2})\/((?:19|20)\d{2})$/.exec(value) ?? [];
  try {
    return Temporal.PlainDate.from(`${year}-${month}-${day}`, { overflow: 'reject' }).toString();
  } catch {
    malformed(row, column);
  }
}

/** A price with a decimal comma; an empty cell is unknown, never zero. */
export function priceOf(row: Row, column: string): PriceValue {
  const value = row.value(column);
  if (value === '') return null;
  // Bounded so that hostile input cannot carry an endless price.
  return /^\d{1,6}(,\d{1,12})?$/.test(value) ? value.replace(',', '.') : malformed(row, column);
}

function malformed(row: Row, column: string): never {
  refuse(
    'MALFORMED_FIELD',
    'UNMAPPED_FIELD',
    `Row ${row.index}: ${column} ${JSON.stringify(row.value(column))} is not a valid value.`,
    cellPath(row, column),
  );
}
