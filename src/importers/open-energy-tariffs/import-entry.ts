import { Decimal } from 'decimal.js';
import {
  marksLoss,
  type ConversionFinding,
  type ConversionReportSource,
  type FindingCategory,
} from '../../domain/conversion-report.ts';
import {
  lossless,
  partial,
  refused,
  withClassifiedWarnings,
  type ConversionResult,
  type UnmappedFeature,
} from '../../domain/conversion.ts';
import { decimalFromJsonNumber } from '../../domain/json-number.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import {
  LICENCE_NOT_STATED,
  PRICE_BASES,
  SPEC_VERSION,
  type DecimalString,
  type LocalDate,
  type PriceBasis,
  type TariffPlanProvenance,
  type YearlyPeriod,
} from '../../domain/pivot-common.ts';
import {
  DAYS_OF_WEEK,
  type CalendarReference,
  type ComponentGroup,
  type DayOfWeek,
  type EnergyDimension,
  type TariffElement,
  type Applicability,
  type TariffPlan,
} from '../../domain/tariff-plan.ts';

/**
 * Importer for one entry of the open-energy-tariffs catalogue
 * (https://github.com/botts7/open-energy-tariffs), canonical schema v1
 * (`schema/v1/tariff.schema.json`): `{ meta, tariff }`. See
 * docs/sources/open-energy-tariffs.md for the mapping.
 */

export const OPEN_ENERGY_TARIFFS_V1_FORMAT = 'open-energy-tariffs/v1';

/**
 * Namespace of the plan extension that carries the entry's fields the pivot
 * has no member for (band labels and roles, calendar names and links, region,
 * coverage, verification dates). Never required: no price depends on it.
 */
export const OPEN_ENERGY_TARIFFS_EXTENSION =
  'https://github.com/juherr/energy-tariff-ocpi/extensions/open-energy-tariffs/v1';

/**
 * Start of the version of an entry without `validFrom`, which the upstream
 * schema reads as "always" (tariff.schema.json:83). The pivot needs a first
 * effective date; this is the earliest four-digit one.
 */
const ALWAYS_FROM: LocalDate = '0001-01-01';

export interface OpenEnergyTariffsImportOptions {
  /**
   * Whether the entry's rates include taxes. The catalogue has no tax field,
   * so the caller states it; without it the import is `UNSUPPORTED`, with it
   * a `PRICE_BASIS_FROM_CALLER` assumption that does not lower the status
   * (ADR 0004).
   */
  readonly priceBasis?: PriceBasis;
  /** Commit SHA of the catalogue the entry was read from. */
  readonly revision?: string;
  /** Where the entry was retrieved from. */
  readonly uri?: string;
  /** When the entry was retrieved, an RFC 3339 instant. */
  readonly retrievedAt?: string;
}

const TOP_FIELDS = ['meta', 'tariff'];
const META_FIELDS = [
  'id',
  'schemaVersion',
  'country',
  'region',
  'regions',
  'distributor',
  'provider',
  'plan',
  'currency',
  'unit',
  'timezone',
  'source',
  'sourceUrl',
  'license',
  'contributor',
  'sourceId',
  'sourceUpdated',
  'updated',
  'verified',
  'verifiedAgainst',
  'notes',
  'coverage',
];
/** Meta fields mapped to plan members; the others travel in the extension. */
const MAPPED_META = new Set(['id', 'schemaVersion', 'provider', 'plan', 'currency', 'timezone']);
const TARIFF_FIELDS = [
  'kind',
  'validFrom',
  'supply',
  'import',
  'export',
  'controlledLoad',
  'seasons',
  'calendars',
  'demand',
];
const RATE_STRUCTURE_FIELDS = ['flatRate', 'bands', 'schedule'];
const BAND_FIELDS = ['id', 'name', 'role', 'rate', 'color', 'seasonRates', 'tiers'];
const INTERVAL_FIELDS = ['days', 'from', 'to', 'band', 'dayType'];
const DAY_TYPE_FIELDS = ['calendar', 'values'];
const CALENDAR_FIELDS = ['id', 'name', 'values', 'dayStartsAt', 'sourceUrl'];
const SEASON_FIELDS = ['id', 'name', 'from', 'to'];
const SOURCES = ['manual', 'cdr', 'urdb', 'provider', 'other'];
const LICENSES = ['CC0-1.0', 'CC-BY-4.0', 'other'];
/** Upstream slugs: `meta.id`, calendar ids and calendar values. */
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * The French Tempo calendar as the catalogue declares it, and as this
 * repository's calendar providers and Gladys importer name it.
 */
const TEMPO = {
  country: 'FR',
  timeZone: 'Europe/Paris',
  id: 'tempo',
  dayStartsAt: '06:00',
  values: ['blue', 'white', 'red'],
  calendarId: 'FR_TEMPO',
  /** Domains of RTE, which decides the colours. */
  publishers: ['services-rte.com', 'rte-france.com'],
} as const;

/** Upstream day names, Monday first like {@link DAYS_OF_WEEK}. */
const DAY_NAMES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
/** `weekend` is Saturday and Sunday upstream (packages/sdk-js/cost.mjs, `WE`). */
/** A Map, not an object: an input key such as `constructor` must not reach a prototype member. */
const DAY_SETS: ReadonlyMap<string, readonly number[]> = new Map([
  ['all', [0, 1, 2, 3, 4, 5, 6]],
  ['weekday', [0, 1, 2, 3, 4]],
  ['weekend', [5, 6]],
]);
const MINUTES_PER_DAY = 1440;

/** Attribution the AER requires for CDR data (upstream ATTRIBUTION.md, "AER"). */
const AER_ATTRIBUTION =
  "Australian energy plan data via the AER's public Consumer Data Right (CDR) Product " +
  'Reference Data API. © Australian Energy Regulator / retailers. Not endorsed by the AER.';
const AER_TERMS =
  'AER CDR Product Reference Data: public data without an open licence; attribution to the ' +
  'AER required (open-energy-tariffs ATTRIBUTION.md)';
const OTHER_TERMS =
  'Terms other than CC0-1.0 and CC-BY-4.0, stated only in the entry notes ' +
  '(open-energy-tariffs meta.license "other")';

/** Input the importer cannot represent; caught and reported, never thrown to the caller. */
class UnsupportedInput extends Error {
  constructor(readonly finding: ConversionFinding) {
    super(finding.detail);
  }
}

const MALFORMED = ['MALFORMED_FIELD', 'UNMAPPED_FIELD'] as const;

/** `ASSUMPTION` codes that set a price, so the result cannot be `LOSSLESS` (§12.3). */
const PRICE_SETTING_ASSUMPTIONS: ReadonlySet<string> = new Set([
  'EQUAL_BOUNDS_WHOLE_DAY',
  'SEASON_END_MONTH_INCLUDED',
]);

function fail(
  [code, category]: readonly [string, FindingCategory],
  path: string,
  detail: string,
): never {
  throw new UnsupportedInput({ code, category, path, detail });
}

/**
 * Imports one open-energy-tariffs v1 entry as an OETM 0.1 tariff plan. Never
 * throws: malformed input, or a feature that would misprice (consumption
 * tiers), yields an `UNSUPPORTED` result. A plan is at best
 * `PARTIAL`: the tax basis comes from the caller, an assumption that sets
 * every price (§12.3). Features dropped without changing an import price
 * (controlled load, demand, an export structure it cannot map) are reported as unmapped. Every warning is
 * classified.
 */
