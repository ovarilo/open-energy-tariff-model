import type { Contract } from '../../domain/contract.ts';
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
import { jsonPointer } from '../../domain/json-pointer.ts';
import {
  LICENCE_NOT_STATED,
  SPEC_VERSION,
  type DecimalString,
  type LocalDate,
} from '../../domain/pivot-common.ts';
import {
  isAbsoluteUri,
  isInstant,
  isUsableLicence,
  provenanceOptionViolation,
} from '../../domain/provenance-options.ts';
import { contextFromFormat } from '../../domain/stated-context.ts';
import type { TariffElement, TariffPlan, TariffPlanVersion } from '../../domain/tariff-plan.ts';
import { readConventions, type StatedConventions } from './conventions.ts';
import { offerFamily, type OfferFamily, type RuleOptions } from './offer-types.ts';

/**
 * Importer for the public offer catalogue of MyElectricalData
 * (https://github.com/MyElectricalData/myelectricaldata_new), the JSON answer
 * of `GET /api/energy/offers`: `{ success, conventions, data: [offer, …] }`,
 * one row per offer, option, subscribed power and validity period. See
 * docs/sources/myelectricaldata.md for the mapping.
 */

export const MYELECTRICALDATA_OFFERS_FORMAT = 'myelectricaldata/energy-offers';

/**
 * Namespace of the plan extension that carries, per version, the row fields
 * OETM has no member for (ids, description, offer page, update dates, source
 * document). Never required: no price depends on it.
 */
export const MYELECTRICALDATA_EXTENSION =
  'https://github.com/ovarilo/open-energy-tariff-model/extensions/myelectricaldata/v1';

/** What names one offer of the catalogue; its rows are the successive versions. */
export interface MyElectricalDataOfferKey {
  readonly providerId: string;
  readonly name: string;
  /** `offer_type` of the rows: `BASE`, `TEMPO`, `SEASONAL`… */
  readonly offerType: string;
  readonly powerKva: number;
}

export interface MyElectricalDataImportOptions {
  /**
   * Supplier name, which only `GET /api/energy/providers` gives; without it
   * the plan names no supplier.
   */
  readonly providerName?: string;
  /**
   * For a weekend offer, what its terms say and the rows do not: the weekend
   * prices apply on Saturday, on Sunday, on the holidays of this public
   * holiday calendar when one is named, and on no other day. `{}` states that
   * public holidays are priced like any other day. Leave it out for an offer
   * whose customer also chooses a weekday.
   */
  readonly weekendScope?: { readonly publicHolidayCalendarId?: string };
  /** Terms of the data; the catalogue states none. */
  readonly licence?: string;
  /** Where the answer was retrieved from. */
  readonly uri?: string;
  /** When the answer was retrieved, an RFC 3339 instant. */
  readonly retrievedAt?: string;
}

/** One offer at one subscribed power, as Open Energy Tariff Model 0.1 documents. */
export interface MyElectricalDataImport {
  readonly plan: TariffPlan;
  /** The subscribed power the plan was imported at. */
  readonly contract: Contract;
}

const TIME_ZONE = 'Europe/Paris';
/** Fields mapped to members of the plan. */
const MAPPED_FIELDS: ReadonlySet<string> = new Set([
  'provider_id',
  'name',
  'offer_type',
  'power_kva',
  'subscription_price',
  'valid_from',
  'valid_to',
  'hc_schedules',
]);
/** Fields carried verbatim by the extension. */
const EXTENSION_FIELDS = [
  'id',
  'description',
  'offer_url',
  'price_updated_at',
  'created_at',
  'is_active',
  'source_url',
  'source_read_on',
  'source_sha256',
] as const;

/** Extension fields that identify the document a row was read from, with what each must be. */
const SOURCE_FIELDS: Readonly<Record<string, readonly [(value: unknown) => boolean, string]>> = {
  source_url: [isAbsoluteUri, 'an absolute URI'],
  source_read_on: [isLocalDate, 'a YYYY-MM-DD date'],
  source_sha256: [
    (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value),
    'a SHA-256 in 64 lowercase hexadecimal digits',
  ],
};

/**
 * Longest price accepted. The upstream column is `Numeric(10, 5)`; the bound
 * leaves room and keeps a hostile value away from later arithmetic.
 */
const PRICE = /^\d{1,10}(?:\.\d{1,10})?$/;

