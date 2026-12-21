import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { Decimal } from 'decimal.js';
import tariffSchema from '../../../schemas/ocpi/tariff-2.2.1.schema.json' with { type: 'json' };
import type { Tariff, TariffElement, TariffRestrictions } from '../../ocpi/v221/types.ts';

/**
 * Validation of OCPI 2.2.1 tariffs produced or consumed by this project.
 *
 * Beyond the JSON Schema, it checks what a rating engine built on ocpi-tariffs
 * cannot warn about: a local minute covered by no ENERGY element is priced 0
 * silently, and a minute covered by several depends on element order. The
 * restrictions are evaluated like ocpi-tariffs does, at each minute of local
 * wall-clock time: `start_time` inclusive, `end_time` exclusive (`00:00` is the
 * end of the day, an earlier `end_time` wraps), `start_date` inclusive,
 * `end_date` exclusive, `day_of_week`, each checked independently.
 */

export interface OcpiValidationResult {
  readonly valid: boolean;
  readonly errors: string[];
}

export interface OcpiValidationOptions {
  /** IANA time zone of the Location the tariff applies to. */
  readonly timeZone: string;
}

// ajv ships CommonJS; under NodeNext the default import is `module.exports`.
const ajv = new Ajv2020Module.default({ strict: true, allErrors: true });
addFormatsModule.default(ajv);
const schemaValidator = ajv.compile(tariffSchema);

/** A JSON Schema error, located in the tariff. */
export interface OcpiSchemaIssue {
  /** JSON Pointer to the offending value; `""` is the whole document. */
  readonly path: string;
  /** The same text as the matching entry of `OcpiValidationResult.errors`. */
  readonly message: string;
}

/** JSON Schema validation only. */
export function validateOcpiTariff221Schema(tariff: unknown): OcpiValidationResult {
  const issues = ocpiTariff221SchemaIssues(tariff);
  return { valid: issues.length === 0, errors: issues.map((issue) => issue.message) };
}

/** JSON Schema validation only, one located issue per error; empty when valid. */
export function ocpiTariff221SchemaIssues(tariff: unknown): readonly OcpiSchemaIssue[] {
  if (schemaValidator(tariff)) return [];
  return (schemaValidator.errors ?? []).map((error) => ({
    path: error.instancePath,
    message: `schema: ${error.instancePath === '' ? '/' : error.instancePath} ${error.message ?? ''}`,
  }));
}

/** Restrictions that depend on the session, so coverage by local time cannot check them. */
export const UNVERIFIABLE_RESTRICTIONS = [
  'min_kwh',
  'max_kwh',
  'min_current',
  'max_current',
  'min_power',
  'max_power',
  'min_duration',
  'max_duration',
  'reservation',
] as const satisfies readonly (keyof TariffRestrictions)[];

const DAYS_OF_WEEK = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
] as const;

const MINUTES_PER_DAY = 1440;

export function validateOcpiTariff221(
  tariff: unknown,
  options: OcpiValidationOptions,
): OcpiValidationResult {
  const schema = validateOcpiTariff221Schema(tariff);
  if (!schema.valid) return schema;
  const checked = tariff as Tariff;

  const errors = [...precisionErrors(checked)];
  const window = validityWindow(checked, options.timeZone, errors);
  const unverifiable = unverifiableRestrictionErrors(checked);
  errors.push(...unverifiable);
  if (window !== undefined && unverifiable.length === 0) {
    errors.push(...coverageErrors(checked, window));
  }
  return { valid: errors.length === 0, errors };
}

function precisionErrors(tariff: Tariff): string[] {
  const numbers: [string, number | undefined][] = [];
  tariff.elements.forEach((element, i) =>
    element.price_components.forEach((component, j) => {
      const path = `elements[${i}].price_components[${j}]`;
      numbers.push([`${path}.price`, component.price], [`${path}.vat`, component.vat]);
    }),
  );
  for (const field of ['min_price', 'max_price'] as const) {
    numbers.push(
      [`${field}.excl_vat`, tariff[field]?.excl_vat],
      [`${field}.incl_vat`, tariff[field]?.incl_vat],
    );
  }
  return numbers
    .filter(([, value]) => value !== undefined && new Decimal(value).decimalPlaces() > 4)
    .map(([path, value]) => `${path} has more than 4 decimals: ${String(value)}`);
}