export function importOpenEnergyTariffsEntry(
  entry: unknown,
  options: OpenEnergyTariffsImportOptions = {},
): ConversionResult<TariffPlan> {
  try {
    // A caller outside TypeScript may pass null or a primitive: read it as no options.
    return importOrFail(entry, isRecord(options) ? options : {});
  } catch (error) {
    if (error instanceof UnsupportedInput) return refused<TariffPlan>([error.finding]);
    throw error;
  }
}

/**
 * The `source` of the conversion report of `entry`, read as far as the entry
 * allows: an entry without an id gets `unknown`, one without a known licence
 * {@link LICENCE_NOT_STATED}.
 */
export function openEnergyTariffsReportSource(
  entry: unknown,
  revision?: string,
): ConversionReportSource {
  const meta = isRecord(entry) && isRecord(entry.meta) ? entry.meta : {};
  const id = typeof meta.id === 'string' && meta.id !== '' ? meta.id : 'unknown';
  return {
    format: OPEN_ENERGY_TARIFFS_V1_FORMAT,
    sourceId: id,
    ...(revision === undefined ? {} : { revision }),
    licence:
      typeof meta.license === 'string' && LICENSES.includes(meta.license)
        ? licenceOf(meta.license, meta.source).licence
        : LICENCE_NOT_STATED,
  };
}

interface Band {
  readonly id: string;
  readonly rate: DecimalString;
  /** Rates that replace `rate` in some months; empty when it applies all year. */
  readonly seasonRates: readonly SeasonRate[];
}

interface SeasonRate {
  readonly season: string;
  /** 0-indexed months. */
  readonly months: readonly number[];
  readonly rate: DecimalString;
}

function importOrFail(
  entry: unknown,
  options: OpenEnergyTariffsImportOptions,
): ConversionResult<TariffPlan> {
  if (!isRecord(entry) || !isRecord(entry.meta) || !isRecord(entry.tariff)) {
    fail(
      ['NOT_AN_ENTRY', 'UNSUPPORTED_FEATURE'],
      '',
      'The value is not an open-energy-tariffs entry: an object with a meta and a tariff object.',
    );
  }
  closed(entry, TOP_FIELDS, '');
  const meta = entry.meta;
  const tariff = entry.tariff;
  closed(meta, META_FIELDS, '/meta');
  closed(tariff, TARIFF_FIELDS, '/tariff');

  if (meta.schemaVersion !== '1') {
    fail(
      ['UNSUPPORTED_SCHEMA_VERSION', 'UNSUPPORTED_FEATURE'],
      '/meta/schemaVersion',
      `Entry schemaVersion ${JSON.stringify(meta.schemaVersion)} is not "1".`,
    );
  }
  const id = text(meta, 'id', '/meta');
  if (!SLUG.test(id)) {
    fail(MALFORMED, '/meta/id', `meta.id ${JSON.stringify(id)} is not a lowercase slug.`);
  }
  const provider = text(meta, 'provider', '/meta');
  const name = text(meta, 'plan', '/meta');
  const currency = text(meta, 'currency', '/meta');
  if (!/^[A-Z]{3}$/.test(currency)) {
    fail(MALFORMED, '/meta/currency', `meta.currency ${currency} is not an ISO 4217 code.`);
  }
  const source = text(meta, 'source', '/meta');
  if (!SOURCES.includes(source)) {
    fail(MALFORMED, '/meta/source', `Unknown meta.source ${JSON.stringify(source)}.`);
  }
  const license = text(meta, 'license', '/meta');
  if (!LICENSES.includes(license)) {
    fail(MALFORMED, '/meta/license', `Unknown meta.license ${JSON.stringify(license)}.`);
  }
  localDate(meta.updated, '/meta/updated');
  if (meta.unit !== undefined && meta.unit !== 'kWh') {
    fail(
      ['UNSUPPORTED_UNIT', 'UNSUPPORTED_FEATURE'],
      '/meta/unit',
      `Rates per ${JSON.stringify(meta.unit)} are not rates per kWh.`,
    );
  }
  const timeZone = timeZoneOf(meta.timezone);
  const priceBasis = options.priceBasis;
  if (priceBasis === undefined || !PRICE_BASES.includes(priceBasis)) {
    fail(
      ['PRICE_BASIS_NOT_STATED', 'MISSING_DATA'],
      '',
      'An open-energy-tariffs entry has no tax field; the caller must state whether its ' +
        'rates include taxes (options.priceBasis).',
    );
  }

  checkCallerMetadata(options);

  const kind = tariff.kind;
  if (kind !== 'flat' && kind !== 'tou' && kind !== 'daytype') {
    fail(MALFORMED, '/tariff/kind', `Unknown tariff.kind ${JSON.stringify(kind)}.`);
  }
  if (kind !== 'daytype' && tariff.calendars !== undefined) {
    fail(
      ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
      '/tariff/calendars',
      `A ${kind} entry also declares day calendars.`,
    );
  }
  const calendars =
    kind === 'daytype'
      ? parseCalendars(tariff.calendars, id, meta.country, timeZone)
      : new Map<string, Calendar>();
  const from =
    tariff.validFrom === undefined ? ALWAYS_FROM : localDate(tariff.validFrom, '/tariff/validFrom');

  const warnings: ConversionFinding[] = [
    {
      code: 'PRICE_BASIS_FROM_CALLER',
      category: 'ASSUMPTION',
      detail: `The entry states no tax basis; ${priceBasis} is the caller's statement.`,
    },
    // Every rate of the schema is a JSON number, and an entry always has an import rate.
    decimalFromJsonNumber('open-energy-tariffs', '/tariff'),
  ];
  if (tariff.validFrom === undefined) {
    warnings.push({
      code: 'VALID_FROM_NOT_STATED',
      category: 'ASSUMPTION',
      path: '/tariff',
      detail:
        'The entry has no validFrom, which upstream reads as "always"; the version is ' +
        `effective from ${ALWAYS_FROM}.`,
    });
  }

  const seasons = seasonsOf(tariff.seasons);
  const { group: energy, calendar } = energyGroup(
    IMPORT,
    kind,
    tariff.import,
    calendars,
    seasons ?? [],
    warnings,
  );
  if (calendar !== undefined) warnings.push(calendarIdentity(calendar));
  const groups: ComponentGroup[] = [energy];
  if (tariff.supply !== undefined) {
    const supply = record(tariff.supply, '/tariff/supply');
    closed(supply, ['daily'], '/tariff/supply');
    groups.push({
      id: 'supply-group',
      composition: 'EXCLUSIVE',
      elements: [
        {
          id: 'supply',
          priceComponents: [
            {
              dimension: 'SUBSCRIPTION',
              price: rate(supply.daily, '/tariff/supply/daily'),
              period: 'DAY',
            },
          ],
        },
      ],
    });
  }

  const feedIn = feedInGroup(tariff, calendars, seasons ?? [], calendar, warnings);
  if (feedIn.group !== undefined) groups.push(feedIn.group);

  const unmapped = [...feedIn.dropped, ...droppedFeatures(tariff), ...seasonVariant(id)];
  const licence = licenceOf(license, source);
  if (licence.finding !== undefined) warnings.push(licence.finding);

  const { applicability, findings: textOnly } = applicabilityOf(meta);
  warnings.push(...textOnly);
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id,
    provider: { name: provider },
    name,
    currency,
    timeZone,
    priceBasis,
    calendarReferences: calendar === undefined ? [] : [calendar.reference],
    ...(applicability === undefined ? {} : { applicability }),
    versions: [{ id: `${id}@${from}`, effective: { from }, componentGroups: groups }],
    provenance: provenance(meta, id, licence, options),
    extensions: { [OPEN_ENERGY_TARIFFS_EXTENSION]: extension(meta, tariff, seasons) },
  };
  // An assumption that sets a price makes it PARTIAL (§12.3): the caller's tax
  // basis decides what every rate means, and equal bounds paint a whole day.
  const pricedAssumption = warnings.some((w) => PRICE_SETTING_ASSUMPTIONS.has(w.code));
  const isPartial = unmapped.length > 0 || pricedAssumption || warnings.some(marksLoss);
  return withClassifiedWarnings(
    (details) => (isPartial ? partial(plan, unmapped, details) : lossless(plan, details)),
    warnings,
  );
}

