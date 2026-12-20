import type { ConversionFinding, ConversionReportSource } from '../../domain/conversion-report.ts';
import {
  lossless,
  partial,
  refused,
  withClassifiedWarnings,
  type ConversionResult,
  type UnmappedFeature,
  type UnmappedFeatureCode,
} from '../../domain/conversion.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import { contextFromCaller } from '../../domain/stated-context.ts';
import {
  LICENCE_NOT_STATED,
  REFUSED_LICENCE_KEYWORDS,
  SPEC_VERSION,
  type PriceValue,
} from '../../domain/pivot-common.ts';
import type {
  ComponentGroup,
  Composition,
  SubscriptionPeriod,
  TariffConditions,
  TariffElement,
  TariffPlan,
  TariffPlanProvider,
  TariffPlanVersion,
} from '../../domain/tariff-plan.ts';
import {
  amount,
  clauseConditions,
  ENERGIEID_METER_TYPES,
  FORMULA_MEMBERS,
  SCHEDULE_ENTRY_MEMBERS,
  formulaKind,
  isObject,
  namedFormulas,
  MAX_DECIMAL_EXPONENT,
  MAX_DECIMAL_LEXEME_LENGTH,
  perKwh,
  sourceDecimal,
  subscriptionPeriod,
  type EnergieIdMeterType,
  type JsonObject,
} from './formula.ts';

/**
 * Importer for the `Tariff` model of EnergieID energy-cost
 * (https://github.com/EnergieID/energy-cost): a list of `TariffVersion`
 * objects in their JSON form. See docs/sources/energieid.md.
 */

export const ENERGIEID_TARIFF_FORMAT = 'energieid-energy-cost/tariff';

/** The upstream revision whose models this importer reads (v0.9.1). */
export const ENERGIEID_UPSTREAM_REVISION = '860a497b3e92f9c34a4673ee05df4734e2feadeb';

export interface EnergieIdTariffImportOptions {
  /** Id of the produced plan; the tariff file carries none. */
  readonly id: string;
  /** Name of the produced plan; the tariff file carries none. */
  readonly name: string;
  /**
   * IANA zone in which the tariff is evaluated: upstream takes it from the
   * contract (`Contract.timezone`), never from the tariff. Required.
   */
  readonly timeZone: string;
  /** Identifier of the tariff in its source (file name, registry key…). */
  readonly sourceId: string;
  /**
   * Licence of the tariff data (§3.6). A user's tariff file is not covered by
   * the upstream code licence; defaults to {@link LICENCE_NOT_STATED}.
   */
  readonly licence?: string;
  readonly attribution?: string;
  readonly uri?: string;
  readonly retrievedAt?: string;
  readonly provider?: TariffPlanProvider;
  /**
   * Meter type the plan is imported for. Upstream reads it from the meter
   * (`Meter.type`), not from the tariff; without it a `meter_type` formula
   * becomes an unknown price.
   */
  readonly meterType?: EnergieIdMeterType;
}

/** The source block of the conversion report of an EnergieID import. */
export function energieIdReportSource(
  options: Pick<EnergieIdTariffImportOptions, 'sourceId' | 'licence'> & {
    readonly revision?: string;
  },
): ConversionReportSource {
  return {
    format: ENERGIEID_TARIFF_FORMAT,
    sourceId: options.sourceId,
    ...(options.revision === undefined ? {} : { revision: options.revision }),
    licence: options.licence ?? LICENCE_NOT_STATED,
  };
}

const VERSION_MEMBERS = ['start', 'end', 'consumption', 'injection', 'capacity', 'fixed'];

/** Refusal of the whole input, caught by the entry point. */
class Refusal extends Error {
  constructor(readonly finding: ConversionFinding) {
    super(finding.detail);
  }
}

function refuse(code: string, path: string, detail: string): never {
  throw new Refusal({ code, category: 'UNSUPPORTED_FEATURE', path, detail });
}

/** What one formula becomes. */
type Mapped =
  | {
      readonly kind: 'energy';
      readonly composition: Composition;
      readonly elements: readonly {
        readonly conditions?: TariffConditions;
        readonly price: PriceValue;
      }[];
    }
  | { readonly kind: 'subscription'; readonly price: string; readonly period: SubscriptionPeriod }
  | { readonly kind: 'dropped' };

