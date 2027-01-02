import type { ConversionFinding, ConversionReportSource } from '../../domain/conversion-report.ts';
import {
  partial,
  refused,
  withClassifiedWarnings,
  type ConversionResult,
} from '../../domain/conversion.ts';
import { sha256Hex } from '../../domain/identity.ts';
import {
  PRICE_BASES,
  SPEC_VERSION,
  type LocalDate,
  type PriceBasis,
  type PriceScopePart,
  type PriceValue,
  type TariffPlanProvenance,
} from '../../domain/pivot-common.ts';
import { provenanceOptionViolation } from '../../domain/provenance-options.ts';
import { contextFromFormat } from '../../domain/stated-context.ts';
import type {
  Applicability,
  CalendarReference,
  DatedPlanVersion,
  TariffConditions,
  TariffElement,
  TariffPlan,
} from '../../domain/tariff-plan.ts';
import {
  cellPath,
  dateOf,
  powerOf,
  priceOf,
  readTable,
  refuse,
  Refusal,
  type Row,
} from './table.ts';

/**
 * Importer for the history of the French regulated residential tariffs (TRVE)
 * that the energy regulator (CRE) publishes. See docs/sources/cre-trve.md.
 */

export const CRE_TRVE_FORMAT = 'cre/historique-trve-residentiels';

/** The terms of the CRE legal notice; the files name no licence. */
export const CRE_TRVE_LICENCE =
  'CRE legal notice: reproduction of unaltered documents, with their source, date and a link';

const REFERENCE_PAGE =
  'https://www.cre.fr/documents/open-data/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels.html';

/** The options of the regulated tariff that have a table and that this importer reads. */
export type CreTrveOption = 'BASE' | 'TEMPO';

export interface CreTrveSelection {
  /** The option of the file; the columns of the file must be those of its table. */
  readonly option: CreTrveOption;
  /** `P_SOUSCRITE`: the subscribed power in whole kVA, as the file writes it. */
  readonly subscribedPowerKva: string;
  /** Which amounts to read: the `_HT` columns (`TAX_EXCLUDED`) or the `_TTC` ones. */
  readonly priceBasis: PriceBasis;
}

export interface CreTrveImportOptions {
  /** When the file was retrieved: an RFC 3339 date-time with an offset. */
  readonly retrievedAt?: string;
  /** Where the file was retrieved from. */
  readonly uri?: string;
}

interface EnergyPrice {
  readonly id: string;
  /** The price is in the columns `<column>_HT` and `<column>_TTC`. */
  readonly column: string;
  readonly conditions?: TariffConditions;
}

interface OptionTable {
  readonly name: string;
  readonly calendar?: CalendarReference;
  readonly prices: readonly EnergyPrice[];
}

/** The calendar of the day colours; the colours themselves are observations. */
const TEMPO: CalendarReference = {
  calendarId: 'FR_TEMPO',
  dayStartsAt: '06:00',
  values: ['BLUE', 'WHITE', 'RED'],
};

const TEMPO_PRICES: readonly EnergyPrice[] = [
  { value: 'BLUE', colour: 'Bleu' },
  { value: 'WHITE', colour: 'Blanc' },
  { value: 'RED', colour: 'Rouge' },
].flatMap(({ value, colour }) => {
  const calendarValue = { calendarId: TEMPO.calendarId, value };
  return [
    {
      id: `energy-${value.toLowerCase()}-off-peak`,
      column: `PART_VARIABLE_HC${colour}`,
      conditions: {
        calendarValue,
        timeWindows: [
          { start: '00:00', end: '06:00' },
          { start: '22:00', end: '24:00' },
        ],
      },
    },
    {
      id: `energy-${value.toLowerCase()}-peak`,
      column: `PART_VARIABLE_HP${colour}`,
      conditions: { calendarValue, timeWindows: [{ start: '06:00', end: '22:00' }] },
    },
  ];
});

const OPTIONS: ReadonlyMap<unknown, OptionTable> = new Map<CreTrveOption, OptionTable>([
  ['BASE', { name: 'Base', prices: [{ id: 'energy', column: 'PART_VARIABLE' }] }],
  ['TEMPO', { name: 'Tempo', calendar: TEMPO, prices: TEMPO_PRICES }],
]);

const SUFFIX: Readonly<Record<PriceBasis, string>> = { TAX_EXCLUDED: 'HT', TAX_INCLUDED: 'TTC' };

/** The regulated tariffs include the network charges (annex B1 of CRE proposal 2026-147, 1.V). */
const SCOPE_WITHOUT_LEVIES: readonly PriceScopePart[] = [
  'SUPPLY',
  'TRANSMISSION',
  'DISTRIBUTION',
  'METERING',
];