/** A declared day calendar and the pivot name of each of its values. */
interface Calendar {
  readonly id: string;
  readonly path: string;
  readonly reference: CalendarReference;
  readonly values: ReadonlyMap<string, string>;
}

/**
 * The calendars a daytype entry declares. An observation matches a plan by
 * exact calendar id and value (§4.2), so the Tempo calendar takes the
 * `FR_TEMPO` names, only when its whole declaration is that of Tempo and its
 * `sourceUrl` is RTE's: a calendar id is local to its entry, and another
 * signal of the same shape must not be priced with RTE's colours. Any other
 * calendar keeps its values under an id scoped to the entry, so that the
 * observations of one entry's calendar never price another entry.
 */
function parseCalendars(
  value: unknown,
  entryId: string,
  country: unknown,
  timeZone: string,
): ReadonlyMap<string, Calendar> {
  if (!Array.isArray(value) || value.length === 0) {
    fail(MALFORMED, '/tariff/calendars', 'A daytype entry needs a non-empty calendars array.');
  }
  const calendars = new Map<string, Calendar>();
  value.forEach((item: unknown, index) => {
    const path = `/tariff/calendars/${index}`;
    const calendar = record(item, path);
    closed(calendar, CALENDAR_FIELDS, path);
    const id = text(calendar, 'id', path);
    if (!SLUG.test(id)) {
      fail(MALFORMED, `${path}/id`, `Calendar id ${JSON.stringify(id)} is not a lowercase slug.`);
    }
    if (calendars.has(id)) fail(MALFORMED, `${path}/id`, `Calendar id ${id} is repeated.`);
    text(calendar, 'name', path);
    if (calendar.sourceUrl !== undefined) text(calendar, 'sourceUrl', path);
    const values = slugs(calendar.values, `${path}/values`);
    if (values.length < 2) {
      fail(MALFORMED, `${path}/values`, `Calendar ${id} declares fewer than two values.`);
    }
    const dayStartsAt = clock(minutes(calendar.dayStartsAt, `${path}/dayStartsAt`, false));
    const isTempo =
      country === TEMPO.country &&
      timeZone === TEMPO.timeZone &&
      id === TEMPO.id &&
      dayStartsAt === TEMPO.dayStartsAt &&
      isPublishedByRte(calendar.sourceUrl) &&
      values.length === TEMPO.values.length &&
      TEMPO.values.every((v) => values.includes(v));
    const names = new Map(values.map((v) => [v, isTempo ? v.toUpperCase() : v]));
    calendars.set(id, {
      id,
      path,
      reference: {
        calendarId: isTempo ? TEMPO.calendarId : `open-energy-tariffs/${entryId}/${id}`,
        dayStartsAt,
        values: [...names.values()],
      },
      values: names,
    });
  });
  return calendars;
}

function isPublishedByRte(sourceUrl: unknown): boolean {
  if (typeof sourceUrl !== 'string' || !URL.canParse(sourceUrl)) return false;
  const { protocol, hostname } = new URL(sourceUrl);
  return (
    protocol === 'https:' &&
    TEMPO.publishers.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))
  );
}

/** How the calendar of the plan is named, which decides the observations that match it. */
function calendarIdentity({ id, path, reference }: Calendar): ConversionFinding {
  const { calendarId, values } = reference;
  return calendarId !== TEMPO.calendarId
    ? {
        code: 'CALENDAR_ID_SCOPED',
        category: 'ASSUMPTION',
        path,
        detail:
          `Calendar "${id}" is not identified as a known one, and its id is local to the entry; ` +
          `it is named ${calendarId}, and only observations published under that id apply.`,
      }
    : {
        code: 'CALENDAR_IDENTIFIED',
        category: 'ASSUMPTION',
        path,
        detail:
          `Calendar "${id}" of this French entry, with its values, day start and RTE source, is ` +
          `read as ${calendarId}, whose values are written ${values.join(', ')}.`,
      };
}

/** A non-empty array of distinct slugs. */
function slugs(value: unknown, path: string): string[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every((v): v is string => typeof v === 'string' && SLUG.test(v)) ||
    new Set(value).size !== value.length
  ) {
    fail(MALFORMED, path, 'The value is not a non-empty list of distinct lowercase slugs.');
  }
  return value;
}

/** One of the two rate structures of an entry, and how its prices are written. */
interface Side {
  readonly path: string;
  readonly groupId: string;
  /** First part of every element id. */
  readonly prefix: string;
  readonly dimension: EnergyDimension;
  /** The OETM price of an upstream rate. */
  readonly price: (rate: DecimalString) => DecimalString;
}

const IMPORT: Side = {
  path: '/tariff/import',
  groupId: 'energy-group',
  prefix: 'import',
  dimension: 'ENERGY',
  price: (rate) => rate,
};

/**
 * Upstream sells the exported energy at a non-negative rate; an OETM price is
 * what the customer pays (§9.4), so the remuneration is negative. Zero has no sign.
 */
const EXPORT: Side = {
  path: '/tariff/export',
  groupId: 'feed-in-group',
  prefix: 'export',
  dimension: 'FEED_IN_ENERGY',
  price: (rate) => (new Decimal(rate).isZero() ? rate : `-${rate}`),
};

/** The group of a rate structure, and the calendar its elements read, if any. */
interface MappedStructure {
  readonly group: ComponentGroup;
  readonly calendar?: Calendar;
}

function energyGroup(
  side: Side,
  kind: 'flat' | 'tou' | 'daytype',
  value: unknown,
  calendars: ReadonlyMap<string, Calendar>,
  seasons: readonly Season[],
  warnings: ConversionFinding[],
): MappedStructure {
  const structure = record(value, side.path);
  closed(structure, RATE_STRUCTURE_FIELDS, side.path);
  if (kind === 'flat') {
    if (structure.bands !== undefined || structure.schedule !== undefined) {
      fail(
        ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
        side.path,
        'A flat entry also carries bands or a schedule.',
      );
    }
    const price = rate(structure.flatRate, `${side.path}/flatRate`);
    return {
      group: {
        id: side.groupId,
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: `${side.prefix}-flat`,
            priceComponents: [{ dimension: side.dimension, price: side.price(price) }],
          },
        ],
      },
    };
  }
  if (structure.flatRate !== undefined) {
    fail(
      ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
      `${side.path}/flatRate`,
      `A ${kind} entry also carries a flat rate.`,
    );
  }
  const bands = parseBands(side, structure.bands, seasonMonths(seasons));
  const seasonal = [...bands.values()].findIndex((band) => band.seasonRates.length > 0);
  if (seasonal !== -1) {
    const path = `${side.path}/bands/${seasonal}/seasonRates`;
    if (kind === 'daytype') {
      fail(
        ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
        path,
        'A daytype entry cannot have season rates (packages/sdk-js/daytype.mjs, dayTypeIssues).',
      );
    }
    warnings.push({
      code: 'SEASON_END_MONTH_INCLUDED',
      category: 'ASSUMPTION',
      path: '/tariff/seasons',
      detail:
        'The schema does not say whether a season includes its "to" month; it is read as ' +
        'included, as in the Taipower entries of the catalogue, where 5 to 8 is June to September.',
    });
  }
  const calendar =
    kind === 'daytype' ? calendarOfSchedule(side, structure.schedule, calendars) : undefined;
  return {
    group: {
      id: side.groupId,
      composition: 'EXCLUSIVE',
      elements: scheduleElements(side, structure.schedule, bands, calendar, warnings),
    },
    ...(calendar === undefined ? {} : { calendar }),
  };
}

