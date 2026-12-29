import { Decimal } from 'decimal.js';
import type { Contract } from '../../domain/contract.ts';
import type { ConversionFinding } from '../../domain/conversion-report.ts';
import {
  partial,
  withClassifiedWarnings,
  type ConversionResult,
  type UnmappedFeature,
} from '../../domain/conversion.ts';
import { decimalFromJsonNumber } from '../../domain/json-number.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import {
  LICENCE_NOT_STATED,
  SPEC_VERSION,
  type DecimalString,
  type LocalDate,
  type TariffPlanProvenance,
  type TimeWindow,
} from '../../domain/pivot-common.ts';
import type {
  ComponentGroup,
  DayOfWeek,
  SubscriptionPeriod,
  TariffConditions,
  TariffElement,
  TariffPlan,
  TariffPlanVersion,
} from '../../domain/tariff-plan.ts';
import {
  checkProvenanceOptions,
  checkSubscribedPower,
  contractTimeBands,
  fail,
  isRecord,
  keyIsNotASupplier,
  LICENCE_NOTE,
  localDate,
  MALFORMED,
  nextDay,
  ownValue,
  refusingUnsupported,
  SUBSCRIPTION_NOTE,
  TEMPO_CALENDAR,
  TEMPO_COLOURS,
  tempoReference,
  type GladysImport,
  type GladysImportOptions,
} from './shared.ts';

/**
 * Importer for the Gladys Assistant energy-contracts `contracts-v2.json` (v2)
 * format: `{ "templates": [template, …], "calendars": [] }`, one template per
 * contract key and subscribed power, whose `tariff` is a Gladys rule-engine
 * tariff (Gladys `docs/specs/energy-contracts.md`, `tariff.schema.json`).
 *
 * Mapping, in short:
 * - the energy `consumption` component is first match wins: each version gets
 *   one `FIRST_MATCH` group of its rules, in order, then the fallback;
 * - rules dated by `when.dates` (inclusive) give the older versions, the
 *   undated rules and the fallback the latest one, from the template `version`;
 * - `fixed` components are `SUBSCRIPTION` prices of the version whose range
 *   their `dates` equal, in one `SUM` group (Gladys adds every match);
 * - spans no version covers (the back-fill of process-v2.js) are not imported.
 */

export const GLADYS_V2_FORMAT = 'gladys-energy-contracts/v2';

const NOT_A_FILE = ['NOT_A_GLADYS_V2_FILE', 'UNSUPPORTED_FEATURE'] as const;
const unsupportedAs = (code: string) => [code, 'UNSUPPORTED_FEATURE'] as const;

const OFF_PEAK_INPUT = 'off_peak_slots';
const INPUT_PLACEHOLDER = /^\{\{input:([^}]*)\}\}$/;
const TEMPO_KEY = 'tempo';
const RULE_CONDITIONS = new Set(['calendar', 'dates', 'time', 'weekdays']);
const WEEKDAYS: Readonly<Record<string, DayOfWeek>> = {
  mon: 'MONDAY',
  tue: 'TUESDAY',
  wed: 'WEDNESDAY',
  thu: 'THURSDAY',
  fri: 'FRIDAY',
  sat: 'SATURDAY',
  sun: 'SUNDAY',
};
const PERIODS: Readonly<Record<string, SubscriptionPeriod>> = { day: 'DAY', month: 'MONTH' };
const TIME = /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/;
/** Prices beyond 1e±30 are refused: no tariff needs them (the tariff-core bound). */
const MAX_DECIMAL_EXPONENT = 30;
/** The OETM `timeZone` pattern: an IANA name, never a `+01:00` offset Temporal accepts. */
const IANA_ZONE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z][A-Za-z0-9_+-]*)*$/;

/**
 * The members each object may carry: the template fields of the release and
 * the Gladys `tariff.schema.json` (`additionalProperties: false`). Any other
 * member may change a price, so it is refused (`UNKNOWN_MEMBER`), never ignored.
 */
const MEMBERS = {
  template: new Set([
    'key',
    'variant',
    'name',
    'description',
    'country',
    'currency',
    'timezone',
    'pricing_mode',
    'version',
    'contract_type',
    'subscribed_power',
    'power_unit',
    'calendars',
    'inputs',
    'tariff',
  ]),
  input: new Set(['key', 'type', 'label', 'description', 'unit', 'default', 'required']),
  tariff: new Set(['tariff_version', 'calendars', 'components']),
  consumption: new Set(['key', 'kind', 'label', 'rules', 'fallback']),
  fixed: new Set(['key', 'kind', 'label', 'amount', 'per', 'when']),
  rule: new Set(['label', 'price', 'price_from_calendar', 'multiplier', 'offset', 'when']),
  fallback: new Set(['label', 'price', 'price_from_calendar', 'multiplier', 'offset']),
  dates: new Set(['from', 'to']),
} as const;
/** Rule members that change the price and OETM 0.1 does not express. */
const PRICE_MODIFIERS = ['multiplier', 'offset'] as const;

