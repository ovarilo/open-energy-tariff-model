import type { Contract } from '../../domain/contract.ts';
import {
  marksLoss,
  type ConversionFinding,
  type ConversionReportSource,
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
  type TimeWindow,
} from '../../domain/pivot-common.ts';
import {
  isAbsoluteUri,
  isInstant,
  isUsableLicence,
  provenanceOptionViolation,
} from '../../domain/provenance-options.ts';
import { isProvider, PROVIDER_RULE } from '../../domain/provider-options.ts';
import { contextFromFormat } from '../../domain/stated-context.ts';
import type {
  TariffElement,
  TariffPlan,
  TariffPlanProvider,
  DatedPlanVersion,
} from '../../domain/tariff-plan.ts';
import { readConventions, type StatedConventions } from './conventions.ts';
import { offerHours } from './off-peak-hours.ts';
import {
  isUnverifiedFor,
  leavesOpen,
  type OfferRule,
  readOfferRules,
  ruleContext,
  ruleElements,
  ruleFindings,
  ruleOf,
} from './offer-rules.ts';
import { offerFamily, type OfferFamily, type RuleOptions } from './offer-types.ts';
import { fail, MALFORMED, UnsupportedInput } from './unsupported-input.ts';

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
 * OETM has no member for (ids, the name of the row, description, offer page,
 * update dates, source document). Never required: no price depends on it.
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
  /**
   * Names the same offer had in earlier rows, when the catalogue renamed it:
   * the current EDF Tempo rows are named `Tempo`, the past ones `Tarif Bleu`.
   * Only the caller can say that two names are one offer. The plan id uses
   * `name` alone.
   */
  readonly formerNames?: readonly string[];
}