/**
 * The customers who pay the amounts of the files and nothing more. The others
 * have a surcharge or a price version that the files do not hold (annex B1).
 * The files do not say so: this importer narrows the plan from rules of 2026,
 * and a plan has one applicability, so the older versions are narrowed too.
 */
const APPLICABILITY: Applicability = {
  areas: [{ country: 'FR', networkOperators: [{ name: 'Enedis' }] }],
  customerTypes: ['RESIDENTIAL'],
  requires: [{ type: 'COMMUNICATING_METER' }],
  excludes: [
    { type: 'GRID_INJECTION' },
    {
      type: 'OTHER',
      description:
        'Takes part in collective self-consumption (article L. 315-2 of the French energy code)',
    },
  ],
};

/** One dated row of the selected power. */
interface Period {
  readonly row: Row;
  readonly from: LocalDate;
  /** Exclusive; absent for the prices in force. */
  readonly to: LocalDate | undefined;
  readonly subscription: PriceValue;
  /** In the order of the option's energy prices. */
  readonly energy: readonly PriceValue[];
}

/**
 * Imports one option at one subscribed power from the text of its CRE table
 * (`Option_Base.csv` or `Option_Tempo.csv`). Never throws: malformed or unknown input yields an
 * `UNSUPPORTED` result.
 */
export function importCreTrveTariff(
  csv: string,
  selection: CreTrveSelection,
  options: CreTrveImportOptions = {},
): ConversionResult<TariffPlan> {
  try {
    return importOption(csv, selection, options);
  } catch (error) {
    if (error instanceof Refusal) return refused([error.finding]);
    throw error;
  }
}

/**
 * The `source` of the conversion report of the import of `selection` from `csv`.
 * Its `revision` identifies the text that was read: the CRE replaces its files
 * under the same address.
 */
export function creTrveReportSource(
  csv: string,
  selection: CreTrveSelection,
): ConversionReportSource {
  return {
    format: CRE_TRVE_FORMAT,
    sourceId: sourceIdOf(selection),
    ...(typeof csv === 'string' ? { revision: revisionOf(csv) } : {}),
    licence: CRE_TRVE_LICENCE,
  };
}

const revisionOf = (csv: string): string => `sha256:${sha256Hex(csv)}`;

function importOption(
  csv: string,
  selection: CreTrveSelection,
  options: CreTrveImportOptions,
): ConversionResult<TariffPlan> {
  const violation = provenanceOptionViolation(options);
  if (violation !== undefined) refuse(violation.code, violation.category, violation.detail);
  const { option, subscribedPowerKva, priceBasis } = selection;
  const table = OPTIONS.get(option);
  if (table === undefined) {
    refuse(
      'UNKNOWN_OPTION',
      'UNSUPPORTED_FEATURE',
      `The option is not one of ${[...OPTIONS.keys()].join(', ')}.`,
    );
  }
  if (!PRICE_BASES.includes(priceBasis)) {
    refuse(
      'INVALID_PRICE_BASIS_OPTION',
      'MISSING_DATA',
      `The price basis is not one of ${PRICE_BASES.join(', ')}.`,
    );
  }

  const rows = readTable(csv, columnsOf(table)).filter(
    (row) => powerOf(row) === subscribedPowerKva,
  );
  if (rows.length === 0) {
    refuse('POWER_NOT_FOUND', 'MISSING_DATA', 'The file has no row for the selected power.');
  }
  const columns = {
    subscription: `PART_FIXE_${SUFFIX[priceBasis]}`,
    energy: table.prices.map(({ column }) => `${column}_${SUFFIX[priceBasis]}`),
  };
  const periods = periodsOf(rows, columns);

  const id = `cre-trve/${sourceIdOf(selection)}`;
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id,
    // No provider: the CRE publishes reference prices, and the files name no supplier.
    name: `Tarif réglementé de vente, option ${table.name}, ${subscribedPowerKva} kVA (référence CRE)`,
    currency: 'EUR',
    timeZone: 'Europe/Paris',
    priceBasis,
    priceScope:
      priceBasis === 'TAX_INCLUDED' ? [...SCOPE_WITHOUT_LEVIES, 'LEVIES'] : SCOPE_WITHOUT_LEVIES,
    calendarReferences: table.calendar === undefined ? [] : [table.calendar],
    applicability: APPLICABILITY,
    versions: periods.map((period) => versionOf(period, id, subscribedPowerKva, table)),
    provenance: provenanceOf(csv, selection, options),
  };
  // Never LOSSLESS: when a price starts and who pays it are assumptions that decide which
  // price applies (§12.3).
  return withClassifiedWarnings(
    (details) => partial(plan, [], details),
    [
      ...unknownPriceFindings(periods, [...columns.energy, columns.subscription]),
      ...assumptionsOf(rows[0]!, columns, table),
    ],
  );
}