function checkMembers(
  value: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  where: string,
  path: (member: string) => string,
): void {
  const unknown = Object.keys(value).find((member) => !allowed.has(member));
  if (unknown !== undefined) {
    fail(
      unsupportedAs('UNKNOWN_MEMBER'),
      `${where}: member ${JSON.stringify(unknown)} is not part of the Gladys v2 format the ` +
        'importer reads; it may change a price, so the template is refused.',
      path(unknown),
    );
  }
}

/** A local date range: `from` inclusive, `to` exclusive, absent when open-ended. */
interface Range {
  readonly from: LocalDate;
  readonly to?: LocalDate;
}

/** A rule (or the fallback) of the consumption component, read. */
interface Rule {
  readonly label?: string;
  readonly dates?: Range;
  /** One set of conditions per calendar value of the rule; `[{}]` without condition. */
  readonly variants: readonly { readonly suffix?: string; readonly conditions: TariffConditions }[];
  readonly price: DecimalString;
}

interface Fixed {
  readonly key: string;
  readonly dates?: Range;
  readonly price: DecimalString;
  readonly period: SubscriptionPeriod;
}

/** Locates a value of the template and names it in findings. */
interface Where {
  readonly at: (...tokens: (string | number)[]) => string;
  readonly name: string;
}

/**
 * Imports the template of one contract key at one subscribed power (`variant`)
 * from a Gladys v2 file. Never throws: malformed or unknown input yields an
 * `UNSUPPORTED` result. Every warning is classified (`classifiedWarnings`).
 */
export function importGladysV2Template(
  file: unknown,
  key: string,
  variant: string,
  options: GladysImportOptions = {},
): ConversionResult<GladysImport> {
  return refusingUnsupported(() => {
    checkProvenanceOptions(options);
    return importOrFail(file, key, variant, options);
  });
}

