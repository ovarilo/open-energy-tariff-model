// Prototype (#190): a resolved schedule as the `forecast` of an evcc custom tariff.
// It is not part of the package: whether it becomes an exporter is decided in
// docs/research/evcc.md, which also quotes the evcc code behind each rule below.
import { Decimal } from 'decimal.js';
import {
  lossless,
  partial,
  refused,
  type ConversionResult,
  type UnmappedFeature,
} from '../../src/domain/conversion.ts';
import { isDecimalString } from '../../src/domain/decimal-string.ts';
import { disputedPrices } from '../../src/domain/disputed-price.ts';
import { firstEstimatedPrice } from '../../src/domain/estimated-price.ts';
import type { ConversionFinding } from '../../src/domain/conversion-report.ts';
import { PRICE_SCOPE_PARTS } from '../../src/domain/pivot-common.ts';
import type { ResolvedScheduleDocument } from '../../src/domain/resolved-schedule.ts';
import { isNonEmptyPeriod, uncoveredSpans } from '../../src/domain/schedule-coverage.ts';

/** evcc `api.Rate`: RFC 3339 instants, and a price per kWh as a JSON number. */
export interface EvccRate {
  readonly start: string;
  readonly end: string;
  readonly value: number;
}

export interface EvccForecast {
  /** The evcc tariff the rates are for; they do not say it themselves. */
  readonly usage: 'grid' | 'feedin';
  /** Goes to `tariffs.currency`, for the same reason. */
  readonly currency: string;
  readonly rates: readonly EvccRate[];
}

/** evcc plans in slots of 15 minutes and cuts a rate down to whole slots. */
const SLOT_MS = 15 * 60_000;
/** For a difference of two prices, which must not round whatever their digits. */
const Exact = Decimal.clone({ precision: 1e9 });

/**
 * The price evcc holds for a JSON number: 6 decimals, even without charges or
 * tax. It rounds the float64, half away from zero (`totalPrice`), and so does
 * this: rounding the decimal instead gives another price next to a midpoint.
 */
const heldByEvcc = (value: number): number =>
  (Math.sign(value) * Math.round(Math.abs(value) * 1e6)) / 1e6;

/**
 * The rates of a schedule, up to its first span without a price. evcc adds up
 * only the slots it has when it compares continuous charging windows, so a
 * hole between two rates would count as free energy; a forecast that ends early
 * is a case it handles. What follows the hole is reported, never served.
 *
 * Refused: an estimated price or subscription, a price that only the ranking of
 * its sources selects unless the caller accepts it (ETP-SEM-065), no price at the start of the period, an unreadable price, and a
 * price that changes off a quarter of an hour, which evcc cannot hold.
 */
export function evccForecast(
  schedule: ResolvedScheduleDocument,
  { acceptDisputedPrices }: { readonly acceptDisputedPrices?: boolean } = {},
): ConversionResult<EvccForecast> {
  const { period, intervals, gaps, currency } = schedule;
  if (!isNonEmptyPeriod(period)) {
    return refused([missing('PERIOD_INVALID', '/period', 'The period of the schedule is empty.')]);
  }
  // The planner of evcc ignores `estimate`, so no flag keeps a forecast apart (§6.5.5).
  const estimated = firstEstimatedPrice(schedule);
  if (estimated !== undefined) {
    return refused([
      {
        code: 'ESTIMATED_PRICE',
        category: 'UNSUPPORTED_FEATURE',
        path: estimated.path,
        detail: 'ETP-SEM-062 ESTIMATED_PRICE: evcc would plan on an estimate as on a final price.',
      },
    ]);
  }
  const [hole] = uncoveredSpans(period, intervals);
  const horizon = epoch(hole?.start ?? period.end);
  const unmapped: UnmappedFeature[] = [];
  if (hole !== undefined) {
    const index = gaps.findIndex((gap) => epoch(gap.start) <= horizon && horizon < epoch(gap.end));
    const gap = gaps[index];
    const detail =
      `No price from ${hole.start} (${gap?.reason ?? 'not explained by the schedule'}): ` +
      'the rates stop there, and any later price is left out.';
    const path = gap === undefined ? '/period' : `/gaps/${index}`;
    if (horizon === epoch(period.start)) return refused([missing('SCHEDULE_GAP', path, detail)]);
    unmapped.push({
      code: 'OTHER',
      category: 'MISSING_DATA',
      source: schedule.tariffId,
      path,
      detail,
    });
  }

  const disputed = disputedPrices(schedule).filter((d) => epoch(d.conflict.start) < horizon);
  const unsettled = disputed.filter(({ byRankOnly }) => byRankOnly);
  if (unsettled.length > 0 && acceptDisputedPrices !== true) {
    return refused(
      unsettled.map(({ path, detail }) => ({
        code: 'DISPUTED_PRICE',
        category: 'UNSUPPORTED_FEATURE',
        path,
        detail: `ETP-SEM-065 DISPUTED_PRICE: ${detail}, which only the ranking of the sources selects.`,
      })),
    );
  }
  for (const { path, detail, conflict } of disputed) {
    unmapped.push({
      code: 'DISPUTED_PRICE',
      category: 'UNSUPPORTED_FEATURE',
      source: conflict.indexId,
      path,
      detail: `evcc cannot be told that a price is disputed: ${detail}.`,
    });
  }

  const rates: EvccRate[] = [];
  const imprecise = new Map<string, UnmappedFeature>();
  for (const [index, interval] of intervals.entries()) {
    const start = epoch(interval.start);
    const end = epoch(interval.end);
    if (start >= horizon) continue;
    const path = `/intervals/${index}`;
    const price = interval.pricePerKwh;
    const value = Number(price);
    const held = heldByEvcc(value);
    if (!isDecimalString(price) || !Number.isFinite(held)) {
      return refused([
        missing('PRICE_INVALID', path, `Price "${price}" is not a decimal number evcc can hold.`),
      ]);
    }
    const previous = rates.at(-1);
    if (previous?.value === value) {
      // One rate: a cut at midnight or between versions is not a price change.
      rates[rates.length - 1] = { ...previous, end: utc(end) };
    } else {
      rates.push({ start: utc(start), end: utc(end), value });
    }
    const delta = new Exact(String(held)).minus(price);
    if (!delta.isZero() && !imprecise.has(price)) {
      imprecise.set(price, {
        code: 'PRICE_PRECISION',
        category: 'PRECISION_LOSS',
        source: interval.versionId,
        path: `${path}/pricePerKwh`,
        detail: `evcc holds ${price} as ${new Exact(String(held)).toFixed()} (delta ${delta.toFixed()}).`,
      });
    }
  }
  const offSlot = rates.flatMap(({ start, end }) => [start, end]).find((at) => epoch(at) % SLOT_MS);
  if (offSlot !== undefined) {
    return refused([
      {
        code: 'RATE_OFF_SLOT',
        category: 'UNSUPPORTED_FEATURE',
        detail: `A price starts or ends at ${offSlot}; evcc only holds prices by quarter of an hour.`,
      },
    ]);
  }

  unmapped.push(...imprecise.values(), ...charges(schedule));
  const data: EvccForecast = {
    usage: schedule.dimension === 'FEED_IN_ENERGY' ? 'feedin' : 'grid',
    currency,
    rates,
  };
  return unmapped.length === 0 ? lossless(data) : partial(data, unmapped);
}