export interface MyElectricalDataImportOptions {
  /**
   * The supplier, which only `GET /api/energy/providers` describes (`name`,
   * `website`, `logo_url`); without it the plan names no supplier. Its `id` is
   * the `providerId` of the key.
   */
  readonly provider?: Omit<TariffPlanProvider, 'id'>;
  /**
   * For a weekend offer, what its terms say and the rows do not: the days the
   * weekend prices apply on, and no other. With `SATURDAY_SUNDAY` a public
   * holiday is priced like any other day. It holds for every version. Leave
   * it out for an offer whose customer also chooses a weekday, such as EDF's
   * Zen Week-End Plus: the plan cannot carry that day, and the loss must show.
   */
  readonly weekendScope?:
    | { readonly days: 'SATURDAY_SUNDAY' }
    | { readonly days: 'SATURDAY_SUNDAY_HOLIDAYS'; readonly publicHolidayCalendarId: string };
  /**
   * Weekday off-peak hours of an `HC_NUIT_WEEKEND` offer, which its rows do
   * not state and which differ from one supplier to another: `'CONTRACT'` for
   * those of the meter, or the windows the supplier sets, such as
   * `[{ start: '23:00', end: '06:00' }]`. Such an offer is refused without it.
   */
  readonly offPeakHours?: 'CONTRACT' | readonly TimeWindow[];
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
  'name',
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

/**
 * Offers known to have a price the catalogue leaves out, by their name, for an
 * answer whose rows do not say so in `missing_prices`. TotalEnergies'
 * Charge'Heures has a third, super off-peak price.
 */
const INCOMPLETE_OFFER = /charge['’]?\s*heures/i;

const INVALID_WEEKEND_SCOPE = ['INVALID_WEEKEND_SCOPE_OPTION', 'MISSING_DATA'] as const;
const INVALID_OFF_PEAK_HOURS = ['INVALID_OFF_PEAK_HOURS_OPTION', 'MISSING_DATA'] as const;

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

  const { conventions: statedConventions, offer_rules: statedRules } = answer as Record<
    string,
    unknown
  >;
  const conventions = readConventions(statedConventions, key.offerType === 'TEMPO');
  if ('code' in conventions) throw new UnsupportedInput(conventions);

  const rules = readOfferRules(statedRules, key, namesOf(key));
  const ruleOptions = ruleOptionsOf(options, conventions);
  if (
    options.weekendScope !== undefined &&
    family.hasWeekend === undefined &&
    !rules.some((rule) => leavesOpen(rule, 'weekendScope'))
  ) {
    fail(
      INVALID_WEEKEND_SCOPE,
      `The import option "weekendScope" is given, and offers of type ${key.offerType} have no ` +
        'weekend price.',
    );
  }
  if (
    options.offPeakHours !== undefined &&
    family.hoursOfOffer === undefined &&
    !rules.some((rule) => leavesOpen(rule, 'offPeakHours'))
  ) {
    fail(
      INVALID_OFF_PEAK_HOURS,
      `The import option "offPeakHours" is given, and it does not apply to offers of type ${key.offerType}.`,
    );
  }

  const id = offerId(key);
  const warnings: ConversionFinding[] = [];
  const unmapped: UnmappedFeature[] = [];
  const versions: DatedPlanVersion[] = [];
  const carried: Record<string, unknown>[] = [];
  const applied = new Set<OfferRule>();
  const ruled: ConversionFinding[] = [];
  const unruled: DatedPlanVersion[] = [];
  for (const row of rows) {
    const effective = effectiveOf(row, warnings, unmapped);
    const rule = effective && ruleOf(rules, row.value.name, effective);
    // A row that never applied has no rule of its own: its fields are still those of the offer.
    const { peakDays } =
      rule ?? (effective ? undefined : rules.find(({ name }) => name === row.value.name)) ?? {};
    const priceFields = [
      ...family.prices,
      ...(peakDays === undefined ? [] : [peakDays.priceField]),
    ];
    checkFields(row, priceFields);
    if (effective === undefined) continue;
    const elements =
      rule === undefined
        ? energyElements(row, family, ruleOptions)
        : ruleElements(
            rule,
            key,
            Object.fromEntries(priceFields.map((field) => [field, row.value[field]])),
            (field) => price(row, field),
            ruleOptions,
          );
    if (rule !== undefined) {
      ruled.push(...ruleFindings(rule, key, elements, ruleOptions));
      if (isUnverifiedFor(rule, effective)) {
        ruled.push({
          code: 'RULE_NOT_VERIFIED_FOR_PAST_ROWS',
          category: 'ASSUMPTION',
          path: rule.path,
          detail:
            'The documents that prove the rule were read after some of these prices stopped; ' +
            'like MyElectricalData, the plan applies the rule to them too.',
        });
      }
      applied.add(rule);
    }
    const version: DatedPlanVersion = {
      id: `${id}@${effective.from}`,
      effective,
      parameters: { subscribedPowerKva: String(key.powerKva) },
      componentGroups: [
        {
          id: 'energy-group',
          composition: 'EXCLUSIVE',
          elements,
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
    if (rule === undefined) unruled.push(version);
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

  const contexts = [...applied].map((rule) => ruleContext(rule, key));
  const calendars = new Map(
    [
      ...(unruled.length === 0 ? [] : [family.calendar]),
      ...contexts.map(({ calendar }) => calendar),
    ].flatMap((calendar) => (calendar === undefined ? [] : [[calendar.calendarId, calendar]])),
  );
  const contractOption = contexts.find((context) => context.contractOption)?.contractOption;
  const publicHolidayCalendarId =
    publicHolidayCalendarOf(options) ??
    contexts.find((context) => context.publicHolidayCalendarId)?.publicHolidayCalendarId;
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id,
    ...(options.provider === undefined
      ? {}
      : { provider: { id: key.providerId, ...options.provider } }),
    name: key.name,
    currency: 'EUR',
    timeZone: TIME_ZONE,
    priceBasis: 'TAX_INCLUDED',
    calendarReferences: [...calendars.values()],
    ...(publicHolidayCalendarId === undefined ? {} : { publicHolidayCalendarId }),
    ...(contractOption === undefined ? {} : { contractOptions: [contractOption] }),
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
          ? [
              'The answer does not state its licence. MyElectricalData puts its catalogue under CC-BY-4.0, without covering the rights of the suppliers.',
            ]
          : []),
      ],
    },
    extensions: {
      [MYELECTRICALDATA_EXTENSION]: {
        versions: carried,
        ...(applied.size === 0 ? {} : { offerRules: [...applied].map(({ source }) => source) }),
      },
    },
  };
  const contract: Contract = {
    specVersion: SPEC_VERSION,
    tariffPlanId: id,
    parameters: { subscribedPowerKva: String(key.powerKva) },
  };
  const data = { plan, contract };
  const needsContractHours = unruled.some((version) =>
    version.componentGroups.some((group) =>
      group.elements.some((e) => e.conditions?.contractTimeBand !== undefined),
    ),
  );
  warnings.unshift(
    ...formatContext(key, options, conventions),
    ...nameFindings(answer, rows, key),
    ...(unruled.length === 0
      ? []
      : family
          .findings(needsContractHours, ruleOptions)
          .map((finding) => ({ ...finding, path: '/data' }))),
    ...unique(ruled),
  );
  const isPartial = unmapped.length > 0 || warnings.some(marksLoss);
  return withClassifiedWarnings(
    (details) => (isPartial ? partial(data, unmapped, details) : lossless(data, details)),
    warnings,
  );
}

/** The findings of a rule, once: every version it applies to repeats them. */
function unique(findings: readonly ConversionFinding[]): readonly ConversionFinding[] {
  return [...new Map(findings.map((finding) => [JSON.stringify(finding), finding])).values()];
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
    ...(options.provider === undefined
      ? [
          {
            code: 'PROVIDER_NAME_NOT_STATED',
            category: 'ASSUMPTION' as const,
            path,
            detail:
              `The rows name the supplier only by its id ${key.providerId}; the plan leaves it ` +
              'unset unless the caller passes provider.',
          },
        ]
      : []),
  ];
}