function importOrFail(
  file: unknown,
  key: string,
  variant: string,
  options: GladysImportOptions,
): ConversionResult<GladysImport> {
  checkSubscribedPower(variant);
  if (key === '') {
    fail(['INVALID_CONTRACT_KEY', 'MISSING_DATA'], 'The contract key is empty.');
  }
  const { template, index } = templateOf(file, key, variant);
  const where: Where = {
    at: (...tokens) => jsonPointer('templates', index, ...tokens),
    name: `"${key}" at ${variant} kVA`,
  };

  if (template.pricing_mode !== 'rules') {
    fail(
      unsupportedAs('UNSUPPORTED_PRICING_MODE'),
      `${where.name}: pricing_mode ${JSON.stringify(template.pricing_mode)} is not "rules".`,
      where.at('pricing_mode'),
    );
  }
  const tariff = template.tariff;
  if (!isRecord(tariff))
    fail(MALFORMED, `${where.name}: tariff is not an object.`, where.at('tariff'));
  if (tariff.tariff_version !== 1) {
    fail(
      unsupportedAs('UNSUPPORTED_TARIFF_VERSION'),
      `${where.name}: tariff_version ${JSON.stringify(tariff.tariff_version)} is not 1.`,
      where.at('tariff', 'tariff_version'),
    );
  }
  checkMembers(template, MEMBERS.template, where.name, (m) => where.at(m));
  checkMembers(tariff, MEMBERS.tariff, where.name, (m) => where.at('tariff', m));
  const currency = template.currency;
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
    fail(
      MALFORMED,
      `${where.name}: currency ${JSON.stringify(currency)} is not ISO 4217.`,
      where.at('currency'),
    );
  }
  const timeZone = timeZoneOf(template.timezone, where);
  checkPower(template, variant, where);
  const latestFrom = localDate(template.version, `${where.name}: version`, where.at('version'));
  const inputs = inputsOf(template.inputs, where);
  const calendars = calendarsOf(template, tariff, where);

  const components = tariff.components;
  if (!Array.isArray(components)) {
    fail(
      MALFORMED,
      `${where.name}: tariff.components is not an array.`,
      where.at('tariff', 'components'),
    );
  }
  let energy: { readonly index: number; readonly component: Record<string, unknown> } | undefined;
  const fixed: Fixed[] = [];
  for (const [i, component] of (components as unknown[]).entries()) {
    const path = where.at('tariff', 'components', i);
    if (!isRecord(component))
      fail(MALFORMED, `${where.name}: component ${i} is not an object.`, path);
    if (component.kind === 'consumption' && energy === undefined) {
      energy = { index: i, component };
    } else if (component.kind === 'fixed') {
      fixed.push(
        fixedOf(component, {
          at: (...t) => where.at('tariff', 'components', i, ...t),
          name: where.name,
        }),
      );
    } else {
      fail(
        unsupportedAs('UNSUPPORTED_COMPONENT'),
        `${where.name}: component ${JSON.stringify(component.key)} of kind ` +
          `${JSON.stringify(component.kind)} is not supported; the importer reads one consumption ` +
          'component and fixed components.',
        path,
      );
    }
  }
  if (energy === undefined) {
    fail(
      ['MISSING_ENERGY_PRICE', 'MISSING_DATA'],
      `${where.name} has no consumption component.`,
      where.at('tariff', 'components'),
    );
  }
  const energyAt: Where = {
    at: (...tokens) => where.at('tariff', 'components', energy!.index, ...tokens),
    name: where.name,
  };
  const energyKey = componentKey(energy.component, 'energy');
  checkMembers(energy.component, MEMBERS.consumption, where.name, (m) => energyAt.at(m));
  const { rules, fallback } = consumptionOf(energy.component, { calendars, inputs }, energyAt);

  const ranges = versionRanges(rules, latestFrom, where);
  const unmapped: UnmappedFeature[] = [];
  let usesCalendar = false;
  const versions = ranges.map((range): TariffPlanVersion => {
    const elements = energyElements(rules, fallback, range, energyKey);
    if (elements.length === 0) {
      fail(
        ['MISSING_ENERGY_PRICE', 'MISSING_DATA'],
        `${where.name}: no consumption rule and no fallback price over ${describe(range)}.`,
        energyAt.at(),
      );
    }
    usesCalendar ||= elements.some((e) => e.conditions?.calendarValue !== undefined);
    const subscriptions = fixed.filter((f) => f.dates === undefined || sameRange(f.dates, range));
    const ids = new UniqueIds();
    const groups: ComponentGroup[] = [
      {
        id: 'energy-group',
        composition: 'FIRST_MATCH',
        elements: elements.map((e) => ({ ...e, id: ids.take(e.id) })),
      },
      ...(subscriptions.length === 0
        ? []
        : [
            {
              id: 'subscription-group',
              composition: 'SUM' as const,
              elements: subscriptions.map((f) => ({
                id: ids.take(f.key),
                priceComponents: [
                  {
                    dimension: 'SUBSCRIPTION' as const,
                    price: f.price,
                    period: f.period,
                    // "amount × duration / period duration (the real duration)", core
                    // specification §7.2; v1 states no such rule.
                    proration: 'PRO_RATA' as const,
                  },
                ],
              })),
            },
          ]),
    ];
    return {
      id: `${key}/${variant}kVA@${range.from}`,
      effective: range,
      parameters: { subscribedPowerKva: variant },
      componentGroups: groups,
    };
  });

  const backfilled = backfilledFixed(fixed, ranges, where);
  unmapped.push(backfill(ranges, backfilled, energyAt, key, variant));
  if (usesCalendar) unmapped.push(calendarFallback(energyAt, key, variant));

  const warnings: ConversionFinding[] = [
    keyIsNotASupplier(key, where.at('key')),
    {
      code: 'PRICE_BASIS_FROM_FORMAT',
      category: 'ASSUMPTION',
      path: where.at('tariff'),
      detail:
        `${where.name}: the v2 format states no price basis; Gladys keeps tax-included (TTC) ` +
        'prices only, read as TAX_INCLUDED.',
    },
    decimalFromJsonNumber(`${where.name}: Gladys v2`, where.at('tariff')),
    {
      code: 'LATEST_VERSION_RANGE',
      category: 'ASSUMPTION',
      path: where.at('version'),
      detail:
        `${where.name}: the undated rules carry no range; their version starts at the template ` +
        `version ${latestFrom} and is open-ended (an end date of the latest v1 range is not in v2).`,
    },
  ];
  if (rules.some((r) => r.variants.some((v) => v.conditions.contractTimeBand !== undefined))) {
    warnings.push(contractTimeBands(key, energyAt.at()));
  }
  if (calendars.length > 0) {
    warnings.push({
      code: 'TEMPO_CALENDAR_DEFINITION',
      category: 'ASSUMPTION',
      path: where.at('calendars'),
      detail:
        `${where.name}: calendar "tempo" is read as ${TEMPO_CALENDAR} with the definition of the ` +
        'Gladys core internal calendar (day starts at 06:00, values blue, white, red); the file ' +
        'does not carry it.',
    });
  }
  const display = displayFields(template, tariff, file, where);
  if (display !== undefined) warnings.push(display);
  warnings.push(
    ...inputs.defaults.map((input): ConversionFinding => ({
      code: 'INPUT_DEFAULT_NOT_CARRIED',
      category: 'UNMAPPED_FIELD',
      path: where.at('inputs', input.index, 'default'),
      detail:
        `${where.name}: the default of input "${input.key}" is not carried; OETM 0.1 never ` +
        'defaults the off-peak windows, the contract supplies them.',
    })),
  );

  const id = `${key}/${variant}kVA`;
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id,
    name: nameOf(template.name, key),
    currency,
    timeZone,
    priceBasis: 'TAX_INCLUDED',
    calendarReferences: calendars.length > 0 ? [tempoReference()] : [],
    versions,
    provenance: provenance(key, options, fixed.length > 0),
  };
  const contract: Contract = {
    specVersion: SPEC_VERSION,
    tariffPlanId: id,
    parameters: { subscribedPowerKva: variant },
  };
  return withClassifiedWarnings(
    (details) => partial({ plan, contract }, unmapped, details),
    warnings,
  );
}

