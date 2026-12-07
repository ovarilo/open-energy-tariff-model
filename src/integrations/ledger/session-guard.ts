import { Decimal } from 'decimal.js';
import type { ResolvedInterval, ResolvedSchedule } from '../../domain/schedule.ts';
import type { DecimalString } from '../../domain/pivot-common.ts';
import { exportedOcpiEnergyPrice } from '../../exporters/ocpi/export-tariff.ts';
import type { Tariff221 } from '../../ocpi/v221/types.ts';
import {
  energyElementAt,
  UNVERIFIABLE_RESTRICTIONS,
  utcInstant,
} from '../../validation/ocpi/validate-tariff.ts';
import type { ChargeCurveInterval } from './charge-curve.ts';
import type { LedgerEstimateRequest, LedgerFailure } from './client.ts';

/**
 * An estimate request together with the projection its tariff came from: the
 * schedule and the VAT rate it was exported with.
 */
export interface LedgerProjectedEstimateRequest extends LedgerEstimateRequest {
  readonly schedule: ResolvedSchedule;
  /**
   * The `vatRatePercent` export option the tariff was projected with. The
   * tariff's own `vat` must equal it; it is never read from the tariff.
   */
  readonly vatRatePercent: DecimalString;
}

export type LedgerUnsafeSessionReason =
  | 'currency_mismatch'
  | 'time_zone_mismatch'
  | 'unsupported_profile'
  | 'invalid_start'
  | 'invalid_curve'
  | 'outside_schedule'
  | 'crosses_boundary'
  | 'schedule_not_contiguous'
  | 'tariff_validity'
  | 'tariff_mismatch';

/** A session refused before any network call because the Ledger would misprice it. */
export interface LedgerUnsafeSession extends LedgerFailure {
  readonly status: 0;
  readonly code: 'unsafe_session';
  readonly details: {
    readonly reason: LedgerUnsafeSessionReason;
    /**
     * For `crosses_boundary`: every schedule boundary strictly inside the
     * session, as local ISO zoned date-times, at which the caller must split
     * its measurements.
     */
    readonly boundaries?: readonly string[];
  };
}

const NANOSECONDS_PER_HOUR = new Decimal('3600000000000');
/** Enough significant digits for nanoseconds over centuries of hours. */
const Exact = Decimal.clone({ precision: 40 });

/**
 * Checks that the Ledger can price `request` correctly against the schedule
 * its tariff was projected from. The Ledger prices a period with no matching
 * element at zero without warning, and evaluates restrictions only at the
 * start of each `charge_curve` interval, so a session is refused when:
 *
 * - its currency differs from the schedule's or the tariff's;
 * - its time zone differs from the schedule's;
 * - the tariff is not of the energy-only shape the exporter writes (see
 *   {@link profileError}): one ENERGY component per element with `step_size`
 *   1, no FLAT, TIME or PARKING_TIME component, no `min_price`/`max_price`;
 * - a component's `vat` differs from `request.vatRatePercent`, the rate the
 *   projection was exported with;
 * - its curve is empty or holds a non-positive or non-finite duration;
 * - it does not lie entirely within the schedule period;
 * - one of its intervals crosses a schedule boundary strictly inside it;
 * - the schedule intervals do not cover its period contiguously, without gap
 *   or overlap;
 * - the tariff `start_date_time`/`end_date_time` do not cover the session (an
 *   absent bound is open);
 * - for a schedule interval the session touches, the ENERGY element that
 *   prices a local minute of it (the first matching one, see
 *   {@link energyElementAt}) is missing, carries a session-dependent
 *   restriction, or has another price than the one the exporter writes for
 *   the interval ({@link exportedOcpiEnergyPrice}, with `request.vatRatePercent`
 *   for a tax-included schedule) at any minute of it.
 *
 * It never splits or redistributes energy: measurements are the caller's data.
 *
 * Rounding rule: each `duration_hours` is read as the shortest decimal string
 * of its binary float (what `JSON.stringify` sends), interval ends are the
 * cumulative sum of those exact decimals, converted to nanoseconds and rounded
 * half-even to the nearest nanosecond. A boundary crosses an interval only when
 * it lies strictly between that interval's start and end nanoseconds.
 *
 * @returns the refusal, or `undefined` when the session is safe to send.
 */
