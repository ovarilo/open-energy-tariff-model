import { Decimal } from 'decimal.js';
import type {
  Applicability,
  ApplicationArea,
  Criterion,
  ComponentGroup,
  DayOfWeek,
  SubscriptionPeriod,
  TariffConditions,
  TariffElement,
  CustomerType,
} from '../../domain/tariff-plan.ts';
import { DAYS_OF_WEEK } from '../../domain/tariff-plan.ts';
import type {
  DecimalString,
  LocalDate,
  PriceBasis,
  PriceValue,
  TimeWindow,
} from '../../domain/pivot-common.ts';
import { shortestRoundTripDecimal } from '../../domain/json-number.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import { fail, malformed, type Findings } from './findings.ts';

/**
 * One tariff-core `PlanVersion` (docs/schema.md, schema v1) read from its
 * canonical JSON (`dump_plan`) or a hand-written equivalent, checked the way
 * upstream `parse_plan` checks it (unknown keys refused, floats refused), and
 * mapped to the component groups of one OETM 0.1 version.
 */

const PLAN_KEYS = new Set([
  'id',
  'plan_id',
  'kind',
  'display_name',
  'supplier',
  'commodity',
  'bundle_id',
  'customer_type',
  'region',
  'currency',
  'tax',
  'timezone',
  'time_basis',
  'holidays',
  'effective',
  'pricing_model',
  'network_tariff_ref',
  'billing',
  'seasons',
  'schedules',
  'components',
  'source',
  'confidence',
  'partial',
  'unmapped_features',
  'notes',
]);

const COMPONENT_KEY_SETS = {
  fixed: new Set(['kind', 'label', 'register', 'unit', 'rate', 'season']),
  usage: new Set([
    'kind',
    'direction',
    'register',
    'quantity_unit',
    'schedule',
    'season',
    'period',
    'period_label',
    'rate',
    'blocks',
    'quantity',
    'label',
    'stack',
  ]),
  demand: new Set([
    'kind',
    'schedule',
    'method',
    'interval_minutes',
    'top_n',
    'measure',
    'threshold',
    'reset',
    'unit',
    'rate',
    'season',
  ]),
  discount: new Set(['kind', 'applies_to', 'percent', 'conditional', 'schedule', 'season']),
  incentive: new Set(['kind', 'label', 'description', 'value', 'details']),
};

// Tables keyed by input values are Maps: a plain object would answer for
// inherited keys such as "constructor" or "__proto__".
const COMPONENT_KEYS: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries(COMPONENT_KEY_SETS),
);

const FIXED_PERIODS = {
  per_day: 'DAY',
  per_month: 'MONTH',
  per_quarter: 'QUARTER',
  per_year: 'YEAR',
} as const satisfies Readonly<Record<string, SubscriptionPeriod>>;

/** Exact factor from a price per unit to a price per kWh. */
const KWH_FACTORS: ReadonlyMap<string, string> = new Map([
  ['Wh', '1000'],
  ['kWh', '1'],
  ['MWh', '0.001'],
]);

const DAY_NAMES = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
const MINUTES_PER_DAY = 24 * 60;

/** A tariff-core window: `days` 0 (Monday) to 6, minutes; `start == end` is the whole day. */
interface Window {
  readonly days: readonly number[];
  readonly start: number;
  readonly end: number;
}

/** What the plan-level importer needs from one version besides its groups. */
export interface TariffCoreVersion {
  /** The document as given, for comparisons between harvests. */
  readonly raw: Readonly<Record<string, unknown>>;
  readonly path: string;
  readonly id: string | undefined;
  readonly planId: string;
  readonly kind: 'retail' | 'network';
  readonly displayName: string | undefined;
  readonly supplier: { readonly id: string; readonly name: string } | undefined;
  readonly currency: string;
  readonly timeZone: string;
  readonly priceBasis: PriceBasis;
  readonly from: LocalDate;
  readonly to: LocalDate | undefined;
  readonly pricingModel: 'bundled' | 'pass_through';
  readonly networkTariffRef: string | undefined;
  readonly source: Readonly<Record<string, unknown>> | undefined;
  /** Remarks for `provenance.notes`: values OETM has no member for and that price nothing. */
  readonly notes: readonly string[];
  readonly applicability: Applicability | undefined;
  /** Paths of the fields that `applicability` holds as an `OTHER` criterion only. */
  readonly applicabilityAsText: readonly string[];
  readonly groups: readonly ComponentGroup[];
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function object(
  value: unknown,
  path: string,
  allowed: ReadonlySet<string>,
): Record<string, unknown> {
  if (!isRecord(value)) malformed(path, `${path || 'The document'} is not a JSON object.`);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) malformed(`${path}/${key}`, `Unknown key "${key}" at ${path || '/'}.`);
  }
  return value;
}

