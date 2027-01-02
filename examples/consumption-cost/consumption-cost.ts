// The energy charge of measured consumption, from a resolved schedule. A consumer of OETM, not a
// part of it: docs/adr/0015-reference-consumption-cost-consumer.md.
import { Decimal } from 'decimal.js';
import type {
  PriceBasis,
  PriceScopePart,
  ResolvedScheduleDocument,
  ScheduleInterval,
} from '../../src/index.ts';

/** Energy withdrawn over the half-open span `[start, end)`. */
export interface Measurement {
  /** ISO 8601 with an offset, so that the repeated hour of autumn is not ambiguous. */
  readonly start: string;
  readonly end: string;
  /** Decimal string, in kWh. */
  readonly quantityKwh: string;
}

export const COST_FINDING_CODES = [
  'SCHEDULE_UNSUPPORTED',
  'PRICE_MISSING',
  'PRICE_NOT_CONFIRMED',
  'MEASUREMENT_INVALID',
  'MEASUREMENT_OUTSIDE_PERIOD',
  'MEASUREMENT_OVERLAP',
  'MEASUREMENT_MISSING',
  'PRICE_CHANGES_INSIDE_MEASUREMENT',
] as const;

/** Why there is no total, and the span concerned. */
export interface CostFinding {
  readonly code: (typeof COST_FINDING_CODES)[number];
  readonly start?: string;
  readonly end?: string;
  readonly detail: string;
}

export interface CostLine extends Measurement {
  readonly pricePerKwh: string;
  /** Quantity times price, exact. */
  readonly amount: string;
  /** Plan versions behind the price, complementary plans included. */
  readonly versions: readonly { readonly tariffId: string; readonly versionId: string }[];
  /** Calendar observations that selected the price; absent when none did. */
  readonly calendarValues?: readonly NonNullable<ScheduleInterval['calendarValue']>[];
  /** Content hashes of the price index snapshots read; absent when no price follows an index. */
  readonly priceIndexSnapshotIds?: readonly string[];
}

export interface EnergyCost {
  readonly status: 'CALCULATED';
  /** The total is the energy charge alone, never a bill. */
  readonly covers: 'ENERGY_CHARGE_ONLY';
  readonly tariffId: string;
  readonly currency: string;
  readonly priceBasis: PriceBasis;
  /** Absent when no plan states what its prices cover. */
  readonly priceScope?: readonly PriceScopePart[];
  readonly period: ResolvedScheduleDocument['period'];
  /** One per measurement, ordered by start. */
  readonly lines: readonly CostLine[];
  readonly totalKwh: string;
  /** Exact sum of the amounts, not rounded. */
  readonly total: string;
  /** Charges and credits of the schedule that the total leaves out, as the schedule states them. */
  readonly notIncluded: Pick<
    ResolvedScheduleDocument,
    'subscriptions' | 'powerCharges' | 'conditionalCredits'
  >;
}

export interface RefusedCost {
  readonly status: 'REFUSED';
  readonly findings: readonly CostFinding[];
}

/** `decimal.js` rounds past its precision: this one is beyond any accepted input. */
const Exact = Decimal.clone({ precision: 10_000 });
/** Bounded, so that an exact result stays readable and cheap. */
const QUANTITY = /^\d{1,15}(?:\.\d{1,15})?$/;
const INSTANT = /(?:Z|[+-]\d{2}:\d{2})$/;

interface Span {
  readonly start: string;
  readonly end: string;
  readonly from: bigint;
  readonly to: bigint;
}

const nanoseconds = (text: string): bigint => Temporal.Instant.from(text).epochNanoseconds;

function spanOf({ start, end }: { readonly start: string; readonly end: string }): Span {
  return { start, end, from: nanoseconds(start), to: nanoseconds(end) };
}

const byStart = (a: Span, b: Span): number => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0);

