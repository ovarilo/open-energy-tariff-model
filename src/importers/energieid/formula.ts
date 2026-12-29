import { Decimal } from 'decimal.js';
import type { DecimalString, TimeWindow } from '../../domain/pivot-common.ts';
import type { DayOfWeek, SubscriptionPeriod, TariffConditions } from '../../domain/tariff-plan.ts';

/**
 * Reading of the formulas of EnergieID energy-cost
 * (`src/energy_cost/formula/`), in their JSON form (`model_dump(mode="json")`
 * or a YAML file loaded as data). Pure functions; no I/O.
 */

/** Meter types of `energy_cost.meter.MeterType`. */
export const ENERGIEID_METER_TYPES = ['single_rate', 'night_only'] as const;
export type EnergieIdMeterType = (typeof ENERGIEID_METER_TYPES)[number];

/** Formula kinds of the `Formula` union (`formula/formula.py:45-55`). */
export type FormulaKind =
  | 'index'
  | 'periodic'
  | 'unit_periodic'
  | 'scheduled'
  | 'tiered'
  | 'minimum'
  | 'maximum'
  | 'meter_type';

const FORMULA_KINDS: readonly string[] = [
  'index',
  'periodic',
  'unit_periodic',
  'scheduled',
  'tiered',
  'minimum',
  'maximum',
  'meter_type',
];

export type JsonObject = Readonly<Record<string, unknown>>;

export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The kind of a formula, as `_formula_discriminator` routes it
 * (`formula/formula.py:13-39`): an explicit `kind` first, then the
 * characteristic keys in upstream's order. `undefined` when the value is not
 * a formula (for example a `{cost type: formula}` map).
 */
export function formulaKind(value: unknown): FormulaKind | 'unknown' | undefined {
  if (!isObject(value)) return undefined;
  if ('kind' in value) {
    const kind = value['kind'];
    return typeof kind === 'string' && FORMULA_KINDS.includes(kind)
      ? (kind as FormulaKind)
      : 'unknown';
  }
  if ('bands' in value) return 'tiered';
  if ('minimum' in value) return 'minimum';
  if ('maximum' in value) return 'maximum';
  if ('by_meter_type' in value) return 'meter_type';
  if ('period' in value) return 'periodic';
  if ('schedule' in value) return 'scheduled';
  if ('constant_cost' in value || 'variable_costs' in value) return 'index';
  return undefined;
}

/**
 * The named formulas of a cost group: a bare formula is shorthand for
 * `{total: formula}` (`_coerce_named_formulas`, `tariff_version.py:22-26`).
 */
export function namedFormulas(group: unknown): [string, unknown][] | undefined {
  if (group === undefined || group === null) return [];
  if (formulaKind(group) !== undefined) return [['total', group]];
  if (!isObject(group)) return undefined;
  return Object.entries(group);
}

// decimal.js rounds every result to `precision` significant digits; a scale
// by 10^-3 of an exact input needs no more digits than the input has.
const ExactDecimal = Decimal.clone({ precision: 1_000_000 });

/** Bound on the decimal exponent of a price: no tariff value needs 1e±30. */
export const MAX_DECIMAL_EXPONENT = 30;
/** Bound on the length of a decimal string, checked before parsing it. */
export const MAX_DECIMAL_LEXEME_LENGTH = 64;

/**
 * The decimal value of an upstream float, from its shortest round-trip
 * lexeme (the one Python's `repr` and YAML dumps write), or `undefined` when
 * it is not a finite number nor a decimal string, or lies outside the bounds
 * ({@link MAX_DECIMAL_EXPONENT}, {@link MAX_DECIMAL_LEXEME_LENGTH}).
 */
export function sourceDecimal(value: unknown): Decimal | undefined {
  let parsed: Decimal | undefined;
  if (typeof value === 'number') {
    parsed = Number.isFinite(value) ? new ExactDecimal(String(value)) : undefined;
  } else if (
    typeof value === 'string' &&
    value.length <= MAX_DECIMAL_LEXEME_LENGTH &&
    /^-?[0-9]+(\.[0-9]+)?$/.test(value.trim())
  ) {
    parsed = new ExactDecimal(value.trim());
  }
  if (parsed === undefined) return undefined;
  return parsed.isZero() || Math.abs(parsed.e) <= MAX_DECIMAL_EXPONENT ? parsed : undefined;
}

/** A price in EUR/MWh as an exact EUR/kWh decimal string. */
export function perKwh(perMwh: Decimal): DecimalString {
  return new ExactDecimal(perMwh).times('0.001').toFixed();
}