/** `null` and absent are the same in tariff-core (`obj.get(key) is not None`). */
function present(obj: Record<string, unknown>, key: string): boolean {
  return obj[key] !== undefined && obj[key] !== null;
}

function string(value: unknown, path: string): string {
  if (typeof value !== 'string') malformed(path, `${path} is not a string.`);
  return value;
}

function optionalString(obj: Record<string, unknown>, key: string, path: string) {
  return present(obj, key) ? string(obj[key], `${path}/${key}`) : undefined;
}

function oneOf<T extends string>(value: unknown, values: readonly T[], path: string): T {
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    malformed(path, `${path} ${JSON.stringify(value)} is not one of ${values.join(', ')}.`);
  }
  return value as T;
}

const DECIMAL_TEXT = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const ETP_DECIMAL = /^-?[0-9]+(\.[0-9]+)?$/;

/**
 * A tariff-core decimal (a decimal string or a JSON number) as an OETM decimal
 * string. A string already in the OETM grammar is kept as written (§9.2); any
 * other notation (`1E-3`, `+1`, `.5`) is rewritten exactly. A JSON number no
 * longer holds its source lexeme: it is read as the shortest decimal that
 * reads back to it, with the §9.1 `ASSUMPTION` once per import.
 */
export function decimal(value: unknown, path: string, findings: Findings): DecimalString {
  if (typeof value === 'number') {
    const text = shortestRoundTripDecimal(value);
    if (text === undefined) malformed(path, `${path} ${String(value)} is not finite.`);
    findings.noteJsonNumber(path);
    return decimal(text, path, findings);
  }
  if (typeof value !== 'string' || !DECIMAL_TEXT.test(value)) {
    malformed(path, `${path} ${JSON.stringify(value)} is not a decimal.`);
  }
  // Expanding `1e999999999` to plain digits would exhaust memory, and a
  // lexeme past decimal.js limits turns into Infinity or 0: bound the written
  // exponent before parsing, then the magnitude and the decimal places of
  // every notation. No tariff value needs 1e±30 or more than 30 places, and
  // the bound keeps any value within ExactDecimal's precision.
  const exponent = /[eE]([+-]?)(\d+)$/.exec(value);
  const digits = exponent?.[2]?.replace(/^0+/, '') ?? '';
  if (digits.length > 2 || Number(digits) > MAX_DECIMAL_EXPONENT) {
    malformed(
      path,
      `${path} ${JSON.stringify(value)} has an exponent outside ±${MAX_DECIMAL_EXPONENT}.`,
    );
  }
  const parsed = new ExactDecimal(value);
  if (
    !parsed.isFinite() ||
    (!parsed.isZero() && Math.abs(parsed.e) > MAX_DECIMAL_EXPONENT) ||
    parsed.decimalPlaces() > MAX_DECIMAL_EXPONENT
  ) {
    malformed(
      path,
      `${path} ${JSON.stringify(value)} is a decimal outside 1e±${MAX_DECIMAL_EXPONENT} or with ` +
        `more than ${MAX_DECIMAL_EXPONENT} decimal places.`,
    );
  }
  return ETP_DECIMAL.test(value) ? value : parsed.toFixed();
}

const MAX_DECIMAL_EXPONENT = 30;

/**
 * decimal.js rounds arithmetic to 20 significant digits by default. A bounded
 * decimal has at most 61 digits, 64 once shifted from Wh or MWh to kWh: 100
 * keeps every unit conversion exact.
 */
const ExactDecimal = Decimal.clone({ precision: 100 });

function localDate(value: unknown, path: string): LocalDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    malformed(path, `${path} ${JSON.stringify(value)} is not a YYYY-MM-DD date.`);
  }
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
  } catch {
    malformed(path, `${path} ${value} is not a calendar date.`);
  }
}

function minutes(value: unknown, path: string, end: boolean): number {
  if (end && value === '24:00') return 0;
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
    malformed(path, `${path} ${JSON.stringify(value)} is not an HH:MM time.`);
  }
  return Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
}