const UNKNOWN_ENERGY_PRICE: Mapped = {
  kind: 'energy',
  composition: 'EXCLUSIVE',
  elements: [{ price: null }],
};

class Context {
  readonly unmapped: UnmappedFeature[] = [];
  readonly assumptions: ConversionFinding[] = [];
  floatsRead = false;
  /** Formulas being mapped, outermost first: bounds the recursion. */
  depth = 0;

  constructor(readonly options: EnergieIdTariffImportOptions) {}

  lose(
    code: UnmappedFeatureCode,
    category: UnmappedFeature['category'] & string,
    path: string,
    detail: string,
  ): void {
    this.unmapped.push({ code, category, source: path, path, detail });
  }

  assume(code: string, path: string, detail: string): void {
    if (!this.assumptions.some((a) => a.code === code && a.path === path)) {
      this.assumptions.push({ code, category: 'ASSUMPTION', path, detail });
    }
  }

  /**
   * A consumption cost the pivot cannot price: an `ENERGY` element with an
   * unknown price, never an omission (§9.4), so that resolution reports an
   * `UNKNOWN_PRICE` gap instead of a lower price.
   */
  unknownPrice(code: UnmappedFeatureCode, path: string, detail: string): Mapped {
    this.lose(code, 'UNSUPPORTED_FEATURE', path, `${detail}; imported as an unknown price.`);
    return UNKNOWN_ENERGY_PRICE;
  }

  decimal(value: unknown, path: string): ReturnType<typeof sourceDecimal> {
    const parsed = sourceDecimal(value);
    if (parsed !== undefined && typeof value === 'number') this.floatsRead = true;
    if (parsed === undefined)
      refuse(
        'MALFORMED_NUMBER',
        path,
        `${describe(value)} is not a number within 1e±${MAX_DECIMAL_EXPONENT} written in at ` +
          `most ${MAX_DECIMAL_LEXEME_LENGTH} characters.`,
      );
    return parsed;
  }

  /** Reports the members of `value` that energy-cost does not declare, and so ignores. */
  ignoredMembers(value: JsonObject, known: readonly string[], path: string, what: string): void {
    for (const key of Object.keys(value)) {
      if (!known.includes(key)) {
        this.lose(
          'OTHER',
          'UNMAPPED_FIELD',
          `${path}${jsonPointer(key)}`,
          `Unknown ${what} member "${key}" (upstream ignores it).`,
        );
      }
    }
  }
}

/**
 * Imports an EnergieID `Tariff` into a tariff plan. Never throws: input the
 * importer cannot read yields an `UNSUPPORTED` result. Every warning is
 * classified (`classifiedWarnings`).
 */
export function importEnergieIdTariff(
  tariff: unknown,
  options: EnergieIdTariffImportOptions,
): ConversionResult<TariffPlan> {
  return guarded(() => importOrRefuse(tariff, options, ''));
}

/** Runs an import, turning a {@link Refusal} into an `UNSUPPORTED` result. */
export function guarded<T>(run: () => ConversionResult<T>): ConversionResult<T> {
  try {
    return run();
  } catch (error) {
    if (error instanceof Refusal) return refused<T>([error.finding]);
    throw error;
  }
}

/**
 * RFC 3339 date-time with seconds and an offset, uppercase `T` and `Z`. Narrower
 * than the schema's `format: date-time` (no lowercase, space or `hhmm`
 * offset, no leap second): never accepts a value the schema rejects.
 */
const INSTANT =
  /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * An absolute URI in RFC 3986 characters only, with well-formed percent
 * escapes, that the WHATWG URL parser also reads. Narrower than the schema's
 * `format: uri`: never accepts a value the schema rejects.
 */
const URI = /^[A-Za-z][A-Za-z0-9+.-]*:(?:[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=]|%[0-9A-Fa-f]{2})*$/;