interface ValidityWindow {
  readonly timeZone: string;
  readonly start: Temporal.ZonedDateTime;
  readonly end: Temporal.ZonedDateTime;
}

function validityWindow(
  tariff: Tariff,
  timeZone: string,
  errors: string[],
): ValidityWindow | undefined {
  const missing = (['start_date_time', 'end_date_time'] as const).filter(
    (field) => tariff[field] === undefined,
  );
  for (const field of missing) {
    errors.push(`${field} is required: coverage is only verifiable on a bounded tariff`);
  }
  if (tariff.start_date_time === undefined || tariff.end_date_time === undefined) return undefined;
  let start: Temporal.ZonedDateTime;
  let end: Temporal.ZonedDateTime;
  try {
    start = utcInstant(tariff.start_date_time).toZonedDateTimeISO(timeZone);
    end = utcInstant(tariff.end_date_time).toZonedDateTimeISO(timeZone);
  } catch (error) {
    errors.push(`Cannot place the validity window in ${timeZone}: ${String(error)}`);
    return undefined;
  }
  if (Temporal.ZonedDateTime.compare(start, end) >= 0) {
    errors.push('end_date_time must be after start_date_time');
    return undefined;
  }
  return { timeZone, start, end };
}

/** OCPI DateTime: UTC, the `Z` designator may be omitted. */
export function utcInstant(value: string): Temporal.Instant {
  return Temporal.Instant.from(value.endsWith('Z') ? value : `${value}Z`);
}

function unverifiableRestrictionErrors(tariff: Tariff): string[] {
  const errors: string[] = [];
  tariff.elements.forEach((element, i) => {
    if (!hasEnergy(element)) return;
    for (const restriction of UNVERIFIABLE_RESTRICTIONS) {
      if (element.restrictions?.[restriction] !== undefined) {
        errors.push(
          `elements[${i}].restrictions.${restriction} makes ENERGY coverage unverifiable`,
        );
      }
    }
  });
  return errors;
}

function hasEnergy(element: TariffElement): boolean {
  return element.price_components.some((component) => component.type === 'ENERGY');
}

interface EnergyRule {
  readonly index: number;
  readonly appliesOn: (date: Temporal.PlainDate) => boolean;
  readonly appliesAt: (minute: number) => boolean;
}

function energyRules(tariff: Tariff): EnergyRule[] {
  return tariff.elements.flatMap((element, index) => {
    if (!hasEnergy(element)) return [];
    const restrictions = element.restrictions ?? {};
    return [
      {
        index,
        appliesOn: (date: Temporal.PlainDate) => dateMatches(restrictions, date),
        appliesAt: timeMatcher(restrictions),
      },
    ];
  });
}

/**
 * The ENERGY element that prices a local wall-clock minute: the first one, in
 * element order, whose `start_date`, `end_date`, `day_of_week`, `start_time`
 * and `end_time` restrictions all match, with the semantics of
 * {@link validateOcpiTariff221}. Other restrictions are not evaluated.
 *
 * @returns a function from a local date and a minute of that day (0-1439) to
 *   the element index, or `undefined` when no ENERGY element matches.
 */
export function energyElementAt(
  tariff: Tariff,
): (date: Temporal.PlainDate, minute: number) => number | undefined {
  const rules = energyRules(tariff);
  return (date, minute) =>
    rules.find((rule) => rule.appliesOn(date) && rule.appliesAt(minute))?.index;
}

function dateMatches(restrictions: TariffRestrictions, date: Temporal.PlainDate): boolean {
  const { start_date, end_date, day_of_week } = restrictions;
  if (start_date !== undefined && Temporal.PlainDate.compare(date, start_date) < 0) return false;
  if (end_date !== undefined && Temporal.PlainDate.compare(date, end_date) >= 0) return false;
  const day = DAYS_OF_WEEK[date.dayOfWeek - 1];
  return day_of_week === undefined || (day !== undefined && day_of_week.includes(day));
}