function days(value: unknown, path: string): number[] {
  if (typeof value === 'string') {
    const lower = value.toLowerCase();
    if (lower === 'all') return [0, 1, 2, 3, 4, 5, 6];
    if (lower === 'weekdays') return [0, 1, 2, 3, 4];
    if (lower === 'weekends') return [5, 6];
  }
  const names = typeof value === 'string' ? [value] : value;
  if (!Array.isArray(names)) malformed(path, `${path} is neither a day name nor a list of them.`);
  if (names.length === 0) neverApplies(path, 'lists no day');
  const found = new Set<number>();
  for (const name of names) {
    const index =
      typeof name === 'string' ? DAY_NAMES.indexOf(name.toLowerCase() as 'mon') : undefined;
    if (index === undefined || index < 0) {
      malformed(path, `${path} holds ${JSON.stringify(name)}, not a day from mon to sun.`);
    }
    found.add(index);
  }
  return [...found].sort((a, b) => a - b);
}

/**
 * A schedule that matches no instant: upstream never applies its component,
 * OETM has no condition that never matches, and dropping the component would
 * hide a source error. Refused.
 */
function neverApplies(path: string, what: string): never {
  return fail(
    'EMPTY_SCHEDULE',
    'UNSUPPORTED_FEATURE',
    path,
    `${path} ${what}, so it never matches: upstream never applies it, and OETM 0.1 has no ` +
      'condition that never matches.',
  );
}

function window(value: unknown, path: string): Window {
  const obj = object(value, path, new Set(['days', 'time']));
  const time = obj['time'];
  if (!Array.isArray(time) || time.length !== 2) {
    malformed(`${path}/time`, `${path}/time is not a pair of times.`);
  }
  return {
    days: days(obj['days'] ?? 'all', `${path}/days`),
    start: minutes(time[0], `${path}/time/0`, false),
    end: minutes(time[1], `${path}/time/1`, true),
  };
}

/** A schedule: a named one, a single window or a list of windows (upstream `_parse_schedule`). */
function schedule(
  value: unknown,
  path: string,
  named: ReadonlyMap<string, readonly Window[]>,
): readonly Window[] {
  if (typeof value === 'string') {
    const found = named.get(value);
    if (found === undefined) malformed(path, `${path} names an unknown schedule "${value}".`);
    return found;
  }
  if (isRecord(value)) return [window(value, path)];
  if (!Array.isArray(value)) malformed(path, `${path} is not a schedule.`);
  return value.map((item, index) => window(item, `${path}/${index}`));
}

