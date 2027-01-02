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
import { holdsNoConsumption } from '../../domain/applicability.ts';
import { decimalFromJsonNumber } from '../../domain/json-number.ts';
import { contextConflict } from '../../domain/stated-context.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import {
  LICENCE_NOT_STATED,
  PRICE_BASES,
  SPEC_VERSION,
  type DecimalString,
  type LocalDate,
  type PriceBasis,
  type PriceScopePart,
  type TariffPlanProvenance,
  type YearlyPeriod,
} from '../../domain/pivot-common.ts';
import {
  DAYS_OF_WEEK,
  type AnnualConsumptionRange,
  type Criterion,
  type CalendarReference,
  type ComponentGroup,
  type MeteringPeriod,
  type ContractTimeBand,
  type CustomerType,
  type DayOfWeek,
  type EnergyDimension,
  type EnergySource,
  type OrganizationIdentifier,
  type PriceComponent,
  type PriceFormula,
  type SupplierEnergyMix,
  type TariffElement,
  type Applicability,
  type TariffPlan,
  type TariffPlanProvider,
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

export interface OpenEnergyTariffsImportOptions {
  /**
   * Whether the rates include taxes. Needed only for an entry without
   * `meta.taxBasis`, where it is a `PRICE_BASIS_FROM_CALLER` assumption that
   * does not lower the status; without either the import is `UNSUPPORTED`. One
   * that contradicts the entry is refused, `PRICE_BASIS_CONFLICT` (ADR 0004).
   */
  readonly priceBasis?: PriceBasis;
  /**
   * The parsed `providers/<CC>/<slug>.json` that the entry's `meta.providerId`
   * names: the company behind the retailer and the mix of everything it sells.
   * The entry holds only its id. Read it at the same `revision` as the entry.
   */
  readonly providerRecord?: unknown;
  /** Commit SHA of the catalogue the entry was read from. */
  readonly revision?: string;
  /** Where the entry was retrieved from. */
  readonly uri?: string;
  /** When the entry was retrieved, an RFC 3339 instant. */
  readonly retrievedAt?: string;
}

const TOP_FIELDS = ['meta', 'tariff', 'history'];
const META_FIELDS = [
  'id',
  'schemaVersion',
  'country',
  'region',
  'regions',
  'distributor',
  'provider',
  'providerId',
  'plan',
  'customerType',
  'currency',
  'unit',
  'taxBasis',
  'timezone',
  'source',
  'sourceUrl',
  'license',
  'contributor',
  'sourceId',
  'sourceUpdated',
  'sourceSha256',
  'updated',
  'verified',
  'verifiedAgainst',
  'notes',
  'energyMixes',
  'coverage',
  'priceScope',
  'restrictions',
  'availableUntil',
];
/** Meta fields mapped to plan members; the others travel in the extension. */
const MAPPED_META = new Set([
  'id',
  'schemaVersion',
  'provider',
  'providerId',
  'plan',
  'customerType',
  'currency',
  'taxBasis',
  'timezone',
  'energyMixes',
  'availableUntil',
]);
const PROVIDER_FIELDS = [
  'id',
  'name',
  'legalName',
  'country',
  'website',
  'logo',
  'identifiers',
  'energyMixes',
];
const ENERGY_MIX_FIELDS = [
  'year',
  'sources',
  'co2GramsPerKwh',
  'nuclearWasteGramsPerKwh',
  'sourceUrl',
];
/** Maps, not objects: an input such as `constructor` must not reach a prototype member. */
const ENERGY_SOURCE: ReadonlyMap<unknown, EnergySource> = new Map([
  ['nuclear', 'NUCLEAR'],
  ['coal', 'COAL'],
  ['gas', 'GAS'],
  ['oil', 'OIL'],
  ['other-fossil', 'GENERAL_FOSSIL'],
  ['solar', 'SOLAR'],
  ['wind', 'WIND'],
  ['water', 'WATER'],
  ['biomass', 'BIOMASS'],
  ['geothermal', 'GEOTHERMAL'],
  ['other-green', 'GENERAL_GREEN'],
]);
const CUSTOMER_TYPE: ReadonlyMap<unknown, CustomerType> = new Map([
  ['residential', 'RESIDENTIAL'],
  ['business', 'BUSINESS'],
]);
const TAX_BASIS: ReadonlyMap<unknown, PriceBasis> = new Map([
  ['included', 'TAX_INCLUDED'],
  ['excluded', 'TAX_EXCLUDED'],
]);
/** Restrictions that a criterion type states; the others are limits or text. */
const CRITERION_TYPE: ReadonlyMap<unknown, Criterion['type']> = new Map([
  ['new-customer', 'NEW_CUSTOMER'],
  ['existing-customer', 'EXISTING_CUSTOMER'],
  ['new-connection', 'NEW_CONNECTION'],
  ['membership', 'MEMBERSHIP'],
  ['other-purchase', 'OTHER_PURCHASE'],
  ['main-home', 'MAIN_HOME'],
  ['second-home', 'SECOND_HOME'],
  ['other', 'OTHER'],
]);
/** Restrictions that state a limit, which the limit itself meets. */
const LIMITS: ReadonlyMap<
  unknown,
  { readonly bound: 'min' | 'max'; readonly of: 'consumption' | 'power' }
> = new Map([
  ['min-consumption', { bound: 'min', of: 'consumption' }],
  ['max-consumption', { bound: 'max', of: 'consumption' }],
  ['min-power', { bound: 'min', of: 'power' }],
  ['max-power', { bound: 'max', of: 'power' }],
]);
const LIMIT_UNITS = { consumption: ['kWh/year'], power: ['kW', 'kVA'] } as const;
/** Restrictions that upstream requires to be described. */
const DESCRIBED = new Set<unknown>(['membership', 'other-purchase', 'equipment', 'other']);
const RESTRICTION_FIELDS = ['type', 'value', 'unit', 'description'];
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
  'indices',
  'seasonal',
  'discounts',
  'fees',
];
const RATE_STRUCTURE_FIELDS = [
  'flatRate',
  'bands',
  'schedule',
  'scheduleIsDefault',
  'tiers',
  'tierPeriod',
];
const TIER_FIELDS = ['upTo', 'rate'];
const TIER_PERIOD: ReadonlyMap<unknown, MeteringPeriod> = new Map([
  // The default of the schema.
  [undefined, 'DAY'],
  ['day', 'DAY'],
  ['month', 'MONTH'],
  ['quarter', 'QUARTER'],
  ['year', 'YEAR'],
]);
const SEASONAL_FIELDS = ['from', 'to', 'supply', 'import'];
const DISCOUNT_FIELDS = ['name', 'percent', 'on'];
const DISCOUNTED = ['bill', 'usage', 'supply'];
const FEE_FIELDS = ['name', 'perYear'];
const BAND_FIELDS = ['id', 'name', 'role', 'rate', 'color', 'seasonRates', 'tiers', 'formula'];
const FORMULA_FIELDS = ['index', 'factor', 'constant'];
const INDEX_FIELDS = ['id', 'name', 'unit', 'period', 'sourceUrl'];
/**
 * How long one value of an index holds. It changes no formula: the observations
 * carry their own bounds.
 */
const INDEX_PERIODS = ['month', 'quarter', 'hour', 'quarter-hour'];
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

/** No product of a rate and a few percentages comes near this many digits. */
const Exact = Decimal.clone({ precision: 200 });

const MALFORMED = ['MALFORMED_FIELD', 'UNMAPPED_FIELD'] as const;
const STEPS = ['CONSUMPTION_TIERS', 'UNSUPPORTED_FEATURE'] as const;