/** The parts of `period` that no span covers; `spans` are ordered by start. */
function uncovered(
  period: Span,
  spans: readonly Span[],
): { readonly start: string; readonly end: string }[] {
  const holes: { start: string; end: string }[] = [];
  let cursor = { at: period.from, text: period.start };
  for (const span of spans) {
    if (span.from > cursor.at) holes.push({ start: cursor.text, end: span.start });
    if (span.to > cursor.at) cursor = { at: span.to, text: span.end };
  }
  if (cursor.at < period.to) holes.push({ start: cursor.text, end: period.end });
  return holes;
}

const isFinding = (value: object): value is CostFinding => 'code' in value;

/** A measurement with its bounds, or what makes it unreadable. */
function readMeasurement(measurement: Measurement): (Measurement & Span) | CostFinding {
  const { start, end, quantityKwh } = measurement;
  const invalid = (detail: string): CostFinding => ({
    code: 'MEASUREMENT_INVALID',
    start: String(start),
    end: String(end),
    detail,
  });
  if (typeof quantityKwh !== 'string' || !QUANTITY.test(quantityKwh)) {
    return invalid(
      `The quantity ${JSON.stringify(quantityKwh)} is not a decimal string of zero or more, ` +
        'with at most 15 digits on each side of the point.',
    );
  }
  if (![start, end].every((bound) => typeof bound === 'string' && INSTANT.test(bound))) {
    return invalid('Both bounds must be date-times with an offset.');
  }
  let span: Span;
  try {
    span = spanOf(measurement);
  } catch {
    return invalid('A bound is not a valid date-time.');
  }
  if (span.from >= span.to) return invalid('The measurement does not end after its start.');
  return { ...span, quantityKwh };
}

/** What the schedule cannot price with certainty. */
function scheduleFindings(
  schedule: ResolvedScheduleDocument,
  period: Span,
  intervals: readonly Span[],
): CostFinding[] {
  const gaps = schedule.gaps.map(spanOf);
  return [
    ...schedule.gaps.map(({ reason, start, end, detail }) => ({
      code: 'PRICE_MISSING' as const,
      start,
      end,
      detail: `${reason}: ${detail}`,
    })),
    ...uncovered(period, [...intervals, ...gaps].toSorted(byStart)).map((hole) => ({
      code: 'PRICE_MISSING' as const,
      ...hole,
      detail: 'The schedule has neither a price nor a gap here.',
    })),
    ...schedule.intervals.flatMap(({ start, end, priceStatus }) =>
      priceStatus === undefined
        ? []
        : [
            {
              code: 'PRICE_NOT_CONFIRMED' as const,
              start,
              end,
              detail: `The price is ${priceStatus}: it serves planning only.`,
            },
          ],
    ),
  ];
}

function measurementFindings(period: Span, measurements: readonly Span[]): CostFinding[] {
  const findings: CostFinding[] = [];
  let previous: Span | undefined;
  for (const measurement of measurements) {
    const { start, end, from, to } = measurement;
    if (from < period.from || to > period.to) {
      findings.push({
        code: 'MEASUREMENT_OUTSIDE_PERIOD',
        start,
        end,
        detail: `The period runs from ${period.start} to ${period.end}.`,
      });
    }
    if (previous !== undefined && from < previous.to) {
      findings.push({
        code: 'MEASUREMENT_OVERLAP',
        start,
        end: to < previous.to ? end : previous.end,
        detail: `Two measurements cover this span, the first one from ${previous.start}.`,
      });
    }
    if (previous === undefined || to > previous.to) previous = measurement;
  }
  return [
    ...findings,
    ...uncovered(period, measurements).map((hole) => ({
      code: 'MEASUREMENT_MISSING' as const,
      ...hole,
      detail: 'No measurement covers this span.',
    })),
  ];
}

/** Distinct values, in their first order. */
function distinct<T>(values: readonly T[]): T[] {
  return [...new Map(values.map((value) => [JSON.stringify(value), value])).values()];
}

/**
 * The line of one measurement, whose intervals cover it, or a finding when
 * they do not share one price: nobody knows how the energy splits between them.
 */