function templateOf(
  file: unknown,
  key: string,
  variant: string,
): { readonly template: Record<string, unknown>; readonly index: number } {
  if (!isRecord(file) || !Array.isArray(file.templates)) {
    fail(NOT_A_FILE, 'The Gladys v2 file is not an object with a templates array.');
  }
  const templates: unknown[] = file.templates;
  templates.forEach((template, index) => {
    if (!isRecord(template)) {
      fail(NOT_A_FILE, `Template ${index} is not an object.`, jsonPointer('templates', index));
    }
  });
  const records = templates as Record<string, unknown>[];
  const ofKey = records.flatMap((template, index) =>
    template.key === key ? [{ template, index }] : [],
  );
  if (ofKey.length === 0) {
    fail(
      ['MISSING_CONTRACT_KEY', 'MISSING_DATA'],
      `Contract key "${key}" is missing from the Gladys v2 file.`,
    );
  }
  const found = ofKey.filter(({ template }) => template.variant === variant);
  const [first, ...others] = found;
  if (first === undefined) {
    fail(
      ['MISSING_SUBSCRIBED_POWER', 'MISSING_DATA'],
      `Subscribed power "${variant}" kVA is missing for "${key}".`,
    );
  }
  if (others.length > 0) {
    fail(
      unsupportedAs('DUPLICATED_TEMPLATE'),
      `"${key}" at ${variant} kVA has ${found.length} templates.`,
      jsonPointer('templates', others[0]!.index),
    );
  }
  return first;
}

function timeZoneOf(value: unknown, where: Where): string {
  if (typeof value === 'string' && IANA_ZONE.test(value)) {
    try {
      Temporal.PlainDate.from('2026-01-01').toZonedDateTime({ timeZone: value });
      return value;
    } catch {
      // reported below
    }
  }
  fail(
    MALFORMED,
    `${where.name}: timezone ${JSON.stringify(value)} is not an IANA zone.`,
    where.at('timezone'),
  );
}

function checkPower(template: Record<string, unknown>, variant: string, where: Where): void {
  if (template.power_unit !== 'kVA') {
    fail(
      unsupportedAs('UNSUPPORTED_POWER_UNIT'),
      `${where.name}: power_unit ${JSON.stringify(template.power_unit)} is not "kVA".`,
      where.at('power_unit'),
    );
  }
  const power = template.subscribed_power;
  if (typeof power !== 'number' || !Number.isFinite(power) || !new Decimal(power).eq(variant)) {
    fail(
      unsupportedAs('SUBSCRIBED_POWER_MISMATCH'),
      `${where.name}: subscribed_power ${JSON.stringify(power)} is not the variant ${variant}.`,
      where.at('subscribed_power'),
    );
  }
}

/** The template inputs, read. */
interface Inputs {
  /** The keys of the declared inputs. */
  readonly declared: ReadonlySet<string>;
  /** The inputs that carry a `default`, which the plan does not. */
  readonly defaults: readonly { readonly key: string; readonly index: number }[];
}

/** Only the off-peak slots input is supported: it is the contract's off-peak windows. */
function inputsOf(inputs: unknown, where: Where): Inputs {
  if (inputs === undefined) return { declared: new Set(), defaults: [] };
  if (!Array.isArray(inputs))
    fail(MALFORMED, `${where.name}: inputs is not an array.`, where.at('inputs'));
  const declared = new Set<string>();
  const defaults: { key: string; index: number }[] = [];
  inputs.forEach((input, i) => {
    if (!isRecord(input) || input.key !== OFF_PEAK_INPUT || input.type !== 'time_intervals') {
      fail(
        unsupportedAs('UNSUPPORTED_TEMPLATE_INPUT'),
        `${where.name}: template input ${JSON.stringify(isRecord(input) ? input.key : input)} is ` +
          `not supported; only ${OFF_PEAK_INPUT} (the contract off-peak windows) is.`,
        where.at('inputs', i),
      );
    }
    checkMembers(input, MEMBERS.input, where.name, (m) => where.at('inputs', i, m));
    declared.add(OFF_PEAK_INPUT);
    if (input.default !== undefined) defaults.push({ key: OFF_PEAK_INPUT, index: i });
  });
  return { declared, defaults };
}

/** What a rule is read against: the declared calendars and template inputs. */
interface RuleContext {
  readonly calendars: readonly string[];
  readonly inputs: Inputs;
}

/** The calendars the template declares: Tempo is the only one known. */
function calendarsOf(
  template: Record<string, unknown>,
  tariff: Record<string, unknown>,
  where: Where,
): readonly string[] {
  const declared = new Set<string>();
  for (const [value, path] of [
    [template.calendars, where.at('calendars')],
    [tariff.calendars, where.at('tariff', 'calendars')],
  ] as const) {
    if (value === undefined) continue;
    if (!Array.isArray(value) || value.some((c) => typeof c !== 'string')) {
      fail(MALFORMED, `${where.name}: calendars is not a list of keys.`, path);
    }
    for (const calendar of value as string[]) {
      if (calendar !== TEMPO_KEY) {
        fail(
          unsupportedAs('UNKNOWN_CALENDAR'),
          `${where.name}: calendar "${calendar}" is not known; only "${TEMPO_KEY}" is.`,
          path,
        );
      }
      declared.add(calendar);
    }
  }
  return [...declared];
}