const columnsOf = ({ prices }: OptionTable): readonly string[] => [
  'DATE_DEBUT',
  'DATE_FIN',
  'P_SOUSCRITE',
  ...['PART_FIXE', ...prices.map(({ column }) => column)].flatMap((column) => [
    `${column}_HT`,
    `${column}_TTC`,
  ]),
];

/** The rows of one power by date, whatever their order; a row listed twice counts once. */
function periodsOf(
  rows: readonly Row[],
  columns: { readonly subscription: string; readonly energy: readonly string[] },
): readonly Period[] {
  const periods = new Map<LocalDate, Period>();
  for (const row of rows) {
    const from = dateOf(row, 'DATE_DEBUT');
    if (from === undefined) {
      refuse(
        'START_DATE_NOT_STATED',
        'MISSING_DATA',
        `Row ${row.index} does not say from when its prices apply.`,
        cellPath(row, 'DATE_DEBUT'),
      );
    }
    const last = dateOf(row, 'DATE_FIN');
    if (last !== undefined && last < from) {
      refuse(
        'INVERTED_DATES',
        'MISSING_DATA',
        `Row ${row.index} ends on ${last}, before it starts on ${from}.`,
        cellPath(row, 'DATE_FIN'),
      );
    }
    const period: Period = {
      row,
      from,
      to: last === undefined ? undefined : nextDay(last),
      subscription: priceOf(row, columns.subscription),
      energy: columns.energy.map((column) => priceOf(row, column)),
    };
    const other = periods.get(from);
    if (other === undefined) periods.set(from, period);
    else if (!sameTerms(other, period)) conflicting(other, period);
  }
  const sorted = [...periods.values()].sort((a, b) => (a.from < b.from ? -1 : 1));
  sorted.slice(1).forEach((period, index) => {
    const before = sorted[index]!;
    if (before.to === undefined || before.to > period.from) conflicting(before, period);
  });
  if (sorted.every(({ energy }) => energy.every((price) => price === null))) {
    refuse(
      'NO_ENERGY_PRICE',
      'MISSING_DATA',
      'No row of the selected power gives an energy price.',
      cellPath(rows[0]!, columns.energy[0]!),
    );
  }
  return sorted;
}

const sameTerms = (a: Period, b: Period): boolean =>
  a.to === b.to &&
  a.subscription === b.subscription &&
  a.energy.every((price, index) => price === b.energy[index]);

function conflicting(a: Period, b: Period): never {
  refuse(
    'CONFLICTING_ROWS',
    'MISSING_DATA',
    `Rows ${a.row.index} and ${b.row.index} give the same power different terms from ${b.from}; ` +
      'nothing in the file says which one applies.',
    cellPath(b.row, 'DATE_DEBUT'),
  );
}

/** `DATE_FIN` is the last day of a price, and an OETM range stops before its end. */
const nextDay = (date: LocalDate): LocalDate =>
  Temporal.PlainDate.from(date).add({ days: 1 }).toString();

function versionOf(
  { from, to, subscription, energy }: Period,
  planId: string,
  subscribedPowerKva: string,
  { prices }: OptionTable,
): DatedPlanVersion {
  return {
    id: `${planId}@${from}`,
    effective: { from, ...(to === undefined ? {} : { to }) },
    parameters: { subscribedPowerKva },
    componentGroups: [
      {
        id: 'energy-group',
        composition: 'EXCLUSIVE',
        elements: prices.map(({ id, conditions }, index): TariffElement => ({
          id,
          ...(conditions === undefined ? {} : { conditions }),
          priceComponents: [{ dimension: 'ENERGY', price: energy[index]! }],
        })),
      },
      {
        id: 'subscription-group',
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: 'subscription',
            priceComponents: [{ dimension: 'SUBSCRIPTION', price: subscription, period: 'YEAR' }],
          },
        ],
      },
    ],
  };
}

/** One finding per column that some row leaves empty, at the first of them. */
function unknownPriceFindings(
  periods: readonly Period[],
  columns: readonly string[],
): readonly ConversionFinding[] {
  return columns.flatMap((column) => {
    const empty = periods.filter(({ row }) => row.value(column) === '');
    if (empty.length === 0) return [];
    return {
      code: 'PRICE_NOT_STATED',
      category: 'MISSING_DATA',
      path: cellPath(empty[0]!.row, column),
      detail:
        `${column} is empty for the prices that start on ` +
        `${empty.map(({ from }) => from).join(', ')}: unknown, not zero.`,
    };
  });
}

