import { decimalStringsEqual, isDecimalString, weightedMean } from '../domain/decimal-string.ts';
import { refused, withClassifiedWarnings, type ConversionResult } from '../domain/conversion.ts';
import type { ConversionFinding } from '../domain/conversion-report.ts';
import { jcsCanonicalJson } from '../domain/identity.ts';
import type { DecimalString } from '../domain/pivot-common.ts';
import {
  assessPriceCoverage,
  instantRange,
  instantText,
  priceSeriesFaults,
  type PriceGap,
  type PriceGapReason,
  type PriceSpan,
} from '../domain/price-coverage.ts';
import type { PriceIndex, PriceObservationStatus } from '../domain/price-index.ts';
import type { ScheduleSpan } from '../domain/schedule-coverage.ts';

/** Observations of one index: a `PriceIndexSnapshot`, or the prices `selectPriceObservations` gives. */
export interface PriceSeries {
  readonly index: PriceIndex;
  readonly observations: readonly PriceSpan[];
}

/** Where a price comes from: `/series/{series}/observations/{observation}` of the request. */
export interface PriceObservationRef {
  readonly series: number;
  readonly observation: number;
}

export interface PriceResamplingRequest {
  /**
   * Series of one index, such as one snapshot per delivery day. They are read
   * together and MUST NOT overlap: choosing between two sources or two
   * revisions of one instant comes before (ETP-SEM-071).
   */
  readonly series: readonly PriceSeries[];
  /** Spans to price, in order and disjoint; see `slotsOf` and `localDatesPeriod`. */
  readonly slots: readonly ScheduleSpan[];
  /**
   * Digits to round to a mean that no finite decimal writes; without them such
   * a mean is refused. An exact mean is never rounded.
   */
  readonly fractionDigits?: number;
}

/** The price of one slot. Bounds are instants in UTC. */
export interface ResampledPrice extends ScheduleSpan {
  readonly value: DecimalString;
  /** The weakest status among the observations read: one forecast makes the mean a forecast. */
  readonly status: Exclude<PriceObservationStatus, 'UNKNOWN'>;
  /**
   * `OBSERVED`: the slot lies in one observation, whose value is copied as
   * written. `TIME_WEIGHTED_MEAN`: it spans several, each weighted by its
   * elapsed time. Such a mean is not the price of the energy used in the slot.
   */
  readonly method: 'OBSERVED' | 'TIME_WEIGHTED_MEAN';
  /** Present when the mean was rounded as the request says. */
  readonly rounded?: true;
  /** Observations the price was read from, in time order. */
  readonly observations: readonly PriceObservationRef[];
}

/** A slot left without a price, with the spans that are missing in it. */
export interface ResamplingGap extends ScheduleSpan {
  /** `ABSENT` when some instant of the slot is not observed at all, else `UNKNOWN`. */
  readonly reason: PriceGapReason;
  readonly missing: readonly PriceGap[];
}

export interface ResampledPrices {
  readonly prices: readonly ResampledPrice[];
  readonly gaps: readonly ResamplingGap[];
}

const WEAKNESS = { CONFIRMED: 0, PROVISIONAL: 1, FORECAST: 2 } as const;

/**
 * Prices each slot from the observations that cover it (specification §6.7).
 *
 * A slot inside one observation takes its value. A slot over several takes
 * their time-weighted mean, and only when they cover all of it: a slot with a
 * missing or unknown part is a gap, never the mean of the rest
 * (ETP-SEM-072). Nothing is interpolated.
 *
 * The result is `LOSSLESS` when no slot averages different prices, `PARTIAL`
 * when one does, and `UNSUPPORTED` with its `data` when there are gaps, as for
 * `resolvePlan`. Faulty or overlapping series (ETP-SEM-070, ETP-SEM-071),
 * series whose index definitions differ (ETP-SEM-073), and a mean that needs a
 * rounding the request does not state (ETP-SEM-074) are refused, without `data`.
 *
 * @throws RangeError when `fractionDigits` is not an integer from 0 to 18.
 */