/** What the schedule says of the bill and a list of prices per kWh cannot. */
function charges(schedule: ResolvedScheduleDocument): UnmappedFeature[] {
  const { tariffId, currency, priceScope, priceBasis } = schedule;
  const found: UnmappedFeature[] = [];
  const add = (
    code: UnmappedFeature['code'],
    source: string,
    path: string,
    detail: string,
    category: UnmappedFeature['category'] & string = 'UNSUPPORTED_FEATURE',
  ) => found.push({ code, category, source, path, detail });

  if (priceBasis === 'TAX_EXCLUDED') {
    add(
      'TAXES',
      tariffId,
      '/priceBasis',
      'The prices exclude taxes and evcc cannot be told so: it shows and compares them as they are.',
    );
  }
  const absent = PRICE_SCOPE_PARTS.filter((part) => priceScope?.includes(part) === false);
  if (absent.length > 0) {
    add(
      'PRICE_SCOPE',
      tariffId,
      '/priceScope',
      `The prices leave out ${absent.join(', ')}: evcc would take them for the full price.`,
      'MISSING_DATA',
    );
  }
  for (const [i, { elementId, price, period }] of schedule.subscriptions.entries()) {
    const amount = price === null ? 'unknown' : `${price} ${currency}`;
    add(
      'FIXED_SUBSCRIPTION_CHARGE',
      elementId,
      `/subscriptions/${i}`,
      `A subscription (${amount} per ${period}) has no place in evcc rates.`,
    );
  }
  for (const [i, { elementId, dimension }] of (schedule.powerCharges ?? []).entries()) {
    add(
      'POWER_BASED_CHARGE',
      elementId,
      `/powerCharges/${i}`,
      `A ${dimension} price has no place in evcc rates.`,
    );
  }
  for (const [i, { credit }] of (schedule.conditionalCredits ?? []).entries()) {
    add(
      'CONDITIONAL_CREDIT',
      credit.id,
      `/conditionalCredits/${i}`,
      'A conditional credit has no place in evcc rates, and no price includes it.',
    );
  }
  return found;
}

/**
 * The `tariffs` section of evcc.yaml that reads the rates at `uri`. The prices
 * are final: adding `charges`, `chargesZones`, `tax` or `formula` to it would
 * count them twice.
 */
export function evccTariffYaml(
  { usage, currency }: Pick<EvccForecast, 'usage' | 'currency'>,
  uri: string,
): string {
  return [
    'tariffs:',
    `  currency: ${JSON.stringify(currency)}`,
    `  ${usage}:`,
    '    type: custom',
    '    tariff: priceforecast',
    '    # No charges, chargesZones, tax or formula: the prices are final.',
    '    forecast:',
    '      source: http',
    `      uri: ${JSON.stringify(uri)}`,
    '',
  ].join('\n');
}

const epoch = (text: string): number => Temporal.Instant.from(text).epochMilliseconds;

const utc = (ms: number): string => Temporal.Instant.fromEpochMilliseconds(ms).toString();

function missing(code: string, path: string, detail: string): ConversionFinding {
  return { code, category: 'MISSING_DATA', path, detail };
}
