import type {
  CalendarDayObservation,
  CalendarObservationSnapshot,
  ObservationSource,
} from '../../domain/calendar-observation.ts';
import type { TariffDayRange } from '../../domain/calendar-observation-provider.ts';
import type { LocalDate } from '../../domain/pivot-common.ts';
import { parseLocalDate, tariffDayAt, tariffDaysOf } from '../../domain/tariff-day-range.ts';

/**
 * Reader of the daily file of EDF's EJP days published by Selectra
 * (`calendrier-ejp-quotidien.csv`, Licence Ouverte 2.0). It takes the text of a
 * file already downloaded and makes no network call. See
 * docs/sources/selectra-ejp.md.
 */

/** Selectra reads EDF's announcements, so it is a mirror: its days need `acceptMirror`. */
export const SELECTRA_EJP_SOURCE: ObservationSource = {
  id: 'selectra-ejp',
  authority: 'MIRROR',
  uri: 'https://www.data.gouv.fr/datasets/historique-des-jours-ejp-dedf-depuis-2016',
  licence: 'etalab-2.0',
  attribution: "EDF, via Selectra (Historique des jours EJP d'EDF, data.gouv.fr)",
};

/** EDF's days on the mainland since 1 November 2016; other suppliers and zones have their own. */
const CALENDAR = 'FR_EJP';
const TIME_ZONE = 'Europe/Paris';
const DAY_STARTS_AT = '07:00';
/** Before, EDF had four zones with days of their own: another calendar. */
const FIRST_DAY = '2016-11-01';
/** The tariff allows no more in a season; EDF may place fewer, as in 2019-2020. */
const MAX_PEAK_DAYS = 22;
const HEADER = 'date,saison,jour_semaine,est_jour_ejp,jours_ejp_ecoules_saison';
const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

export interface SelectraEjpHistoryOptions {
  /** The tariff days to read, the last one excluded. */
  readonly range: TariffDayRange;
  /** When the file was downloaded, ISO 8601 with offset. */
  readonly retrievedAt: string;
  /**
   * The first day whose 0 is not trusted. The file also writes 0 for a day that
   * is not announced yet, and nobody documents for how long, so the caller
   * decides: a 0 before this day is a normal day, a later one is `UNKNOWN`. It
   * cannot be after the tariff day in progress at `retrievedAt`.
   */
  readonly normalDaysBefore: LocalDate;
  /** Identifies the file, for example its SHA-256. */
  readonly sourceRevision?: string;
}

export type SelectraEjpHistoryResult =
  | { readonly ok: true; readonly snapshot: CalendarObservationSnapshot }
  | { readonly ok: false; readonly message: string };

/**
 * One observation per day of the range: `PEAK`, `NORMAL`, or `UNKNOWN` for a
 * day that the file does not list (summer days included: it covers the
 * seasons only) or whose 0 is not trusted. Any malformed or contradictory row
 * refuses the whole file, also outside the range.
 */
