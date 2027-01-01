import type { ConversionFinding, ConversionReportSource } from '../../domain/conversion-report.ts';
import {
  lossless,
  partial,
  refused,
  withClassifiedWarnings,
  type ConversionResult,
} from '../../domain/conversion.ts';
import {
  SPEC_VERSION,
  type LocalDate,
  type PriceValue,
  type TariffPlanProvenance,
} from '../../domain/pivot-common.ts';
import { provenanceOptionViolation } from '../../domain/provenance-options.ts';
import { contextFromFormat } from '../../domain/stated-context.ts';
import type {
  ContractTimeBand,
  TariffElement,
  TariffPlan,
  TariffPlanVersion,
} from '../../domain/tariff-plan.ts';
import {
  cellPath,
  readSurvey,
  refuse,
  Refusal,
  selectionKey,
  type BoncourantOfferSelection,
  type Column,
  type Survey,
  type SurveyedOffer,
  type SurveyRow,
} from './survey.ts';

/**
 * Importer for the household file of the Boncourant offer survey, a weekly
 * reading of the French supply offers. See docs/sources/boncourant.md.
 */

export const BONCOURANT_HOUSEHOLD_FORMAT = 'boncourant/offres-particuliers';

/** The licence the publisher states for its files. */
export const BONCOURANT_LICENCE = 'etalab-2.0';

export interface BoncourantImportOptions {
  /** When the file was retrieved: an RFC 3339 date-time with an offset. */
  readonly retrievedAt?: string;
  /** Where the file was retrieved from. */
  readonly uri?: string;
}

/**
 * The longest step between two readings that a version may span: the weekly
 * cadence the publisher documents, plus three days for a late reading. After a
 * longer silence nothing shows that the price held.
 */
const MAX_DAYS_BETWEEN_READINGS = 10;

/** Bounded so that hostile input cannot carry an endless price. */
const PRICE = /^\d{1,9}(\.\d{1,12})?$/;
const POWER = /^[1-9]\d{0,3}(\.\d{1,3})?$/;

/** The one price type that needs no finding: the price read is the price. */
const FIXED_PRICE = 'Prix fixe';

const PRICE_COLUMNS = [
  'prix_kwh_base_ttc_eur',
  'prix_kwh_hp_ttc_eur',
  'prix_kwh_hc_ttc_eur',
] as const satisfies readonly Column[];
type PriceColumn = (typeof PRICE_COLUMNS)[number];

interface EnergyPrice {
  readonly id: string;
  readonly column: PriceColumn;
  readonly band?: ContractTimeBand;
}

/** The energy prices each `option` holds. */
const OPTIONS: ReadonlyMap<string, readonly EnergyPrice[]> = new Map([
  ['base', [{ id: 'energy', column: 'prix_kwh_base_ttc_eur' }]],
  [
    'hp_hc',
    [
      { id: 'energy-peak', column: 'prix_kwh_hp_ttc_eur', band: 'PEAK' },
      { id: 'energy-off-peak', column: 'prix_kwh_hc_ttc_eur', band: 'OFF_PEAK' },
    ],
  ],
]);

/** One offer on one reading date. */
interface Reading {
  readonly row: SurveyRow;
  readonly date: LocalDate;
  readonly priceType: string;
  readonly subscription: PriceValue;
  /** In the order of the option's energy prices. */
  readonly energy: readonly PriceValue[];
}

/** Every offer the file names, in file order, to choose the one to import. */
export function listBoncourantOffers(
  csv: string,
): ConversionResult<readonly BoncourantOfferSelection[]> {
  return refusing(() => lossless([...readSurvey(csv).offers.values()].map((o) => o.selection)));
}

/**
 * Imports one offer at one subscribed power from the text of
 * `offres-particuliers.csv`. Never throws: malformed or unknown input yields
 * an `UNSUPPORTED` result. A usable result is always `PARTIAL`, because the
 * file dates its readings and not the prices.
 */
export function importBoncourantOffer(
  csv: string,
  selection: BoncourantOfferSelection,
  options: BoncourantImportOptions = {},
): ConversionResult<TariffPlan> {
  return refusing(() => importSurveyedOffer(readSurvey(csv), selection, options));
}