/**
 * The one calendar the intervals of a daytype schedule read. Upstream
 * supports one per plan (packages/sdk-js/daytype.mjs, `dayTypeIssues`), and
 * so does a 0.1 resolver (ETP-SEM-026).
 */
function calendarOfSchedule(
  side: Side,
  schedule: unknown,
  calendars: ReadonlyMap<string, Calendar>,
): Calendar {
  let used: Calendar | undefined;
  (Array.isArray(schedule) ? schedule : []).forEach((interval: unknown, index) => {
    if (!isRecord(interval) || interval.dayType === undefined) return;
    const path = `${side.path}/schedule/${index}/dayType`;
    const dayType = record(interval.dayType, path);
    closed(dayType, DAY_TYPE_FIELDS, path);
    const id = text(dayType, 'calendar', path);
    const calendar = calendars.get(id);
    if (calendar === undefined) {
      fail(
        ['UNKNOWN_CALENDAR', 'MISSING_DATA'],
        `${path}/calendar`,
        `No calendar has the id ${id}.`,
      );
    }
    slugs(dayType.values, `${path}/values`).forEach((value, position) => {
      if (calendar.values.has(value)) return;
      fail(
        ['UNKNOWN_CALENDAR_VALUE', 'MISSING_DATA'],
        `${path}/values/${position}`,
        `Calendar ${id} does not declare the value ${value}.`,
      );
    });
    if (used !== undefined && used !== calendar) {
      fail(
        ['MULTIPLE_CALENDARS', 'UNSUPPORTED_FEATURE'],
        `${side.path}/schedule`,
        `The schedule reads the calendars ${used.id} and ${id}; OETM 0.1 resolves one per plan.`,
      );
    }
    used = calendar;
  });
  if (used === undefined) {
    fail(
      ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
      `${side.path}/schedule`,
      'No interval of a daytype entry has a dayType.',
    );
  }
  return used;
}

function parseBands(
  side: Side,
  value: unknown,
  seasons: ReadonlyMap<string, readonly number[]>,
): ReadonlyMap<string, Band> {
  if (!Array.isArray(value) || value.length === 0) {
    fail(MALFORMED, `${side.path}/bands`, 'A banded entry needs a non-empty bands array.');
  }
  const bands = new Map<string, Band>();
  value.forEach((item: unknown, index) => {
    const path = `${side.path}/bands/${index}`;
    const band = record(item, path);
    closed(band, BAND_FIELDS, path);
    const id = text(band, 'id', path);
    text(band, 'name', path);
    if (band.tiers !== undefined && (!Array.isArray(band.tiers) || band.tiers.length > 0)) {
      fail(
        ['CONSUMPTION_TIERS', 'UNSUPPORTED_FEATURE'],
        `${path}/tiers`,
        `Band ${id} prices by cumulative consumption tiers, which this importer does not map yet.`,
      );
    }
    if (bands.has(id)) fail(MALFORMED, `${path}/id`, `Band id ${id} is repeated.`);
    bands.set(id, {
      id,
      rate: rate(band.rate, `${path}/rate`),
      seasonRates: seasonRatesOf(band.seasonRates, `${path}/seasonRates`, seasons),
    });
  });
  return bands;
}

/** The rates of a band by season, whose seasons must not share a month. */
function seasonRatesOf(
  value: unknown,
  path: string,
  seasons: ReadonlyMap<string, readonly number[]>,
): SeasonRate[] {
  if (value === undefined) return [];
  const taken = new Map<number, string>();
  return Object.entries(record(value, path)).map(([season, seasonRate]) => {
    const where = path + jsonPointer(season);
    const months = seasons.get(season);
    if (months === undefined) {
      fail(['UNKNOWN_SEASON', 'MISSING_DATA'], where, `No season has the id ${season}.`);
    }
    for (const month of months) {
      const other = taken.get(month);
      if (other !== undefined) {
        fail(
          ['OVERLAPPING_SEASONS', 'UNSUPPORTED_FEATURE'],
          where,
          `Seasons ${other} and ${season} share month ${month}, and the schema does not say ` +
            'which rate applies.',
        );
      }
      taken.set(month, season);
    }
    return { season, months, rate: rate(seasonRate, where) };
  });
}

interface BandPrice {
  /** Season of the price; absent for the default rate. */
  readonly season?: string;
  readonly yearlyPeriods?: readonly YearlyPeriod[];
  readonly rate: DecimalString;
}

/** The prices of a band over the year: each season's, then the default in the other months. */
function bandPrices({ rate: defaultRate, seasonRates }: Band): BandPrice[] {
  if (seasonRates.length === 0) return [{ rate: defaultRate }];
  const seasonal = new Set(seasonRates.flatMap((s) => s.months));
  const others = MONTHS.filter((month) => !seasonal.has(month));
  return [
    ...seasonRates.map(({ season, months, rate: price }) => ({
      season,
      ...yearlyPeriodsOf(months),
      rate: price,
    })),
    ...(others.length === 0 ? [] : [{ ...yearlyPeriodsOf(others), rate: defaultRate }]),
  ];
}

const MONTHS: readonly number[] = Array.from({ length: 12 }, (_, month) => month);

/** One yearly period per run of consecutive months; no condition for the whole year. */
function yearlyPeriodsOf(months: readonly number[]): { yearlyPeriods?: YearlyPeriod[] } {
  if (months.length === 12) return {};
  const held = new Set(months);
  const firstDay = (month: number) => `${String((month % 12) + 1).padStart(2, '0')}-01`;
  return {
    yearlyPeriods: MONTHS.filter((m) => held.has(m) && !held.has((m + 11) % 12)).map((from) => {
      let to = from;
      while (held.has(to % 12)) to++;
      return { from: firstDay(from), to: firstDay(to) };
    }),
  };
}

interface PaintedElement {
  readonly band: Band;
  /** Upstream calendar value the element is restricted to; absent for every day. */
  readonly value: string | undefined;
  readonly days: readonly number[];
  readonly windows: [number, number][];
}

/**
 * The windows one band paints on each day, for one calendar value or for all,
 * with the first interval that paints it.
 */
interface PaintedBand {
  readonly band: Band;
  readonly value: string | undefined;
  readonly days: Map<number, { readonly first: number; readonly windows: [number, number][] }>;
}

/**
 * One element per (band, calendar value, window set): a band's windows are merged day by
 * day, so one band listed under day sets that intersect is one price over
 * the union of its windows (#144), then the days whose merged windows are
 * identical share an element. Elements follow the first schedule interval
 * that paints them, then their first day. Windows crossing midnight are
 * split (ETP-SEM-012); uncovered minutes are reported, never filled. An
 * interval listing several calendar values gives one element per value; one
 * without `dayType` gives an element without a calendar condition.
 */