export function checkLedgerSession(
  request: LedgerProjectedEstimateRequest,
): LedgerUnsafeSession | undefined {
  const { schedule, tariff, currency, timeZone } = request;
  if (currency !== schedule.currency || currency !== tariff.currency) {
    return refuse(
      'currency_mismatch',
      `Request currency ${currency} differs from the schedule currency ${schedule.currency} ` +
        `or the tariff currency ${tariff.currency}.`,
    );
  }
  if (timeZone !== schedule.timeZone) {
    return refuse(
      'time_zone_mismatch',
      `Request time zone ${timeZone} differs from the schedule time zone ${schedule.timeZone}.`,
    );
  }

  const profile = profileError(tariff);
  if (profile !== undefined) return refuse('unsupported_profile', profile);
  const vat = vatError(tariff, request.vatRatePercent);
  if (vat !== undefined) return refuse('tariff_mismatch', vat);

  const gap = scheduleGap(schedule);
  if (gap !== undefined) return refuse('schedule_not_contiguous', gap);

  let start: Temporal.Instant;
  try {
    start = Temporal.Instant.from(request.startDateTimeUtc);
  } catch {
    return refuse(
      'invalid_start',
      `Session start ${request.startDateTimeUtc} is not an ISO instant.`,
    );
  }

  const ends = intervalEnds(start.epochNanoseconds, request.chargeCurve);
  if (typeof ends === 'string') return refuse('invalid_curve', ends);
  const end = ends.at(-1)!;

  const local = (ns: bigint) =>
    new Temporal.Instant(ns).toZonedDateTimeISO(schedule.timeZone).toString();
  const periodStart = Temporal.ZonedDateTime.from(schedule.period.start).epochNanoseconds;
  const periodEnd = Temporal.ZonedDateTime.from(schedule.period.end).epochNanoseconds;
  if (start.epochNanoseconds < periodStart || end > periodEnd) {
    return refuse(
      'outside_schedule',
      `Session [${local(start.epochNanoseconds)}, ${local(end)}) is not within the schedule ` +
        `period [${schedule.period.start}, ${schedule.period.end}); the Ledger would price ` +
        'the part outside it at zero.',
    );
  }

  const validity = tariffValidityError(tariff, start.epochNanoseconds, end, local);
  if (validity !== undefined) return refuse('tariff_validity', validity);

  const inside = (ns: bigint, from: bigint, to: bigint) => ns > from && ns < to;
  const boundaries = [
    ...new Set(
      schedule.intervals.flatMap((i) =>
        [i.start, i.end].map((b) => Temporal.ZonedDateTime.from(b).epochNanoseconds),
      ),
    ),
  ]
    .filter((ns) => inside(ns, start.epochNanoseconds, end))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  let from = start.epochNanoseconds;
  for (const [index, to] of ends.entries()) {
    const crossed = boundaries.find((ns) => inside(ns, from, to));
    if (crossed !== undefined) {
      const all = boundaries.map(local);
      return refuse(
        'crosses_boundary',
        `Charge-curve interval ${index} [${local(from)}, ${local(to)}) crosses the schedule ` +
          `boundary ${local(crossed)}; the Ledger would price it at its start price. Provide ` +
          `measurements split at the boundaries ${all.join(', ')}.`,
        all,
      );
    }
    from = to;
  }

  for (const interval of schedule.intervals) {
    const [intervalStart, intervalEnd] = [interval.start, interval.end].map(epochNs) as [
      bigint,
      bigint,
    ];
    if (intervalEnd <= start.epochNanoseconds || intervalStart >= end) continue;
    const mismatch = tariffMismatch(tariff, schedule, request.vatRatePercent, interval);
    if (mismatch !== undefined) return refuse('tariff_mismatch', mismatch);
  }
  return undefined;
}

const epochNs = (zoned: string) => Temporal.ZonedDateTime.from(zoned).epochNanoseconds;

/** Why the intervals do not tile the schedule period, if they do not. */
function scheduleGap(schedule: ResolvedSchedule): string | undefined {
  let expected = schedule.period.start;
  for (const [index, interval] of schedule.intervals.entries()) {
    if (epochNs(interval.start) !== epochNs(expected)) {
      return (
        `Schedule interval ${index} starts at ${interval.start}, not at ${expected}: the ` +
        'intervals leave a gap or overlap, so the tariff cannot be checked against them.'
      );
    }
    expected = interval.end;
  }
  if (epochNs(expected) !== epochNs(schedule.period.end)) {
    return `Schedule intervals end at ${expected}, not at the period end ${schedule.period.end}.`;
  }
  return undefined;
}

/**
 * Why the tariff is not of the energy-only shape the exporter writes, if it
 * is not: every element holds exactly one price component, of type ENERGY,
 * with `step_size` 1 (Wh), and the tariff carries no `min_price` or
 * `max_price`. Fields that do not change the amount (`energy_mix`, `type`,
 * alt texts) are not checked.
 */
function profileError(tariff: Tariff221): string | undefined {
  for (const cap of ['min_price', 'max_price'] as const) {
    if (tariff[cap] !== undefined) {
      return `The tariff has a ${cap}, which the exported energy-only projection never carries.`;
    }
  }
  for (const [index, element] of tariff.elements.entries()) {
    const [component, ...others] = element.price_components;
    if (component === undefined || others.length > 0) {
      return (
        `Tariff element ${index} has ${element.price_components.length} price components; ` +
        'the exported projection has exactly one ENERGY component per element.'
      );
    }
    if (component.type !== 'ENERGY') {
      return `Tariff element ${index} has a ${component.type} component; the exported projection prices energy only.`;
    }
    if (component.step_size !== 1) {
      return `Tariff element ${index} has an ENERGY step_size of ${component.step_size}; the exporter writes 1.`;
    }
  }
  return undefined;
}