function isInstant(value: string): boolean {
  if (!INSTANT.test(value)) return false;
  try {
    Temporal.Instant.from(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Refuses caller provenance and provider options the schema rejects
 * (common.schema.json#/$defs/provenance, tariff-plan.schema.json provider),
 * so an import never reports success with a plan that fails validation.
 */
function checkProvenanceOptions(options: EnergieIdTariffImportOptions): void {
  const invalid = (code: string, key: string, rule: string): never => {
    throw new Refusal({
      code,
      category: code === 'INVALID_LICENCE_OPTION' ? 'LICENSING' : 'MISSING_DATA',
      detail: `The import option "${key}" is not ${rule}.`,
    });
  };
  const { licence, retrievedAt, uri, attribution, provider } = options as unknown as Record<
    string,
    unknown
  >;
  if (
    licence !== undefined &&
    (typeof licence !== 'string' ||
      licence === '' ||
      (REFUSED_LICENCE_KEYWORDS as readonly string[]).includes(licence))
  ) {
    invalid(
      'INVALID_LICENCE_OPTION',
      'licence',
      'a non-empty licence other than NONE or NOASSERTION',
    );
  }
  if (retrievedAt !== undefined && !(typeof retrievedAt === 'string' && isInstant(retrievedAt))) {
    invalid('INVALID_RETRIEVED_AT_OPTION', 'retrievedAt', 'an RFC 3339 date-time with an offset');
  }
  if (uri !== undefined && !(typeof uri === 'string' && URI.test(uri) && URL.canParse(uri))) {
    invalid('INVALID_URI_OPTION', 'uri', 'an absolute URI');
  }
  if (attribution !== undefined && typeof attribution !== 'string') {
    invalid('INVALID_ATTRIBUTION_OPTION', 'attribution', 'a string');
  }
  if (provider !== undefined) {
    const nonEmpty = (v: unknown) => typeof v === 'string' && v !== '';
    if (
      !isObject(provider) ||
      !nonEmpty(provider['name']) ||
      (provider['id'] !== undefined && !nonEmpty(provider['id'])) ||
      Object.keys(provider).some((k) => k !== 'id' && k !== 'name')
    ) {
      invalid(
        'INVALID_PROVIDER_OPTION',
        'provider',
        'an object with a non-empty name and, if given, a non-empty id',
      );
    }
  }
}

/** Imports a tariff found at `base` (a JSON Pointer) in the input document. */
export function importOrRefuse(
  tariff: unknown,
  options: EnergieIdTariffImportOptions,
  base: string,
  zoneStatedByDocument = false,
): ConversionResult<TariffPlan> {
  if (!isObject(options)) {
    throw new Refusal({
      code: 'IMPORT_OPTIONS_REQUIRED',
      category: 'MISSING_DATA',
      detail: 'The import options must give the plan id, name and sourceId as strings.',
    });
  }
  // The plan id, name and provenance.sourceId are non-empty strings
  // (common.schema.json#/$defs/nonEmptyString): an empty one would yield a
  // plan the schema rejects.
  for (const key of ['id', 'name', 'sourceId'] as const) {
    const value: unknown = options[key];
    if (typeof value !== 'string' || value.length === 0) {
      throw new Refusal({
        code: 'IMPORT_OPTIONS_REQUIRED',
        category: 'MISSING_DATA',
        detail:
          `The import option "${key}" is ${typeof value === 'string' ? 'empty' : typeof value}; ` +
          'the plan id, name and sourceId must be non-empty strings.',
      });
    }
  }
  checkProvenanceOptions(options);
  const timeZone = ianaTimeZone(options.timeZone);
  if (timeZone === undefined) {
    const given =
      typeof options.timeZone === 'string' ? `"${options.timeZone}"` : typeof options.timeZone;
    throw new Refusal({
      code: 'TIME_ZONE_NOT_STATED',
      category: 'MISSING_DATA',
      detail:
        `${given} is not an IANA zone; an EnergieID tariff carries no zone ` +
        'and the importer never defaults one.',
    });
  }
  if (
    options.meterType !== undefined &&
    !(ENERGIEID_METER_TYPES as readonly unknown[]).includes(options.meterType)
  ) {
    throw new Refusal({
      code: 'METER_TYPE_UNKNOWN',
      category: 'UNSUPPORTED_FEATURE',
      detail: `The meter type option is not one of ${ENERGIEID_METER_TYPES.join(', ')}.`,
    });
  }
  if (!Array.isArray(tariff) || tariff.length === 0) {
    refuse('NOT_AN_ENERGIEID_TARIFF', base, 'An EnergieID tariff is a non-empty list of versions.');
  }
  const ctx = new Context(options);
  const starts = tariff.map((version, i) => versionStart(version, `${base}/${i}`, timeZone));
  for (let i = 1; i < starts.length; i += 1) {
    if (Temporal.PlainDate.compare(starts[i - 1]!, starts[i]!) >= 0) {
      refuse(
        'VERSIONS_NOT_ORDERED',
        `${base}/${i}/start`,
        `Version ${i} starts on ${starts[i]!.toString()}, not after version ${i - 1} ` +
          `(${starts[i - 1]!.toString()}); upstream requires versions sorted by start.`,
      );
    }
  }
  const versions: TariffPlanVersion[] = [];
  tariff.forEach((version: JsonObject, i) => {
    const from = starts[i]!.toString();
    const to = starts[i + 1]?.toString();
    const groups = versionGroups(version, `${base}/${i}`, ctx);
    if (groups.length === 0) {
      ctx.lose(
        'OTHER',
        'UNSUPPORTED_FEATURE',
        `${base}/${i}`,
        `Version from ${from} has no consumption or fixed cost the pivot can carry; ` +
          'its dates are left without a version.',
      );
      return;
    }
    versions.push({
      id: from,
      effective: to === undefined ? { from } : { from, to },
      componentGroups: groups,
    });
  });
  if (versions.length === 0) {
    refuse('NO_MAPPABLE_VERSION', base, 'No version of the tariff has a cost the pivot can carry.');
  }
  if (!zoneStatedByDocument) {
    const { code, detail } = contextFromCaller('timeZone', timeZone, 'EnergieID tariff');
    ctx.assume(code, base, detail);
  }
  ctx.assume(
    'CURRENCY_FROM_FORMAT',
    base,
    'The tariff states no currency; the energy-cost README states that all monetary values are in €.',
  );
  ctx.assume(
    'PRICE_BASIS_FROM_FORMAT',
    base,
    'The tariff states no tax basis; energy-cost applies VAT on top of tariff costs through a ' +
      'separate Tax model, so tariff prices are read as TAX_EXCLUDED.',
  );
  if (ctx.floatsRead) {
    ctx.assume(
      'FLOAT_PRICES_READ_AS_SHORTEST_DECIMAL',
      base,
      'energy-cost stores prices as binary floats; each is read as the shortest decimal that ' +
        'round-trips to it, the lexeme Python and YAML write.',
    );
  }
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id: options.id,
    ...(options.provider === undefined ? {} : { provider: options.provider }),
    name: options.name,
    currency: 'EUR',
    timeZone,
    priceBasis: 'TAX_EXCLUDED',
    calendarReferences: [],
    versions,
    provenance: {
      format: ENERGIEID_TARIFF_FORMAT,
      sourceId: options.sourceId,
      ...(options.uri === undefined ? {} : { uri: options.uri }),
      ...(options.retrievedAt === undefined ? {} : { retrievedAt: options.retrievedAt }),
      licence: options.licence ?? LICENCE_NOT_STATED,
      ...(options.attribution === undefined ? {} : { attribution: options.attribution }),
      notes: [
        `Read as the energy-cost Tariff model of v0.9.1 (${ENERGIEID_UPSTREAM_REVISION}); ` +
          'EUR/MWh prices are scaled to EUR/kWh exactly.',
      ],
    },
  };
  const { unmapped, assumptions } = ctx;
  return withClassifiedWarnings(
    (details) =>
      unmapped.length === 0 ? lossless(plan, details) : partial(plan, unmapped, details),
    assumptions,
  );
}

/** The effective date of a version: its `start`, which must be local midnight. */
function versionStart(version: unknown, path: string, timeZone: string): Temporal.PlainDate {
  if (!isObject(version)) refuse('MALFORMED_VERSION', path, 'A tariff version is not an object.');
  if (version['end'] !== undefined && version['end'] !== null) {
    refuse(
      'VERSION_END_FORBIDDEN',
      `${path}/end`,
      'A TariffVersion has no end date; upstream refuses one.',
    );
  }
  const start = version['start'];
  const match =
    typeof start === 'string'
      ? /^([0-9]{4}-[0-9]{2}-[0-9]{2})[T ]([0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]+)?)?)(Z|[+-][0-9]{2}:?[0-9]{2})?$/.exec(
          start,
        )
      : null;
  if (match === null) {
    refuse('MALFORMED_VERSION', `${path}/start`, `${JSON.stringify(start)} is not a date-time.`);
  }
  const [, date, time, offset] = match;
  let local: Temporal.PlainDateTime;
  try {
    local =
      offset === undefined
        ? Temporal.PlainDateTime.from(`${date}T${time}`)
        : Temporal.Instant.from(`${date}T${time}${offset}`)
            .toZonedDateTimeISO(timeZone)
            .toPlainDateTime();
  } catch {
    refuse('MALFORMED_VERSION', `${path}/start`, `${JSON.stringify(start)} is not a date-time.`);
  }
  if (!local.toPlainTime().equals(Temporal.PlainTime.from('00:00'))) {
    refuse(
      'VERSION_START_NOT_LOCAL_MIDNIGHT',
      `${path}/start`,
      `Version start ${String(start)} is ${local.toString()} in ${timeZone}, not local midnight; ` +
        'ETP versions take effect on local dates.',
    );
  }
  return local.toPlainDate();
}

function versionGroups(version: JsonObject, path: string, ctx: Context): ComponentGroup[] {
  for (const key of Object.keys(version)) {
    if (!VERSION_MEMBERS.includes(key)) {
      ctx.lose(
        'OTHER',
        'UNMAPPED_FIELD',
        `${path}${jsonPointer(key)}`,
        `Unknown version member "${key}" (upstream ignores it).`,
      );
    }
  }
  for (const [member, code, what] of [
    ['injection', 'NON_ENERGY_DIMENSION', 'Injection (feed-in) prices'],
    ['capacity', 'POWER_BASED_CHARGE', 'Capacity (peak power) costs'],
  ] as const) {
    const named = namedFormulas(version[member]);
    if (named === undefined || named.length > 0) {
      const types = named?.map(([n]) => n).join(', ') ?? 'malformed';
      ctx.lose(
        code,
        'UNSUPPORTED_FEATURE',
        `${path}/${member}`,
        `${what} (${types}) have no ETP 0.1 dimension and are not carried.`,
      );
    }
  }
  const groups: ComponentGroup[] = [];
  for (const member of ['consumption', 'fixed'] as const) {
    const named = namedFormulas(version[member]);
    if (named === undefined) {
      refuse('MALFORMED_VERSION', `${path}/${member}`, `"${member}" is not a map of formulas.`);
    }
    for (const [costType, formula] of named) {
      const formulaPath = `${path}/${member}${jsonPointer(costType)}`;
      const mapped = mapFormula(formula, formulaPath, ctx);
      const group = toGroup(`${member}.${costType}`, mapped);
      if (group !== undefined) groups.push(group);
    }
  }
  return groups;
}

/**
 * The group of one cost type, `<cost group>.<cost type>`; its elements are
 * numbered from 1, so element ids stay unique across the version's groups.
 */
function toGroup(id: string, mapped: Mapped): ComponentGroup | undefined {
  const elementId = (n: number) => `${id}.${n}`;
  switch (mapped.kind) {
    case 'dropped':
      return undefined;
    case 'subscription':
      return {
        id,
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: elementId(1),
            priceComponents: [
              { dimension: 'SUBSCRIPTION', price: mapped.price, period: mapped.period },
            ],
          },
        ],
      };
    case 'energy':
      return {
        id,
        composition: mapped.composition,
        elements: mapped.elements.map(({ conditions, price }, i): TariffElement => ({
          id: elementId(i + 1),
          ...(conditions === undefined || Object.keys(conditions).length === 0
            ? {}
            : { conditions }),
          priceComponents: [{ dimension: 'ENERGY', price }],
        })),
      };
  }
}