const INVALID_WEEKEND_SCOPE = ['INVALID_WEEKEND_SCOPE_OPTION', 'MISSING_DATA'] as const;
const MALFORMED = ['MALFORMED_FIELD', 'UNMAPPED_FIELD'] as const;

/** Input the importer cannot represent; caught and reported, never thrown to the caller. */
class UnsupportedInput extends Error {
  constructor(readonly finding: ConversionFinding) {
    super(finding.detail);
  }
}

function fail(
  [code, category]: readonly [string, FindingCategory],
  detail: string,
  path?: string,
): never {
  throw new UnsupportedInput({ code, category, ...(path === undefined ? {} : { path }), detail });
}

/**
 * Imports one offer at one subscribed power from the parsed answer of
 * `GET /api/energy/offers`, with every version the answer holds (all of them
 * with `?include_history=true`). Never throws: malformed input, or an offer
 * type OETM 0.1 or this importer cannot price, yields an `UNSUPPORTED`
 * result. Every warning is classified.
 */
export function importMyElectricalDataOffer(
  answer: unknown,
  key: MyElectricalDataOfferKey,
  options: MyElectricalDataImportOptions = {},
): ConversionResult<MyElectricalDataImport> {
  try {
    // A caller outside TypeScript may pass null or a primitive: read it as no options.
    return importOrFail(answer, checkKey(key), isRecord(options) ? options : {});
  } catch (error) {
    if (error instanceof UnsupportedInput) {
      return refused<MyElectricalDataImport>([error.finding]);
    }
    throw error;
  }
}

/** The `source` of the conversion report of an import of `key`. */
export function myElectricalDataReportSource(
  key: MyElectricalDataOfferKey,
  options: MyElectricalDataImportOptions = {},
): ConversionReportSource {
  return {
    format: MYELECTRICALDATA_OFFERS_FORMAT,
    sourceId: offerId(key),
    licence: isUsableLicence(options.licence) ? options.licence : LICENCE_NOT_STATED,
  };
}

/** A row of the selected offer, with its JSON Pointer in the answer. */
interface Row {
  readonly value: Record<string, unknown>;
  readonly path: string;
}