/** An exact decimal string of an amount, unscaled. */
export function amount(value: Decimal): DecimalString {
  return new ExactDecimal(value).toFixed();
}

/** OETM subscription periods for the ISO 8601 durations that match one exactly. */
const PERIODS: Readonly<Record<string, SubscriptionPeriod>> = {
  P1D: 'DAY',
  P1M: 'MONTH',
  P3M: 'QUARTER',
  P6M: 'HALF_YEAR',
  P1Y: 'YEAR',
};

export function subscriptionPeriod(period: unknown): SubscriptionPeriod | undefined {
  return typeof period === 'string' && Object.hasOwn(PERIODS, period) ? PERIODS[period] : undefined;
}

const DAYS: Readonly<Record<string, DayOfWeek>> = {
  monday: 'MONDAY',
  tuesday: 'TUESDAY',
  wednesday: 'WEDNESDAY',
  thursday: 'THURSDAY',
  friday: 'FRIDAY',
  saturday: 'SATURDAY',
  sunday: 'SUNDAY',
};

/**
 * A `datetime.time` lexeme as an OETM local time `HH:MM`, or `undefined` when
 * it is malformed or has a non-zero second or fraction, which OETM cannot
 * express.
 */
export function localTime(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = /^([01][0-9]|2[0-3]):([0-5][0-9])(?::([0-5][0-9])(?:\.([0-9]+))?)?$/.exec(value);
  if (match === null) return undefined;
  const [, hh, mm, ss = '00', fraction = '0'] = match;
  if (ss !== '00' || !/^0+$/.test(fraction)) return undefined;
  return `${hh}:${mm}`;
}

/** Why a `WhenClause` cannot become OETM conditions. */
export type ClauseRefusal = { readonly reason: string };

/**
 * The conditions of one `WhenClause` (`formula/scheduled.py:68-106`): `days`
 * (all days when absent), `start` (inclusive, 00:00 when absent), `end`
 * (exclusive, midnight when absent or `null`).
 */
export function clauseConditions(clause: unknown): TariffConditions | ClauseRefusal {
  if (!isObject(clause)) return { reason: 'a when clause is not an object' };
  const unknownKeys = Object.keys(clause).filter((k) => !['days', 'start', 'end'].includes(k));
  if (unknownKeys.length > 0) {
    return { reason: `a when clause has unknown members ${unknownKeys.join(', ')}` };
  }
  const conditions: { daysOfWeek?: DayOfWeek[]; timeWindows?: TimeWindow[] } = {};
  if ('days' in clause) {
    const days = clause['days'];
    if (!Array.isArray(days) || days.length === 0) {
      return { reason: 'a when clause lists no day, so upstream never applies it' };
    }
    const mapped = days.map((d) =>
      typeof d === 'string' && Object.hasOwn(DAYS, d) ? DAYS[d] : undefined,
    );
    if (mapped.some((d) => d === undefined)) {
      return { reason: `a when clause names an unknown day in ${JSON.stringify(days)}` };
    }
    conditions.daysOfWeek = [...new Set(mapped as DayOfWeek[])];
  }
  const start = clause['start'] === undefined ? '00:00' : localTime(clause['start']);
  const end =
    clause['end'] === undefined || clause['end'] === null ? '24:00' : localTime(clause['end']);
  if (start === undefined || end === undefined) {
    return {
      reason: `a when clause time ${JSON.stringify(clause['start'])}–${JSON.stringify(clause['end'])} is malformed or has seconds`,
    };
  }
  if (start >= end) return { reason: `a when clause starts at ${start}, not before ${end}` };
  if (start !== '00:00' || end !== '24:00') conditions.timeWindows = [{ start, end }];
  return conditions;
}

/** Members each mapped formula kind declares (`FormulaBase` adds `capacity_based`). */
export const FORMULA_MEMBERS: Readonly<
  Record<'index' | 'periodic' | 'scheduled' | 'meter_type', readonly string[]>
> = {
  index: ['kind', 'capacity_based', 'constant_cost', 'variable_costs'],
  periodic: ['kind', 'capacity_based', 'period', 'constant_cost'],
  scheduled: ['kind', 'capacity_based', 'schedule'],
  meter_type: ['kind', 'capacity_based', 'by_meter_type'],
};

/** Members of a `ScheduledFormula`, one entry of a schedule (`formula/scheduled.py:112-117`). */
export const SCHEDULE_ENTRY_MEMBERS: readonly string[] = ['capacity_based', 'when', 'formula'];