function componentKey(component: Record<string, unknown>, fallback: string): string {
  return typeof component.key === 'string' && component.key !== '' ? component.key : fallback;
}

function consumptionOf(
  component: Record<string, unknown>,
  context: RuleContext,
  where: Where,
): { readonly rules: readonly Rule[]; readonly fallback?: Rule } {
  const rules = component.rules ?? [];
  if (!Array.isArray(rules))
    fail(MALFORMED, `${where.name}: rules is not an array.`, where.at('rules'));
  const read = rules.map((rule, i) =>
    ruleOf(rule, MEMBERS.rule, context, {
      at: (...t) => where.at('rules', i, ...t),
      name: where.name,
    }),
  );
  if (component.fallback === undefined) return { rules: read };
  const fallback = ruleOf(component.fallback, MEMBERS.fallback, context, {
    at: (...t) => where.at('fallback', ...t),
    name: where.name,
  });
  return { rules: read, fallback };
}

function ruleOf(
  value: unknown,
  members: ReadonlySet<string>,
  { calendars, inputs }: RuleContext,
  where: Where,
): Rule {
  if (!isRecord(value))
    fail(MALFORMED, `${where.name}: rule ${where.at()} is not an object.`, where.at());
  if (value.price_from_calendar !== undefined) {
    fail(
      unsupportedAs('UNSUPPORTED_PRICE'),
      `${where.name}: a price read from calendar ${JSON.stringify(value.price_from_calendar)} ` +
        'is a dynamic price OETM 0.1 does not express.',
      where.at('price_from_calendar'),
    );
  }
  for (const modifier of PRICE_MODIFIERS) {
    if (value[modifier] !== undefined) {
      fail(
        unsupportedAs('UNSUPPORTED_PRICE'),
        `${where.name}: a price ${modifier} is not imported; the importer carries prices as ` +
          'written, never computed.',
        where.at(modifier),
      );
    }
  }
  checkMembers(value, members, where.name, (m) => where.at(m));
  const price = energyPriceOf(value.price, where);
  const label = typeof value.label === 'string' && value.label !== '' ? value.label : undefined;
  const when = value.when ?? {};
  if (!isRecord(when)) fail(MALFORMED, `${where.name}: when is not an object.`, where.at('when'));
  for (const condition of Object.keys(when)) {
    if (!RULE_CONDITIONS.has(condition)) {
      fail(
        unsupportedAs('UNSUPPORTED_CONDITION'),
        `${where.name}: the "${condition}" condition has no OETM 0.1 equivalent the importer maps.`,
        where.at('when', condition),
      );
    }
  }
  const dates = when.dates === undefined ? undefined : rangeOf(when.dates, where);
  const conditions: { -readonly [K in keyof TariffConditions]: TariffConditions[K] } = {};
  if (when.weekdays !== undefined) conditions.daysOfWeek = weekdaysOf(when.weekdays, where);
  if (when.time !== undefined) {
    const time = when.time;
    const input = typeof time === 'string' ? INPUT_PLACEHOLDER.exec(time) : null;
    if (input !== null) {
      if (input[1] !== OFF_PEAK_INPUT) {
        fail(
          unsupportedAs('UNSUPPORTED_TEMPLATE_INPUT'),
          `${where.name}: time from template input "${input[1]}" is not supported.`,
          where.at('when', 'time'),
        );
      }
      if (!inputs.declared.has(OFF_PEAK_INPUT)) {
        fail(
          MALFORMED,
          `${where.name}: time from template input "${OFF_PEAK_INPUT}", which the template ` +
            'does not declare.',
          where.at('when', 'time'),
        );
      }
      conditions.contractTimeBand = 'OFF_PEAK';
    } else {
      conditions.timeWindows = timeWindowsOf(time, where);
    }
  }
  const values =
    when.calendar === undefined ? undefined : calendarValuesOf(when.calendar, calendars, where);
  const variants =
    values === undefined
      ? [{ conditions }]
      : values.map((value) => ({
          ...(values.length > 1 ? { suffix: value.toLowerCase() } : {}),
          conditions: { calendarValue: { calendarId: TEMPO_CALENDAR, value }, ...conditions },
        }));
  return {
    ...(label === undefined ? {} : { label }),
    ...(dates === undefined ? {} : { dates }),
    variants,
    price,
  };
}

/** A Gladys `dates` condition (inclusive bounds) as a half-open range. */
function rangeOf(value: unknown, where: Where): Range {
  const path = where.at('when', 'dates');
  if (!isRecord(value)) fail(MALFORMED, `${where.name}: dates is not an object.`, path);
  checkMembers(value, MEMBERS.dates, where.name, (m) => where.at('when', 'dates', m));
  const from = localDate(value.from, `${where.name}: dates.from`, path);
  if (value.to === undefined) return { from };
  const to = localDate(value.to, `${where.name}: dates.to`, path);
  if (to < from)
    fail(MALFORMED, `${where.name}: dates.to ${to} is before dates.from ${from}.`, path);
  return { from, to: nextDay(to) };
}