function importOrFail(
  answer: unknown,
  key: MyElectricalDataOfferKey,
  options: MyElectricalDataImportOptions,
): ConversionResult<MyElectricalDataImport> {
  checkOptions(options);
  const rows = rowsOf(answer, key);
  const family = offerFamily(key.offerType, key.name);
  if (family === undefined) {
    fail(
      ['UNSUPPORTED_OFFER_TYPE', 'UNSUPPORTED_FEATURE'],
      `Offers of type ${JSON.stringify(key.offerType)} are not imported: this importer ` +
        'does not know when their prices apply.',
      `${rows[0]!.path}/offer_type`,
    );
  }

  const conventions = readConventions(
    (answer as Record<string, unknown>).conventions,
    key.offerType === 'TEMPO',
  );
  if ('code' in conventions) throw new UnsupportedInput(conventions);

  const publicHolidayCalendarId = options.weekendScope?.publicHolidayCalendarId;
  const ruleOptions: RuleOptions = {
    tempoHoursStated: conventions.tempoHours,
    ...(options.weekendScope === undefined
      ? {}
      : { weekendPricesOnHolidays: publicHolidayCalendarId !== undefined }),
  };
  if (options.weekendScope !== undefined && family.hasWeekend === undefined) {
    fail(
      INVALID_WEEKEND_SCOPE,
      `The import option "weekendScope" is given, and offers of type ${key.offerType} have no ` +
        'weekend price.',
    );
  }

  const id = offerId(key);
  const warnings: ConversionFinding[] = [];
  const unmapped: UnmappedFeature[] = [];
  const versions: TariffPlanVersion[] = [];
  const carried: Record<string, unknown>[] = [];
  for (const row of rows) {
    checkFields(row, family.prices);
    const effective = effectiveOf(row, warnings, unmapped);
    if (effective === undefined) continue;
    const version: TariffPlanVersion = {
      id: `${id}@${effective.from}`,
      effective,
      parameters: { subscribedPowerKva: String(key.powerKva) },
      componentGroups: [
        {
          id: 'energy-group',
          composition: 'EXCLUSIVE',
          elements: energyElements(row, family, ruleOptions),
        },
        {
          id: 'subscription-group',
          composition: 'EXCLUSIVE',
          elements: [
            {
              id: 'subscription',
              priceComponents: [
                {
                  dimension: 'SUBSCRIPTION',
                  price: price(row, 'subscription_price'),
                  period: 'MONTH',
                },
              ],
            },
          ],
        },
      ],
    };
    versions.push(version);
    carried.push({ versionId: version.id, ...extensionOf(row) });
  }
  if (versions.length === 0) {
    fail(
      ['NO_EFFECTIVE_VERSION', 'MISSING_DATA'],
      `No row of ${id} is effective for a whole day.`,
      '/data',
    );
  }
  versions.sort((a, b) => a.effective.from.localeCompare(b.effective.from));
  carried.sort((a, b) => String(a.versionId).localeCompare(String(b.versionId)));
  assertNoOverlap(versions);

  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id,
    ...(options.providerName === undefined
      ? {}
      : { provider: { id: key.providerId, name: options.providerName } }),
    name: key.name,
    currency: 'EUR',
    timeZone: TIME_ZONE,
    priceBasis: 'TAX_INCLUDED',
    calendarReferences: family.calendar === undefined ? [] : [family.calendar],
    ...(publicHolidayCalendarId === undefined ? {} : { publicHolidayCalendarId }),
    versions,
    provenance: {
      format: MYELECTRICALDATA_OFFERS_FORMAT,
      sourceId: id,
      ...(options.uri === undefined ? {} : { uri: options.uri }),
      ...(options.retrievedAt === undefined ? {} : { retrievedAt: options.retrievedAt }),
      licence: options.licence ?? LICENCE_NOT_STATED,
      notes: [
        'MyElectricalData copies the prices from the price lists the suppliers publish; ' +
          'offer_url, when set, names the supplier page or document of a version.',
        ...(options.licence === undefined
          ? ['The catalogue states no licence for its data (the Apache-2.0 licence covers code).']
          : []),
      ],
    },
    extensions: { [MYELECTRICALDATA_EXTENSION]: { versions: carried } },
  };
  const contract: Contract = {
    specVersion: SPEC_VERSION,
    tariffPlanId: id,
    parameters: { subscribedPowerKva: String(key.powerKva) },
  };
  const data = { plan, contract };
  const needsContractHours = versions.some((version) =>
    version.componentGroups.some((group) =>
      group.elements.some((e) => e.conditions?.contractTimeBand !== undefined),
    ),
  );
  warnings.unshift(
    ...formatContext(key, options, conventions),
    ...family
      .findings(needsContractHours, ruleOptions)
      .map((finding) => ({ ...finding, path: '/data' })),
  );
  const isPartial = unmapped.length > 0 || warnings.some(marksLoss);
  return withClassifiedWarnings(
    (details) => (isPartial ? partial(data, unmapped, details) : lossless(data, details)),
    warnings,
  );
}

/** What the format fixes and the answer leaves unsaid (ADR 0004); none is a loss. */
function formatContext(
  key: MyElectricalDataOfferKey,
  options: MyElectricalDataImportOptions,
  stated: StatedConventions,
): ConversionFinding[] {
  const path = '/data';
  return [
    ...(stated.timeZone
      ? []
      : [
          contextFromFormat(
            'timeZone',
            'The answer states no time zone; MyElectricalData dates its price lists at midnight in ' +
              'Europe/Paris.',
            path,
          ),
        ]),
    ...(stated.currency
      ? []
      : [
          contextFromFormat(
            'currency',
            'The answer states no currency; MyElectricalData documents every price in euros.',
            path,
          ),
        ]),
    ...(stated.priceBasis
      ? []
      : [
          contextFromFormat(
            'priceBasis',
            'The answer states no price basis; MyElectricalData documents every price as tax-included ' +
              '(TTC).',
            path,
          ),
        ]),
    ...(options.providerName === undefined
      ? [
          {
            code: 'PROVIDER_NAME_NOT_STATED',
            category: 'ASSUMPTION' as const,
            path,
            detail:
              `The rows name the supplier only by its id ${key.providerId}; the plan leaves it ` +
              'unset unless the caller passes providerName.',
          },
        ]
      : []),
  ];
}

function checkKey(key: unknown): MyElectricalDataOfferKey {
  const { providerId, name, offerType, powerKva } = isRecord(key) ? key : {};
  const texts = [providerId, name, offerType];
  if (
    !texts.every((value) => typeof value === 'string' && value !== '') ||
    !Number.isSafeInteger(powerKva) ||
    (powerKva as number) <= 0
  ) {
    fail(
      ['INVALID_OFFER_KEY', 'MISSING_DATA'],
      'An offer key needs a providerId, a name, an offerType and a powerKva that is a positive ' +
        'integer.',
    );
  }
  return key as MyElectricalDataOfferKey;
}