function scheduleElements(
  side: Side,
  value: unknown,
  bands: ReadonlyMap<string, Band>,
  calendar: Calendar | undefined,
  warnings: ConversionFinding[],
): TariffElement[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail(MALFORMED, `${side.path}/schedule`, 'A banded entry needs a non-empty schedule.');
  }
  const painted = new Map<string, PaintedBand>();
  value.forEach((item: unknown, index) => {
    const path = `${side.path}/schedule/${index}`;
    const interval = record(item, path);
    closed(interval, INTERVAL_FIELDS, path);
    const bandId = text(interval, 'band', path);
    const band = bands.get(bandId);
    if (band === undefined) {
      fail(['UNKNOWN_BAND', 'MISSING_DATA'], `${path}/band`, `No band has the id ${bandId}.`);
    }
    if (calendar === undefined && interval.dayType !== undefined) {
      fail(
        ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
        `${path}/dayType`,
        'Only an interval of a daytype entry may depend on a day calendar.',
      );
    }
    // Checked by calendarOfSchedule.
    const values =
      interval.dayType === undefined
        ? [undefined]
        : (interval.dayType as { values: readonly string[] }).values;
    const days = daysOf(interval.days, `${path}/days`);
    const start = minutes(interval.from, `${path}/from`, false);
    const end = minutes(interval.to, `${path}/to`, true);
    const windows: [number, number][] = [];
    if (start === end) {
      warnings.push({
        code: 'EQUAL_BOUNDS_WHOLE_DAY',
        category: 'ASSUMPTION',
        path,
        detail:
          `Interval ${interval.from as string}-${interval.to as string} has equal bounds, which ` +
          'the schema leaves undefined; it is read as the whole day, as the upstream SDK ' +
          '(packages/sdk-js/cost.mjs, hourlyRates) paints it.',
      });
      windows.push([0, MINUTES_PER_DAY]);
    } else if (start < end) {
      windows.push([start, end]);
    } else {
      windows.push([start, MINUTES_PER_DAY]);
      if (end > 0) windows.push([0, end]);
    }
    for (const value of values) {
      const key = JSON.stringify([bandId, value]);
      const byDay = painted.get(key) ?? { band, value, days: new Map() };
      for (const day of days) {
        const painting = byDay.days.get(day) ?? { first: index, windows: [] };
        painting.windows.push(...windows);
        byDay.days.set(day, painting);
      }
      painted.set(key, byDay);
    }
  });

  const elements = regroup(painted.values());
  checkCoverage(side, elements, calendar, warnings);
  if (calendar !== undefined && elements.some((e) => e.value === undefined)) {
    warnings.push({
      code: 'UNCONDITIONAL_PRICE_NEEDS_CALENDAR',
      category: 'UNSUPPORTED_FEATURE',
      path: `${side.path}/schedule`,
      detail:
        `Intervals without dayType are priced upstream whatever the value of ${calendar.id}; in ` +
        'OETM 0.1 a day whose value is missing or undeclared leaves its whole group unpriced ' +
        '(§7.2), these intervals included.',
    });
  }
  const ids = new Set<string>();
  return elements.flatMap(({ band, value: calendarValue, days, windows }) =>
    bandPrices(band).map(({ season, yearlyPeriods, rate: price }) => {
      const id = [side.prefix, band.id, calendarValue, season, dayKey(days)]
        .filter((part) => part !== undefined)
        .join('-');
      if (ids.has(id)) {
        fail(MALFORMED, `${side.path}/bands`, `Two sets of intervals give the element id ${id}.`);
      }
      ids.add(id);
      return {
        id,
        conditions: {
          ...(calendar === undefined || calendarValue === undefined
            ? {}
            : {
                calendarValue: {
                  calendarId: calendar.reference.calendarId,
                  value: calendar.values.get(calendarValue)!,
                },
              }),
          ...(yearlyPeriods === undefined ? {} : { yearlyPeriods }),
          ...(days.length === 7
            ? {}
            : { daysOfWeek: days.map((day) => DAYS_OF_WEEK[day] as DayOfWeek) }),
          timeWindows: windows.map(([s, e]) => ({ start: clock(s), end: clock(e) })),
        },
        priceComponents: [{ dimension: side.dimension, price: side.price(price) }],
      };
    }),
  );
}

function regroup(bands: Iterable<PaintedBand>): PaintedElement[] {
  const groups: (PaintedElement & { first: number; days: number[] })[] = [];
  for (const { band, value, days } of bands) {
    const byWindows = new Map<string, PaintedElement & { first: number; days: number[] }>();
    for (const day of [...days.keys()].sort((a, b) => a - b)) {
      const { first, windows } = days.get(day)!;
      const merged = mergeWindows(windows);
      const key = merged.join(';');
      const group = byWindows.get(key);
      if (group === undefined) {
        const created = { band, value, days: [day], windows: merged, first };
        byWindows.set(key, created);
        groups.push(created);
      } else {
        group.days.push(day);
        group.first = Math.min(group.first, first);
      }
    }
  }
  return groups
    .sort((a, b) => a.first - b.first || a.days[0]! - b.days[0]!)
    .map(({ band, value, days, windows }) => ({ band, value, days, windows }));
}

