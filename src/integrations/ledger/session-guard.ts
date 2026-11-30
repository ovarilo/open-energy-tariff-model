import { Decimal } from 'decimal.js';
import type { ResolvedSchedule } from '../../domain/schedule.ts';
import type { ChargeCurveInterval } from './charge-curve.ts';
import type { LedgerEstimateRequest, LedgerFailure } from './client.ts';

/** An estimate request together with the schedule its tariff was projected from. */
export interface LedgerProjectedEstimateRequest extends LedgerEstimateRequest {
  readonly schedule: ResolvedSchedule;
}

export type LedgerUnsafeSessionReason =
  | 'currency_mismatch'
  | 'time_zone_mismatch'
  | 'invalid_start'
  | 'invalid_curve'
  | 'outside_schedule'
  | 'crosses_boundary';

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
 * - its curve is empty or holds a non-positive or non-finite duration;
 * - it does not lie entirely within the schedule period;
 * - one of its intervals crosses a schedule boundary strictly inside it.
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