function weekdaysOf(value: unknown, where: Where): DayOfWeek[] {
  const path = where.at('when', 'weekdays');
  if (!Array.isArray(value) || value.length === 0) {
    fail(MALFORMED, `${where.name}: weekdays is not a non-empty list.`, path);
  }
  const days = value.map((day) => {
    const mapped = typeof day === 'string' ? ownValue(WEEKDAYS, day) : undefined;
    if (mapped === undefined)
      fail(MALFORMED, `${where.name}: unknown weekday ${JSON.stringify(day)}.`, path);
    return mapped;
  });
  if (new Set(days).size !== days.length)
    fail(MALFORMED, `${where.name}: duplicated weekday.`, path);
  return days;
}

/**
 * Gladys `time` intervals (start inclusive, end exclusive, in the contract
 * zone): an end at or before the start crosses midnight and is split in two
 * windows; an end equal to the start covers the whole day.
 */
function timeWindowsOf(value: unknown, where: Where): TimeWindow[] {
  const path = where.at('when', 'time');
  if (!Array.isArray(value) || value.length === 0) {
    fail(MALFORMED, `${where.name}: time is not a non-empty list of intervals.`, path);
  }
  return value.flatMap((interval): TimeWindow[] => {
    if (
      !Array.isArray(interval) ||
      interval.length !== 2 ||
      !interval.every((t) => typeof t === 'string' && TIME.test(t)) ||
      interval[0] === '24:00'
    ) {
      fail(MALFORMED, `${where.name}: invalid time interval ${JSON.stringify(interval)}.`, path);
    }
    const [start, rawEnd] = interval as [string, string];
    const end = rawEnd === '00:00' ? '24:00' : rawEnd;
    if (start === end || (start === '00:00' && end === '24:00'))
      return [{ start: '00:00', end: '24:00' }];
    if (start < end) return [{ start, end }];
    return [
      { start, end: '24:00' },
      { start: '00:00', end },
    ];
  });
}

function calendarValuesOf(value: unknown, calendars: readonly string[], where: Where): string[] {
  const path = where.at('when', 'calendar');
  if (!isRecord(value)) fail(MALFORMED, `${where.name}: calendar is not an object.`, path);
  const entries = Object.entries(value);
  const [entry, ...others] = entries;
  if (entry === undefined || others.length > 0) {
    fail(
      unsupportedAs('UNSUPPORTED_CONDITION'),
      `${where.name}: a rule must read exactly one calendar; OETM 0.1 resolves one per plan.`,
      path,
    );
  }
  const [calendar, raw] = entry;
  if (!calendars.includes(calendar)) {
    fail(
      unsupportedAs('UNKNOWN_CALENDAR'),
      `${where.name}: calendar "${calendar}" is not declared by the template, or not known.`,
      path,
    );
  }
  const values = Array.isArray(raw) ? raw : [raw];
  if (values.length === 0) fail(MALFORMED, `${where.name}: empty calendar value list.`, path);
  return values.map((v) => {
    const mapped = typeof v === 'string' ? ownValue(TEMPO_COLOURS, v) : undefined;
    if (mapped === undefined) {
      fail(
        unsupportedAs('UNKNOWN_CALENDAR_VALUE'),
        `${where.name}: unknown Tempo value ${JSON.stringify(v)}.`,
        path,
      );
    }
    return mapped;
  });
}

/**
 * A v2 price, a JSON number in currency units, as the shortest decimal that
 * reads back to the same number (`0.1356`, `15.47`): never padded, never
 * rounded further. Infinite, negative and non-number prices are refused.
 */
function decimalOf(value: unknown, where: string, path: string): DecimalString {
  if (typeof value === 'string' && INPUT_PLACEHOLDER.test(value)) {
    fail(
      unsupportedAs('UNSUPPORTED_TEMPLATE_INPUT'),
      `${where} ${value} is a template input the catalogue leaves to the user.`,
      path,
    );
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    fail(MALFORMED, `${where} ${JSON.stringify(value)} is not a non-negative number.`, path);
  }
  const price = new Decimal(String(value));
  if (!price.isZero() && Math.abs(price.e) > MAX_DECIMAL_EXPONENT) {
    fail(
      MALFORMED,
      `${where} ${JSON.stringify(value)} is outside 1e±${MAX_DECIMAL_EXPONENT}; no tariff ` +
        'price needs it.',
      path,
    );
  }
  return price.toFixed();
}

/**
 * A consumption price: zero is refused, never imported as a free tariff, since
 * energy-contracts writes `{ price: 0 }` for a range without consumption row
 * (GLADYS-GAP-011), where the v1 importer finds no price.
 */
function energyPriceOf(value: unknown, where: Where): DecimalString {
  const price = decimalOf(value, `${where.name}: price`, where.at('price'));
  if (new Decimal(price).isZero()) {
    fail(
      ['MISSING_ENERGY_PRICE', 'MISSING_DATA'],
      `${where.name}: consumption price 0 is how energy-contracts marks a range without ` +
        'consumption price; it is not imported as a free tariff.',
      where.at('price'),
    );
  }
  return price;
}