function costLine(
  { start, end, quantityKwh }: Measurement,
  intervals: readonly ScheduleInterval[],
  tariffId: string,
): CostLine | CostFinding {
  const prices = distinct(intervals.map((i) => new Exact(i.pricePerKwh).toFixed()));
  if (prices.length !== 1) {
    return {
      code: 'PRICE_CHANGES_INSIDE_MEASUREMENT',
      start,
      end,
      detail: `The price per kWh takes the values ${prices.join(', ')}; the measurement does not say how much energy each applies to.`,
    };
  }
  const contributions = intervals.flatMap((interval) =>
    interval.contributions.map((c) => ({
      tariffId: c.tariffId ?? tariffId,
      versionId: c.versionId ?? interval.versionId,
      snapshotIds: (c.indexValues ?? []).map(({ snapshotId }) => snapshotId),
    })),
  );
  const calendarValues = distinct(intervals.flatMap((i) => i.calendarValue ?? []));
  const priceIndexSnapshotIds = distinct(contributions.flatMap((c) => c.snapshotIds));
  return {
    start,
    end,
    quantityKwh,
    pricePerKwh: prices[0]!,
    amount: new Exact(quantityKwh).times(prices[0]!).toFixed(),
    versions: distinct(
      contributions.map((c) => ({ tariffId: c.tariffId, versionId: c.versionId })),
    ),
    ...(calendarValues.length === 0 ? {} : { calendarValues }),
    ...(priceIndexSnapshotIds.length === 0 ? {} : { priceIndexSnapshotIds }),
  };
}

const sum = (values: readonly string[]): string =>
  values.reduce((total, value) => total.plus(value), new Exact(0)).toFixed();

/**
 * The energy charge of `measurements` at the prices of `schedule`, over the
 * whole period of the schedule. One unknown part, price or quantity, gives
 * findings and no total.
 *
 * `schedule` is a valid resolved schedule, as `resolvePlan` gives it.
 */
export function energyCost(
  schedule: ResolvedScheduleDocument,
  measurements: readonly Measurement[],
): EnergyCost | RefusedCost {
  if (schedule.dimension !== undefined) {
    const detail = `The schedule prices ${schedule.dimension}, not energy consumed.`;
    return { status: 'REFUSED', findings: [{ code: 'SCHEDULE_UNSUPPORTED', detail }] };
  }
  const period = spanOf(schedule.period);
  const intervals = schedule.intervals
    .map((interval) => ({ ...spanOf(interval), interval }))
    .toSorted(byStart);
  const read = measurements.map(readMeasurement);
  const unreadable = read.filter(isFinding);
  const readable = read.flatMap((m) => (isFinding(m) ? [] : [m])).toSorted(byStart);
  const findings = [
    ...scheduleFindings(schedule, period, intervals),
    // An unreadable measurement would also show as a missing one.
    ...(unreadable.length > 0 ? unreadable : measurementFindings(period, readable)),
  ];
  if (findings.length > 0) return { status: 'REFUSED', findings };

  let first = 0;
  const lines = readable.map((measurement) => {
    while (intervals[first]!.to <= measurement.from) first += 1;
    const within: ScheduleInterval[] = [];
    for (let i = first; i < intervals.length && intervals[i]!.from < measurement.to; i += 1) {
      within.push(intervals[i]!.interval);
    }
    return costLine(measurement, within, schedule.tariffId);
  });
  const priced = lines.flatMap((line) => (isFinding(line) ? [] : [line]));
  if (priced.length < lines.length) {
    return { status: 'REFUSED', findings: lines.filter(isFinding) };
  }
  const { tariffId, currency, priceBasis, priceScope } = schedule;
  const { subscriptions, powerCharges, conditionalCredits } = schedule;
  return {
    status: 'CALCULATED',
    covers: 'ENERGY_CHARGE_ONLY',
    tariffId,
    currency,
    priceBasis,
    ...(priceScope === undefined ? {} : { priceScope }),
    period: schedule.period,
    lines: priced,
    totalKwh: sum(priced.map((line) => line.quantityKwh)),
    total: sum(priced.map((line) => line.amount)),
    notIncluded: {
      subscriptions,
      ...(powerCharges === undefined ? {} : { powerCharges }),
      ...(conditionalCredits === undefined ? {} : { conditionalCredits }),
    },
  };
}