function assumptionsOf(
  first: Row,
  columns: { readonly subscription: string; readonly energy: readonly string[] },
  { calendar }: OptionTable,
): readonly ConversionFinding[] {
  const tempoHours: ConversionFinding = {
    code: 'TEMPO_HOURS_FROM_FORMAT',
    category: 'ASSUMPTION',
    path: cellPath(first, columns.energy[0]!),
    detail:
      'The file states no hours. The regulated schedules put the off-peak hours from 22:00 to ' +
      '06:00, and EDF starts the Tempo day at 06:00: the hours after midnight keep the colour ' +
      'of the day before.',
  };
  const newPriceBeforeNewColour: ConversionFinding = {
    code: 'TEMPO_NEW_PRICE_BEFORE_NEW_COLOUR',
    category: 'ASSUMPTION',
    path: cellPath(first, 'DATE_DEBUT'),
    detail:
      'On the first day of a price, the hours from 00:00 to 06:00 have the colour of the day ' +
      'before and the new price of that colour. No document that was read says whether EDF applies ' +
      'the new price or the old one to them.',
  };
  return [
    {
      code: 'PRICE_CHANGE_ASSUMED_AT_MIDNIGHT',
      category: 'ASSUMPTION',
      path: cellPath(first, 'DATE_DEBUT'),
      detail:
        'The file gives dates, and no document of the CRE or EDF that was read states the hour of ' +
        'a price change. Each price is applied from 00:00 in Paris on its first day, so a ' +
        'consumption near a change may have been billed at the other price.',
    },
    {
      code: 'CUSTOMERS_NARROWED_BY_IMPORTER',
      category: 'ASSUMPTION',
      detail:
        'The file does not say who pays its amounts. It leaves out the surcharges for grid ' +
        'injection and for a meter that does not communicate, and the prices for collective ' +
        'self-consumption. The importer excludes these customers, from rules published in 2026, in ' +
        'every version: the source does not state that they were excluded before. It does not say ' +
        'which powers are closed to new customers either.',
    },
    ...(calendar === undefined ? [] : [newPriceBeforeNewColour, tempoHours]),
    contextFromFormat(
      'timeZone',
      'The file states no time zone. Its notice covers mainland France.',
      cellPath(first, 'DATE_DEBUT'),
    ),
    contextFromFormat(
      'currency',
      'The notice of the files gives every amount in euros, the fixed part per year.',
      cellPath(first, columns.subscription),
    ),
    {
      code: 'PRICE_SCOPE_FROM_FORMAT',
      category: 'ASSUMPTION',
      path: cellPath(first, columns.energy[0]!),
      detail:
        'The file does not say which parts of the bill it covers. The schedules that the CRE ' +
        'proposes include the network and metering charges; the notice lists the levies that ' +
        'only the TTC columns hold.',
    },
    {
      code: 'ADAPTED_REUSE_NOT_ESTABLISHED',
      category: 'LICENSING',
      detail:
        'The CRE allows the reproduction of its documents unaltered, with their source, date and ' +
        'a link. Whether amounts converted to another format may be republished is not established.',
    },
  ];
}

/** The selection as one identifier; each part is escaped, so two selections never share one. */
function sourceIdOf({ option, subscribedPowerKva, priceBasis }: CreTrveSelection): string {
  return [option, `${subscribedPowerKva}kVA`, priceBasis]
    .map((part) => encodeURIComponent(String(part).toWellFormed()).toLowerCase().replace('_', '-'))
    .join('/');
}

function provenanceOf(
  csv: string,
  selection: CreTrveSelection,
  { retrievedAt, uri }: CreTrveImportOptions,
): TariffPlanProvenance {
  return {
    format: CRE_TRVE_FORMAT,
    sourceId: sourceIdOf(selection),
    ...(uri === undefined ? {} : { uri }),
    ...(retrievedAt === undefined ? {} : { retrievedAt }),
    licence: CRE_TRVE_LICENCE,
    attribution:
      'Commission de régulation de l’énergie (CRE), Historique des tarifs réglementés de vente ' +
      `d’électricité pour les consommateurs résidentiels, ${REFERENCE_PAGE}`,
    notes: [
      'Reference prices published by the French energy regulator, not the prices that a supplier ' +
        'states or bills.',
      `Read from a file whose text has the revision ${revisionOf(csv)}.`,
      'The importer chose two things that the file does not state: a price starts at 00:00 on its ' +
        'first day, and the customers with a surcharge known in 2026 are left out of every version.',
      ...(selection.priceBasis === 'TAX_INCLUDED'
        ? [
            'The yearly amounts including tax differ slightly from those of EDF, probably because ' +
              'the levy on the network part depends on the network option.',
          ]
        : []),
    ],
  };
}