/** The `source` of the conversion report of an import of `selection`. */
export function boncourantReportSource(
  selection: BoncourantOfferSelection,
): ConversionReportSource {
  return {
    format: BONCOURANT_HOUSEHOLD_FORMAT,
    sourceId: sourceIdOf(selection),
    licence: BONCOURANT_LICENCE,
  };
}

function refusing<T>(run: () => ConversionResult<T>): ConversionResult<T> {
  try {
    return run();
  } catch (error) {
    if (error instanceof Refusal) return refused<T>([error.finding]);
    throw error;
  }
}

/**
 * Imports one offer of a survey already read, so that importing them all reads
 * the file once.
 *
 * @throws Refusal when the offer cannot be imported.
 */
export function importSurveyedOffer(
  survey: Survey,
  selection: BoncourantOfferSelection,
  options: BoncourantImportOptions,
): ConversionResult<TariffPlan> {
  const violation = provenanceOptionViolation(options);
  if (violation !== undefined) refuse(violation.code, violation.category, violation.detail);
  const offer = survey.offers.get(selectionKey(selection));
  if (offer === undefined) {
    refuse('OFFER_NOT_FOUND', 'MISSING_DATA', 'The file has no row for the selected offer.');
  }
  const { subscribedPowerKva, supplier, offer: name, option } = offer.selection;
  const [first] = offer.rows;
  const at = (column: Column) => cellPath(first!, column);
  if (!POWER.test(subscribedPowerKva)) malformed(first!, 'puissance_kva');
  if (supplier === '') malformed(first!, 'fournisseur');
  if (name === '') malformed(first!, 'offre');
  const prices = OPTIONS.get(option);
  if (prices === undefined) {
    refuse(
      'UNKNOWN_OPTION',
      'UNSUPPORTED_FEATURE',
      `Unknown option ${JSON.stringify(option)}.`,
      at('option'),
    );
  }

  const readings = readingsOf(offer, prices);
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id: `boncourant/${sourceIdOf(offer.selection)}`,
    provider: { name: supplier },
    name,
    currency: 'EUR',
    timeZone: 'Europe/Paris',
    priceBasis: 'TAX_INCLUDED',
    calendarReferences: [],
    // The file surveys household offers. Its network is where a price was read,
    // not where the offer is limited to, so it stays in the notes (§4.10).
    applicability: { customerTypes: ['RESIDENTIAL'] },
    versions: versionsOf(readings, survey.readings.get(offer.selection.network)!, offer, prices),
    provenance: provenanceOf(offer.selection, readings.at(-1)!.date, options),
  };
  return withClassifiedWarnings(
    (details) => partial(plan, [], details),
    findingsOf(readings, prices, at),
  );
}

/** The offer's readings by date; the same reading listed twice counts once. */
function readingsOf(offer: SurveyedOffer, prices: readonly EnergyPrice[]): readonly Reading[] {
  const byDate = new Map<LocalDate, Reading>();
  for (const row of offer.rows) {
    const reading = readingOf(row, prices);
    const other = byDate.get(row.date);
    if (other !== undefined && !sameTerms(other, reading)) {
      refuse(
        'AMBIGUOUS_OFFER',
        'MISSING_DATA',
        `Rows ${other.row.index} and ${row.index} give the same offer two sets of prices on ` +
          `${row.date}; nothing in the file tells them apart.`,
        cellPath(row, 'offre'),
      );
    }
    if (other === undefined) byDate.set(row.date, reading);
  }
  const readings = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (readings.every(({ energy }) => energy.every((price) => price === null))) {
    refuse(
      'NO_ENERGY_PRICE',
      'MISSING_DATA',
      'No reading of the selected offer gives an energy price.',
      cellPath(readings[0]!.row, prices[0]!.column),
    );
  }
  return readings;
}

function readingOf(row: SurveyRow, prices: readonly EnergyPrice[]): Reading {
  for (const column of PRICE_COLUMNS) {
    if (row.value(column) !== '' && !prices.some((price) => price.column === column)) {
      refuse(
        'UNEXPECTED_PRICE',
        'UNSUPPORTED_FEATURE',
        `Row ${row.index} has a ${column}, which its option does not use.`,
        cellPath(row, column),
      );
    }
  }
  return {
    row,
    date: row.date,
    priceType: row.value('type_prix'),
    subscription: priceOf(row, 'abonnement_mensuel_ttc_eur'),
    energy: prices.map(({ column }) => priceOf(row, column)),
  };
}