function mergeWindows(windows: readonly [number, number][]): [number, number][] {
  const merged: [number, number][] = [];
  for (const [start, end] of [...windows].sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

interface Coverage {
  /** First minute two elements claim. */
  readonly overlap?: string;
  /** Minutes no element claims, `mon,tue: 06:00-22:00`. */
  readonly holes: readonly string[];
}

/**
 * Checks the week of every value of the calendar, or the one week of an
 * entry without calendar: a minute two elements claim is an overlap (an
 * `AMBIGUOUS_COMPONENTS` gap once resolved), a minute none claims a hole (a
 * `NO_APPLICABLE_COMPONENT` gap).
 */
function checkCoverage(
  side: Side,
  elements: readonly PaintedElement[],
  calendar: Calendar | undefined,
  warnings: ConversionFinding[],
): void {
  const holes: string[] = [];
  let overlap: string | undefined;
  for (const value of calendar === undefined ? [undefined] : calendar.values.keys()) {
    const week = coverageOf(elements.filter((e) => e.value === undefined || e.value === value));
    const label = value === undefined ? '' : `${calendar!.id}=${value} `;
    holes.push(...week.holes.map((hole) => label + hole));
    if (week.overlap !== undefined) overlap ??= label + week.overlap;
  }
  if (overlap !== undefined) {
    warnings.push({
      code: 'OVERLAPPING_INTERVALS',
      category: 'UNSUPPORTED_FEATURE',
      path: `${side.path}/schedule`,
      detail:
        `Intervals of different bands overlap (first at ${overlap}); the upstream SDK lets the ` +
        'last one win, an order the EXCLUSIVE group does not carry.',
    });
  }
  if (holes.length > 0) {
    warnings.push({
      code: 'SCHEDULE_NOT_COVERED',
      category: 'MISSING_DATA',
      path: `${side.path}/schedule`,
      detail: `The schedule prices no band over ${holes.join('; ')}; these spans stay unpriced.`,
    });
  }
}

/** Paints every minute of one week with the element that claims it. */
function coverageOf(elements: readonly PaintedElement[]): Coverage {
  const week = Array.from({ length: 7 }, () => new Int32Array(MINUTES_PER_DAY).fill(-1));
  let overlap: string | undefined;
  elements.forEach((element, index) => {
    for (const day of element.days) {
      const minutesOfDay = week[day]!;
      for (const [start, end] of element.windows) {
        for (let minute = start; minute < end; minute++) {
          if (minutesOfDay[minute] !== -1 && overlap === undefined) {
            overlap = `${DAY_NAMES[day]} ${clock(minute)}`;
          }
          minutesOfDay[minute] = index;
        }
      }
    }
  });
  const byHoles = new Map<string, string[]>();
  week.forEach((minutesOfDay, day) => {
    const ranges = uncovered(minutesOfDay);
    if (ranges === '') return;
    byHoles.set(ranges, [...(byHoles.get(ranges) ?? []), DAY_NAMES[day]!]);
  });
  return {
    ...(overlap === undefined ? {} : { overlap }),
    holes: [...byHoles].map(([ranges, days]) => `${days.join(',')}: ${ranges}`),
  };
}

function uncovered(minutesOfDay: Int32Array): string {
  const ranges: string[] = [];
  let start: number | undefined;
  for (let minute = 0; minute <= MINUTES_PER_DAY; minute++) {
    const free = minute < MINUTES_PER_DAY && minutesOfDay[minute] === -1;
    if (free && start === undefined) start = minute;
    if (!free && start !== undefined) {
      ranges.push(`${clock(start)}-${clock(minute)}`);
      start = undefined;
    }
  }
  return ranges.join(', ');
}

function daysOf(value: unknown, path: string): number[] {
  if (typeof value === 'string') {
    const set = DAY_SETS.get(value);
    if (set === undefined) fail(MALFORMED, path, `Unknown day set ${JSON.stringify(value)}.`);
    return [...set];
  }
  if (!Array.isArray(value) || value.length === 0) {
    fail(MALFORMED, path, 'days is neither a day set nor a non-empty list of days.');
  }
  const days = value.map((day: unknown) => {
    const index = DAY_NAMES.indexOf(day as (typeof DAY_NAMES)[number]);
    if (index === -1) fail(MALFORMED, path, `Unknown day ${JSON.stringify(day)}.`);
    return index;
  });
  return [...new Set(days)].sort((a, b) => a - b);
}

function dayKey(days: readonly number[]): string {
  for (const [name, set] of DAY_SETS) {
    if (set.join() === days.join()) return name;
  }
  return days.map((day) => DAY_NAMES[day]).join('-');
}

/** Minutes since midnight of an upstream `HH:MM`; `24:00` only as an end. */
function minutes(value: unknown, path: string, isEnd: boolean): number {
  const match = typeof value === 'string' ? /^([01]\d|2[0-4]):([0-5]\d)$/.exec(value) : null;
  const total = match === null ? NaN : Number(match[1]) * 60 + Number(match[2]);
  if (!(total <= MINUTES_PER_DAY) || (!isEnd && total === MINUTES_PER_DAY)) {
    fail(MALFORMED, path, `${JSON.stringify(value)} is not a local time HH:MM up to 24:00.`);
  }
  return total;
}

function clock(total: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

/**
 * The group of the feed-in (export) structure. `tariff.kind` describes the
 * import one: an export structure is flat when it states a `flatRate`. One
 * this importer cannot map is dropped with the reason, and the import prices
 * are kept; only a value that is not an object refuses the entry.
 */
function feedInGroup(
  tariff: Record<string, unknown>,
  calendars: ReadonlyMap<string, Calendar>,
  seasons: readonly Season[],
  importCalendar: Calendar | undefined,
  warnings: ConversionFinding[],
): { readonly group?: ComponentGroup; readonly dropped: readonly UnmappedFeature[] } {
  if (tariff.export === undefined) return { dropped: [] };
  const structure = record(tariff.export, EXPORT.path);
  const intervals: unknown[] = Array.isArray(structure.schedule) ? structure.schedule : [];
  const kind =
    structure.flatRate !== undefined
      ? 'flat'
      : intervals.some((i) => isRecord(i) && i.dayType !== undefined)
        ? 'daytype'
        : 'tou';
  // Those of a structure that ends up dropped speak of nothing in the plan.
  const own: ConversionFinding[] = [];
  try {
    const { group, calendar } = energyGroup(EXPORT, kind, structure, calendars, seasons, own);
    if (calendar !== undefined && calendar !== importCalendar) {
      fail(
        ['MULTIPLE_CALENDARS', 'UNSUPPORTED_FEATURE'],
        `${EXPORT.path}/schedule`,
        `The export schedule reads the calendar ${calendar.id}, which the import schedule does ` +
          'not; OETM 0.1 resolves one calendar per plan.',
      );
    }
    // Both sides read the same seasons, whose assumption is stated once.
    const stated = new Set(warnings.map(({ code, path }) => `${code} ${path}`));
    warnings.push(...own.filter(({ code, path }) => !stated.has(`${code} ${path}`)));
    return { group, dropped: [] };
  } catch (error) {
    if (!(error instanceof UnsupportedInput)) throw error;
    const { code, path, detail } = error.finding;
    return {
      dropped: [
        {
          code: 'OTHER',
          category: 'UNSUPPORTED_FEATURE',
          source: 'tariff.export',
          path: path ?? EXPORT.path,
          detail: `The feed-in (export) rate structure is not carried (${code}): ${detail}`,
        },
      ],
    };
  }
}

/**
 * Features dropped without changing an import price. A member that is present
 * but malformed is refused: reading it as absent would drop it silently.
 */
function droppedFeatures(tariff: Record<string, unknown>): UnmappedFeature[] {
  const dropped: UnmappedFeature[] = [];
  const controlledLoad = optionalRecords(tariff.controlledLoad, '/tariff/controlledLoad');
  const demand = optionalRecords(tariff.demand, '/tariff/demand');
  if (controlledLoad.length > 0) {
    dropped.push({
      code: 'OTHER',
      category: 'UNSUPPORTED_FEATURE',
      source: 'tariff.controlledLoad',
      path: '/tariff/controlledLoad',
      detail:
        'Rates of separately metered controlled-load circuits are not carried: OETM 0.1 has no ' +
        'metering register or circuit dimension.',
    });
  }
  if (demand.length > 0) {
    dropped.push({
      code: 'POWER_BASED_CHARGE',
      category: 'UNSUPPORTED_FEATURE',
      source: 'tariff.demand',
      path: '/tariff/demand',
      detail: 'Demand charges per kW are not carried: this importer does not map them yet.',
    });
  }
  return dropped;
}

/** Whole `meta.id` tokens that name a season (not `winterthur`, `summerville`). */
const SEASON_TOKENS: ReadonlySet<string> = new Set(['winter', 'summer']);

/**
 * An entry whose id names a season is one season's schedule (the Ontario
 * `…-winter` entry is the November-April one), yet carries no months: the
 * plan applies it all year. No structured member says so, so the import is
 * kept and the dropped restriction reported, which makes it `PARTIAL`.
 */
function seasonVariant(id: string): UnmappedFeature[] {
  const season = id.split('-').find((token) => SEASON_TOKENS.has(token));
  if (season === undefined) return [];
  return [
    {
      code: 'PRICING_RESTRICTION',
      category: 'UNSUPPORTED_FEATURE',
      source: 'meta.id',
      path: '/meta/id',
      detail:
        `meta.id names the ${season} season, but the entry states no months; the plan ` +
        'applies its schedule all year.',
    },
  ];
}

interface Licence {
  readonly licence: string;
  readonly attribution?: string;
  readonly finding?: ConversionFinding;
}

/** The entry's `meta.license` in the three forms of §3.6, with its LICENSING finding. */
function licenceOf(license: string, source: unknown): Licence {
  if (license === 'CC0-1.0') return { licence: 'CC0-1.0' };
  if (license === 'CC-BY-4.0') {
    return {
      licence: 'CC-BY-4.0',
      finding: {
        code: 'ATTRIBUTION_REQUIRED',
        category: 'LICENSING',
        path: '/meta/license',
        detail:
          'CC-BY-4.0 requires attributing the licensor on reuse; the entry names it only in ' +
          'its notes and sourceUrl.',
      },
    };
  }
  if (source === 'cdr') {
    return {
      licence: AER_TERMS,
      attribution: AER_ATTRIBUTION,
      finding: {
        code: 'ATTRIBUTION_REQUIRED',
        category: 'LICENSING',
        path: '/meta/license',
        detail: 'AER CDR data has no open licence; any display must carry the AER attribution.',
      },
    };
  }
  return {
    licence: OTHER_TERMS,
    finding: {
      code: 'LICENCE_NOT_OPEN',
      category: 'LICENSING',
      path: '/meta/license',
      detail:
        'The catalogue records this entry under terms other than CC0-1.0 or CC-BY-4.0; reuse ' +
        'and redistribution rights follow the source named in the entry notes.',
    },
  };
}

/**
 * Refuses caller metadata the provenance and report schemas reject
 * (common.schema.json: `uri` is a `uri`, `retrievedAt` an `instant`;
 * conversion-report.schema.json: `revision` is a `nonEmptyString`), rather
 * than emitting a plan whose provenance is invalid.
 */
function checkCallerMetadata(options: OpenEnergyTariffsImportOptions): void {
  const invalid = (option: string, rule: string, value: unknown) =>
    fail(
      ['INVALID_IMPORT_OPTION', 'UNMAPPED_FIELD'],
      '',
      `options.${option} ${JSON.stringify(value)} is not ${rule}.`,
    );
  const { uri, retrievedAt, revision } = options as Record<string, unknown>;
  if (uri !== undefined && !(typeof uri === 'string' && isAbsoluteUri(uri))) {
    invalid('uri', 'an absolute URI', uri);
  }
  if (retrievedAt !== undefined && !(typeof retrievedAt === 'string' && isInstant(retrievedAt))) {
    invalid('retrievedAt', 'an RFC 3339 date-time with an offset', retrievedAt);
  }
  if (revision !== undefined && !(typeof revision === 'string' && revision !== '')) {
    invalid('revision', 'a non-empty string', revision);
  }
}

/** An RFC 3986 absolute URI: a scheme, no whitespace, and parseable. */
function isAbsoluteUri(value: string): boolean {
  return /^[A-Za-z][A-Za-z0-9+.-]*:[^\s]*$/.test(value) && URL.canParse(value);
}

/** An RFC 3339 date-time with an offset that names a real instant. */
function isInstant(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d+)?([Zz]|[+-]\d{2}:\d{2})$/.test(value)) {
    return false;
  }
  try {
    Temporal.Instant.from(value);
    return true;
  } catch {
    return false;
  }
}

function provenance(
  meta: Record<string, unknown>,
  id: string,
  licence: Licence,
  options: OpenEnergyTariffsImportOptions,
): TariffPlanProvenance {
  const attribution =
    licence.attribution ??
    (licence.licence === 'CC-BY-4.0'
      ? `${meta.provider as string}, via the open-energy-tariffs catalogue entry ${id}` +
        (typeof meta.sourceUrl === 'string' ? ` (source: ${meta.sourceUrl})` : '')
      : undefined);
  return {
    format: OPEN_ENERGY_TARIFFS_V1_FORMAT,
    sourceId: id,
    ...(options.uri === undefined ? {} : { uri: options.uri }),
    ...(options.retrievedAt === undefined ? {} : { retrievedAt: options.retrievedAt }),
    licence: licence.licence,
    ...(attribution === undefined ? {} : { attribution }),
    notes: [
      ...(options.revision === undefined ? [] : [`Upstream revision ${options.revision}.`]),
      ...(typeof meta.notes === 'string' && meta.notes !== '' ? [meta.notes] : []),
      ...(meta.verified === true
        ? []
        : ['Upstream marks these rates as not verified against an authoritative source.']),
    ],
  };
}

/** Countries whose state codes upstream writes as in ISO 3166-2, without the country. */
const STATE_CODES: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries({
    AU: 'ACT NSW NT QLD SA TAS VIC WA',
    CA: 'AB BC MB NB NL NS NT NU ON PE QC SK YT',
    US:
      'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH ' +
      'NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY',
  }).map(([country, codes]) => [country, new Set(codes.split(' '))]),
);