function checkOptions(options: MyElectricalDataImportOptions): void {
  const violation = provenanceOptionViolation(options);
  if (violation !== undefined) fail([violation.code, violation.category], violation.detail);
  const { providerName, weekendScope } = options as Record<string, unknown>;
  if (providerName !== undefined && (typeof providerName !== 'string' || providerName === '')) {
    fail(
      ['INVALID_PROVIDER_NAME_OPTION', 'MISSING_DATA'],
      'The import option "providerName" is not a non-empty string.',
    );
  }
  if (weekendScope === undefined) return;
  const calendarId = isRecord(weekendScope) ? weekendScope.publicHolidayCalendarId : null;
  if (calendarId !== undefined && (typeof calendarId !== 'string' || calendarId === '')) {
    fail(
      INVALID_WEEKEND_SCOPE,
      'The import option "weekendScope" is not an object whose publicHolidayCalendarId, when ' +
        'given, is a non-empty string.',
    );
  }
}

function offerId(key: MyElectricalDataOfferKey): string {
  return `${key.providerId}/${key.name}/${key.offerType}/${key.powerKva}kVA`;
}

function rowsOf(answer: unknown, key: MyElectricalDataOfferKey): Row[] {
  if (!isRecord(answer) || answer.success !== true || !Array.isArray(answer.data)) {
    fail(
      ['NOT_AN_OFFERS_ANSWER', 'UNSUPPORTED_FEATURE'],
      'The value is not a successful answer of GET /api/energy/offers: { success: true, data: [] }.',
    );
  }
  const rows: Row[] = [];
  answer.data.forEach((value: unknown, index) => {
    if (
      isRecord(value) &&
      value.provider_id === key.providerId &&
      value.name === key.name &&
      value.offer_type === key.offerType &&
      value.power_kva === key.powerKva
    ) {
      rows.push({ value, path: jsonPointer('data', String(index)) });
    }
  });
  if (rows.length === 0) {
    fail(['MISSING_OFFER', 'MISSING_DATA'], `The answer has no row for ${offerId(key)}.`, '/data');
  }
  return rows;
}

/**
 * Refuses a row that says more than the importer reads: a price of another
 * offer type, hours of its own, or a field added upstream since the pinned
 * revision. A `null` states nothing.
 */
function checkFields({ value, path }: Row, priceFields: readonly string[]): void {
  for (const [field, content] of Object.entries(value)) {
    if (content === null || MAPPED_FIELDS.has(field) || priceFields.includes(field)) continue;
    if ((EXTENSION_FIELDS as readonly string[]).includes(field)) {
      const [isValid, expected] = SOURCE_FIELDS[field] ?? [];
      if (isValid?.(content) === false) {
        fail(
          MALFORMED,
          `${field} ${JSON.stringify(content)} is not ${expected}.`,
          `${path}/${field}`,
        );
      }
      continue;
    }
    if (field === 'peak_day_price') {
      fail(
        ['PEAK_DAYS_NOT_STATED', 'MISSING_DATA'],
        'The offer has a price for announced peak days, and the rows state neither the days nor ' +
          'their hours.',
        `${path}/peak_day_price`,
      );
    }
    fail(
      ['UNEXPECTED_FIELD', 'UNSUPPORTED_FEATURE'],
      `Field ${field} is set on a ${String(value.offer_type)} row, where it has no known meaning.`,
      path + jsonPointer(field),
    );
  }
  if (value.hc_schedules !== null && value.hc_schedules !== undefined) {
    fail(
      ['OFFER_HOURS', 'UNSUPPORTED_FEATURE'],
      'The offer sets its own off-peak hours (hc_schedules), which this importer does not read.',
      `${path}/hc_schedules`,
    );
  }
}

/**
 * The whole local days a row is effective, or `undefined` when it has none.
 * `valid_to` is the last second of the period (`23:59:59`) or, for a row
 * closed by hand, any instant. OETM versions change at local midnight only
 * (§4.3), so a day the row covers in part is left out and reported.
 */