/** Bound on formula nesting (schedules and meter types); upstream examples nest two. */
export const MAX_FORMULA_DEPTH = 32;

function mapFormula(formula: unknown, path: string, ctx: Context): Mapped {
  if (ctx.depth >= MAX_FORMULA_DEPTH) {
    refuse(
      'FORMULA_TOO_DEEP',
      path,
      `Formulas are nested more than ${MAX_FORMULA_DEPTH} levels deep.`,
    );
  }
  ctx.depth += 1;
  try {
    return mapKnownFormula(formula, path, ctx);
  } finally {
    ctx.depth -= 1;
  }
}

function mapKnownFormula(formula: unknown, path: string, ctx: Context): Mapped {
  const kind = formulaKind(formula);
  if (kind === undefined || kind === 'unknown' || !isObject(formula)) {
    return ctx.unknownPrice('OTHER', path, 'The value is not a formula energy-cost knows');
  }
  if (Object.hasOwn(FORMULA_MEMBERS, kind)) {
    ctx.ignoredMembers(
      formula,
      FORMULA_MEMBERS[kind as keyof typeof FORMULA_MEMBERS],
      path,
      'formula',
    );
  }
  switch (kind) {
    case 'index':
      return mapIndex(formula, path, ctx);
    case 'periodic': {
      const period = subscriptionPeriod(formula['period']);
      const price = ctx.decimal(formula['constant_cost'], `${path}/constant_cost`)!;
      if (formula['capacity_based'] === true) {
        ctx.lose(
          'OTHER',
          'UNSUPPORTED_FEATURE',
          `${path}/capacity_based`,
          'A capacity-based periodic charge: energy-cost charges the same amount but refuses a ' +
            'meter without a capacity series (FormulaBase.apply); the plan carries the charge ' +
            'without that requirement.',
        );
      }
      if (period === undefined) {
        ctx.lose(
          'FIXED_SUBSCRIPTION_CHARGE',
          'UNSUPPORTED_FEATURE',
          `${path}/period`,
          `A periodic charge every ${JSON.stringify(formula['period'])} matches no ETP ` +
            'subscription period (P1D, P1M, P1Y) and is not carried.',
        );
        return { kind: 'dropped' };
      }
      return { kind: 'subscription', price: amount(price), period };
    }
    case 'unit_periodic':
      if (formula['capacity_based'] === true) return powerBased(path, ctx);
      return ctx.unknownPrice('OTHER', path, 'A unit_periodic price (per unit per period)');
    case 'scheduled':
      return mapSchedule(formula, path, ctx);
    case 'tiered':
      return ctx.unknownPrice(
        'CONSUMPTION_TIERS',
        path,
        'A tiered price (bands of consumption per band_period) has no ETP 0.1 representation (#89)',
      );
    case 'minimum':
    case 'maximum':
      return ctx.unknownPrice(
        'OTHER',
        path,
        `A ${kind} of formulas over a billing period has no ETP 0.1 representation`,
      );
    case 'meter_type':
      return mapMeterType(formula, path, ctx);
  }
}