/** Whole postal codes, of the countries whose prefixes can be told from them. */
const POSTAL_CODE: ReadonlyMap<string, RegExp> = new Map([
  ['AU', /^\d{4}$/],
  ['CA', /^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z] \d[ABCEGHJ-NPRSTV-Z]\d$/],
  ['FR', /^\d{5}$/],
  ['US', /^\d{5}$/],
]);

/** The identifiers of grid areas in `coverage`, each of one country. */
const GRID_AREAS = [
  { field: 'gsp', country: 'GB', scheme: 'GB-GSP', value: /^_[A-P]$/ },
  { field: 'utilityId', country: 'US', scheme: 'US-EIA', value: /^\d+$/ },
] as const;

/**
 * Where the entry says the plan is offered (§4.10). A restriction that no member
 * of an area can state becomes an `OTHER` criterion, with a finding: left out,
 * the plan would pass for one offered in the whole country.
 */
function applicabilityOf(meta: Record<string, unknown>): {
  readonly applicability?: Applicability;
  readonly findings: readonly ConversionFinding[];
} {
  const unmapped: { readonly field: string; readonly value: string }[] = [];
  const keepAsText = (field: string, value: unknown) =>
    unmapped.push({
      field,
      // A list may hold thousands of codes, which the extension keeps.
      value: Array.isArray(value) ? `a list of ${value.length}` : (JSON.stringify(value) ?? ''),
    });
  const { country, region, regions, distributor } = meta;
  const known = typeof country === 'string' && /^[A-Z]{2}$/.test(country) ? country : undefined;
  if (country !== undefined && known === undefined) keepAsText('country', country);

  const subdivisions = new Set<string>();
  const addRegions = (field: string, value: unknown, codes: readonly unknown[]) => {
    const states = known === undefined ? undefined : STATE_CODES.get(known);
    if (codes.length > 0 && codes.every((c) => typeof c === 'string' && states?.has(c) === true))
      for (const code of codes) subdivisions.add(`${known}-${String(code)}`);
    else keepAsText(field, value);
  };
  if (region !== undefined) addRegions('region', region, [region]);
  if (regions !== undefined)
    addRegions('regions', regions, Array.isArray(regions) ? Array.from(regions as unknown[]) : []);
  // A list of regions may name networks: without it, the others are too narrow.
  if (unmapped.some(({ field }) => field === 'regions')) {
    if (subdivisions.size > 0) keepAsText('region', region);
    subdivisions.clear();
  }

  let operator: string | undefined;
  if (distributor !== undefined) {
    // One network cannot stand for a plan that spans several regions.
    if (known !== undefined && regions === undefined && typeof distributor === 'string')
      operator = distributor === '' ? undefined : distributor;
    if (operator === undefined) keepAsText('distributor', distributor);
  }

  const coverage = isRecord(meta.coverage) ? meta.coverage : {};
  if (meta.coverage !== undefined && !isRecord(meta.coverage))
    keepAsText('coverage', meta.coverage);
  const codesOf = (field: 'postcodes' | 'exclude') => {
    const value = coverage[field];
    if (value === undefined) return {};
    const pattern = known === undefined ? undefined : POSTAL_CODE.get(known);
    const codes: unknown[] = Array.isArray(value) ? Array.from(value) : [];
    if (codes.length === 0 || !codes.every((c) => typeof c === 'string' && pattern?.test(c))) {
      keepAsText(`coverage/${field}`, value);
      return {};
    }
    const member = field === 'postcodes' ? 'postalCodes' : 'excludedPostalCodes';
    return { [member]: [...new Set(codes as string[])] };
  };
  const postalCodes = { ...codesOf('postcodes'), ...codesOf('exclude') };
  const gridAreas = GRID_AREAS.flatMap(({ field, country: of, scheme, value: pattern }) => {
    const value = coverage[field];
    if (value === undefined) return [];
    if (known === of && typeof value === 'string' && pattern.test(value))
      return [{ scheme, value }];
    keepAsText(`coverage/${field}`, value);
    return [];
  });

  const applicability: Applicability = {
    ...(known === undefined
      ? {}
      : {
          areas: [
            {
              country: known,
              ...(subdivisions.size === 0 ? {} : { subdivisions: [...subdivisions] }),
              ...postalCodes,
              ...(gridAreas.length === 0 ? {} : { gridAreas }),
              ...(operator === undefined ? {} : { networkOperators: [{ name: operator }] }),
            },
          ],
        }),
    ...(unmapped.length === 0
      ? {}
      : {
          requires: unmapped.map(({ field, value }) => ({
            type: 'OTHER' as const,
            description:
              `${field === 'coverage/exclude' ? 'Outside' : 'In'} the area that the entry states ` +
              `as meta/${field}: ${value}`,
          })),
        }),
  };
  return {
    ...(Object.keys(applicability).length === 0 ? {} : { applicability }),
    findings: unmapped.map(({ field }) => ({
      code: 'APPLICABILITY_AS_TEXT',
      category: 'DISPLAY_FIELD',
      path: `/meta/${field}`,
      detail: 'No member of an area states this restriction: it is kept as an OTHER criterion.',
    })),
  };
}