function label(minute: number): string {
  if (minute === MINUTES_PER_DAY) return '24:00';
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/**
 * The OETM conditions of a tariff-core schedule: one per set of weekdays that
 * share the same minutes, so no two conditions match the same instant. A
 * schedule matches when any of its windows does (`matches_schedule`), so a
 * stacked component in a `SUM` group must not add its price once per
 * overlapping window. A window that wraps midnight belongs to the day it
 * starts on (schedule.py:87-93): its part after midnight applies on the next
 * weekday of each listed day.
 */
export function scheduleConditions(windows: readonly Window[]): TariffConditions[] {
  const spansByDay: [number, number][][] = DAY_NAMES.map(() => []);
  for (const { days: dayList, start, end } of windows) {
    for (const day of dayList) {
      if (start === end) spansByDay[day]!.push([0, MINUTES_PER_DAY]);
      else if (start < end) spansByDay[day]!.push([start, end]);
      else {
        spansByDay[day]!.push([start, MINUTES_PER_DAY]);
        if (end > 0) spansByDay[(day + 1) % 7]!.push([0, end]);
      }
    }
  }
  const byMinutes = new Map<string, { days: number[]; spans: readonly [number, number][] }>();
  spansByDay.forEach((spans, day) => {
    const merged = union(spans);
    if (merged.length === 0) return;
    const key = merged.join(';');
    const entry = byMinutes.get(key) ?? { days: [], spans: merged };
    entry.days.push(day);
    byMinutes.set(key, entry);
  });
  return [...byMinutes.values()].map(({ days: dayList, spans }) => {
    const daysOfWeek: DayOfWeek[] = dayList.map((d) => DAYS_OF_WEEK[d]!);
    const wholeDay = spans.length === 1 && spans[0]![0] === 0 && spans[0]![1] === MINUTES_PER_DAY;
    const timeWindows: TimeWindow[] = spans.map(([start, end]) => ({
      start: label(start),
      end: label(end),
    }));
    return {
      ...(daysOfWeek.length === 7 ? {} : { daysOfWeek }),
      ...(wholeDay ? {} : { timeWindows }),
    };
  });
}

/** Sorted, merged minute spans of one day. */
function union(spans: readonly [number, number][]): [number, number][] {
  const merged: [number, number][] = [];
  for (const [start, end] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** Elements of one component: one per condition set, all with the same price components. */
function elements(
  id: string,
  conditions: readonly TariffConditions[],
  priceComponents: TariffElement['priceComponents'],
): TariffElement[] {
  if (conditions.length === 0) return [{ id, priceComponents }];
  return conditions.map((c, index) => ({
    id: conditions.length === 1 ? id : `${id}-${index + 1}`,
    ...(Object.keys(c).length === 0 ? {} : { conditions: c }),
    priceComponents,
  }));
}

interface UsageCandidate {
  readonly index: number;
  readonly scheduled: boolean;
  readonly elements: TariffElement[];
}

/**
 * Reads one PlanVersion document. `path` is the JSON Pointer of the document
 * in the caller's input (`""` for a lone document).
 */
export function readVersion(value: unknown, path: string, findings: Findings): TariffCoreVersion {
  const obj = object(value, path, PLAN_KEYS);
  const at = (...tokens: (string | number)[]) => path + jsonPointer(...tokens);

  const commodity = oneOf(obj['commodity'], ['electricity', 'gas', 'water'], at('commodity'));
  if (commodity !== 'electricity') {
    fail(
      'UNSUPPORTED_COMMODITY',
      'UNSUPPORTED_FEATURE',
      at('commodity'),
      `Commodity "${commodity}" is not electricity: OETM 0.1 prices active electrical energy only.`,
    );
  }
  const planId = required(obj, 'plan_id', at('plan_id'), 'the plan identity');
  if (planId === '') {
    fail(
      'EMPTY_PLAN_ID',
      'MISSING_DATA',
      at('plan_id'),
      'The plan_id is empty; OETM requires a non-empty plan id and source id.',
    );
  }
  const currency = required(obj, 'currency', at('currency'), 'the currency', 'CURRENCY_NOT_STATED');
  if (!/^[A-Z]{3}$/.test(currency)) {
    malformed(at('currency'), `Currency "${currency}" is not an ISO 4217 alphabetic code.`);
  }
  const timeZone = required(
    obj,
    'timezone',
    at('timezone'),
    'the time zone',
    'TIME_ZONE_NOT_STATED',
  );
  try {
    if (timeZone.includes(':')) throw new RangeError('offset');
    new Temporal.ZonedDateTime(0n, timeZone);
  } catch {
    fail(
      'TIME_ZONE_INVALID',
      'MISSING_DATA',
      at('timezone'),
      `Time zone "${timeZone}" is not an IANA zone name.`,
    );
  }
  const tax = present(obj, 'tax')
    ? object(obj['tax'], at('tax'), new Set(['inclusive', 'rate']))
    : undefined;
  if (tax === undefined || typeof tax['inclusive'] !== 'boolean') {
    fail(
      'PRICE_BASIS_NOT_STATED',
      'MISSING_DATA',
      at('tax'),
      'The version does not say whether its rates include tax (tax.inclusive); OETM needs a ' +
        'priceBasis and never assumes one.',
    );
  }
  const effective = present(obj, 'effective')
    ? object(obj['effective'], at('effective'), new Set(['from', 'to']))
    : undefined;
  if (effective === undefined || !present(effective, 'from')) {
    fail(
      'MISSING_EFFECTIVE_FROM',
      'MISSING_DATA',
      at('effective', 'from'),
      'The version has no effective.from date; upstream treats it as optional, OETM requires it.',
    );
  }
  const from = localDate(effective['from'], at('effective', 'from'));
  const to = present(effective, 'to')
    ? localDate(effective['to'], at('effective', 'to'))
    : undefined;
  if (to !== undefined && Temporal.PlainDate.compare(from, to) >= 0) {
    malformed(at('effective'), `effective.from ${from} does not precede effective.to ${to}.`);
  }

  const kind = oneOf(obj['kind'] ?? 'retail', ['retail', 'network'], at('kind'));
  const pricingModel = oneOf(
    obj['pricing_model'] ?? 'bundled',
    ['bundled', 'pass_through'],
    at('pricing_model'),
  );
  const networkTariffRef = optionalString(obj, 'network_tariff_ref', path);
  if (pricingModel === 'pass_through' && networkTariffRef === undefined) {
    fail(
      'MISSING_NETWORK_TARIFF_REF',
      'MISSING_DATA',
      at('network_tariff_ref'),
      'A pass_through version must name its network tariff (network_tariff_ref).',
    );
  }
  const supplier = present(obj, 'supplier')
    ? object(obj['supplier'], at('supplier'), new Set(['id', 'name']))
    : undefined;
  const source = present(obj, 'source') ? obj['source'] : undefined;
  if (source !== undefined && !isRecord(source))
    malformed(at('source'), 'source is not an object.');

  const notes: string[] = [];
  const timeBasis = oneOf(
    obj['time_basis'] ?? 'local',
    ['local', 'market_standard'],
    at('time_basis'),
  );
  if (timeBasis === 'market_standard') {
    findings.drop(
      'OTHER',
      'UNMAPPED_FIELD',
      at('time_basis'),
      'time_basis "market_standard" (a fixed standard offset) is not carried: windows are read in ' +
        `${timeZone}, which is also what the tariff-core engine does (it never reads time_basis).`,
    );
  }
  if (tax['rate'] !== undefined) {
    notes.push(
      `tax.rate ${decimal(tax['rate'], at('tax', 'rate'), findings)} (informational upstream).`,
    );
  }
  for (const key of ['customer_type', 'bundle_id', 'confidence'] as const) {
    if (present(obj, key)) notes.push(`${key}: ${string(obj[key], at(key))}.`);
  }
  for (const key of ['region', 'billing'] as const) {
    if (present(obj, key)) notes.push(`${key}: ${JSON.stringify(obj[key])}.`);
  }
  readUpstreamLosses(obj, at, findings, notes);

  const named = new Map<string, readonly Window[]>();
  const schedules = obj['schedules'] ?? {};
  if (!isRecord(schedules)) malformed(at('schedules'), 'schedules is not an object.');
  for (const [name, item] of Object.entries(schedules)) {
    named.set(name, schedule(item, at('schedules', name), new Map()));
  }
  const seasons = obj['seasons'] ?? {};
  if (!isRecord(seasons)) malformed(at('seasons'), 'seasons is not an object.');

  const groups = mapComponents(obj, at, named, findings, notes);
  checkHolidays(obj, at, groups);

  return {
    raw: obj,
    path,
    id: optionalString(obj, 'id', path),
    planId,
    kind,
    displayName: optionalString(obj, 'display_name', path),
    supplier:
      supplier === undefined
        ? undefined
        : {
            id: string(supplier['id'], at('supplier', 'id')),
            name: string(supplier['name'], at('supplier', 'name')),
          },
    currency,
    timeZone,
    priceBasis: tax['inclusive'] ? 'TAX_INCLUDED' : 'TAX_EXCLUDED',
    from,
    to,
    pricingModel,
    networkTariffRef,
    source,
    notes,
    ...applicabilityOf(obj, path),
    groups,
  };
}

const CUSTOMER_TYPE = new Map<unknown, CustomerType>([
  ['residential', 'RESIDENTIAL'],
  ['business', 'BUSINESS'],
]);

/**
 * Where and to whom the version is offered (§4.10). What has no member, such as
 * a `zone`, becomes an `OTHER` criterion: left out, the version would pass for
 * one offered to more customers than it is. `planApplicability` reports it, since
 * a network tariff that no version uses restricts nothing.
 */
function applicabilityOf(
  obj: Record<string, unknown>,
  path: string,
): Pick<TariffCoreVersion, 'applicability' | 'applicabilityAsText'> {
  const requires: Criterion[] = [];
  const applicabilityAsText: string[] = [];
  const keepAsText = (field: string, value: unknown) => {
    requires.push({
      type: 'OTHER',
      description: `As the source states in ${field}: ${JSON.stringify(value)}`,
    });
    applicabilityAsText.push(`${path}/${field}`);
  };
  const customerType = CUSTOMER_TYPE.get(obj['customer_type']);
  if (present(obj, 'customer_type') && customerType === undefined)
    keepAsText('customer_type', obj['customer_type']);

  let area: ApplicationArea | undefined;
  if (present(obj, 'region')) {
    const region = obj['region'];
    const stated = isRecord(region)
      ? Object.entries(region).filter(([, value]) => value !== null && value !== undefined)
      : [];
    const { country, network } = Object.fromEntries(stated);
    if (typeof country === 'string' && /^[A-Z]{2}$/.test(country)) {
      const operator = typeof network === 'string' && network !== '' ? network : undefined;
      area = {
        country,
        ...(operator === undefined ? {} : { networkOperators: [{ name: operator }] }),
      };
      const carried = new Set(['country', ...(operator === undefined ? [] : ['network'])]);
      if (stated.some(([key]) => !carried.has(key))) keepAsText('region', region);
    } else if (!isRecord(region) || stated.length > 0) {
      keepAsText('region', region);
    }
  }
  const applicability: Applicability = {
    ...(area === undefined ? {} : { areas: [area] }),
    ...(customerType === undefined ? {} : { customerTypes: [customerType] }),
    ...(requires.length === 0 ? {} : { requires }),
  };
  return {
    applicability: Object.keys(applicability).length === 0 ? undefined : applicability,
    applicabilityAsText,
  };
}

/** `code` defaults to `MISSING_<KEY>`; a context field uses its ADR 0004 code. */
function required(
  obj: Record<string, unknown>,
  key: string,
  path: string,
  what: string,
  code = `MISSING_${key.toUpperCase()}`,
): string {
  if (!present(obj, key)) {
    fail(
      code,
      'MISSING_DATA',
      path,
      `The version has no ${key} (${what}); upstream treats it as optional, OETM requires it.`,
    );
  }
  return string(obj[key], path);
}

/** Upstream `partial` / `unmapped_features`: the tariff-core document already lost data. */
function readUpstreamLosses(
  obj: Record<string, unknown>,
  at: (...tokens: (string | number)[]) => string,
  findings: Findings,
  notes: string[],
): void {
  const unmapped = obj['unmapped_features'] ?? [];
  if (!Array.isArray(unmapped))
    malformed(at('unmapped_features'), 'unmapped_features is not a list.');
  unmapped.forEach((feature, index) => {
    findings.warn(
      'UPSTREAM_UNMAPPED_FEATURE',
      'MISSING_DATA',
      at('unmapped_features', index),
      `The tariff-core document did not map a feature of its own source: ${JSON.stringify(feature)}.`,
    );
  });
  if (obj['partial'] === true && unmapped.length === 0) {
    findings.warn(
      'UPSTREAM_PARTIAL',
      'MISSING_DATA',
      at('partial'),
      'The tariff-core document is marked partial: its source had features it could not map.',
    );
  } else if (present(obj, 'partial') && typeof obj['partial'] !== 'boolean') {
    malformed(at('partial'), 'partial is not a boolean.');
  }
  const upstreamNotes = obj['notes'] ?? [];
  if (!Array.isArray(upstreamNotes)) malformed(at('notes'), 'notes is not a list.');
  for (const note of upstreamNotes) notes.push(`Upstream note: ${JSON.stringify(note)}.`);
}

/**
 * Maps the components into up to three groups: `energy` (`FIRST_MATCH`, the
 * non-stacked import usage of the general register, most specific first),
 * `energy-stack` (`SUM`, `stack: true` usage) and `fixed` (`SUM`, standing
 * charges).
 */
function mapComponents(
  obj: Record<string, unknown>,
  at: (...tokens: (string | number)[]) => string,
  named: ReadonlyMap<string, readonly Window[]>,
  findings: Findings,
  notes: string[],
): ComponentGroup[] {
  const components = obj['components'] ?? [];
  if (!Array.isArray(components)) malformed(at('components'), 'components is not a list.');
  const usage: UsageCandidate[] = [];
  const stacked: TariffElement[] = [];
  const fixed: TariffElement[] = [];

  components.forEach((value, index) => {
    const path = at('components', index);
    if (!isRecord(value)) malformed(path, `${path} is not an object.`);
    const kind = oneOf(
      value['kind'],
      ['fixed', 'usage', 'demand', 'discount', 'incentive'],
      `${path}/kind`,
    );
    const component = object(value, path, COMPONENT_KEYS.get(kind)!);
    if (present(component, 'season')) {
      fail(
        'SEASONAL_COMPONENT',
        'UNSUPPORTED_FEATURE',
        `${path}/season`,
        `Component ${index} applies in season "${String(component['season'])}" only: this ` +
          'importer does not map seasons yet, and dropping it would price that season wrongly.',
      );
    }
    switch (kind) {
      case 'fixed': {
        const element = fixedElement(component, path, index, findings);
        if (element !== undefined) fixed.push(element);
        return;
      }
      case 'usage': {
        const mapped = usageElements(component, path, index, named, findings);
        if (mapped === undefined) return;
        if (component['stack'] === true) stacked.push(...mapped.elements);
        else usage.push(mapped);
        return;
      }
      case 'demand':
        findings.drop(
          'POWER_BASED_CHARGE',
          'UNSUPPORTED_FEATURE',
          path,
          `Demand charge ${index} (${String(component['measure'])}, ${String(component['unit'])}) ` +
            'is not carried: OETM 0.1 has no DEMAND dimension (Annex C, #88).',
        );
        return;
      case 'discount':
        findings.drop(
          'OTHER',
          'UNSUPPORTED_FEATURE',
          path,
          `Discount ${index} (${decimal(component['percent'], `${path}/percent`, findings)}% on ` +
            `${JSON.stringify(component['applies_to'])}` +
            `${present(component, 'conditional') ? `, if ${String(component['conditional'])}` : ''}` +
            ') is not carried: OETM 0.1 has no discount; the prices are the undiscounted rates.',
        );
        return;
      case 'incentive':
        // Upstream never bills incentives (schema.md "incentive": informational only).
        notes.push(`Incentive (informational, never billed): ${JSON.stringify(component)}.`);
        return;
    }
  });

  if (usage.length === 0 && stacked.length === 0) {
    fail(
      'NO_ENERGY_PRICE',
      'MISSING_DATA',
      at('components'),
      'The version has no import usage price on the general register.',
    );
  }
  // upstream select_component: max over (has_schedule, has_season), first on ties.
  const ordered = [...usage].sort(
    (a, b) => Number(b.scheduled) - Number(a.scheduled) || a.index - b.index,
  );
  return [
    ...(usage.length === 0
      ? []
      : [
          {
            id: 'energy',
            composition: 'FIRST_MATCH' as const,
            elements: ordered.flatMap((c) => c.elements),
          },
        ]),
    ...(stacked.length === 0
      ? []
      : [{ id: 'energy-stack', composition: 'SUM' as const, elements: stacked }]),
    ...(fixed.length === 0 ? [] : [{ id: 'fixed', composition: 'SUM' as const, elements: fixed }]),
  ];
}

function fixedElement(
  component: Record<string, unknown>,
  path: string,
  index: number,
  findings: Findings,
): TariffElement | undefined {
  const period =
    FIXED_PERIODS[
      oneOf(component['unit'], ['per_day', 'per_month', 'per_quarter', 'per_year'], `${path}/unit`)
    ];
  const rate = decimal(component['rate'], `${path}/rate`, findings);
  const fixedLabel = string(component['label'], `${path}/label`);
  const register = component['register'];
  if (register !== undefined && register !== null && register !== 'general') {
    findings.warn(
      'REGISTER_CHARGE_AS_SUBSCRIPTION',
      'ASSUMPTION',
      `${path}/register`,
      `Fixed charge ${index} belongs to register ${JSON.stringify(register)}; it is kept as a ` +
        'subscription of the plan, although the usage of that register is not carried.',
    );
  }
  return {
    id: `fixed-${index}-${fixedLabel}`,
    priceComponents: [{ dimension: 'SUBSCRIPTION', price: rate, period }],
  };
}

function usageElements(
  component: Record<string, unknown>,
  path: string,
  index: number,
  named: ReadonlyMap<string, readonly Window[]>,
  findings: Findings,
): UsageCandidate | undefined {
  const direction = oneOf(
    component['direction'] ?? 'import',
    ['import', 'export'],
    `${path}/direction`,
  );
  const register = string(component['register'] ?? 'general', `${path}/register`);
  const unit = string(component['quantity_unit'] ?? 'kWh', `${path}/quantity_unit`);
  if (present(component, 'quantity')) {
    fail(
      'DERIVED_QUANTITY',
      'UNSUPPORTED_FEATURE',
      `${path}/quantity`,
      `Usage ${index} prices a quantity derived from another register; OETM 0.1 prices measured ` +
        'active energy only.',
    );
  }
  if (direction === 'export') {
    findings.drop(
      'NON_ENERGY_DIMENSION',
      'UNSUPPORTED_FEATURE',
      path,
      `Export usage ${index} (feed-in, register ${register}) is not carried: OETM 0.1 prices ` +
        'consumed energy only (FEED_IN_ENERGY, Annex C).',
    );
    return undefined;
  }
  if (register !== 'general') {
    findings.drop(
      'OTHER',
      'UNSUPPORTED_FEATURE',
      path,
      `Usage ${index} prices register ${register}, a separately metered circuit: OETM 0.1 prices ` +
        'one consumption per delivery point.',
    );
    return undefined;
  }
  const factor = KWH_FACTORS.get(unit);
  if (factor === undefined) {
    fail(
      'UNSUPPORTED_QUANTITY_UNIT',
      'UNSUPPORTED_FEATURE',
      `${path}/quantity_unit`,
      `Usage ${index} is priced per ${unit}, not an electrical energy unit.`,
    );
  }
  const price = usagePrice(component, path, index, factor, findings);
  const conditions = present(component, 'schedule')
    ? scheduleConditions(schedule(component['schedule'], `${path}/schedule`, named))
    : [];
  // An element without conditions applies always: a schedule that covers no
  // minute must not become one.
  if (present(component, 'schedule') && conditions.length === 0) {
    neverApplies(`${path}/schedule`, 'has no window');
  }
  const id = `usage-${index}${present(component, 'period') ? `-${String(component['period'])}` : ''}`;
  return {
    index,
    scheduled: present(component, 'schedule'),
    elements: elements(id, conditions, [{ dimension: 'ENERGY', price }]),
  };
}

/** The price per kWh, or `null` (§9.4) when it exists but is not a fixed number. */
function usagePrice(
  component: Record<string, unknown>,
  path: string,
  index: number,
  factor: string,
  findings: Findings,
): PriceValue {
  if (present(component, 'blocks')) {
    findings.drop(
      'CONSUMPTION_TIERS',
      'UNSUPPORTED_FEATURE',
      `${path}/blocks`,
      `Usage ${index} is priced in consumption blocks: OETM 0.1 has no tiers (#89); its price ` +
        'is null (unknown), never the first tier.',
    );
    return null;
  }
  const rate = component['rate'];
  if (isRecord(rate)) {
    findings.drop(
      'OTHER',
      'UNSUPPORTED_FEATURE',
      `${path}/rate`,
      `Usage ${index} takes its rate from entity ${JSON.stringify(rate['entity'])} at billing ` +
        'time: OETM 0.1 has no index price (Annex D, #26); its price is null (unknown).',
    );
    return null;
  }
  if (rate === undefined || rate === null) {
    findings.drop(
      'OTHER',
      'MISSING_DATA',
      path,
      `Usage ${index} has neither a rate nor blocks; its price is null (unknown).`,
    );
    return null;
  }
  const value = decimal(rate, `${path}/rate`, findings);
  return factor === '1' ? value : new ExactDecimal(value).times(factor).toFixed();
}

/**
 * `holidays.treatment` other than `none` prices public holidays as weekend
 * days (or by an own schedule). This importer does not map them to the
 * `publicHoliday` condition yet, so the import is refused when any energy
 * element selects days.
 */
function checkHolidays(
  obj: Record<string, unknown>,
  at: (...tokens: (string | number)[]) => string,
  groups: readonly ComponentGroup[],
): void {
  if (!present(obj, 'holidays')) return;
  const holidays = object(obj['holidays'], at('holidays'), new Set(['calendar', 'treatment']));
  const treatment = oneOf(
    holidays['treatment'] ?? 'none',
    ['none', 'as_weekend', 'own_schedule'],
    at('holidays', 'treatment'),
  );
  if (treatment === 'none') return;
  const daySelective = groups.some((g) => g.elements.some((e) => e.conditions?.daysOfWeek));
  if (daySelective) {
    fail(
      'HOLIDAY_TREATMENT',
      'UNSUPPORTED_FEATURE',
      at('holidays', 'treatment'),
      `Public holidays of ${String(holidays['calendar'])} are priced "${treatment}", and the ` +
        'version selects prices by weekday: this importer does not map public holidays yet.',
    );
  }
}