/** What the names of the rows leave open: renamed offers, and offers known to be incomplete. */
function nameFindings(
  answer: unknown,
  rows: readonly Row[],
  key: MyElectricalDataOfferKey,
): ConversionFinding[] {
  const path = '/data';
  const findings: ConversionFinding[] = (key.formerNames ?? []).map((name) =>
    rows.some(({ value }) => value.name === name)
      ? {
          code: 'FORMER_NAME_FROM_CALLER',
          category: 'ASSUMPTION',
          path,
          detail: `The caller states that the rows named ${JSON.stringify(name)} are the same offer.`,
        }
      : {
          code: 'FORMER_NAME_NOT_FOUND',
          category: 'ASSUMPTION',
          path,
          detail: `The answer has no row of this offer named ${JSON.stringify(name)}.`,
        },
  );
  if (key.offerType === 'TEMPO') {
    const read = namesOf(key);
    const others = new Set(
      dataOf(answer)
        .filter((value) => isRecord(value) && isOfferOf(value, key) && !read.has(value.name))
        .map((value) => JSON.stringify((value as Record<string, unknown>).name)),
    );
    if (others.size > 0) {
      findings.push({
        code: 'OTHER_TEMPO_NAMES',
        category: 'ASSUMPTION',
        path,
        detail:
          `The supplier has Tempo rows at this power under other names (${[...others].join(', ')}), ` +
          'read as other offers. If the tariff was renamed, pass them as formerNames to get its ' +
          'whole history.',
      });
    }
  }
  const incomplete = rows.filter(({ value }) => missingPricesOf(value).length > 0);
  for (const { value, path: rowPath } of incomplete) {
    findings.push({
      code: 'MISSING_PRICES_STATED',
      category: 'MISSING_DATA',
      path: `${rowPath}/missing_prices`,
      detail:
        `The row says that the catalogue lacks these prices of the offer: ` +
        `${missingPricesOf(value).join(', ')}. The plan applies the other prices at all hours. ` +
        'Do not bill with it.',
    });
  }
  if (
    incomplete.length === 0 &&
    [...namesOf(key)].some((name) => INCOMPLETE_OFFER.test(String(name)))
  ) {
    findings.push({
      code: 'KNOWN_MISSING_PRICE',
      category: 'MISSING_DATA',
      path,
      detail:
        "TotalEnergies' Charge'Heures has a super off-peak price that the catalogue leaves out; " +
        'the plan prices those hours at the off-peak price. Do not bill with it.',
    });
  }
  return findings;
}

function checkKey(key: unknown): MyElectricalDataOfferKey {
  const { providerId, name, offerType, powerKva, formerNames } = isRecord(key) ? key : {};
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
  if (
    formerNames !== undefined &&
    !(
      Array.isArray(formerNames) &&
      formerNames.every((former) => typeof former === 'string' && former !== '')
    )
  ) {
    fail(
      ['INVALID_OFFER_KEY', 'MISSING_DATA'],
      'The formerNames of an offer key are not a list of non-empty strings.',
    );
  }
  return key as unknown as MyElectricalDataOfferKey;
}

/** What changes when a price applies, read once {@link checkOptions} passed the options. */
function ruleOptionsOf(
  options: MyElectricalDataImportOptions,
  { tempoHours }: StatedConventions,
): RuleOptions {
  const { offPeakHours, weekendScope } = options;
  return {
    tempoHoursStated: tempoHours,
    offPeakHours:
      offPeakHours === undefined || offPeakHours === 'CONTRACT'
        ? offPeakHours
        : offerHours(offPeakHours),
    ...(weekendScope === undefined
      ? {}
      : { weekendPricesOnHolidays: publicHolidayCalendarOf(options) !== undefined }),
  };
}

function publicHolidayCalendarOf({
  weekendScope,
}: MyElectricalDataImportOptions): string | undefined {
  return weekendScope?.days === 'SATURDAY_SUNDAY_HOLIDAYS'
    ? weekendScope.publicHolidayCalendarId
    : undefined;
}

/** Whether a value is one of the two shapes of `weekendScope`, with no other member. */
function isWeekendScope(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const { days, publicHolidayCalendarId, ...unknown } = value;
  if (Object.keys(unknown).length > 0) return false;
  return days === 'SATURDAY_SUNDAY'
    ? !Object.hasOwn(value, 'publicHolidayCalendarId')
    : days === 'SATURDAY_SUNDAY_HOLIDAYS' &&
        typeof publicHolidayCalendarId === 'string' &&
        publicHolidayCalendarId !== '';
}