export function resamplePrices(request: PriceResamplingRequest): ConversionResult<ResampledPrices> {
  const { series, slots, fractionDigits } = request;
  const refusals = [...seriesRefusals(series), ...slotRefusals(slots)];
  if (refusals.length > 0) return refused(refusals);

  const observed = series
    .flatMap(({ observations }, s) =>
      observations.map((span, o) => ({
        ...instantRange(span),
        span,
        ref: { series: s, observation: o },
      })),
    )
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : 0));
  const overlap = observed.find((entry, i) => i > 0 && entry.from < observed[i - 1]!.to);
  if (overlap !== undefined) {
    return refused([
      {
        code: 'ETP-SEM-071',
        category: 'UNSUPPORTED_FEATURE',
        path: pointer(overlap.ref),
        detail:
          `[${overlap.span.start}, ${overlap.span.end}) overlaps an observation of another ` +
          'series; choose one of them first.',
      },
    ]);
  }

  const prices: ResampledPrice[] = [];
  const gaps: ResamplingGap[] = [];
  const findings: ConversionFinding[] = [];
  let first = 0;
  for (const [i, slot] of slots.entries()) {
    const { from, to } = instantRange(slot);
    const path = `/slots/${i}`;
    const bounds = { start: instantText(from), end: instantText(to) };
    while (first < observed.length && observed[first]!.to <= from) first++;
    const read: typeof observed = [];
    for (let j = first; j < observed.length && observed[j]!.from < to; j++) read.push(observed[j]!);

    const missing = assessPriceCoverage(
      slot,
      read.map(({ span }) => span),
    ).gaps;
    if (missing.length > 0) {
      const reason = missing.some((gap) => gap.reason === 'ABSENT') ? 'ABSENT' : 'UNKNOWN';
      gaps.push({ ...bounds, reason, missing });
      findings.push({
        code: 'PRICE_GAP',
        category: 'MISSING_DATA',
        path,
        detail:
          `No price for [${bounds.start}, ${bounds.end}): ` +
          missing.map((gap) => `[${gap.start}, ${gap.end}) is ${gap.reason}`).join(', ') +
          '.',
      });
      continue;
    }

    const status = read
      .map(({ span }) => span.status as ResampledPrice['status'])
      .reduce((weakest, next) => (WEAKNESS[next] > WEAKNESS[weakest] ? next : weakest));
    const common = { ...bounds, status, observations: read.map(({ ref }) => ref) };
    const only = read.length === 1 ? read[0]!.span.value : null;
    if (only !== null) {
      prices.push({ ...common, value: only, method: 'OBSERVED' });
      continue;
    }
    const mean = weightedMean(
      read.map((entry) => ({
        value: entry.span.value!,
        weight: (entry.to < to ? entry.to : to) - (entry.from > from ? entry.from : from),
      })),
      fractionDigits,
    );
    if (mean === undefined) {
      return refused([
        {
          code: 'ETP-SEM-074',
          category: 'PRECISION_LOSS',
          path,
          detail:
            `The mean over [${bounds.start}, ${bounds.end}) has no finite decimal form and the ` +
            'request states no number of fractional digits.',
        },
      ]);
    }
    prices.push({
      ...common,
      value: mean.value,
      method: 'TIME_WEIGHTED_MEAN',
      ...(mean.rounded ? { rounded: true } : {}),
    });
    // The mean of equal prices says all that they say, whatever their number.
    if (read.some(({ span }) => !decimalStringsEqual(span.value!, read[0]!.span.value!))) {
      findings.push({
        code: 'PRICES_AVERAGED',
        category: 'PRECISION_LOSS',
        path,
        detail:
          `[${bounds.start}, ${bounds.end}) is the time-weighted mean of ${read.length} ` +
          `observations${mean.rounded ? ', rounded' : ''}: their own prices are lost, and the mean ` +
          'is not the price of the energy used.',
      });
    }
  }
  const status = gaps.length > 0 ? 'UNSUPPORTED' : findings.length > 0 ? 'PARTIAL' : 'LOSSLESS';
  return withClassifiedWarnings(
    (warnings) => ({ status, data: { prices, gaps }, warnings, unmappedFeatures: [] }),
    findings,
  );
}

const pointer = ({ series, observation }: PriceObservationRef): string =>
  `/series/${series}/observations/${observation}`;

function seriesRefusals(series: readonly PriceSeries[]): ConversionFinding[] {
  const reference = series[0]?.index;
  return series.flatMap(({ index, observations }, s): ConversionFinding[] => {
    const different = [...new Set([...Object.keys(index), ...Object.keys(reference!)])].filter(
      (member) =>
        jcsCanonicalJson(valueOf(index, member)) !== jcsCanonicalJson(valueOf(reference!, member)),
    );
    return [
      ...different.map((member) => ({
        code: 'ETP-SEM-073',
        category: 'UNSUPPORTED_FEATURE' as const,
        path: `/series/${s}/index/${member}`,
        detail: `${member} of ${index.id} is not that of the first series, ${reference!.id}.`,
      })),
      ...priceSeriesFaults(observations).map(({ rule, index: o, detail }) => ({
        code: rule,
        category: 'UNSUPPORTED_FEATURE' as const,
        path: pointer({ series: s, observation: o }),
        detail: `${detail}.`,
      })),
      ...observations.flatMap(({ status, value }, o) =>
        (value === null) === (status === 'UNKNOWN') && (value === null || isDecimalString(value))
          ? []
          : [
              {
                code: 'PRICE_INVALID',
                category: 'UNSUPPORTED_FEATURE' as const,
                path: `${pointer({ series: s, observation: o })}/value`,
                detail: `Value ${JSON.stringify(value)} is not a price of status ${status}.`,
              },
            ],
      ),
    ];
  });
}

/** A member of a definition; `null`, which none can hold, when it is absent. */
const valueOf = (index: PriceIndex, member: string): unknown =>
  index[member as keyof PriceIndex] ?? null;

function slotRefusals(slots: readonly ScheduleSpan[]): ConversionFinding[] {
  const faults = priceSeriesFaults(slots).map(({ index, detail }) => ({
    path: `/slots/${index}`,
    detail: `Slot ${detail}.`,
  }));
  if (slots.length === 0) faults.push({ path: '/slots', detail: 'No slot is requested.' });
  return faults.map((fault) => ({
    code: 'SLOT_INVALID',
    category: 'UNSUPPORTED_FEATURE',
    ...fault,
  }));
}