/** A price as the file writes it; an empty cell is unknown, never zero. */
function priceOf(row: SurveyRow, column: Column): PriceValue {
  const value = row.value(column);
  if (value === '') return null;
  return PRICE.test(value) ? value : malformed(row, column);
}

function malformed(row: SurveyRow, column: Column): never {
  refuse(
    'MALFORMED_FIELD',
    'UNMAPPED_FIELD',
    `Row ${row.index}: ${column} ${JSON.stringify(row.value(column))} is not a valid value.`,
    cellPath(row, column),
  );
}

const sameTerms = (a: Reading, b: Reading): boolean =>
  a.priceType === b.priceType &&
  a.subscription === b.subscription &&
  a.energy.every((price, index) => price === b.energy[index]);

/**
 * One version per run of consecutive readings with the same terms, from the
 * first reading to the last one included. The days between two readings that
 * differ, that lie more than {@link MAX_DAYS_BETWEEN_READINGS} apart, or that
 * surround a reading without the offer, belong to no version: the file does not
 * say what the price was.
 */
function versionsOf(
  readings: readonly Reading[],
  networkDates: readonly LocalDate[],
  offer: SurveyedOffer,
  prices: readonly EnergyPrice[],
): readonly TariffPlanVersion[] {
  const position = new Map(networkDates.map((date, index) => [date, index]));
  const runs: { first: Reading; last: Reading }[] = [];
  for (const reading of readings) {
    const run = runs.at(-1);
    const follows =
      run !== undefined &&
      position.get(reading.date) === position.get(run.last.date)! + 1 &&
      daysBetween(run.last.date, reading.date) <= MAX_DAYS_BETWEEN_READINGS;
    if (follows && sameTerms(run.last, reading)) run.last = reading;
    else runs.push({ first: reading, last: reading });
  }
  return runs.map(({ first, last }) => ({
    id: `boncourant/${sourceIdOf(offer.selection)}@${first.date}`,
    effective: { from: first.date, to: nextDay(last.date) },
    parameters: { subscribedPowerKva: offer.selection.subscribedPowerKva },
    componentGroups: [
      {
        id: 'energy-group',
        composition: 'EXCLUSIVE',
        elements: prices.map(({ id, band }, index): TariffElement => ({
          id,
          ...(band === undefined ? {} : { conditions: { contractTimeBand: band } }),
          priceComponents: [{ dimension: 'ENERGY', price: first.energy[index]! }],
        })),
      },
      {
        id: 'subscription-group',
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: 'subscription',
            priceComponents: [
              { dimension: 'SUBSCRIPTION', price: first.subscription, period: 'MONTH' },
            ],
          },
        ],
      },
    ],
  }));
}

const daysBetween = (from: LocalDate, to: LocalDate): number =>
  Temporal.PlainDate.from(from).until(to).days;

const nextDay = (date: LocalDate): LocalDate =>
  Temporal.PlainDate.from(date).add({ days: 1 }).toString();

function findingsOf(
  readings: readonly Reading[],
  prices: readonly EnergyPrice[],
  at: (column: Column) => string,
): readonly ConversionFinding[] {
  const findings: ConversionFinding[] = [
    {
      code: 'EFFECTIVE_DATES_FROM_READINGS',
      category: 'MISSING_DATA',
      path: at('date_releve'),
      detail:
        'The file dates its readings, not the prices: each version covers the readings that ' +
        'show it, and assumes the price held between two equal readings at most ' +
        `${MAX_DAYS_BETWEEN_READINGS} days apart. The other days are left without a price.`,
    },
    contextFromFormat(
      'timeZone',
      "The rows state no time zone; the publisher's table schema dates the readings in Paris time.",
      at('date_releve'),
    ),
  ];
  if (prices.some(({ band }) => band !== undefined)) {
    findings.push({
      code: 'CONTRACT_TIME_BANDS',
      category: 'ASSUMPTION',
      path: at('option'),
      detail:
        'The file gives no off-peak hours; they depend on the delivery point. Supply them with ' +
        'Contract.parameters.offPeakWindows.',
    });
  }
  findings.push(...unknownPriceFindings(readings, prices), ...priceTypeFindings(readings));
  findings.push(
    {
      code: 'GREEN_SHARE_NOT_CARRIED',
      category: 'DISPLAY_FIELD',
      path: at('offre_verte'),
      detail:
        'The file does not define offre_verte and part_verte_pct, which state no impact: they are ' +
        'read neither as a greenDeclaration nor as a share of an energy mix.',
    },
    {
      code: 'REGULATED_COMPARISON_NOT_CARRIED',
      category: 'DISPLAY_FIELD',
      path: at('trv_grille_date_effet'),
      detail:
        'The trv_ and ecart_ columns compare the offer with the regulated tariff; they are not ' +
        'prices of the offer.',
    },
    {
      code: 'REUSE_AGREEMENT_NOT_SEEN',
      category: 'LICENSING',
      detail:
        'Boncourant states the Licence Ouverte 2.0 and reads the comparator of the Médiateur ' +
        'national de l’énergie under an agreement this project has not seen; whether it lets a ' +
        'third party republish the prices is not established.',
    },
  );
  return findings;
}