export function readSelectraEjpHistory(
  csv: string,
  options: SelectraEjpHistoryOptions,
): SelectraEjpHistoryResult {
  const { range, retrievedAt, normalDaysBefore, sourceRevision } = options;
  const tariffDays = tariffDaysOf(range);
  if (tariffDays === undefined) {
    return refuse(`invalid tariff day range [${range.fromTariffDay}, ${range.toTariffDay}).`);
  }
  let inProgress: LocalDate;
  try {
    inProgress = tariffDayAt(retrievedAt, TIME_ZONE, DAY_STARTS_AT);
  } catch {
    return refuse('retrievedAt is not an ISO 8601 instant with offset.');
  }
  if (parseLocalDate(normalDaysBefore) === undefined) {
    return refuse('normalDaysBefore is not a date.');
  }
  if (normalDaysBefore > inProgress) {
    return refuse(
      `normalDaysBefore ${normalDaysBefore} is after ${inProgress}, the day in progress when the file was downloaded.`,
    );
  }
  const peakDays = readRows(csv, retrievedAt);
  if (typeof peakDays === 'string') return refuse(peakDays);

  const source = SELECTRA_EJP_SOURCE;
  const days = tariffDays.map((tariffDay): CalendarDayObservation => {
    const base = {
      calendar: CALENDAR,
      tariffDay,
      source,
      retrievedAt,
      ...(sourceRevision === undefined ? {} : { sourceRevision }),
    };
    const isPeak = peakDays.get(tariffDay);
    if (isPeak === true) return { ...base, status: 'CONFIRMED', value: 'PEAK' };
    if (isPeak === false && tariffDay < normalDaysBefore) {
      return { ...base, status: 'CONFIRMED', value: 'NORMAL' };
    }
    return { ...base, status: 'UNKNOWN' };
  });
  return {
    ok: true,
    snapshot: {
      calendar: CALENDAR,
      timeZone: TIME_ZONE,
      source,
      retrievedAt,
      days,
      findings: [],
    },
  };
}

const refuse = (message: string): SelectraEjpHistoryResult => ({ ok: false, message });

/** Whether each listed day is a peak day, or why the file is refused. */
function readRows(csv: string, retrievedAt: string): ReadonlyMap<LocalDate, boolean> | string {
  const lines = csv.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  if (lines[0] !== HEADER) return `the header is not "${HEADER}".`;

  // EDF announces a day on the eve at the earliest.
  const lastPossible = Temporal.Instant.from(retrievedAt)
    .toZonedDateTimeISO(TIME_ZONE)
    .toPlainDate()
    .add({ days: 1 })
    .toString();
  const days = new Map<LocalDate, boolean>();
  let previous: LocalDate = '';
  let season = '';
  let peaks = 0;
  for (const [index, line] of lines.entries()) {
    if (index === 0) continue;
    const where = `line ${index + 1}`;
    const fields = line.split(',');
    if (fields.length !== 5) return `${where} does not have 5 columns.`;
    const [day, rowSeason, weekday, flag, count] = fields as [
      string,
      string,
      string,
      string,
      string,
    ];
    const date = parseLocalDate(day);
    if (date === undefined) return `${where}: ${JSON.stringify(day)} is not a date.`;
    if (day <= previous) return `${where}: ${day} does not come after ${previous}.`;
    if (day < FIRST_DAY) return `${where}: ${day} is before ${FIRST_DAY}, when EDF had four zones.`;
    if (day > lastPossible) return `${where}: ${day} was not announced yet at ${retrievedAt}.`;
    if (date.month > 3 && date.month < 11) return `${where}: ${day} is outside the EJP season.`;
    const startYear = date.month >= 11 ? date.year : date.year - 1;
    if (rowSeason !== `${startYear}-${startYear + 1}`) {
      return `${where}: season ${JSON.stringify(rowSeason)} does not contain ${day}.`;
    }
    if (weekday !== WEEKDAYS[date.dayOfWeek - 1]) {
      return `${where}: ${day} is not a ${JSON.stringify(weekday)}.`;
    }
    if (flag !== '0' && flag !== '1') {
      return `${where}: est_jour_ejp is ${JSON.stringify(flag)}, neither 0 nor 1.`;
    }
    if (rowSeason !== season) {
      season = rowSeason;
      peaks = 0;
    }
    if (flag === '1') peaks += 1;
    if (peaks > MAX_PEAK_DAYS) {
      return `${where}: ${season} has more than ${MAX_PEAK_DAYS} peak days.`;
    }
    // The running count shows a peak day that the file lost.
    if (count !== String(peaks)) {
      return `${where}: ${JSON.stringify(count)} peak days counted in ${season}, the rows have ${peaks}.`;
    }
    days.set(day, flag === '1');
    previous = day;
  }
  if (days.size === 0) return 'the file lists no day.';
  return days;
}