function effectiveOf(
  { value, path }: Row,
  warnings: ConversionFinding[],
  unmapped: UnmappedFeature[],
): { from: LocalDate; to?: LocalDate } | undefined {
  if (value.valid_from === null || value.valid_from === undefined) {
    fail(
      ['VALID_FROM_NOT_STATED', 'MISSING_DATA'],
      'The row has no valid_from; the start of its prices is unknown.',
      `${path}/valid_from`,
    );
  }
  const start = parisTime(value.valid_from, `${path}/valid_from`);
  const from = isMidnight(start) ? start.toPlainDate() : start.toPlainDate().add({ days: 1 });
  if (value.valid_to === null || value.valid_to === undefined) {
    if (!isMidnight(start)) unmapped.push(partialDay(path, String(from)));
    return { from: from.toString() };
  }
  const end = parisTime(value.valid_to, `${path}/valid_to`);
  if (Temporal.ZonedDateTime.compare(end, start) <= 0) {
    // A correction upstream closes the replaced row at its own start.
    warnings.push({
      code: 'ROW_NEVER_EFFECTIVE',
      category: 'ASSUMPTION',
      path,
      detail: 'The row ends no later than it starts; it never applied and gives no version.',
    });
    return undefined;
  }
  const lastSecond = end.hour === 23 && end.minute === 59 && end.second === 59;
  const to = lastSecond ? end.toPlainDate().add({ days: 1 }) : end.toPlainDate();
  const wholeDays = isMidnight(start) && (lastSecond || isMidnight(end));
  const isEmpty = Temporal.PlainDate.compare(from, to) >= 0;
  if (!wholeDays) unmapped.push(partialDay(path, isEmpty ? undefined : `${from} to ${to}`));
  return isEmpty ? undefined : { from: from.toString(), to: to.toString() };
}

function partialDay(path: string, kept: string | undefined): UnmappedFeature {
  return {
    code: 'EFFECTIVE_DATES',
    category: 'UNSUPPORTED_FEATURE',
    source: 'valid_from, valid_to',
    path,
    detail:
      'The row starts or ends within a local day, which a version cannot; ' +
      (kept === undefined
        ? 'it covers no whole day and gives no version.'
        : `only its whole days are kept (from ${kept}, end excluded).`),
  };
}

function parisTime(value: unknown, path: string): Temporal.ZonedDateTime {
  if (!isInstant(value)) {
    fail(MALFORMED, `${JSON.stringify(value)} is not an RFC 3339 date-time with an offset.`, path);
  }
  return Temporal.Instant.from(value).toZonedDateTimeISO(TIME_ZONE);
}

function isLocalDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  try {
    Temporal.PlainDate.from(value);
    return true;
  } catch {
    return false;
  }
}

function isMidnight(time: Temporal.ZonedDateTime): boolean {
  return Temporal.ZonedDateTime.compare(time, time.startOfDay()) === 0;
}

function energyElements(
  row: Row,
  family: OfferFamily,
  options: RuleOptions,
): readonly TariffElement[] {
  const elements = family.elements((field) => price(row, field), options);
  if (typeof elements === 'string') {
    fail(['AMBIGUOUS_DAY_TYPES', 'MISSING_DATA'], elements, `${row.path}/hp_price_winter`);
  }
  return elements;
}

/** A price as the API writes it, a decimal string kept digit for digit. */
function price({ value, path }: Row, field: string): DecimalString {
  const amount = Object.hasOwn(value, field) ? value[field] : undefined;
  if (amount === null || amount === undefined) {
    fail(
      ['MISSING_PRICE', 'MISSING_DATA'],
      `The row has no ${field}, which its offer type needs.`,
      `${path}/${field}`,
    );
  }
  if (typeof amount !== 'string' || !PRICE.test(amount)) {
    fail(
      MALFORMED,
      `${field} ${JSON.stringify(amount)} is not a non-negative decimal string.`,
      `${path}/${field}`,
    );
  }
  return amount;
}

function extensionOf({ value }: Row): Record<string, unknown> {
  return Object.fromEntries(
    EXTENSION_FIELDS.filter((field) => value[field] !== null && value[field] !== undefined).map(
      (field) => [field, value[field]],
    ),
  );
}

function assertNoOverlap(versions: readonly TariffPlanVersion[]): void {
  versions.forEach((version, index) => {
    const next = versions[index + 1];
    if (next === undefined) return;
    const end = version.effective.to;
    if (end === undefined || Temporal.PlainDate.compare(end, next.effective.from) > 0) {
      fail(
        ['OVERLAPPING_VERSIONS', 'UNSUPPORTED_FEATURE'],
        `Rows overlap: ${version.id} still applies when ${next.id} starts.`,
        '/data',
      );
    }
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
