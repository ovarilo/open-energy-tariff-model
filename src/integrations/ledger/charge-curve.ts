import { Decimal } from 'decimal.js';
import type { ResolvedSchedule } from '../../domain/schedule.ts';
import type { DecimalString } from '../../domain/pivot-common.ts';

/** One interval of an EV Charge Ledger `charge_curve`: energy delivered within it, not cumulative. */
export interface ChargeCurveInterval {
  readonly duration_hours: number;
  readonly energy_kwh: number;
  /**
   * Charging power during the interval (OCPI 2.2.1 only). Without it the Ledger
   * treats `min_power`/`max_power` restrictions as matched.
   */
  readonly power_kw?: number;
}

export interface ConstantPowerSession {
  /** ISO zoned date-time, e.g. `2026-03-28T21:00:00+01:00[Europe/Paris]`. */
  readonly start: string;
  /** ISO zoned date-time, after `start`. */
  readonly end: string;
  readonly powerKw: DecimalString;
}

export interface SplitSession {
  /** Session start as a UTC instant (`…Z`). */
  readonly startDateTimeUtc: string;
  readonly chargeCurve: readonly ChargeCurveInterval[];
}

export type ChargeCurveErrorCode = 'EMPTY_SESSION' | 'OUTSIDE_SCHEDULE' | 'INVALID_POWER';

export class ChargeCurveError extends Error {
  override readonly name = 'ChargeCurveError';

  constructor(
    readonly code: ChargeCurveErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const NANOSECONDS_PER_HOUR = new Decimal('3600000000000');

/**
 * Splits a session charged at constant power into a Ledger `charge_curve`,
 * cut at every schedule boundary strictly inside the session (band changes,
 * local midnight, version changes), because the Ledger matches restrictions
 * only at the start of each period.
 *
 * This simulates metering input for tests and examples; it is not rating.
 * Durations are real elapsed time, so DST nights are 5 h or 7 h long.
 */
export function splitConstantPowerSession(
  schedule: ResolvedSchedule,
  session: ConstantPowerSession,
): SplitSession {
  const start = Temporal.ZonedDateTime.from(session.start).toInstant();
  const end = Temporal.ZonedDateTime.from(session.end).toInstant();
  if (Temporal.Instant.compare(start, end) >= 0) {
    throw new ChargeCurveError(
      'EMPTY_SESSION',
      `Session end ${session.end} is not after its start ${session.start}.`,
    );
  }
  const periodStart = Temporal.ZonedDateTime.from(schedule.period.start).toInstant();
  const periodEnd = Temporal.ZonedDateTime.from(schedule.period.end).toInstant();
  if (
    Temporal.Instant.compare(start, periodStart) < 0 ||
    Temporal.Instant.compare(end, periodEnd) > 0
  ) {
    throw new ChargeCurveError(
      'OUTSIDE_SCHEDULE',
      `Session [${session.start}, ${session.end}) is not within the schedule period ` +
        `[${schedule.period.start}, ${schedule.period.end}).`,
    );
  }
  const power = parsePower(session.powerKw);

  const cuts = new Set<bigint>();
  for (const interval of schedule.intervals) {
    for (const boundary of [interval.start, interval.end]) {
      const ns = Temporal.ZonedDateTime.from(boundary).epochNanoseconds;
      if (ns > start.epochNanoseconds && ns < end.epochNanoseconds) cuts.add(ns);
    }
  }
  const points = [start.epochNanoseconds, ...[...cuts].sort(compareBigint), end.epochNanoseconds];

  const chargeCurve = points.slice(1).map((to, i) => {
    const hours = new Decimal((to - points[i]!).toString()).div(NANOSECONDS_PER_HOUR);
    return {
      duration_hours: hours.toNumber(),
      energy_kwh: power.times(hours).toNumber(),
      power_kw: power.toNumber(),
    };
  });
  return { startDateTimeUtc: start.toString(), chargeCurve };
}

function parsePower(value: DecimalString): Decimal {
  let power: Decimal;
  try {
    power = new Decimal(value);
  } catch {
    throw new ChargeCurveError('INVALID_POWER', `Power ${value} is not a decimal number.`);
  }
  if (!power.isFinite() || power.isNegative()) {
    throw new ChargeCurveError('INVALID_POWER', `Power ${value} must be a non-negative number.`);
  }
  return power;
}

const compareBigint = (a: bigint, b: bigint): number => (a < b ? -1 : a > b ? 1 : 0);
