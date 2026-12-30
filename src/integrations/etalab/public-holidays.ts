import type { ConversionFinding } from '../../domain/conversion-report.ts';
import {
  lossless,
  refused,
  withClassifiedWarnings,
  type ConversionResult,
} from '../../domain/conversion.ts';
import { SPEC_VERSION } from '../../domain/pivot-common.ts';
import { provenanceOptionViolation } from '../../domain/provenance-options.ts';
import type { PublicHoliday, PublicHolidayCalendar } from '../../domain/public-holiday-calendar.ts';
import { parseLocalDate } from '../../domain/tariff-day-range.ts';
import {
  expectedHolidays,
  FIRST_YEAR,
  goodFridayOf,
  LAST_YEAR,
  type LocalHolidays,
} from './expected-holidays.ts';

/**
 * Reader of the French public holidays published by Etalab
 * (https://www.data.gouv.fr/datasets/jours-feries-en-france/, Licence Ouverte
 * 2.0): one CSV file per zone, `date,annee,zone,nom_jour_ferie`. It takes the
 * text of a file and makes no network call. See docs/sources/public-holidays.md.
 */

export const ETALAB_PUBLIC_HOLIDAYS_FORMAT = 'etalab/jours-feries-france-data';

const HEADER = 'date,annee,zone,nom_jour_ferie';
const ALSACE_MOSELLE = 'Alsace-Moselle';

type Zone = readonly [id: string, name: string, local: LocalHolidays];

/**
 * Calendar ids by zone, with the holidays of the zone (Code du travail, art.
 * L3134-13 and L3422-2). Four zones are left out: for New Caledonia, French
 * Polynesia and Wallis and Futuna the files repeat the list of metropolitan
 * France, though these territories set their own holidays; for Saint Martin
 * they date the abolition of slavery otherwise than service-public.gouv.fr.
 */
const ZONES: ReadonlyMap<string, Zone> = new Map<string, Zone>([
  ['Métropole', ['FR', 'Public holidays of France (national list)', {}]],
  [
    ALSACE_MOSELLE,
    [
      'FR-ALSACE-MOSELLE',
      'Public holidays of Alsace-Moselle',
      { fixed: ['12-26'], afterEaster: [-2] },
    ],
  ],
  ['Guadeloupe', ['FR-971', 'Public holidays of Guadeloupe', { fixed: ['05-27'] }]],
  ['Martinique', ['FR-972', 'Public holidays of Martinique', { fixed: ['05-22'] }]],
  ['Guyane', ['FR-973', 'Public holidays of French Guiana', { fixed: ['06-10'] }]],
  ['La Réunion', ['FR-974', 'Public holidays of Réunion', { fixed: ['12-20'] }]],
  ['Mayotte', ['FR-976', 'Public holidays of Mayotte', { fixed: ['04-27'] }]],
  ['Saint-Barthélémy', ['FR-BL', 'Public holidays of Saint Barthélemy', { fixed: ['10-09'] }]],
  ['Saint-Pierre-et-Miquelon', ['FR-PM', 'Public holidays of Saint Pierre and Miquelon', {}]],
]);

export interface EtalabPublicHolidaysOptions {
  /**
   * Alsace-Moselle only, and required there: Good Friday is a public holiday
   * in the communes with a Protestant church or a church shared by both
   * confessions (Code du travail, art. L3134-13), and the file lists it for
   * all of them. `false` leaves it out and gives the calendar another id.
   */
  readonly goodFriday?: boolean;
  /** Where the file was retrieved from. */
  readonly uri?: string;
  /** When the file was retrieved, an RFC 3339 instant. */
  readonly retrievedAt?: string;
  /** Revision of the file, for example the commit of the data repository. */
  readonly sourceRevision?: string;
}

/**
 * Reads one zone's file as a public holiday calendar that covers the whole
 * years the file lists. Never throws: a malformed file, a year that does not
 * hold exactly the holidays the law gives the zone, or a zone whose list is
 * unreliable is `UNSUPPORTED`.
 */