function fixedOf(component: Record<string, unknown>, where: Where): Fixed {
  const key = componentKey(component, 'subscription');
  const period = typeof component.per === 'string' ? ownValue(PERIODS, component.per) : undefined;
  if (period === undefined) {
    fail(
      MALFORMED,
      `${where.name}: fixed "${key}" per ${JSON.stringify(component.per)}.`,
      where.at('per'),
    );
  }
  const price = decimalOf(
    component.amount,
    `${where.name}: fixed "${key}" amount`,
    where.at('amount'),
  );
  checkMembers(component, MEMBERS.fixed, where.name, (m) => where.at(m));
  const when = component.when;
  if (when === undefined) return { key, price, period };
  if (!isRecord(when)) fail(MALFORMED, `${where.name}: when is not an object.`, where.at('when'));
  for (const condition of Object.keys(when)) {
    if (condition !== 'dates') {
      fail(
        unsupportedAs('UNSUPPORTED_CONDITION'),
        `${where.name}: fixed "${key}" depends on "${condition}"; an OETM 0.1 subscription has ` +
          'no condition (ETP-SEM-013).',
        where.at('when', condition),
      );
    }
  }
  if (when.dates === undefined) return { key, price, period };
  return { key, price, period, dates: rangeOf(when.dates, where) };
}

const sameRange = (a: Range, b: Range) => a.from === b.from && a.to === b.to;

/** Whether two half-open ranges share a date. */
const overlap = (a: Range, b: Range) =>
  (a.to === undefined || b.from < a.to) && (b.to === undefined || a.from < b.to);

/**
 * The version ranges, sorted: each distinct `dates` of the rules, then the
 * latest one from the template version, open-ended. They must not overlap
 * (ETP-SEM-006).
 */
function versionRanges(rules: readonly Rule[], latestFrom: LocalDate, where: Where): Range[] {
  const dated: Range[] = [];
  for (const rule of rules) {
    if (rule.dates !== undefined && !dated.some((r) => sameRange(r, rule.dates!))) {
      dated.push(rule.dates);
    }
  }
  const ranges = [...dated, { from: latestFrom }].sort((a, b) => a.from.localeCompare(b.from));
  ranges.forEach((range, i) => {
    const next = ranges[i + 1];
    if (next !== undefined && overlap(range, next)) {
      fail(
        unsupportedAs('OVERLAPPING_VERSIONS'),
        `${where.name}: price ranges ${describe(range)} and ${describe(next)} overlap.`,
        where.at('tariff'),
      );
    }
  });
  return ranges;
}

const describe = (r: Range) => `[${r.from}, ${r.to ?? '…'})`;

/**
 * The energy elements of one version: the rules that apply on its dates (its
 * own dated rules and the undated ones, in order), then the fallback, cut
 * after the first element without condition. A trailing catch-all after rules
 * that answer every Tempo colour is only reached when the colour is missing,
 * which OETM reports as a gap: it is dropped. After off-peak input rules only,
 * the catch-all is the peak band.
 */
function energyElements(
  rules: readonly Rule[],
  fallback: Rule | undefined,
  range: Range,
  key: string,
): TariffElement[] {
  const effective = rules.filter(
    (rule) => rule.dates === undefined || sameRange(rule.dates, range),
  );
  const elements: TariffElement[] = [];
  for (const rule of fallback === undefined ? effective : [...effective, fallback]) {
    const base = rule.label === undefined ? key : `${key}-${slug(rule.label)}`;
    for (const { suffix, conditions } of rule.variants) {
      const empty = Object.keys(conditions).length === 0;
      elements.push({
        id: suffix === undefined ? base : `${base}-${suffix}`,
        ...(empty ? {} : { conditions }),
        priceComponents: [{ dimension: 'ENERGY', price: rule.price }],
      });
      if (empty) return finish(elements);
    }
  }
  return elements;
}

/** Applies the Tempo and HP/HC readings of a trailing catch-all. */
function finish(elements: TariffElement[]): TariffElement[] {
  const head = elements.slice(0, -1);
  const last = elements.at(-1)!;
  const coloured = new Set(
    head.flatMap((e) => {
      const c = e.conditions ?? {};
      return c.calendarValue !== undefined && Object.keys(c).length === 1
        ? [c.calendarValue.value]
        : [];
    }),
  );
  if (head.length > 0 && Object.values(TEMPO_COLOURS).every((v) => coloured.has(v))) return head;
  const offPeakOnly =
    head.length > 0 &&
    head.every(
      (e) =>
        e.conditions?.contractTimeBand === 'OFF_PEAK' && Object.keys(e.conditions).length === 1,
    );
  if (offPeakOnly) return [...head, { ...last, conditions: { contractTimeBand: 'PEAK' } }];
  return elements;
}