function timeMatcher(restrictions: TariffRestrictions): (minute: number) => boolean {
  const start = restrictions.start_time === undefined ? 0 : minuteOf(restrictions.start_time);
  const rawEnd =
    restrictions.end_time === undefined ? MINUTES_PER_DAY : minuteOf(restrictions.end_time);
  // `end_time: "00:00"` stops at the end of the day; it is not a wrap.
  const end = rawEnd === 0 ? MINUTES_PER_DAY : rawEnd;
  if (start < end) return (minute) => minute >= start && minute < end;
  if (start > end) return (minute) => minute >= start || minute < end;
  return () => false;
}

function minuteOf(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function formatMinute(minute: number): string {
  const hours = Math.floor(minute / 60);
  return `${String(hours).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

function wallClockMinute(dateTime: Temporal.ZonedDateTime, roundUp: boolean): number {
  const minute = dateTime.hour * 60 + dateTime.minute;
  const hasRemainder =
    dateTime.second !== 0 ||
    dateTime.millisecond !== 0 ||
    dateTime.microsecond !== 0 ||
    dateTime.nanosecond !== 0;
  return roundUp && hasRemainder ? minute + 1 : minute;
}

/** Wall-clock minutes that do not exist on `date`, such as 02:00-02:59 on a spring DST day. */
function skippedMinutes(date: Temporal.PlainDate, timeZone: string): Set<number> {
  const skipped = new Set<number>();
  if (date.toZonedDateTime({ timeZone }).hoursInDay >= 24) return skipped;
  for (let minute = 0; minute < MINUTES_PER_DAY; minute++) {
    const wallClock = date.toPlainDateTime({ hour: Math.floor(minute / 60), minute: minute % 60 });
    const resolved = wallClock.toZonedDateTime(timeZone).toPlainDateTime();
    if (!resolved.equals(wallClock)) skipped.add(minute);
  }
  return skipped;
}

function coverageErrors(tariff: Tariff, window: ValidityWindow): string[] {
  const rules = energyRules(tariff);
  const errors: string[] = [];
  const firstDate = window.start.toPlainDate();
  const endDate = window.end.toPlainDate();
  const endMinute = wallClockMinute(window.end, true);
  const lastDate = endMinute === 0 ? endDate.subtract({ days: 1 }) : endDate;

  for (
    let date = firstDate;
    Temporal.PlainDate.compare(date, lastDate) <= 0;
    date = date.add({ days: 1 })
  ) {
    const from = date.equals(firstDate) ? wallClockMinute(window.start, false) : 0;
    const to = date.equals(endDate) ? endMinute : MINUTES_PER_DAY;
    const applicable = rules.filter((rule) => rule.appliesOn(date));
    const skipped = skippedMinutes(date, window.timeZone);
    errors.push(...coverageErrorsOn(date, from, to, applicable, skipped));
  }
  return errors;
}

function coverageErrorsOn(
  date: Temporal.PlainDate,
  from: number,
  to: number,
  rules: readonly EnergyRule[],
  skipped: ReadonlySet<number>,
): string[] {
  const errors: string[] = [];
  let run: { key: string; indexes: number[]; start: number; end: number } | undefined;
  const flush = () => {
    if (run === undefined || run.indexes.length === 1) return;
    const range = `on ${date.toString()} from ${formatMinute(run.start)} to ${formatMinute(run.end)}`;
    errors.push(
      run.indexes.length === 0
        ? `Coverage gap ${range}: no ENERGY element applies, so the energy would be priced 0`
        : `Coverage overlap ${range}: ENERGY elements ${run.indexes.join(', ')} all apply, so the price would depend on element order`,
    );
  };
  for (let minute = from; minute < to; minute++) {
    // A skipped wall-clock minute never starts a charging period; it does not split a run.
    if (skipped.has(minute)) continue;
    const indexes = rules.filter((rule) => rule.appliesAt(minute)).map((rule) => rule.index);
    const key = indexes.join(',');
    if (run !== undefined && run.key === key) {
      run.end = minute + 1;
    } else {
      flush();
      run = { key, indexes, start: minute, end: minute + 1 };
    }
  }
  flush();
  return errors;
}