export function readEtalabPublicHolidays(
  csv: string,
  options: EtalabPublicHolidaysOptions = {},
): ConversionResult<PublicHolidayCalendar> {
  const fail = (code: string, category: ConversionFinding['category'], detail: string) =>
    refused<PublicHolidayCalendar>([{ code, category, detail }]);
  const malformed = (detail: string) => fail('MALFORMED_FILE', 'UNMAPPED_FIELD', detail);

  const violation = provenanceOptionViolation(options);
  if (violation !== undefined) return fail(violation.code, violation.category, violation.detail);
  const { goodFriday } = options;
  if (goodFriday !== undefined && typeof goodFriday !== 'boolean') {
    return fail(
      'INVALID_GOOD_FRIDAY_OPTION',
      'MISSING_DATA',
      `goodFriday ${JSON.stringify(goodFriday)} is neither true nor false.`,
    );
  }
  const lines = csv.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  if (lines[0] !== HEADER) return malformed(`The header is not "${HEADER}".`);

  const holidays: PublicHoliday[] = [];
  let zone: string | undefined;
  for (const [index, line] of lines.entries()) {
    if (index === 0) continue;
    const where = `Line ${index + 1}`;
    const fields = line.split(',');
    const [date = '', year, rowZone, name = ''] = fields;
    if (fields.length !== 4 || name === '') return malformed(`${where} does not hold 4 values.`);
    if (parseLocalDate(date) === undefined || date.slice(0, 4) !== year) {
      return malformed(`${where} does not hold a date and its year.`);
    }
    zone ??= rowZone;
    if (rowZone !== zone) {
      return malformed(`${where} is of zone ${rowZone}, the first of ${zone}: read one zone.`);
    }
    const previous = holidays.at(-1);
    if (previous !== undefined && previous.date > date) {
      return malformed(`${where} comes before ${previous.date}.`);
    }
    // Two holidays can fall on one date: Ascension Day and Labour Day in 2008.
    if (previous?.date === date) {
      holidays[holidays.length - 1] = { date, name: `${previous.name}, ${name}` };
    } else {
      holidays.push({ date, name });
    }
  }
  if (zone === undefined) return malformed('The file lists no holiday.');

  const known = ZONES.get(zone);
  if (known === undefined) {
    return fail(
      'UNSUPPORTED_ZONE',
      'UNSUPPORTED_FEATURE',
      `Zone ${zone} is not read: its list in these files is not reliable or not known.`,
    );
  }
  const [id, name, local] = known;
  const first = Number(holidays[0]!.date.slice(0, 4));
  const last = Number(holidays.at(-1)!.date.slice(0, 4));
  if (first < FIRST_YEAR || last > LAST_YEAR) {
    return malformed(`The years go from ${first} to ${last}, beyond ${FIRST_YEAR}-${LAST_YEAR}.`);
  }
  // The coverage claims that no other day is a holiday, so every year must be whole.
  const dates = new Set(holidays.map(({ date }) => date));
  for (let year = first; year <= last; year++) {
    const expected = expectedHolidays(year, local);
    const missing = [...expected].filter((date) => !dates.has(date));
    if (missing.length > 0) {
      return fail(
        'INCOMPLETE_YEAR',
        'MISSING_DATA',
        `Year ${year} lacks ${missing.sort().join(', ')}: the file is not complete.`,
      );
    }
    for (const date of expected) dates.delete(date);
  }
  if (dates.size > 0) {
    return fail(
      'UNEXPECTED_HOLIDAY',
      'UNSUPPORTED_FEATURE',
      `The file lists ${[...dates].join(', ')}, which the law as this reader knows it does not.`,
    );
  }

  const isAlsaceMoselle = zone === ALSACE_MOSELLE;
  if (isAlsaceMoselle !== (goodFriday !== undefined)) {
    return fail(
      'GOOD_FRIDAY_NOT_STATED',
      'MISSING_DATA',
      isAlsaceMoselle
        ? 'Good Friday is a public holiday in some communes of Alsace-Moselle only: state it ' +
            'with the option "goodFriday".'
        : `The option "goodFriday" is for Alsace-Moselle, and the file is of zone ${zone}.`,
    );
  }
  const omitted = goodFriday === false;
  return withClassifiedWarnings(
    (warnings) =>
      lossless(
        {
          specVersion: SPEC_VERSION,
          id: omitted ? `${id}-WITHOUT-GOOD-FRIDAY` : id,
          name: omitted ? `${name}, without Good Friday` : name,
          coverage: { from: `${first}-01-01`, to: `${last + 1}-01-01` },
          // By date: the check above says nothing of the names.
          holidays: omitted
            ? holidays.filter(({ date }) => date !== goodFridayOf(Number(date.slice(0, 4))))
            : holidays,
          ...(options.sourceRevision === undefined
            ? {}
            : { sourceRevision: options.sourceRevision }),
          provenance: {
            format: ETALAB_PUBLIC_HOLIDAYS_FORMAT,
            sourceId: zone,
            ...(options.uri === undefined ? {} : { uri: options.uri }),
            ...(options.retrievedAt === undefined ? {} : { retrievedAt: options.retrievedAt }),
            licence: 'etalab-2.0',
            attribution: 'Etalab, Jours fériés en France (data.gouv.fr)',
          },
        },
        warnings,
      ),
    isAlsaceMoselle
      ? [
          {
            code: 'GOOD_FRIDAY_FROM_CALLER',
            category: 'ASSUMPTION',
            detail:
              'The file does not say where Good Friday is a public holiday; the caller states ' +
              `that it ${omitted ? 'is not' : 'is'} one.`,
          },
        ]
      : [],
  );
}