function powerBased(path: string, ctx: Context): Mapped {
  ctx.lose(
    'POWER_BASED_CHARGE',
    'UNSUPPORTED_FEATURE',
    path,
    'A capacity-based formula prices peak power (MW), which ETP 0.1 cannot carry (#88).',
  );
  return { kind: 'dropped' };
}

function mapIndex(formula: JsonObject, path: string, ctx: Context): Mapped {
  if (formula['capacity_based'] === true) return powerBased(path, ctx);
  const variable = formula['variable_costs'];
  if (Array.isArray(variable) && variable.length > 0) {
    const indexes = variable
      .map((v) => (isObject(v) && typeof v['index'] === 'string' ? v['index'] : '?'))
      .join(', ');
    return ctx.unknownPrice(
      'OTHER',
      `${path}/variable_costs`,
      `A price that follows the indexes ${indexes} (dynamic pricing, PriceIndex #26)`,
    );
  }
  if (variable !== undefined && !Array.isArray(variable)) {
    refuse('MALFORMED_FORMULA', `${path}/variable_costs`, '"variable_costs" is not a list.');
  }
  if (formula['constant_cost'] === undefined) {
    ctx.assume(
      'DEFAULT_CONSTANT_COST',
      `${path}/constant_cost`,
      'The index formula has no constant_cost; upstream defaults it to 0.0 €/MWh.',
    );
  }
  const price = ctx.decimal(formula['constant_cost'] ?? 0, `${path}/constant_cost`)!;
  return { kind: 'energy', composition: 'EXCLUSIVE', elements: [{ price: perKwh(price) }] };
}