/** `ASSUMPTION` codes that set a price, so the result cannot be `LOSSLESS` (§12.3). */
const PRICE_SETTING_ASSUMPTIONS: ReadonlySet<string> = new Set([
  'EQUAL_BOUNDS_WHOLE_DAY',
  'SEASON_END_MONTH_INCLUDED',
  'DEFAULT_HOURS_WHOLE_DAYS',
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
 * throws: malformed input, or a feature that would misprice, yields an
 * `UNSUPPORTED` result. Features dropped without changing a current import price
 * (controlled load, demand, a daily charge that changes with the season, earlier
 * prices, an export structure it cannot map) are reported as unmapped. Every
 * warning is classified.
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

/** A rate of the entry: a number, or a formula on an index, with the signs of upstream. */
type Rate = DecimalString | IndexedRate | SteppedRate;

/** Step prices, counted from zero in each period. */
interface SteppedRate {
  readonly period: MeteringPeriod;
  readonly steps: readonly { readonly upToKwh?: DecimalString; readonly price: DecimalString }[];
}

interface IndexedRate {
  /** Already in the namespace of the catalogue. */
  readonly indexId: string;
  readonly factor: DecimalString;
  readonly constant: DecimalString;
}

interface Band {
  readonly id: string;
  readonly rate: Rate;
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
  const { priceBasis, fromCaller } = priceBasisOf(meta.taxBasis, options.priceBasis);

  checkCallerMetadata(options);
  const planProvider = providerOf(provider, meta.providerId, options.providerRecord);
  const energyMixes = energyMixesOf(meta.energyMixes, '/meta/energyMixes', 'plan', meta.sourceUrl);

  const kind = tariff.kind;
  if (kind !== 'flat' && kind !== 'tou' && kind !== 'daytype' && kind !== 'indexed') {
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
  const indices = indicesOf(tariff, currency, priceBasis);
  // The schema reads an absent validFrom as "always" (tariff.schema.json:83).
  const from =
    tariff.validFrom === undefined ? undefined : localDate(tariff.validFrom, '/tariff/validFrom');

  const warnings: ConversionFinding[] = [
    ...(fromCaller
      ? [
          {
            code: 'PRICE_BASIS_FROM_CALLER',
            category: 'ASSUMPTION' as const,
            detail: `The entry states no tax basis; ${priceBasis} is the caller's statement.`,
          },
        ]
      : []),
    // Every rate of the schema is a JSON number, and an entry always has an import rate.
    decimalFromJsonNumber('open-energy-tariffs', '/tariff'),
  ];

  const seasons = seasonsOf(tariff.seasons);
  const seasonal = seasonalPartsOf(tariff, kind, seasons);
  const discounts = discountsOf(tariff.discounts);
  warnings.push(...discounts.findings);
  const { group: energy, calendar } = importGroup(
    discounted(IMPORT, discounts.energy),
    kind,
    tariff.import,
    calendars,
    indices,
    seasons ?? [],
    seasonal,
    warnings,
  );
  if (calendar !== undefined) warnings.push(calendarIdentity(calendar));
  const groups: ComponentGroup[] = [energy];
  const supply = supplyGroup(tariff.supply, seasonal, discounts.supply);
  if (supply.group !== undefined) groups.push(supply.group);
  const fees = feesGroup(tariff.fees);
  if (fees !== undefined) groups.push(fees);

  const scope = priceScopeOf(meta.priceScope);
  const feedIn = feedInGroup(tariff, calendars, indices, seasons ?? [], calendar, warnings);
  if (feedIn.group !== undefined) groups.push(feedIn.group);
  warnings.push(...indexIdentity(groups));

  const unmapped = [
    ...supply.dropped,
    ...feedIn.dropped,
    ...droppedFeatures(tariff),
    ...earlierPrices(entry.history, tariff.validFrom),
    ...(seasonal.length === 0 ? seasonVariant(id) : []),
    ...contractCohort(kind, meta.notes),
    ...scope.dropped,
  ];
  const licence = licenceOf(license, source);
  if (licence.finding !== undefined) warnings.push(licence.finding);

  const { applicability, findings: textOnly } = applicabilityOf(meta);
  warnings.push(...textOnly);
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id,
    provider: planProvider,
    name,
    currency,
    timeZone,
    priceBasis,
    ...(scope.priceScope === undefined ? {} : { priceScope: scope.priceScope }),
    calendarReferences: calendar === undefined ? [] : [calendar.reference],
    ...(energyMixes === undefined ? {} : { energyMixes }),
    ...(applicability === undefined ? {} : { applicability }),
    versions: [
      {
        id: `${id}@${from ?? 'open'}`,
        effective: from === undefined ? {} : { from },
        componentGroups: groups,
      },
    ],
    provenance: provenance(meta, id, licence, options),
    extensions: { [OPEN_ENERGY_TARIFFS_EXTENSION]: extension(meta, tariff, seasons) },
  };
  // An assumption that sets a price makes it PARTIAL (§12.3), such as equal
  // bounds read as a whole day.
  const pricedAssumption = warnings.some((w) => PRICE_SETTING_ASSUMPTIONS.has(w.code));
  const isPartial = unmapped.length > 0 || pricedAssumption || warnings.some(marksLoss);
  return withClassifiedWarnings(
    (details) => (isPartial ? partial(plan, unmapped, details) : lossless(plan, details)),
    warnings,
  );
}

/**
 * The tax basis of the entry, or the caller's when the entry states none. When
 * both state one they must agree: neither silently wins (ADR 0004).
 */
function priceBasisOf(
  taxBasis: unknown,
  supplied: PriceBasis | undefined,
): { readonly priceBasis: PriceBasis; readonly fromCaller: boolean } {
  if (taxBasis === 'mixed') {
    fail(
      ['PRICE_BASIS_MIXED', 'UNSUPPORTED_FEATURE'],
      '/meta/taxBasis',
      'Some prices or some taxes only are included, and a plan has one price basis.',
    );
  }
  if (taxBasis !== undefined) {
    const stated = TAX_BASIS.get(taxBasis);
    if (stated === undefined) {
      fail(MALFORMED, '/meta/taxBasis', `Unknown meta.taxBasis ${JSON.stringify(taxBasis)}.`);
    }
    if (supplied !== undefined && supplied !== stated) {
      throw new UnsupportedInput(
        contextConflict('priceBasis', stated, String(supplied), '/meta/taxBasis'),
      );
    }
    return { priceBasis: stated, fromCaller: false };
  }
  if (supplied === undefined || !PRICE_BASES.includes(supplied)) {
    fail(
      ['PRICE_BASIS_NOT_STATED', 'MISSING_DATA'],
      '',
      'The entry has no meta.taxBasis; the caller must state whether its rates include taxes ' +
        '(options.priceBasis).',
    );
  }
  return { priceBasis: supplied, fromCaller: true };
}

/**
 * The parts of the bill the prices cover (§9.6). Network charges may leave out the
 * transmission grid, as in Denmark, and the entry does not say which parts they
 * cover in full, so they are reported instead of guessed.
 */
function priceScopeOf(value: unknown): {
  readonly priceScope?: readonly PriceScopePart[];
  readonly dropped: readonly UnmappedFeature[];
} {
  if (value === undefined) return { dropped: [] };
  if (value === 'energy') return { priceScope: ['SUPPLY'], dropped: [] };
  if (value !== 'network') {
    fail(MALFORMED, '/meta/priceScope', `Unknown meta.priceScope ${JSON.stringify(value)}.`);
  }
  return {
    dropped: [
      {
        code: 'PRICE_SCOPE',
        category: 'UNMAPPED_FIELD',
        source: 'meta.priceScope',
        path: '/meta/priceScope',
        detail:
          'The prices are network charges only, without the energy. The plan has no priceScope: ' +
          'the entry does not say whether they cover transmission, distribution and metering in full.',
      },
    ],
  };
}

/** Upstream provider ids, `fr-edf` for `providers/FR/edf.json`. */
const PROVIDER_ID = /^[a-z]{2}-[a-z0-9]+(-[a-z0-9]+)*$/;
/** The two halves of an official identifier, as common.schema.json has them. */
const IDENTIFIER_SCHEME = /^[A-Z][A-Z0-9]*(-[A-Z0-9]+)*$/;
const IDENTIFIER_VALUE = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;
/** The registers whose numbers provider.schema.json checks. */
const REGISTER_VALUE: ReadonlyMap<string, RegExp> = new Map([
  ['FR-SIREN', /^\d{9}$/],
  ['AU-ABN', /^\d{11}$/],
  ['CH-UID', /^CHE\d{9}$/],
  ['DK-CVR', /^\d{8}$/],
  ['US-EIA', /^\d{1,5}$/],
  ['GLN', /^\d{13}$/],
  ['LEI', /^[A-Z0-9]{18}\d{2}$/],
]);
/** Years a mix may be of, in both upstream schemas. */
const MIX_YEARS = { first: 2000, last: 2100 } as const;

/**
 * The supplier of the entry, completed by its record. `name` stays the one the
 * entry publishes, so a plan does not change name when the caller adds the
 * record: the id tells that two names are one retailer.
 */
function providerOf(name: string, id: unknown, providerRecord: unknown): TariffPlanProvider {
  if (id !== undefined && !(typeof id === 'string' && PROVIDER_ID.test(id))) {
    fail(MALFORMED, '/meta/providerId', `${JSON.stringify(id)} is not a provider id.`);
  }
  const provider = { ...(id === undefined ? {} : { id }), name };
  if (providerRecord === undefined) return provider;
  const invalid = (path: string, detail: string) =>
    fail(
      ['INVALID_IMPORT_OPTION', 'UNMAPPED_FIELD'],
      '',
      `options.providerRecord${path} is not a record of this provider: ${detail}`,
    );
  try {
    const source = record(providerRecord, '');
    closed(source, PROVIDER_FIELDS, '');
    text(source, 'name', '');
    if (id === undefined || source.id !== id) {
      invalid('/id', `the entry names ${JSON.stringify(id) ?? 'none'}.`);
    }
    const { country } = source;
    if (country !== undefined && !(typeof country === 'string' && /^[A-Z]{2}$/.test(country))) {
      fail(MALFORMED, '/country', `${JSON.stringify(country)} is not a country code.`);
    }
    const address = (field: 'website' | 'logo') =>
      source[field] === undefined ? {} : { [field]: webAddress(source[field], `/${field}`) };
    const identifiers = identifiersOf(source.identifiers);
    const energyMixes = energyMixesOf(source.energyMixes, '/energyMixes', 'provider');
    return {
      ...provider,
      ...(source.legalName === undefined ? {} : { legalName: text(source, 'legalName', '') }),
      ...(country === undefined ? {} : { country }),
      ...address('website'),
      ...address('logo'),
      ...(identifiers === undefined ? {} : { identifiers }),
      ...(energyMixes === undefined ? {} : { energyMixes }),
    };
  } catch (error) {
    if (!(error instanceof UnsupportedInput) || error.finding.code === 'INVALID_IMPORT_OPTION') {
      throw error;
    }
    return invalid(error.finding.path ?? '', error.finding.detail);
  }
}

function identifiersOf(value: unknown): readonly OrganizationIdentifier[] | undefined {
  if (value === undefined) return undefined;
  const seen = new Set<string>();
  const identifiers = optionalRecords(value, '/identifiers').map((item, index) => {
    const path = `/identifiers/${index}`;
    closed(item, ['scheme', 'value'], path);
    const identifier = { scheme: text(item, 'scheme', path), value: text(item, 'value', path) };
    const key = `${identifier.scheme} ${identifier.value}`;
    if (
      !IDENTIFIER_SCHEME.test(identifier.scheme) ||
      !IDENTIFIER_VALUE.test(identifier.value) ||
      REGISTER_VALUE.get(identifier.scheme)?.test(identifier.value) === false ||
      seen.has(key)
    ) {
      fail(MALFORMED, path, `${key} is repeated, or not a scheme and a number of that register.`);
    }
    seen.add(key);
    return identifier;
  });
  if (identifiers.length === 0) fail(MALFORMED, '/identifiers', 'The list is empty.');
  return identifiers;
}

/**
 * The mixes of a plan, or of a provider record (§4.8). Upstream requires the
 * year and the address of that of a provider, and of a plan neither: `source`
 * is then the address, which upstream leaves out when it is `meta.sourceUrl`.
 */
function energyMixesOf(
  value: unknown,
  path: string,
  of: 'plan' | 'provider',
  source?: unknown,
): readonly SupplierEnergyMix[] | undefined {
  if (value === undefined) return undefined;
  const defaultUri = isWebAddress(source) ? source : undefined;
  const years = new Set<unknown>();
  const mixes = optionalRecords(value, path).map((mix, index): SupplierEnergyMix => {
    const at = `${path}/${index}`;
    closed(mix, ENERGY_MIX_FIELDS, at);
    const { year } = mix;
    if (years.has(year)) {
      fail(
        MALFORMED,
        at,
        `A mix ${year === undefined ? 'without a year' : `of ${String(year)}`} is repeated.`,
      );
    }
    years.add(year);
    const isYear =
      typeof year === 'number' &&
      Number.isInteger(year) &&
      year >= MIX_YEARS.first &&
      year <= MIX_YEARS.last;
    if (!isYear && (year !== undefined || of === 'provider')) {
      fail(
        MALFORMED,
        `${at}/year`,
        `${JSON.stringify(year) ?? 'None'} is not a year from ${MIX_YEARS.first} to ${MIX_YEARS.last}.`,
      );
    }
    if (of === 'provider' && mix.sourceUrl === undefined) {
      fail(MALFORMED, `${at}/sourceUrl`, 'The mix of a provider names no source.');
    }
    const uri =
      mix.sourceUrl === undefined ? defaultUri : webAddress(mix.sourceUrl, `${at}/sourceUrl`);
    const grams = (field: 'co2GramsPerKwh' | 'nuclearWasteGramsPerKwh') =>
      mix[field] === undefined ? {} : { [field]: rate(mix[field], `${at}/${field}`) };
    return {
      ...(year === undefined ? {} : { year: String(year) }),
      shares: sharesOf(mix.sources, `${at}/sources`),
      ...grams('co2GramsPerKwh'),
      ...grams('nuclearWasteGramsPerKwh'),
      ...(uri === undefined ? {} : { uri }),
    };
  });
  if (mixes.length === 0) fail(MALFORMED, path, 'The list is empty.');
  return mixes;
}

function sharesOf(value: unknown, path: string): NonNullable<SupplierEnergyMix['shares']> {
  const shares = new Map<EnergySource, DecimalString>();
  optionalRecords(value, path).forEach((item, index) => {
    const at = `${path}/${index}`;
    closed(item, ['source', 'percentage'], at);
    const source = ENERGY_SOURCE.get(item.source);
    if (source === undefined || shares.has(source)) {
      fail(MALFORMED, `${at}/source`, `${JSON.stringify(item.source)} is unknown or repeated.`);
    }
    const share = rate(item.percentage, `${at}/percentage`);
    if (new Decimal(share).gt(100)) {
      fail(MALFORMED, `${at}/percentage`, `${share} is above 100.`);
    }
    shares.set(source, share);
  });
  if (shares.size === 0) fail(MALFORMED, path, 'A mix lists at least one source.');
  return Object.fromEntries(shares);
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
  /** The OETM amount of an upstream one. */
  readonly signed: (amount: DecimalString) => DecimalString;
}

const IMPORT: Side = {
  path: '/tariff/import',
  groupId: 'energy-group',
  prefix: 'import',
  dimension: 'ENERGY',
  signed: (amount) => amount,
};

/**
 * Upstream states what the customer receives for the exported energy; an OETM price is
 * what the customer pays (§9.4), so the remuneration is negative. Zero has no sign.
 */
const EXPORT: Side = {
  path: '/tariff/export',
  groupId: 'feed-in-group',
  prefix: 'export',
  dimension: 'FEED_IN_ENERGY',
  signed: (amount) => new Decimal(amount).neg().toFixed(),
};

/** The component of a rate. The sign of a formula is that of both its amounts (§4.7.3). */
function componentOf(side: Side, value: Rate): PriceComponent {
  const { dimension, signed } = side;
  if (typeof value === 'string') return { dimension, price: signed(value) };
  if ('steps' in value) {
    return {
      // parseSteps refuses them on any other side.
      dimension: 'ENERGY',
      consumptionTiers: {
        selection: 'PROGRESSIVE',
        period: value.period,
        counts: 'ELEMENT_ENERGY',
        steps: value.steps.map((step) => ({ ...step, price: signed(step.price) })),
      },
    };
  }
  const priceFormula: PriceFormula = {
    constant: signed(value.constant),
    terms: [{ indexId: value.indexId, factor: signed(value.factor) }],
  };
  return { dimension, priceFormula };
}

type EntryKind = 'flat' | 'tou' | 'daytype' | 'indexed';

/** The group of a rate structure, and the calendar its elements read, if any. */
interface MappedStructure {
  readonly group: ComponentGroup;
  readonly calendar?: Calendar;
}

/**
 * The import prices: those of the entry and, in the parts of the year that state
 * their own, those of each part in their place.
 */
function importGroup(
  side: Side,
  kind: EntryKind,
  value: unknown,
  calendars: ReadonlyMap<string, Calendar>,
  indices: ReadonlyMap<string, string>,
  seasons: readonly Season[],
  seasonal: readonly SeasonalPart[],
  warnings: ConversionFinding[],
): MappedStructure {
  const base = energyGroup(side, kind, value, calendars, indices, seasons, warnings);
  if (seasonal.length === 0) return base;
  const during = (elements: readonly TariffElement[], periods: readonly YearlyPeriod[]) =>
    elements.map((element) =>
      periods.length === 0
        ? element
        : { ...element, conditions: { yearlyPeriods: periods, ...element.conditions } },
    );
  const { parts, rest } = datesOfParts(seasonal);
  const elements = [
    ...seasonal.flatMap(({ path, from, to, structure }, index) => {
      const own = { ...side, path: `${path}/import`, prefix: `${side.prefix}-${from}-${to}` };
      const { group } = energyGroup(
        own,
        structure.bands === undefined ? 'flat' : 'tou',
        structure,
        calendars,
        indices,
        [],
        warnings,
      );
      return during(group.elements, parts[index]!);
    }),
    // Parts that cover the year leave no day to the prices of the entry.
    ...(rest === undefined ? [] : during(base.group.elements, rest)),
  ];
  for (const { priceComponents } of elements) {
    for (const component of priceComponents) {
      const tiers = component.dimension === 'ENERGY' ? component.consumptionTiers : undefined;
      if (tiers !== undefined && tiers.period !== 'DAY') {
        fail(
          STEPS,
          '/tariff/seasonal',
          'The entry does not say whether a part of the year restarts a count of kWh over ' +
            'more than a day.',
        );
      }
    }
  }
  return { ...base, group: { ...base.group, elements: withDistinctIds(side, elements) } };
}

function energyGroup(
  side: Side,
  kind: EntryKind,
  value: unknown,
  calendars: ReadonlyMap<string, Calendar>,
  indices: ReadonlyMap<string, string>,
  seasons: readonly Season[],
  warnings: ConversionFinding[],
): MappedStructure {
  const structure = record(value, side.path);
  closed(structure, RATE_STRUCTURE_FIELDS, side.path);
  const { scheduleIsDefault } = structure;
  if (
    scheduleIsDefault !== undefined &&
    (typeof scheduleIsDefault !== 'boolean' || structure.schedule === undefined)
  ) {
    fail(
      MALFORMED,
      `${side.path}/scheduleIsDefault`,
      'scheduleIsDefault is not a boolean beside a schedule.',
    );
  }
  const period = TIER_PERIOD.get(structure.tierPeriod);
  if (period === undefined) {
    fail(
      MALFORMED,
      `${side.path}/tierPeriod`,
      `Unknown tierPeriod ${JSON.stringify(structure.tierPeriod)}.`,
    );
  }
  if (kind === 'flat') {
    if (structure.bands !== undefined || structure.schedule !== undefined) {
      fail(
        ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
        side.path,
        'A flat entry also carries bands or a schedule.',
      );
    }
    const flatRate = rate(structure.flatRate, `${side.path}/flatRate`);
    const price =
      structure.tiers === undefined
        ? flatRate
        : steppedRate(side, structure.tiers, `${side.path}/tiers`, period, flatRate);
    return {
      group: {
        id: side.groupId,
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: `${side.prefix}-flat`,
            priceComponents: [componentOf(side, price)],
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
  if (structure.tiers !== undefined) {
    fail(
      ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
      `${side.path}/tiers`,
      `A ${kind} entry has its steps in its bands, not beside them.`,
    );
  }
  const bands = parseBands(side, kind, structure.bands, period, seasonMonths(seasons), indices);
  const seasonal = [...bands.values()].findIndex((band) => band.seasonRates.length > 0);
  if (seasonal !== -1) {
    const path = `${side.path}/bands/${seasonal}/seasonRates`;
    if (kind === 'daytype' || kind === 'indexed') {
      fail(
        ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
        path,
        kind === 'daytype'
          ? 'A daytype entry cannot have season rates (packages/sdk-js/daytype.mjs, dayTypeIssues).'
          : 'An indexed entry cannot have season rates (packages/sdk-js/indexed.mjs, indexedIssues).',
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
  const elements =
    scheduleIsDefault === true
      ? contractBandElements(side, kind, structure, bands, warnings)
      : scheduleElements(side, structure.schedule, bands, calendar, warnings);
  return {
    group: { id: side.groupId, composition: 'EXCLUSIVE', elements },
    ...(calendar === undefined ? {} : { calendar }),
  };
}

/** Upstream band roles that are the two contract bands of §4.6. */
const CONTRACT_BAND: ReadonlyMap<unknown, ContractTimeBand> = new Map([
  ['peak', 'PEAK'],
  ['offpeak', 'OFF_PEAK'],
]);

/**
 * The elements of a schedule whose hours are a default, not those of the
 * customer. Written as time windows they would price a customer with other
 * hours wrongly, and nothing in the plan would tell. Each price is therefore
 * that of a contract band (§4.6): without the off-peak windows of a contract,
 * the plan resolves to gaps. The default hours travel in the extension.
 *
 * A contract has one list of windows, the same every day it holds on, so only one
 * peak and one off-peak band that share the same days in the same way can be
 * written so. A day that one band prices whole, such as a weekend at the night
 * rate, has no hours to replace: its price needs no contract. Anything else is
 * refused.
 */
function contractBandElements(
  side: Side,
  kind: 'tou' | 'daytype' | 'indexed',
  structure: Record<string, unknown>,
  bands: ReadonlyMap<string, Band>,
  warnings: ConversionFinding[],
): TariffElement[] {
  const path = `${side.path}/schedule`;
  const refuse = (detail: string) =>
    fail(
      ['DEFAULT_SCHEDULE_NOT_MAPPED', 'UNSUPPORTED_FEATURE'],
      path,
      `The hours are a default, not those of the customer, and ${detail}`,
    );
  if (kind === 'daytype') refuse('they depend on a day calendar.');
  const roles = new Map(
    (structure.bands as Record<string, unknown>[]).map(({ id, role }) => [
      id,
      CONTRACT_BAND.get(role),
    ]),
  );
  const own: ConversionFinding[] = [];
  const painted = paintSchedule(side, structure.schedule, bands, undefined, own);
  // A hole, an overlap or equal bounds.
  if (own.length > 0) refuse('they do not price every minute of the week once.');
  const isWholeDay = ({ windows }: PaintedElement) =>
    windows.length === 1 && windows[0]![0] === 0 && windows[0]![1] === MINUTES_PER_DAY;
  const contractBands = new Map<PaintedElement, ContractTimeBand>();
  for (const element of painted) {
    if (isWholeDay(element)) continue;
    const contractBand = roles.get(element.band.id);
    if (contractBand === undefined) {
      return refuse(`band ${element.band.id} has neither the role peak nor offpeak.`);
    }
    contractBands.set(element, contractBand);
  }
  // Every minute has one band, so two elements that split days split the same ones.
  if (contractBands.size !== 2 || new Set(contractBands.values()).size !== 2) {
    refuse(
      'they are not one peak and one off-peak band that share their days in one way: a contract ' +
        'states one list of off-peak windows, the same every day.',
    );
  }
  warnings.push({
    code: 'CONTRACT_TIME_BANDS',
    category: 'ASSUMPTION',
    path,
    detail:
      'The entry says that its hours are a default: those of a customer depend on the delivery ' +
      'point; supply them with Contract.parameters.offPeakWindows.',
  });
  const wholeDays = painted.filter(isWholeDay);
  if (wholeDays.length > 0) {
    warnings.push({
      code: 'DEFAULT_HOURS_WHOLE_DAYS',
      category: 'ASSUMPTION',
      path,
      detail:
        'The entry says that its hours are a default, without saying whether its days are. ' +
        `${wholeDays.map(({ band, days }) => `${band.id} on ${dayKey(days)}`).join(', ')} is read ` +
        'as the price of the whole day for every customer.',
    });
  }
  return withDistinctIds(
    side,
    painted.flatMap((element) => {
      const { band, days } = element;
      const contractTimeBand = contractBands.get(element);
      return bandPrices(band).map(({ season, yearlyPeriods, rate: price }) => ({
        id: [side.prefix, band.id, season, days.length === 7 ? undefined : dayKey(days)]
          .filter((part) => part !== undefined)
          .join('-'),
        conditions: {
          ...(yearlyPeriods === undefined ? {} : { yearlyPeriods }),
          ...daysOfWeekOf(days),
          ...(contractTimeBand === undefined ? {} : { contractTimeBand }),
        },
        priceComponents: [componentOf(side, price)],
      }));
    }),
  );
}

/** No condition for a whole week. */
function daysOfWeekOf(days: readonly number[]): { daysOfWeek?: DayOfWeek[] } {
  return days.length === 7 ? {} : { daysOfWeek: days.map((day) => DAYS_OF_WEEK[day] as DayOfWeek) };
}

/** Ids join parts that the entry writes, so two of them may be the same. */
function withDistinctIds(side: Side, elements: TariffElement[]): TariffElement[] {
  const ids = new Set<string>();
  for (const { id } of elements) {
    if (ids.has(id)) {
      fail(MALFORMED, `${side.path}/bands`, `Two sets of intervals give the element id ${id}.`);
    }
    ids.add(id);
  }
  return elements;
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
  kind: EntryKind,
  value: unknown,
  period: MeteringPeriod,
  seasons: ReadonlyMap<string, readonly number[]>,
  indices: ReadonlyMap<string, string>,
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
    if (bands.has(id)) fail(MALFORMED, `${path}/id`, `Band id ${id} is repeated.`);
    if (band.formula !== undefined && band.rate !== undefined) {
      fail(MALFORMED, path, `Band ${id} has both a rate and a formula.`);
    }
    if (band.tiers !== undefined && (kind !== 'tou' || band.seasonRates !== undefined)) {
      fail(
        ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
        `${path}/tiers`,
        kind === 'tou'
          ? `Band ${id} has both steps and season rates, and the schema does not combine them.`
          : `The bands of a ${kind} entry cannot have steps (ARCHITECTURE.md, section 4).`,
      );
    }
    const single =
      band.formula === undefined
        ? rate(band.rate, `${path}/rate`)
        : indexedRate(band.formula, `${path}/formula`, indices);
    bands.set(id, {
      id,
      rate:
        band.tiers === undefined || typeof single !== 'string'
          ? single
          : steppedRate(side, band.tiers, `${path}/tiers`, period, single),
      seasonRates: seasonRatesOf(band.seasonRates, `${path}/seasonRates`, seasons),
    });
  });
  return bands;
}

/**
 * Step prices: the first kWh of each period at the first rate, and so on. A band
 * counts only its own kWh (`tierPeriod` in tariff.schema.json), as an element does
 * with `ELEMENT_ENERGY` (§4.7.2).
 */
function steppedRate(
  side: Side,
  value: unknown,
  path: string,
  period: MeteringPeriod,
  first: DecimalString,
): SteppedRate {
  if (side.dimension !== 'ENERGY') {
    fail(STEPS, path, 'OETM 0.1 has no steps of injected energy.');
  }
  const tiers = optionalRecords(value, path);
  if (tiers.length < 2) fail(MALFORMED, path, 'Step prices need two steps or more.');
  let previous = '0';
  const steps = tiers.map((tier, index) => {
    const where = `${path}/${index}`;
    closed(tier, TIER_FIELDS, where);
    const price = rate(tier.rate, `${where}/rate`);
    const isLast = index === tiers.length - 1;
    if ((tier.upTo === undefined || tier.upTo === null) !== isLast) {
      fail(MALFORMED, `${where}/upTo`, 'Every step but the last one has an upper bound.');
    }
    if (isLast) return { price };
    const upToKwh = rate(tier.upTo, `${where}/upTo`);
    if (new Decimal(upToKwh).lte(previous)) {
      fail(MALFORMED, `${where}/upTo`, `${upToKwh} kWh is not above the step before.`);
    }
    previous = upToKwh;
    return { upToKwh, price };
  });
  if (steps[0]!.price !== first) {
    fail(MALFORMED, path, `The first step costs ${steps[0]!.price}, and the rate is ${first}.`);
  }
  return { period, steps };
}

/**
 * `factor x index + constant`, the index in the unit of the rate: exactly a
 * `priceFormula` with one term (§4.7.3), whose factor has no unit either.
 */
function indexedRate(
  value: unknown,
  path: string,
  indices: ReadonlyMap<string, string>,
): IndexedRate {
  const formula = record(value, path);
  closed(formula, FORMULA_FIELDS, path);
  const index = text(formula, 'index', path);
  const indexId = indices.get(index);
  if (indexId === undefined) {
    fail(['UNKNOWN_INDEX', 'MISSING_DATA'], `${path}/index`, `No index has the id ${index}.`);
  }
  const factor = rate(formula.factor, `${path}/factor`);
  if (factor === '0') fail(MALFORMED, `${path}/factor`, 'A factor of zero follows no index.');
  return { indexId, factor, constant: amount(formula.constant, `${path}/constant`) };
}

/**
 * The index ids of the plan, by their id in the entry; empty for a kind without indices.
 * Upstream gives one id to one index in the whole catalogue (`indices[].id` in
 * tariff.schema.json), so the namespace is that of the catalogue, not of the entry.
 */
function indicesOf(
  tariff: Record<string, unknown>,
  currency: string,
  priceBasis: PriceBasis,
): ReadonlyMap<string, string> {
  const ids = new Map<string, string>();
  const path = '/tariff/indices';
  const { kind, indices: value } = tariff;
  if (kind !== 'indexed') {
    if (value !== undefined) {
      fail(
        ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
        path,
        `A ${String(kind)} entry also declares price indices.`,
      );
    }
    return ids;
  }
  // An index has the tax basis of the plan (ETP-SEM-077), and upstream applies its formulas
  // before taxes (ARCHITECTURE.md, section 4): with taxes, the formula would be another one.
  if (priceBasis !== 'TAX_EXCLUDED') {
    fail(
      ['INDEXED_PRICES_WITH_TAXES', 'UNSUPPORTED_FEATURE'],
      '/meta/taxBasis',
      'The rates are formulas on a price index, which apply before taxes, and the prices of the ' +
        'entry include taxes.',
    );
  }
  optionalRecords(value, path).forEach((index, position) => {
    const at = `${path}/${position}`;
    closed(index, INDEX_FIELDS, at);
    const id = text(index, 'id', at);
    if (!SLUG.test(id) || ids.has(id)) {
      fail(MALFORMED, `${at}/id`, `Index id ${JSON.stringify(id)} is repeated or not a slug.`);
    }
    text(index, 'name', at);
    if (!INDEX_PERIODS.includes(text(index, 'period', at))) {
      fail(MALFORMED, `${at}/period`, `Unknown period ${JSON.stringify(index.period)}.`);
    }
    const unit = text(index, 'unit', at);
    if (!/^[A-Z]{3}\/(kWh|MWh)$/.test(unit)) {
      fail(MALFORMED, `${at}/unit`, `${JSON.stringify(unit)} is not a price per kWh or MWh.`);
    }
    if (!unit.startsWith(`${currency}/`)) {
      fail(
        ['INDEX_CURRENCY_MISMATCH', 'UNSUPPORTED_FEATURE'],
        `${at}/unit`,
        `Index ${id} is in ${unit}, and the plan in ${currency}.`,
      );
    }
    ids.set(id, catalogueIndexId(id));
  });
  if (ids.size === 0) fail(MALFORMED, path, 'An indexed entry declares no price index.');
  // Upstream rules (packages/sdk-js/indexed.mjs, indexedIssues). They read both sides of the
  // entry, so an export side that ends up dropped still counts.
  const followed = followedIndices(tariff);
  if (followed.size === 0) {
    fail(
      ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
      '/tariff',
      'No rate of an indexed entry is a formula.',
    );
  }
  [...ids.keys()].forEach((id, position) => {
    if (!followed.has(id)) {
      fail(
        ['UNUSED_INDEX', 'UNSUPPORTED_FEATURE'],
        `${path}/${position}`,
        `No formula follows the index ${id}.`,
      );
    }
  });
  return ids;
}

/** The OETM id of a price index of the catalogue. */
export function catalogueIndexId(id: string): string {
  return `open-energy-tariffs/${id}`;
}

/** The index of every formula, in the entry as it is written. */
function followedIndices(tariff: Record<string, unknown>): ReadonlySet<unknown> {
  return new Set(
    [tariff.import, tariff.export]
      .flatMap((side): unknown[] => (isRecord(side) && Array.isArray(side.bands) ? side.bands : []))
      .flatMap((band) => (isRecord(band) && isRecord(band.formula) ? [band.formula.index] : [])),
  );
}

/** How the indices of the plan are named, which decides the observations that price it. */
function indexIdentity(groups: readonly ComponentGroup[]): readonly ConversionFinding[] {
  const ids = new Set(
    groups.flatMap(({ elements }) =>
      elements.flatMap(({ priceComponents }) =>
        priceComponents.flatMap((c) => c.priceFormula?.terms.map((t) => t.indexId) ?? []),
      ),
    ),
  );
  if (ids.size === 0) return [];
  return [
    {
      code: 'INDEX_ID_SCOPED',
      category: 'ASSUMPTION',
      path: '/tariff/indices',
      detail:
        'The catalogue names its price indices and holds none of their values. The prices follow ' +
        `${[...ids].join(', ')}, and only observations published under these ids, before taxes, ` +
        'give them a value.',
    },
  ];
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
  readonly rate: Rate;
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
 * One painted element per (band, calendar value, window set): a band's windows are merged day by
 * day, so one band listed under day sets that intersect is one price over
 * the union of its windows (#144), then the days whose merged windows are
 * identical share an element. Elements follow the first schedule interval
 * that paints them, then their first day. Windows crossing midnight are
 * split (ETP-SEM-012); uncovered minutes are reported, never filled. An
 * interval listing several calendar values gives one element per value; one
 * without `dayType` gives an element without a calendar condition.
 */
function paintSchedule(
  side: Side,
  value: unknown,
  bands: ReadonlyMap<string, Band>,
  calendar: Calendar | undefined,
  warnings: ConversionFinding[],
): PaintedElement[] {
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
  // On one day, a band is in one element. Over a longer period its count would be split.
  const counted = elements.map(({ band }) => band).filter(({ rate: r }) => isLongCount(r));
  if (new Set(counted).size < counted.length) {
    fail(
      STEPS,
      `${side.path}/schedule`,
      'A band counts its kWh over more than a day and has other hours on some days: OETM counts ' +
        'the kWh of each set of hours apart (§4.7.2).',
    );
  }
  return elements;
}

const isLongCount = (value: Rate) =>
  typeof value !== 'string' && 'steps' in value && value.period !== 'DAY';

/** The elements of a schedule: each painted one, at each of its prices over the year. */
function scheduleElements(
  side: Side,
  value: unknown,
  bands: ReadonlyMap<string, Band>,
  calendar: Calendar | undefined,
  warnings: ConversionFinding[],
): TariffElement[] {
  const elements = paintSchedule(side, value, bands, calendar, warnings);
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
  return withDistinctIds(
    side,
    elements.flatMap(({ band, value: calendarValue, days, windows }) =>
      bandPrices(band).map(({ season, yearlyPeriods, rate: price }) => ({
        id: [side.prefix, band.id, calendarValue, season, dayKey(days)]
          .filter((part) => part !== undefined)
          .join('-'),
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
          ...daysOfWeekOf(days),
          timeWindows: windows.map(([s, e]) => ({ start: clock(s), end: clock(e) })),
        },
        priceComponents: [componentOf(side, price)],
      })),
    ),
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

/** A part of the year with its own prices, as the entry writes it. */
interface SeasonalPart {
  readonly path: string;
  /** Month-days, both included. */
  readonly from: string;
  readonly to: string;
  readonly supply?: unknown;
  readonly structure: Record<string, unknown>;
}

function seasonalPartsOf(
  tariff: Record<string, unknown>,
  kind: EntryKind,
  seasons: readonly Season[] | undefined,
): SeasonalPart[] {
  const parts = optionalRecords(tariff.seasonal, '/tariff/seasonal');
  if (parts.length > 0 && ((kind !== 'flat' && kind !== 'tou') || seasons !== undefined)) {
    fail(
      ['INCONSISTENT_KIND', 'UNSUPPORTED_FEATURE'],
      '/tariff/seasonal',
      seasons === undefined
        ? `Only a flat or tou entry has parts of the year with their own prices, not a ${kind} one.`
        : 'The entry has both seasons and parts of the year, and the schema does not combine them.',
    );
  }
  return parts.map((part, index) => {
    const path = `/tariff/seasonal/${index}`;
    closed(part, SEASONAL_FIELDS, path);
    for (const field of ['from', 'to']) {
      if (!DAYS_OF_YEAR.includes(part[field] as string)) {
        fail(MALFORMED, `${path}/${field}`, `${JSON.stringify(part[field])} is not a day MM-DD.`);
      }
    }
    return {
      path,
      from: part.from as string,
      to: part.to as string,
      supply: part.supply,
      structure: record(part.import, `${path}/import`),
    };
  });
}

/** Every `MM-DD`, 29 February included. */
const DAYS_OF_YEAR: readonly string[] = Array.from({ length: 366 }, (_, day) =>
  Temporal.PlainDate.from('2028-01-01').add({ days: day }).toString().slice(5),
);

/**
 * The yearly periods of each part, and of the days that no part holds: no
 * period for the whole year, and `rest` is absent when no day is left.
 */
function datesOfParts(seasonal: readonly SeasonalPart[]): {
  readonly parts: readonly (readonly YearlyPeriod[])[];
  readonly rest?: readonly YearlyPeriod[];
} {
  const owners = DAYS_OF_YEAR.map(() => -1);
  seasonal.forEach(({ path, from, to }, part) => {
    const last = DAYS_OF_YEAR.indexOf(to);
    for (let day = DAYS_OF_YEAR.indexOf(from); ; day = (day + 1) % owners.length) {
      if (owners[day] !== -1) {
        fail(
          ['OVERLAPPING_SEASONS', 'UNSUPPORTED_FEATURE'],
          path,
          `Two parts of the year hold ${DAYS_OF_YEAR[day]}, and the schema does not say which applies.`,
        );
      }
      owners[day] = part;
      if (day === last) return;
    }
  });
  const periodsOf = (owner: number): YearlyPeriod[] => {
    const isEdge = (day: number) => owners[day] !== owners.at(day - 1);
    return owners.flatMap((of, from) => {
      if (of !== owner || !isEdge(from)) return [];
      let to = (from + 1) % owners.length;
      while (!isEdge(to)) to = (to + 1) % owners.length;
      return [{ from: DAYS_OF_YEAR[from]!, to: DAYS_OF_YEAR[to]! }];
    });
  };
  return {
    parts: seasonal.map((_, part) => periodsOf(part)),
    ...(owners.includes(-1) ? { rest: periodsOf(-1) } : {}),
  };
}

/**
 * What is left of the energy price and of the daily charge after the discounts.
 * The schema states all that §9.5 asks to write the resulting prices: the rates are
 * before the discounts, which every customer gets without a condition and which
 * add up. The product is exact.
 */
function discountsOf(value: unknown): {
  readonly energy: Decimal;
  readonly supply: Decimal;
  readonly findings: readonly ConversionFinding[];
} {
  const off = { energy: new Exact(0), supply: new Exact(0) };
  const findings = optionalRecords(value, '/tariff/discounts').map(
    (discount, index): ConversionFinding => {
      const path = `/tariff/discounts/${index}`;
      closed(discount, DISCOUNT_FIELDS, path);
      const percent = rate(discount.percent, `${path}/percent`);
      const on = discount.on as string;
      if (!DISCOUNTED.includes(on)) {
        fail(MALFORMED, `${path}/on`, `Unknown base ${JSON.stringify(on)} of a discount.`);
      }
      if (on !== 'supply') off.energy = off.energy.plus(percent);
      if (on !== 'usage') off.supply = off.supply.plus(percent);
      if (off.energy.gt(100) || off.supply.gt(100)) {
        fail(MALFORMED, path, 'The discounts exceed 100%.');
      }
      return {
        code: 'DISCOUNT_IN_PRICES',
        category: 'DISPLAY_FIELD',
        path,
        detail:
          `The prices include the discount of ${percent}% on the ${on}, which the entry states ` +
          'apart from its rates.',
      };
    },
  );
  const left = (percent: Decimal) => new Exact(1).minus(percent.div(100));
  return { energy: left(off.energy), supply: left(off.supply), findings };
}

const times = (price: DecimalString, factor: Decimal): DecimalString =>
  factor.times(price).toFixed();

const discounted = (side: Side, factor: Decimal): Side => ({
  ...side,
  signed: (price) => times(side.signed(price), factor),
});

/**
 * The daily charge. A standing charge cannot depend on the season (ETP-SEM-013): when
 * a part of the year has another one, neither is written, since either would be
 * wrong for some days.
 */
function supplyGroup(
  value: unknown,
  seasonal: readonly SeasonalPart[],
  factor: Decimal,
): { readonly group?: ComponentGroup; readonly dropped: readonly UnmappedFeature[] } {
  const dailyOf = (supply: unknown, path: string) => {
    if (supply === undefined) return undefined;
    closed(record(supply, path), ['daily'], path);
    return times(rate((supply as Record<string, unknown>).daily, `${path}/daily`), factor);
  };
  const daily = dailyOf(value, '/tariff/supply');
  const changes = seasonal.flatMap(({ path, from, to, supply }) => {
    const own = dailyOf(supply, `${path}/supply`);
    return own === undefined || own === daily ? [] : [`${own} from ${from} to ${to}`];
  });
  if (changes.length > 0) {
    return {
      dropped: [
        {
          code: 'FIXED_SUBSCRIPTION_CHARGE',
          category: 'UNSUPPORTED_FEATURE',
          source: 'tariff.seasonal.supply',
          path: '/tariff/seasonal',
          detail:
            `The daily charge is ${changes.join(', ')}, and ${daily ?? 'not stated'} on other days. ` +
            'OETM 0.1 has no standing charge by season (ETP-SEM-013), so the plan has none.',
        },
      ],
    };
  }
  if (daily === undefined) return { dropped: [] };
  return {
    group: {
      id: 'supply-group',
      composition: 'EXCLUSIVE',
      elements: [
        {
          id: 'supply',
          priceComponents: [{ dimension: 'SUBSCRIPTION', price: daily, period: 'DAY' }],
        },
      ],
    },
    dropped: [],
  };
}

/** The yearly fees that every customer pays, on top of the daily charge; no discount applies to them. */
function feesGroup(value: unknown): ComponentGroup | undefined {
  const fees = optionalRecords(value, '/tariff/fees');
  if (fees.length === 0) return undefined;
  return {
    id: 'fees-group',
    composition: 'SUM',
    elements: fees.map((fee, index) => {
      const path = `/tariff/fees/${index}`;
      closed(fee, FEE_FIELDS, path);
      text(fee, 'name', path);
      return {
        id: `fee-${index + 1}`,
        priceComponents: [
          {
            dimension: 'SUBSCRIPTION',
            price: rate(fee.perYear, `${path}/perYear`),
            period: 'YEAR',
          },
        ],
      };
    }),
  };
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
  indices: ReadonlyMap<string, string>,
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
        : tariff.kind === 'indexed'
          ? 'indexed'
          : 'tou';
  // Those of a structure that ends up dropped speak of nothing in the plan.
  const own: ConversionFinding[] = [];
  try {
    const { group, calendar } = energyGroup(
      EXPORT,
      kind,
      structure,
      calendars,
      indices,
      seasons,
      own,
    );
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
        'Rates and daily charges of separately metered controlled-load circuits are not carried: ' +
        'OETM 0.1 has no metering register or circuit dimension.',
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

/**
 * The prices that applied before the current ones. They are not carried yet: a
 * day before `validFrom` has no price in the plan, never the current one.
 */
function earlierPrices(history: unknown, validFrom: unknown): UnmappedFeature[] {
  if (optionalRecords(history, '/history').length === 0) return [];
  if (validFrom === undefined) {
    fail(
      MALFORMED,
      '/history',
      'An entry with a history needs tariff.validFrom: without it, the current prices would ' +
        'apply to the past as well.',
    );
  }
  return [
    {
      code: 'OTHER',
      category: 'UNSUPPORTED_FEATURE',
      source: 'history',
      path: '/history',
      detail: 'Prices of earlier periods are not carried: this importer does not map them yet.',
    },
  ];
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

/** How the Flemish importer upstream writes it (importers/vnr-be), for fixed prices and formulas. */
const COHORT_NOTE = /\b(?:prices|formulas) are for contracts signed in the month concerned\b/i;

/**
 * Prices that stay with the customers who signed when they were offered. `validFrom`
 * then says which contracts have them, not from when every customer pays them. The
 * v1 schema has no member for it, so an `indexed` entry never says it in a
 * structured way, and another entry says it in its notes at most. OETM would
 * write a `subscriptionPeriod` (§4.10), whose end the entry does not give.
 */
function contractCohort(kind: string, notes: unknown): UnmappedFeature[] {
  const isNoted = typeof notes === 'string' && COHORT_NOTE.test(notes);
  if (!isNoted && kind !== 'indexed') return [];
  return [
    {
      code: 'PRICING_RESTRICTION',
      category: 'UNSUPPORTED_FEATURE',
      source: 'tariff.validFrom',
      path: '/tariff/validFrom',
      detail:
        (isNoted
          ? 'The notes say that the prices are for contracts signed in the month concerned'
          : 'No member says whether the formulas also apply to contracts signed earlier') +
        ', and the plan cannot carry it: read its prices as those of the offer, not of any ' +
        'existing contract.',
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

function isWebAddress(value: unknown): value is string {
  return typeof value === 'string' && /^https?:\/\//.test(value) && isAbsoluteUri(value);
}

function webAddress(value: unknown, path: string): string {
  if (!isWebAddress(value)) {
    fail(MALFORMED, path, `${JSON.stringify(value)} is not an http or https address.`);
  }
  return value;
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
      ...(options.providerRecord === undefined
        ? []
        : [
            `The provider's details and energy mix come from the record ${String(meta.providerId)} ` +
              'of the same catalogue, which states no licence; the licence here is that of the entry.',
          ]),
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
 * Where and to whom the entry says the plan is offered (§4.10). A restriction that no member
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

  const customerType = CUSTOMER_TYPE.get(meta.customerType);
  if (meta.customerType !== undefined && customerType === undefined) {
    fail(
      MALFORMED,
      '/meta/customerType',
      `Unknown meta.customerType ${JSON.stringify(meta.customerType)}.`,
    );
  }

  const restrictions = restrictionsOf(meta.restrictions);
  const criteria: readonly Criterion[] = [
    ...unmapped.map(({ field, value }) => ({
      type: 'OTHER' as const,
      description:
        `${field === 'coverage/exclude' ? 'Outside' : 'In'} the area that the entry states ` +
        `as meta/${field}: ${value}`,
    })),
    ...restrictions.requires,
  ];
  // The list holds each criterion once.
  const requires = [...new Map(criteria.map((c) => [JSON.stringify(c), c])).values()];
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
    ...(customerType === undefined ? {} : { customerTypes: [customerType] }),
    ...(meta.availableUntil === undefined
      ? {}
      : { subscriptionPeriod: { to: dayAfter(meta.availableUntil, '/meta/availableUntil') } }),
    ...(restrictions.annualConsumptionKwh === undefined
      ? {}
      : { annualConsumptionKwh: restrictions.annualConsumptionKwh }),
    ...(requires.length === 0 ? {} : { requires }),
  };
  return {
    ...(Object.keys(applicability).length === 0 ? {} : { applicability }),
    findings: [...unmapped.map(({ field }) => `/meta/${field}`), ...restrictions.asText].map(
      (path) => ({
        code: 'APPLICABILITY_AS_TEXT',
        category: 'DISPLAY_FIELD',
        path,
        detail:
          'No member of applicability states this restriction in full: it is kept as an OTHER ' +
          'criterion.',
      }),
    ),
  };
}

/**
 * Who can take the plan (§4.10). A customer must meet every restriction, so each one
 * is a criterion of `requires` or a bound of the yearly consumption. One that no
 * member holds is kept as an `OTHER` criterion, with a finding.
 */
function restrictionsOf(value: unknown): {
  readonly annualConsumptionKwh?: AnnualConsumptionRange;
  readonly requires: readonly Criterion[];
  readonly asText: readonly string[];
} {
  const restrictions = optionalRecords(value, '/meta/restrictions');
  if (value !== undefined && restrictions.length === 0) {
    fail(MALFORMED, '/meta/restrictions', 'The list is empty.');
  }
  const requires: Criterion[] = [];
  const asText: string[] = [];
  const bounds: { min?: DecimalString; max?: DecimalString } = {};
  restrictions.forEach((restriction, index) => {
    const path = `/meta/restrictions/${index}`;
    closed(restriction, RESTRICTION_FIELDS, path);
    const { type } = restriction;
    const description =
      restriction.description === undefined && !DESCRIBED.has(type)
        ? undefined
        : text(restriction, 'description', path);
    if (description?.trim() === '') {
      fail(MALFORMED, `${path}/description`, 'The description is blank.');
    }
    const keepAsText = (words: string) => {
      requires.push({ type: 'OTHER', description: words });
      asText.push(path);
    };

    const limit = LIMITS.get(type);
    if (limit !== undefined) {
      const { bound, of } = limit;
      const amount = rate(restriction.value, `${path}/value`);
      const unit = LIMIT_UNITS[of].find((known) => known === restriction.unit);
      if (unit === undefined) {
        fail(
          MALFORMED,
          `${path}/unit`,
          `${JSON.stringify(restriction.unit)} is not a unit of ${String(type)}.`,
        );
      }
      const words = description === undefined ? '' : `: ${description}`;
      // The words may change what the limit counts, such as the off-peak hours only, so
      // a described consumption is not a bound on the whole year's.
      if (of === 'power' || description !== undefined) {
        const quantity = of === 'power' ? 'Subscribed power' : 'Consumption';
        keepAsText(
          `${quantity} of at ${bound === 'min' ? 'least' : 'most'} ${amount} ${unit}${words}`,
        );
        return;
      }
      // Every bound holds, so the narrowest one does.
      const other = bounds[bound];
      bounds[bound] =
        other === undefined
          ? amount
          : Decimal[bound === 'min' ? 'max' : 'min'](other, amount).toFixed();
      return;
    }

    for (const field of ['value', 'unit']) {
      if (restriction[field] !== undefined) {
        fail(MALFORMED, `${path}/${field}`, 'Only a limit has a value and a unit.');
      }
    }
    if (type === 'equipment') {
      keepAsText(`Equipment: ${description}`);
      return;
    }
    const criterion = CRITERION_TYPE.get(type);
    if (criterion === undefined) {
      fail(MALFORMED, `${path}/type`, `Unknown restriction type ${JSON.stringify(type)}.`);
    }
    // A type that needs a description has one: DESCRIBED is checked above.
    requires.push({
      type: criterion,
      ...(description === undefined ? {} : { description }),
    } as Criterion);
  });

  const range: AnnualConsumptionRange = {
    // At least zero restricts nothing (§4.10).
    ...(bounds.min === undefined || bounds.min === '0'
      ? {}
      : { min: bounds.min, minIncluded: true }),
    ...(bounds.max === undefined ? {} : { max: bounds.max, maxIncluded: true }),
  };
  if (holdsNoConsumption(range)) {
    fail(
      MALFORMED,
      '/meta/restrictions',
      `No yearly consumption is at least ${range.min} and at most ${range.max} kWh.`,
    );
  }
  return {
    ...(Object.keys(range).length === 0 ? {} : { annualConsumptionKwh: range }),
    requires,
    asText,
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
    ...(structure.scheduleIsDefault === true ? { defaultImportSchedule: structure.schedule } : {}),
    ...(isRecord(tariff.export) && tariff.export.scheduleIsDefault === true
      ? { defaultExportSchedule: tariff.export.schedule }
      : {}),
    ...(seasons === undefined ? {} : { seasons }),
    ...(tariff.calendars === undefined ? {} : { calendars: tariff.calendars }),
    ...(tariff.indices === undefined ? {} : { indices: tariff.indices }),
    ...(tariff.seasonal === undefined ? {} : { seasonal: tariff.seasonal }),
    ...(tariff.discounts === undefined ? {} : { discounts: tariff.discounts }),
    ...(tariff.fees === undefined ? {} : { fees: tariff.fees }),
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

/** A non-negative {@link amount}. */
function rate(value: unknown, path: string): DecimalString {
  if (typeof value !== 'number' || !(value >= 0)) {
    fail(MALFORMED, path, `${JSON.stringify(value)} is not a non-negative number.`);
  }
  return amount(value, path);
}

/** A JSON number within 1e±30 as an exact decimal string, never rounded. */
function amount(value: unknown, path: string): DecimalString {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    fail(MALFORMED, path, `${JSON.stringify(value)} is not a number.`);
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

/** The end of a half-open range whose last day is `value`. */
function dayAfter(value: unknown, path: string): LocalDate {
  const last = localDate(value, path);
  if (last === '9999-12-31') fail(MALFORMED, path, `${last} is the last date that exists.`);
  return Temporal.PlainDate.from(last).add({ days: 1 }).toString();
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