/** The entry's fields the pivot has no member for, verbatim. */
function extension(
  meta: Record<string, unknown>,
  tariff: Record<string, unknown>,
  seasons: readonly Record<string, unknown>[] | undefined,
): Record<string, unknown> {
  const structure = tariff.import as Record<string, unknown>;
  return {
    meta: Object.fromEntries(Object.entries(meta).filter(([key]) => !MAPPED_META.has(key))),
    ...(structure.bands === undefined ? {} : { importBands: structure.bands }),
    ...(isRecord(tariff.export) && tariff.export.bands !== undefined
      ? { exportBands: tariff.export.bands }
      : {}),
    ...(seasons === undefined ? {} : { seasons }),
    ...(tariff.calendars === undefined ? {} : { calendars: tariff.calendars }),
  };
}

function timeZoneOf(value: unknown): string {
  if (value === undefined) {
    fail(
      ['TIME_ZONE_NOT_STATED', 'MISSING_DATA'],
      '/meta/timezone',
      'The entry has no meta.timezone; its local times cannot be placed in time.',
    );
  }
  const iana = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z][A-Za-z0-9_+-]*)*$/;
  if (typeof value === 'string' && iana.test(value)) {
    try {
      // IANA ids are case-insensitive; the pivot gets the database's own case.
      return Temporal.PlainDate.from('2026-01-01').toZonedDateTime(value).timeZoneId;
    } catch {
      // Unknown zone: reported below.
    }
  }
  fail(
    ['TIME_ZONE_UNKNOWN', 'MISSING_DATA'],
    '/meta/timezone',
    `meta.timezone ${JSON.stringify(value)} is not a known IANA zone.`,
  );
}

/**
 * Largest decimal exponent of a rate, either way. No tariff rate needs 1e±30,
 * and the bound keeps the written decimal short: `1e300` would otherwise
 * become a 301-digit price, and `5e-324` a 324-place one.
 */
const MAX_DECIMAL_EXPONENT = 30;

/** A non-negative JSON number within 1e±30 as an exact decimal string, never rounded. */
function rate(value: unknown, path: string): DecimalString {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    fail(MALFORMED, path, `${JSON.stringify(value)} is not a non-negative number.`);
  }
  const decimal = new Decimal(value);
  if (!decimal.isZero() && Math.abs(decimal.e) > MAX_DECIMAL_EXPONENT) {
    fail(
      MALFORMED,
      path,
      `${String(value)} is outside 1e±${MAX_DECIMAL_EXPONENT}, the bound of a rate.`,
    );
  }
  return decimal.toFixed();
}

function localDate(value: unknown, path: string): LocalDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail(MALFORMED, path, `${JSON.stringify(value)} is not a YYYY-MM-DD date.`);
  }
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
  } catch {
    fail(MALFORMED, path, `${value} is not a calendar date.`);
  }
}

function text(object: Record<string, unknown>, field: string, path: string): string {
  const value = object[field];
  if (typeof value !== 'string' || value === '') {
    fail(MALFORMED, `${path}/${field}`, `${field} is not a non-empty string.`);
  }
  return value;
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) fail(MALFORMED, path, 'The value is not an object.');
  return value;
}

/** An optional array of objects; absent reads as empty. */
function optionalRecords(value: unknown, path: string): Record<string, unknown>[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(MALFORMED, path, 'The value is not an array.');
  return value.map((item: unknown, index) => record(item, `${path}/${index}`));
}

/** A season window of the closed v1 shape: string id and name, 0-indexed months. */
interface Season extends Record<string, unknown> {
  readonly id: string;
  readonly from: number;
  readonly to: number;
}

function seasonsOf(value: unknown): Season[] | undefined {
  if (value === undefined) return undefined;
  return optionalRecords(value, '/tariff/seasons').map((season, index) => {
    const path = `/tariff/seasons/${index}`;
    closed(season, SEASON_FIELDS, path);
    text(season, 'name', path);
    const month = (field: 'from' | 'to'): number => {
      const number = season[field];
      if (typeof number !== 'number' || !Number.isInteger(number) || number < 0 || number > 11) {
        fail(MALFORMED, `${path}/${field}`, `${JSON.stringify(number)} is not a month 0-11.`);
      }
      return number;
    };
    return { ...season, id: text(season, 'id', path), from: month('from'), to: month('to') };
  });
}

/** The months of each season, `to` included; a range may wrap the year. */
function seasonMonths(seasons: readonly Season[]): ReadonlyMap<string, readonly number[]> {
  const months = new Map<string, readonly number[]>();
  seasons.forEach(({ id, from, to }, index) => {
    if (months.has(id)) {
      fail(MALFORMED, `/tariff/seasons/${index}/id`, `Season id ${id} is repeated.`);
    }
    const length = ((to - from + 12) % 12) + 1;
    months.set(
      id,
      Array.from({ length }, (_, offset) => (from + offset) % 12),
    );
  });
  return months;
}

/** The v1 schema is closed (`additionalProperties: false`): an unknown member is refused. */
function closed(object: Record<string, unknown>, fields: readonly string[], path: string): void {
  const unknown = Object.keys(object).find((key) => !fields.includes(key));
  if (unknown !== undefined) {
    fail(
      ['UNKNOWN_MEMBER', 'UNSUPPORTED_FEATURE'],
      `${path}${jsonPointer(unknown)}`,
      `Member ${unknown} is not part of the v1 schema at ${path === '' ? 'the root' : path}.`,
    );
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