/**
 * A `scheduled` formula: entries in order, the first whose `when` matches
 * applies (`formula/scheduled.py:159-196`), so one `FIRST_MATCH` group; each
 * clause of an entry's `when` (an OR) is its own element.
 */
function mapSchedule(formula: JsonObject, path: string, ctx: Context): Mapped {
  const schedule = formula['schedule'];
  if (!Array.isArray(schedule) || schedule.length === 0) {
    return ctx.unknownPrice('OTHER', `${path}/schedule`, 'An empty schedule prices nothing');
  }
  const elements: { conditions?: TariffConditions; price: PriceValue }[] = [];
  for (const [i, entry] of schedule.entries()) {
    const entryPath = `${path}/schedule/${i}`;
    if (!isObject(entry)) {
      return ctx.unknownPrice('OTHER', entryPath, 'A schedule entry is not an object');
    }
    ctx.ignoredMembers(entry, SCHEDULE_ENTRY_MEMBERS, entryPath, 'schedule entry');
    const inner = mapFormula(entry['formula'], `${entryPath}/formula`, ctx);
    if (
      inner.kind !== 'energy' ||
      inner.elements.length !== 1 ||
      inner.elements[0]!.conditions !== undefined
    ) {
      return ctx.unknownPrice(
        'PRICING_RESTRICTION',
        `${entryPath}/formula`,
        'A schedule entry whose formula is not a single energy price (a nested schedule, a ' +
          'periodic or capacity-based formula) cannot be combined with its time windows',
      );
    }
    const price = inner.elements[0]!.price;
    const when = entry['when'];
    if (when === undefined || when === null) {
      elements.push({ price });
      continue;
    }
    if (!Array.isArray(when) || when.length === 0) {
      return ctx.unknownPrice(
        'PRICING_RESTRICTION',
        `${entryPath}/when`,
        'An empty "when" list: the docstring says the entry always applies, the code never ' +
          'applies it',
      );
    }
    for (const [j, clause] of when.entries()) {
      const conditions = clauseConditions(clause);
      if ('reason' in conditions) {
        return ctx.unknownPrice(
          'PRICING_RESTRICTION',
          `${entryPath}/when/${j}`,
          `The schedule cannot be expressed: ${conditions.reason}`,
        );
      }
      elements.push({ conditions, price });
    }
  }
  return { kind: 'energy', composition: 'FIRST_MATCH', elements };
}