function checkOptions(options: MyElectricalDataImportOptions): void {
  const violation = provenanceOptionViolation(options);
  if (violation !== undefined) fail([violation.code, violation.category], violation.detail);
  const { provider, weekendScope, offPeakHours } = options as Record<string, unknown>;
  if (provider !== undefined && (!isProvider(provider) || Object.hasOwn(provider, 'id'))) {
    fail(
      ['INVALID_PROVIDER_OPTION', 'MISSING_DATA'],
      `The import option "provider" carries an id, which the key gives, or is not ${PROVIDER_RULE}.`,
    );
  }
  if (weekendScope !== undefined && !isWeekendScope(weekendScope)) {
    fail(
      INVALID_WEEKEND_SCOPE,
      'The import option "weekendScope" is neither { days: "SATURDAY_SUNDAY" } nor ' +
        '{ days: "SATURDAY_SUNDAY_HOLIDAYS", publicHolidayCalendarId }.',
    );
  }
  if (
    offPeakHours !== undefined &&
    offPeakHours !== 'CONTRACT' &&
    offerHours(offPeakHours) === undefined
  ) {
    fail(
      INVALID_OFF_PEAK_HOURS,
      'The import option "offPeakHours" is neither "CONTRACT" nor a list of { start, end } ' +
        'windows in HH:MM that do not overlap and leave some peak hours.',
    );
  }
}

/** The key as one identifier; each part is escaped, so two offers never share one. */
function offerId({ providerId, name, offerType, powerKva }: MyElectricalDataOfferKey): string {
  return [providerId, name, offerType, `${powerKva}kVA`]
    .map((part) => encodeURIComponent(String(part).toWellFormed()))
    .join('/');
}

function rowsOf(answer: unknown, key: MyElectricalDataOfferKey): Row[] {
  if (!isRecord(answer) || answer.success !== true || !Array.isArray(answer.data)) {
    fail(
      ['NOT_AN_OFFERS_ANSWER', 'UNSUPPORTED_FEATURE'],
      'The value is not a successful answer of GET /api/energy/offers: { success: true, data: [] }.',
    );
  }
  const rows: Row[] = [];
  const names = namesOf(key);
  dataOf(answer).forEach((value, index) => {
    if (isRecord(value) && isOfferOf(value, key) && names.has(value.name)) {
      rows.push({ value, path: jsonPointer('data', String(index)) });
    }
  });
  if (rows.length === 0) {
    fail(['MISSING_OFFER', 'MISSING_DATA'], `The answer has no row for ${offerId(key)}.`, '/data');
  }
  return rows;
}

function dataOf(answer: unknown): readonly unknown[] {
  return (answer as { readonly data: readonly unknown[] }).data;
}

function namesOf(key: MyElectricalDataOfferKey): ReadonlySet<unknown> {
  return new Set([key.name, ...(key.formerNames ?? [])]);
}

/** The prices a row says the catalogue leaves out; {@link checkFields} has checked their shape. */
function missingPricesOf({ missing_prices: names }: Record<string, unknown>): readonly string[] {
  return Array.isArray(names) ? (names as readonly string[]) : [];
}

/** Whether a row has the supplier, type and power of `key`, whatever its name. */
function isOfferOf(row: Record<string, unknown>, key: MyElectricalDataOfferKey): boolean {
  return (
    row.provider_id === key.providerId &&
    row.offer_type === key.offerType &&
    row.power_kva === key.powerKva
  );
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
    if (field === 'missing_prices') {
      if (!Array.isArray(content) || !content.every((name) => isPriceName(name))) {
        fail(
          MALFORMED,
          `missing_prices ${JSON.stringify(content)} is not a list of price names.`,
          `${path}/missing_prices`,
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
 * closed by hand, any instant: that of the edit, not one at which the supplier
 * changes its price, so a day the row covers in part is left out and reported.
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
  const order = Temporal.ZonedDateTime.compare(end, start);
  if (order < 0) {
    fail(MALFORMED, 'The row ends before it starts.', `${path}/valid_to`);
  }
  if (order === 0) {
    // A correction upstream closes the replaced row at its own start.
    warnings.push({
      code: 'ROW_NEVER_EFFECTIVE',
      category: 'ASSUMPTION',
      path,
      detail:
        'The row ends when it starts: a correction replaced it. It never applied and gives no version.',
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
      'The row starts or ends within a local day, when it was edited rather than when its ' +
      'price changed; ' +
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

/** A name such as `super_off_peak`, safe to quote in a report. */
function isPriceName(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z][a-z0-9_]{0,63}$/.test(value);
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
  if ('refusal' in elements) {
    fail([elements.refusal, 'MISSING_DATA'], elements.detail, `${row.path}/${elements.field}`);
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

function assertNoOverlap(versions: readonly DatedPlanVersion[]): void {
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