function slug(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Element ids made unique within a version (ETP-SEM-008) by a numeric suffix. */
class UniqueIds {
  readonly #taken = new Set<string>();

  take(id: string): string {
    let candidate = id;
    for (let n = 2; this.#taken.has(candidate); n++) candidate = `${id}-${n}`;
    this.#taken.add(candidate);
    return candidate;
  }
}

/** Fixed components dated over no version; one straddling a version is refused. */
function backfilledFixed(fixed: readonly Fixed[], ranges: readonly Range[], where: Where): Fixed[] {
  return fixed.filter((f) => {
    if (f.dates === undefined) return false;
    if (ranges.some((r) => sameRange(r, f.dates!))) return false;
    const straddled = ranges.find((r) => overlap(r, f.dates!));
    if (straddled !== undefined) {
      fail(
        unsupportedAs('SUBSCRIPTION_DATES_MISMATCH'),
        `${where.name}: fixed "${f.key}" over ${describe(f.dates)} does not match the price ` +
          `range ${describe(straddled)}.`,
        where.at('tariff', 'components'),
      );
    }
    return true;
  });
}

/**
 * Gladys's undated rules price every date no dated rule covers, back to the
 * start of time; process-v2.js adds dated copies of the latest fixed
 * components over those spans. Neither is history: no version is made there.
 */
function backfill(
  ranges: readonly Range[],
  fixed: readonly Fixed[],
  where: Where,
  key: string,
  variant: string,
): UnmappedFeature {
  const holes = ranges.flatMap((range, i) => {
    const next = ranges[i + 1];
    return next !== undefined && range.to !== undefined && range.to < next.from
      ? [`[${range.to}, ${next.from})`]
      : [];
  });
  const copies = fixed.map((f) => `${f.key} ${describe(f.dates!)} ${f.price}/${f.period}`);
  return {
    code: 'EFFECTIVE_DATES',
    source: `${key}/${variant}`,
    category: 'UNSUPPORTED_FEATURE',
    path: where.at('rules'),
    detail:
      `Gladys prices every date before ${ranges[0]!.from}` +
      (holes.length === 0 ? '' : ` and in ${holes.join(', ')}`) +
      ' at the latest (undated) prices' +
      (copies.length === 0 ? '' : `, with the back-filled fixed components ${copies.join('; ')}`) +
      '; the plan has no version there, which resolves as NO_EFFECTIVE_VERSION.',
  };
}

function calendarFallback(where: Where, key: string, variant: string): UnmappedFeature {
  return {
    code: 'EXTERNAL_CALENDAR_DEPENDENCY',
    source: `${key}/${variant}`,
    category: 'UNSUPPORTED_FEATURE',
    path: where.at('fallback'),
    detail:
      'Gladys skips a calendar rule whose day has no value and prices it with a later rule or ' +
      'the fallback, without warning; OETM 0.1 never defaults a missing calendar value, so such ' +
      'a span resolves as MISSING_CALENDAR_VALUE.',
  };
}

/**
 * Template fields that do not reach the plan and price nothing: display texts,
 * the country and the contract type, and the catalogue calendars. A dedicated
 * finding code (not `OTHER`) so a consumer can tell them from a lost price.
 */
function displayFields(
  template: Record<string, unknown>,
  tariff: Record<string, unknown>,
  file: unknown,
  where: Where,
): ConversionFinding | undefined {
  const dropped: string[] = [];
  if (isRecord(template.name)) {
    const others = Object.keys(template.name).filter((lang) => lang !== 'en');
    if (others.length > 0) dropped.push(`name (${others.join(', ')})`);
  }
  for (const field of ['description', 'country', 'contract_type'] as const) {
    if (template[field] !== undefined) dropped.push(field);
  }
  const components = Array.isArray(tariff.components) ? tariff.components : [];
  if (components.some((c) => isRecord(c) && c.label !== undefined)) {
    dropped.push('components[].label');
  }
  const inputs = Array.isArray(template.inputs) ? template.inputs : [];
  for (const field of ['label', 'description', 'unit'] as const) {
    if (inputs.some((i) => isRecord(i) && i[field] !== undefined))
      dropped.push(`inputs[].${field}`);
  }
  if (isRecord(file) && Array.isArray(file.calendars) && file.calendars.length > 0) {
    dropped.push('the catalogue calendars');
  }
  if (dropped.length === 0) return undefined;
  return {
    code: 'DISPLAY_FIELDS_NOT_CARRIED',
    category: 'DISPLAY_FIELD',
    path: where.at(),
    detail:
      `${where.name}: ${dropped.join(', ')} not carried; they price nothing, and OETM 0.1 has ` +
      'one plan name and no description or country. Rule labels are kept in the element ids.',
  };
}

function nameOf(name: unknown, key: string): string {
  return isRecord(name) && typeof name.en === 'string' && name.en !== '' ? name.en : key;
}

function provenance(
  key: string,
  options: GladysImportOptions,
  subscribed: boolean,
): TariffPlanProvenance {
  return {
    format: GLADYS_V2_FORMAT,
    sourceId: key,
    ...(options.uri === undefined ? {} : { uri: options.uri }),
    ...(options.retrievedAt === undefined ? {} : { retrievedAt: options.retrievedAt }),
    licence: LICENCE_NOT_STATED,
    notes: [...(subscribed ? [SUBSCRIPTION_NOTE] : []), LICENCE_NOTE],
  };
}