/** One finding per price column that some reading leaves empty. */
function unknownPriceFindings(
  readings: readonly Reading[],
  prices: readonly EnergyPrice[],
): ConversionFinding[] {
  const columns: readonly Column[] = [
    ...prices.map(({ column }) => column),
    'abonnement_mensuel_ttc_eur',
  ];
  return columns.flatMap((column) => {
    const empty = readings.find(({ row }) => row.value(column) === '');
    if (empty === undefined) return [];
    return {
      code: 'PRICE_NOT_STATED',
      category: 'MISSING_DATA',
      path: cellPath(empty.row, column),
      detail: `${column} is empty from the reading of ${empty.date}: the price is unknown, not zero.`,
    };
  });
}

/** One finding per price type other than a fixed price, at its first reading. */
function priceTypeFindings(readings: readonly Reading[]): ConversionFinding[] {
  const first = new Map<string, Reading>();
  for (const reading of readings) {
    if (!first.has(reading.priceType)) first.set(reading.priceType, reading);
  }
  first.delete(FIXED_PRICE);
  return [...first].map(([type, { row }]) => ({
    ...(type === ''
      ? {
          code: 'PRICE_TYPE_NOT_STATED',
          category: 'MISSING_DATA',
          detail:
            'type_prix is empty: the file does not say whether the price is fixed or indexed.',
        }
      : {
          code: 'PRICE_EVOLUTION_NOT_CARRIED',
          category: 'UNSUPPORTED_FEATURE',
          detail:
            `The price type is ${JSON.stringify(type)}, without its formula; only the prices ` +
            'read on each date are carried.',
        }),
    path: cellPath(row, 'type_prix'),
  }));
}

/** The selection as one identifier; each part is escaped, so two offers never share one. */
function sourceIdOf(selection: BoncourantOfferSelection): string {
  const { network, supplier, offer, option, subscribedPowerKva } = selection;
  return [network, supplier, offer, option, `${subscribedPowerKva}kVA`]
    .map((part) => encodeURIComponent(String(part).toWellFormed()))
    .join('/');
}

function provenanceOf(
  selection: BoncourantOfferSelection,
  lastReading: LocalDate,
  options: BoncourantImportOptions,
): TariffPlanProvenance {
  return {
    format: BONCOURANT_HOUSEHOLD_FORMAT,
    sourceId: sourceIdOf(selection),
    ...(options.uri === undefined ? {} : { uri: options.uri }),
    ...(options.retrievedAt === undefined ? {} : { retrievedAt: options.retrievedAt }),
    licence: BONCOURANT_LICENCE,
    // The wording the publisher asks for.
    attribution:
      "Source : comparateur d'offres du Médiateur national de l'énergie (energie-info.fr), " +
      `relevé du ${lastReading}`,
    notes: [
      `Distribution network: ${selection.network}.`,
      // Kept in the plan, which may be used without its conversion report.
      'The dates of the versions are the dates the prices were read on the comparator, not ' +
        'effective dates stated by the supplier; between two equal readings at most ' +
        `${MAX_DAYS_BETWEEN_READINGS} days apart, the price is assumed to have held.`,
      'The file has no column for discounts, eligibility, contract term or fees.',
    ],
  };
}