/** Why a component's `vat` differs from the projection's VAT rate, if one does. */
function vatError(tariff: Tariff221, vatRatePercent: DecimalString): string | undefined {
  let expected: Decimal;
  try {
    expected = new Decimal(vatRatePercent);
  } catch {
    return `Projection VAT rate "${vatRatePercent}" is not a decimal number.`;
  }
  for (const [index, element] of tariff.elements.entries()) {
    for (const component of element.price_components) {
      if (component.vat === undefined || !expected.eq(component.vat)) {
        return (
          `Tariff element ${index} has a VAT rate of ${component.vat ?? 'none'}, but the tariff ` +
          `was projected with a VAT rate of ${vatRatePercent} %.`
        );
      }
    }
  }
  return undefined;
}

function tariffValidityError(
  tariff: Tariff221,
  start: bigint,
  end: bigint,
  local: (ns: bigint) => string,
): string | undefined {
  const bound = (value: string | undefined) =>
    value === undefined ? undefined : utcInstant(value).epochNanoseconds;
  let from: bigint | undefined;
  let to: bigint | undefined;
  try {
    from = bound(tariff.start_date_time);
    to = bound(tariff.end_date_time);
  } catch {
    return `Tariff validity [${tariff.start_date_time}, ${tariff.end_date_time}) is not OCPI DateTimes.`;
  }
  if ((from !== undefined && start < from) || (to !== undefined && end > to)) {
    return (
      `Session [${local(start)}, ${local(end)}) is not within the tariff validity ` +
      `[${tariff.start_date_time ?? '-'}, ${tariff.end_date_time ?? '-'}).`
    );
  }
  return undefined;
}

/**
 * Why the tariff does not price `interval` at its schedule price at every
 * local minute, if it does not.
 */
function tariffMismatch(
  tariff: Tariff221,
  schedule: ResolvedSchedule,
  vatRatePercent: DecimalString,
  interval: ResolvedInterval,
): string | undefined {
  const elementAt = energyElementAt(tariff);
  const date = Temporal.PlainDate.from(interval.date);
  const zonedStart = Temporal.ZonedDateTime.from(interval.start);
  const zonedEnd = Temporal.ZonedDateTime.from(interval.end);
  const from = zonedStart.hour * 60 + zonedStart.minute;
  const to = zonedEnd.toPlainDate().equals(date) ? zonedEnd.hour * 60 + zonedEnd.minute : 1440;
  const what = `Schedule interval [${interval.start}, ${interval.end}) at ${interval.pricePerKwh}`;
  for (let minute = from; minute < to; minute++) {
    const at = `${interval.date} ${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
    const index = elementAt(date, minute);
    const element = index === undefined ? undefined : tariff.elements[index];
    const component = element?.price_components.find((c) => c.type === 'ENERGY');
    if (element === undefined || component === undefined) {
      return `${what}: no ENERGY element of the tariff applies at ${at}.`;
    }
    const restriction = UNVERIFIABLE_RESTRICTIONS.find(
      (r) => element.restrictions?.[r] !== undefined,
    );
    if (restriction !== undefined) {
      return `${what}: tariff element ${index} applies at ${at} under a ${restriction} restriction.`;
    }
    const expected = exportedOcpiEnergyPrice(
      interval.pricePerKwh,
      schedule.priceBasis,
      vatRatePercent,
    );
    if (expected === undefined || !expected.eq(component.price)) {
      return (
        `${what}: tariff element ${index} prices ${at} at ${component.price}, ` +
        `expected ${expected?.toFixed(4) ?? 'a decimal price'}.`
      );
    }
  }
  return undefined;
}

/** Cumulative interval ends in epoch nanoseconds, or why the curve is invalid. */
function intervalEnds(startNs: bigint, curve: readonly ChargeCurveInterval[]): bigint[] | string {
  if (curve.length === 0) return 'The charge curve is empty.';
  const ends: bigint[] = [];
  let hours = new Exact(0);
  for (const [index, interval] of curve.entries()) {
    const duration = new Exact(interval.duration_hours);
    if (!duration.isFinite() || duration.lte(0)) {
      return `Charge-curve interval ${index} has a non-positive duration ${interval.duration_hours}.`;
    }
    hours = hours.plus(duration);
    const ns = hours.times(NANOSECONDS_PER_HOUR).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN);
    ends.push(startNs + BigInt(ns.toFixed(0)));
  }
  return ends;
}

function refuse(
  reason: LedgerUnsafeSessionReason,
  message: string,
  boundaries?: readonly string[],
): LedgerUnsafeSession {
  return {
    ok: false,
    status: 0,
    code: 'unsafe_session',
    message,
    details: boundaries === undefined ? { reason } : { reason, boundaries },
  };
}