/**
 * A `meter_type` formula picks the entry of the meter's type, else `default`
 * (`formula/metertype.py:35`). The meter type is an import option.
 */
function mapMeterType(formula: JsonObject, path: string, ctx: Context): Mapped {
  const byMeterType = formula['by_meter_type'];
  if (!isObject(byMeterType)) {
    refuse('MALFORMED_FORMULA', `${path}/by_meter_type`, '"by_meter_type" is not a map.');
  }
  const meterType = ctx.options.meterType;
  if (meterType === undefined) {
    ctx.lose(
      'OTHER',
      'MISSING_DATA',
      path,
      `The price depends on the meter type (${Object.keys(byMeterType).join(', ')}), which the ` +
        'import was not given; imported as an unknown price.',
    );
    return UNKNOWN_ENERGY_PRICE;
  }
  // Own keys only: a JSON key such as "constructor" is data, not a prototype member.
  const has = (k: string) => Object.hasOwn(byMeterType, k) && byMeterType[k] !== undefined;
  const key = has(meterType) ? meterType : 'default';
  if (!has(key)) {
    ctx.lose(
      'OTHER',
      'MISSING_DATA',
      path,
      `No formula for meter type ${meterType} and no default; imported as an unknown price.`,
    );
    return UNKNOWN_ENERGY_PRICE;
  }
  ctx.assume(
    'METER_TYPE_SELECTED',
    path,
    `The plan prices a ${meterType} meter: the "${key}" entry of by_meter_type is imported, ` +
      'the other entries are not.',
  );
  return mapFormula(byMeterType[key], `${path}/by_meter_type${jsonPointer(key)}`, ctx);
}

/** A short JSON rendering of an input value for a finding's detail. */
function describe(value: unknown): string {
  const text = JSON.stringify(value) ?? typeof value;
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

/** The zone as Temporal names it, or `undefined` when it is not an IANA zone name. */
function ianaTimeZone(timeZone: unknown): string | undefined {
  if (typeof timeZone !== 'string' || /^[+-]/.test(timeZone)) return undefined;
  try {
    return new Temporal.ZonedDateTime(0n, timeZone).timeZoneId;
  } catch {
    return undefined;
  }
}
