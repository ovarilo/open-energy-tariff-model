import { Decimal } from 'decimal.js';
import {
  lossless,
  partial,
  refused,
  unsupported,
  withClassifiedWarnings,
  type ConversionResult,
  type UnmappedFeature,
} from '../../domain/conversion.ts';
import type { ConversionFinding } from '../../domain/conversion-report.ts';
import { disputedPrices } from '../../domain/disputed-price.ts';
import { firstEstimatedPrice } from '../../domain/estimated-price.ts';
import type { ResolvedInterval, ResolvedSchedule } from '../../domain/schedule.ts';
import { PRICE_SCOPE_PARTS } from '../../domain/pivot-common.ts';
import type { DecimalString, LocalDate } from '../../domain/pivot-common.ts';
import type { ScheduleSubscription } from '../../domain/resolved-schedule.ts';
import { DAYS_OF_WEEK, type DayOfWeek } from '../../domain/tariff-plan.ts';
import type {
  Tariff221,
  TariffDimensionType,
  TariffElement,
  TariffRestrictions,
} from '../../ocpi/v221/types.ts';
import { validateOcpiTariff221 } from '../../validation/ocpi/validate-tariff.ts';
import { exportOfferDescription, type OfferDescription } from './offer-description.ts';

/**
 * Projects a resolved schedule onto one OCPI 2.2.1 tariff bounded by the
 * schedule period. Each element carries one ENERGY component, and hourly
 * ones when the caller spreads the subscriptions over hours, restricted by
 * `start_date`/`end_date`, by `day_of_week` when its dates repeat every week
 * and, unless it spans the whole day, by `start_time`/`end_time`. The output is validated (exact ENERGY coverage)
 * before it is returned. Identifiers and `last_updated` come from the options:
 * the same inputs give byte-identical JSON.
 */

export type { OfferDescription };

export interface OcpiTariffExportOptions {
  readonly countryCode: string;
  readonly partyId: string;
  readonly tariffId: string;
  /** OCPI DateTime written as is; never taken from the clock. */
  readonly lastUpdated: string;
  /**
   * VAT percentage, for example `"20"`. Used to extract VAT from tax-included
   * prices. Needed when a price of the schedule states no rate of its own; a
   * rate that contradicts a stated one is refused, not preferred to it.
   */
  readonly vatRatePercent?: DecimalString;
  /**
   * Adds an estimate of the subscriptions to every element, as a price per
   * hour. It is a choice of the caller, not a price of the supplier: leave it
   * out to export energy prices only.
   */
  readonly subscriptionSpread?: SubscriptionSpread;
  /**
   * The plan the schedule was resolved from, which the schedule only
   * identifies. With it, the energy mix of the offer fills `energy_mix`, and
   * what describes the offer or its supplier and has no OCPI field is reported
   * as a `DISPLAY_FIELD`. Without it, the exporter cannot know them, and
   * reports nothing about them.
   */
  readonly plan?: OfferDescription;
  /**
   * Whether `plan` is an electricity supply offer, such as that of a
   * household, rather than a charging tariff. OCPI names the supplier and the
   * product of the electricity, not those of the tariff: only then do the
   * names of the provider and of the plan stand for them, when the mix names
   * none. `false` by default.
   */
  readonly planIsElectricityOffer?: boolean;
  /**
   * Year of supply of the mix to export, such as `"2024"` for a past period;
   * no mix is exported when the plan has none for it. By default the latest
   * known mix is, whatever the dates of the schedule. Either way OCPI has no
   * field for the year, and the mix is not measured over the exported period.
   */
  readonly energyMixYear?: string;
  /**
   * Accepts a price that sources of its index contradict and that only their
   * ranking selected (`PREFER_RANK`, §6.5.6). Refused unless `true`: whoever
   * resolved the schedule chose that policy, perhaps to plan and not to bill. Either way the
   * export is `PARTIAL`, for OCPI cannot say that a price is disputed.
   */
  readonly acceptDisputedPrices?: boolean;
}

/** The time that bills the subscriptions, and the OCPI dimensions that measure it. */
const SPREAD_DIMENSIONS = {
  /** The session draws energy. */
  CHARGING_TIME: ['TIME'],
  /** The vehicle is plugged in, drawing energy or not. */
  CONNECTED_TIME: ['TIME', 'PARKING_TIME'],
} as const satisfies Record<string, readonly TariffDimensionType[]>;

/**
 * An annualized allocation estimate of the subscriptions: their amount over a
 * year of 365 days and 12 months, divided by the hours expected in a year. It
 * models neither the length of a month, a leap day, the proration, nor the
 * dates at which a period starts or a price changes, so what sessions bill in
 * a month is not what the supplier bills for it. For an exact reimbursement,
 * allocate the charge billed for the period over the actual usage instead.
 */
export interface SubscriptionSpread {
  readonly basis: keyof typeof SPREAD_DIMENSIONS;
  /**
   * Hours of that time expected in an average month, a twelfth of a year,
   * above 0 and at most 744.
   */
  readonly hoursPerMonth: DecimalString;
}

/** Private decimal context: the configuration of the shared `Decimal` stays untouched. */
const Exact = Decimal.clone({ precision: 20, rounding: Decimal.ROUND_HALF_EVEN });

/**
 * Context for products that must not round: a product only carries the digits
 * of its operands. Never divide in it, a quotient would be computed to 1e9 digits.
 */
const Unrounded = Decimal.clone({ precision: 1e9, rounding: Decimal.ROUND_HALF_EVEN });

const OCPI_DECIMALS = 4;

export function exportOcpiTariff221(
  schedule: ResolvedSchedule,
  options: OcpiTariffExportOptions,
): ConversionResult<Tariff221> {
  if (schedule.dimension !== undefined) {
    return refused([
      {
        code: 'SCHEDULE_DIMENSION_MISMATCH',
        category: 'UNSUPPORTED_FEATURE',
        path: '/dimension',
        detail:
          `ETP-SEM-045 SCHEDULE_DIMENSION_MISMATCH: the schedule of ${schedule.tariffId} prices ` +
          `${schedule.dimension}, energy injected into the grid; OCPI 2.2.1 prices consumed energy only`,
      },
    ]);
  }
  const estimated = firstEstimatedPrice(schedule);
  if (estimated !== undefined) {
    return refused([
      {
        code: 'ESTIMATED_PRICE',
        category: 'UNSUPPORTED_FEATURE',
        path: estimated.path,
        detail:
          `ETP-SEM-062 ESTIMATED_PRICE: the price from ${estimated.start} is ${estimated.status}, not confirmed; ` +
          `an OCPI 2.2.1 tariff is billed as it is. Resolve the plan with the CONFIRMED_ONLY view`,
      },
    ]);
  }
  const disputed = disputedPrices(schedule);
  const unsettled = disputed.filter(({ byRankOnly }) => byRankOnly);
  if (unsettled.length > 0 && options.acceptDisputedPrices !== true) {
    return refused(
      unsettled.map(({ path, detail }) => ({
        code: 'DISPUTED_PRICE',
        category: 'UNSUPPORTED_FEATURE',
        path,
        detail:
          `ETP-SEM-065 DISPUTED_PRICE: ${detail}, which only the ranking of the sources selects. ` +
          'Resolve the plan with the EXCLUDE policy, or accept it with acceptDisputedPrices',
      })),
    );
  }
  if (schedule.intervals.length === 0) {
    return refused([
      missing('EMPTY_SCHEDULE', `Schedule of ${schedule.tariffId} has no interval to export`),
    ]);
  }
  if (options.plan !== undefined && options.plan.id !== schedule.tariffId) {
    return refused([
      missing(
        'PLAN_MISMATCH',
        `The schedule is that of tariff ${schedule.tariffId}, not of plan ${options.plan.id}`,
      ),
    ]);
  }
  const vatRatePercent = exportedVatRate(schedule, options);
  if (typeof vatRatePercent !== 'string') return refused([vatRatePercent]);
  const rate = parseDecimal(vatRatePercent);
  if (rate === undefined) {
    return refused([
      missing('VAT_RATE_INVALID', `vatRatePercent "${vatRatePercent}" is not a decimal number`),
    ]);
  }
  const vat = Number(vatRatePercent);
  if (rate.decimalPlaces() > OCPI_DECIMALS || !rate.eq(vat)) {
    return refused([
      {
        code: 'VAT_RATE_PRECISION',
        category: 'PRECISION_LOSS',
        detail:
          `OCPI states a VAT rate as a number with at most ${OCPI_DECIMALS} decimals; ` +
          `${vatRatePercent} would be changed, and a stated rate is never rounded`,
      },
    ]);
  }
  let startDateTime: string;
  let endDateTime: string;
  try {
    startDateTime = toUtc(schedule.period.start);
    endDateTime = toUtc(schedule.period.end);
  } catch (error) {
    return refused([
      missing('PERIOD_INVALID', `Cannot convert the schedule period to UTC: ${String(error)}`),
    ]);
  }

  const divisor = schedule.priceBasis === 'TAX_INCLUDED' ? vatDivisor(rate) : undefined;
  const prices = exportedPrices(schedule.intervals, divisor);
  if (prices.invalid.length > 0) {
    return refused(
      prices.invalid.map((price) =>
        missing('PRICE_INVALID', `Price "${price}" is not a decimal number`),
      ),
    );
  }

  const spread = options.subscriptionSpread;
  const hours = spread === undefined ? undefined : hoursPerMonth(spread);
  if (hours === null) {
    return refused([
      missing(
        'SUBSCRIPTION_SPREAD_INVALID',
        `subscriptionSpread ${JSON.stringify(spread)} needs a basis among ` +
          `${Object.keys(SPREAD_DIMENSIONS).join(', ')} and hoursPerMonth, a decimal string above ` +
          `0 and at most ${MAX_HOURS_PER_MONTH}`,
      ),
    ]);
  }
  if (hours !== undefined && divisor?.isZero()) {
    return refused([missing('VAT_RATE_INVALID', 'A VAT rate of -100 % has no price before VAT')]);
  }
  const intervals =
    hours === undefined
      ? schedule.intervals
      : cutAtSubscriptionValues(schedule.intervals, schedule.subscriptions);
  const hourly = hourlySubscriptions({ ...schedule, intervals }, hours, divisor);
  const hourlyOf = (interval: ResolvedInterval) =>
    hourly.byCharges.get(chargesKey(chargesOn(schedule.subscriptions, interval)));
  if (hourly.invalid.length > 0) {
    return refused(
      hourly.invalid.map((price) =>
        missing('PRICE_INVALID', `Subscription price "${price}" is not a decimal number`),
      ),
    );
  }

  const followedIndexes = indexDependencies(schedule);
  const repeated = repeatedLocalTime(intervals, hourlyOf);
  if (repeated !== undefined) {
    return refused([
      {
        code: 'REPEATED_LOCAL_TIME',
        category: 'UNSUPPORTED_FEATURE',
        path: `/intervals/${repeated.index}`,
        detail:
          `On ${repeated.interval.date} the clock goes back, and ${repeated.interval.startTime} ` +
          'comes twice with two prices: OCPI restricts a price by local time and cannot tell ' +
          'them apart. Export the periods before and after that date.',
      },
    ]);
  }

  const description =
    options.plan === undefined ? undefined : exportOfferDescription(options.plan, options);
  const tariff: Tariff221 = {
    country_code: options.countryCode,
    party_id: options.partyId,
    id: options.tariffId,
    currency: schedule.currency,
    tariff_alt_text: [
      {
        language: 'en',
        text:
          `Projection of tariff ${schedule.tariffId} (versions ${schedule.versionIds.join(', ')}) ` +
          (schedule.complementaryPlanIds === undefined
            ? ''
            : `with ${schedule.complementaryPlanIds.join(', ')} `) +
          `from ${schedule.period.start} to ${schedule.period.end}: ` +
          (hours === undefined || hourly.byCharges.size === 0
            ? 'energy prices only, subscription excluded.'
            : `energy prices, and an estimate of the subscription spread over ${hours.toFixed()} ` +
              `hours of ${spreadTime(spread)} per month.`),
      },
    ],
    elements: elementsOf(
      intervals,
      prices.byPrice,
      hourlyOf,
      (interval) =>
        isObserved(interval) ||
        (hours !== undefined && chargesOn(schedule.subscriptions, interval).some(isIndexed)),
      spread === undefined ? [] : SPREAD_DIMENSIONS[spread.basis],
      vat,
    ),
    start_date_time: startDateTime,
    end_date_time: endDateTime,
    ...(description?.energyMix === undefined ? {} : { energy_mix: description.energyMix }),
    last_updated: options.lastUpdated,
  };

  const unmapped: UnmappedFeature[] = [...prices.roundings];
  // A plan whose scope leaves the other taxes out has only its VAT to extract.
  if (divisor !== undefined && schedule.priceScope?.includes('LEVIES') !== false) {
    unmapped.push({
      code: 'TAXES',
      // OCPI states a price excluding VAT and nothing else: it cannot say that
      // the price still embeds the excise and the CTA.
      category: 'UNSUPPORTED_FEATURE',
      source: 'priceBasis',
      detail:
        `Prices are tax included; VAT at ${rate.toString()} % was extracted because OCPI prices ` +
        'exclude VAT, but the exported price still embeds the excise (accise) and CTA: it is ' +
        'not the CRE tax-excluded (HT) price.',
    });
  }
  unmapped.push(
    ...missingScope(schedule),
    ...disputed.map(({ path, detail, conflict: { indexId, settledBy } }): UnmappedFeature => ({
      code: 'DISPUTED_PRICE',
      category: 'UNSUPPORTED_FEATURE',
      source: indexId,
      path,
      detail: `OCPI cannot say that a price is disputed: ${detail} (settled by ${settledBy ?? 'nothing'}).`,
    })),
    ...calendarDependencies(schedule.intervals),
    ...followedIndexes,
  );
  unmapped.push(
    ...hourly.roundings,
    ...subscriptionCharges(schedule, spread),
    ...powerCharges(schedule),
    ...conditionalCredits(schedule),
  );

  const validation = validateOcpiTariff221(tariff, { timeZone: schedule.timeZone });
  if (!validation.valid) {
    const rejections = validation.errors.map((detail): ConversionFinding => ({
      code: 'OCPI_OUTPUT_INVALID',
      category: 'UNSUPPORTED_FEATURE',
      detail,
    }));
    return withClassifiedWarnings((details) => unsupported(details, unmapped), rejections);
  }
  const described = description?.findings ?? [];
  const build = (details: readonly string[]) =>
    unmapped.length === 0 ? lossless(tariff, details) : partial(tariff, unmapped, details);
  // Without a description, the result keeps its former shape.
  return described.length === 0 ? build([]) : withClassifiedWarnings(build, described);
}

/**
 * The one VAT rate of the export: OCPI prices exclude VAT, and a price summed
 * from parts taxed at different rates has no rate to extract or to state. The
 * rate the plan states wins; the option only stands for what it leaves out.
 */
function exportedVatRate(
  { intervals, subscriptions }: ResolvedSchedule,
  { vatRatePercent, subscriptionSpread }: OcpiTariffExportOptions,
): DecimalString | ConversionFinding {
  const stated = new Map<string, DecimalString>();
  let isIncomplete = false;
  const read = (rate: DecimalString | undefined) => {
    const value = rate === undefined ? undefined : parseDecimal(rate);
    if (rate === undefined || value === undefined) isIncomplete = true;
    else if (!stated.has(value.toFixed())) stated.set(value.toFixed(), rate);
  };
  for (const { contributions } of intervals) {
    for (const contribution of contributions) read(contribution.vatRatePercent);
  }
  // A subscription that is only reported needs no rate.
  if (subscriptionSpread !== undefined) {
    for (const subscription of subscriptions) {
      if (subscription.price !== null) read(subscription.vatRatePercent);
    }
  }
  const [rate, ...others] = stated.values();
  if (others.length > 0) {
    return {
      code: 'VAT_RATE_MIXED',
      category: 'UNSUPPORTED_FEATURE',
      detail: `The exported prices are taxed at ${[rate, ...others].join(' % and ')} %; the exporter writes one VAT rate`,
    };
  }
  if (vatRatePercent !== undefined) {
    const given = parseDecimal(vatRatePercent);
    if (rate === undefined || given === undefined || given.eq(rate)) return vatRatePercent;
    return missing(
      'VAT_RATE_CONFLICT',
      `vatRatePercent ${vatRatePercent} contradicts the VAT rate of ${rate} % the plan states`,
    );
  }
  return rate === undefined || isIncomplete
    ? missing(
        'VAT_RATE_NOT_STATED',
        'A price of the schedule states no VAT rate, and no vatRatePercent is given',
      )
    : rate;
}

/** What a driver would still pay beside the exported prices, when the plans say what they cover. */
function missingScope({ priceScope, tariffId }: ResolvedSchedule): UnmappedFeature[] {
  const absent = PRICE_SCOPE_PARTS.filter((part) => priceScope?.includes(part) === false);
  return absent.length === 0
    ? []
    : [
        {
          code: 'PRICE_SCOPE',
          category: 'MISSING_DATA',
          source: tariffId,
          path: '/priceScope',
          detail:
            `The prices leave out ${absent.join(', ')}: the exported tariff is below the full ` +
            'price unless the plans of those parts are added.',
        },
      ];
}

/**
 * One finding per subscription of the schedule, spread over hours or not.
 * OCPI 2.2.1 has no recurring charge: its `FLAT` component is a fee per
 * session, so writing the subscription there would charge it at every session.
 */
const subscriptionCharges = (
  { subscriptions, currency }: ResolvedSchedule,
  spread: SubscriptionSpread | undefined,
): UnmappedFeature[] =>
  subscriptions.map(({ tariffId, versionId, elementId, price, period }, i) => ({
    code: 'FIXED_SUBSCRIPTION_CHARGE',
    category: 'UNSUPPORTED_FEATURE',
    source: elementId,
    path: `/subscriptions/${i}`,
    detail:
      `Version ${versionId} ${tariffId === undefined ? '' : `of ${tariffId} `}charges ` +
      (price === null ? 'an unknown amount' : `${price} ${currency}`) +
      ` per ${period}; an OCPI tariff has no recurring charge.` +
      (spread === undefined || price === null
        ? ''
        : ` The hourly price is an annualized allocation estimate, over ${spread.hoursPerMonth} ` +
          `hours of ${spreadTime(spread)} per month in a year of 365 days: it ignores the actual ` +
          'period, its proration and a price change within it.'),
  }));

/** One finding per price of power: OCPI 2.2.1 has no such dimension. */
const powerCharges = ({ powerCharges = [], currency }: ResolvedSchedule): UnmappedFeature[] =>
  powerCharges.map(
    ({ tariffId, dimension, versionId, elementId, price, powerUnit, period }, i) => ({
      code: 'POWER_BASED_CHARGE',
      category: 'UNSUPPORTED_FEATURE',
      source: elementId,
      path: `/powerCharges/${i}`,
      detail:
        `Version ${versionId} ${tariffId === undefined ? '' : `of ${tariffId} `}charges ` +
        (price === null ? 'an unknown amount' : `${price} ${currency}`) +
        ` per ${powerUnit} of ${dimension === 'CAPACITY' ? 'subscribed' : 'peak'} power per ` +
        `${period}; an OCPI tariff does not price power.`,
    }),
  );

const MAX_HOURS_PER_MONTH = 744;

const spreadTime = (spread: SubscriptionSpread | undefined) =>
  spread?.basis === 'CONNECTED_TIME' ? 'connection' : 'charging';

/** The hours, or `null` when the basis is unknown or no month can hold that many. */
function hoursPerMonth(spread: unknown): Decimal | null {
  const { basis, hoursPerMonth: value } = (spread ?? {}) as Record<string, unknown>;
  if (typeof basis !== 'string' || !Object.hasOwn(SPREAD_DIMENSIONS, basis)) return null;
  const hours = typeof value === 'string' ? parseDecimal(value) : undefined;
  return hours !== undefined && hours.gt(0) && hours.lte(MAX_HOURS_PER_MONTH)
    ? new Unrounded(value as string)
    : null;
}

/** The convention of the estimate: a year of 365 days and 12 equal months. */
const PERIODS_PER_YEAR = { DAY: 365, MONTH: 12, QUARTER: 4, HALF_YEAR: 2, YEAR: 1 } as const;

/** One finding per conditional credit: it applies to a bill, and no price of a session may hold it. */
const conditionalCredits = ({
  conditionalCredits: credits = [],
  currency,
}: ResolvedSchedule): UnmappedFeature[] =>
  credits.map(({ tariffId, versionId, credit }, i) => ({
    code: 'CONDITIONAL_CREDIT',
    category: 'UNSUPPORTED_FEATURE',
    source: credit.id,
    path: `/conditionalCredits/${i}`,
    detail:
      `Version ${versionId} ${tariffId === undefined ? '' : `of ${tariffId} `}offers a credit of ${credit.amount} ${currency} under conditions; ` +
      'OCPI 2.2.1 has no credit, and the exported prices do not include it.',
  }));

interface HourlySubscriptions {
  /** 4-decimal OCPI price per hour of each set of charges that apply together, by `chargesKey`. */
  readonly byCharges: ReadonlyMap<string, number>;
  readonly roundings: readonly UnmappedFeature[];
  readonly invalid: readonly string[];
}

/**
 * The charges with a known price that apply when an interval starts: those of
 * its version, and those of each complementary plan, whose version the
 * interval does not name, and of an index, over their own dates.
 */
const chargesOn = (
  subscriptions: readonly ScheduleSubscription[],
  interval: ResolvedInterval,
): readonly ScheduleSubscription[] =>
  subscriptions.filter(({ tariffId, versionId, price, indexValues, start, end }) => {
    if (price === null) return false;
    if (tariffId === undefined) {
      if (versionId !== interval.versionId) return false;
      if (indexValues === undefined) return true;
    }
    const at = epochOf(interval.start);
    return epochOf(start) <= at && at < epochOf(end);
  });

const epochOf = (zoned: string) => Temporal.Instant.from(zoned).epochMilliseconds;

const chargesKey = (charges: readonly ScheduleSubscription[]) =>
  JSON.stringify(
    charges.map(({ tariffId, versionId, elementId, start }) => [
      tariffId,
      versionId,
      elementId,
      start,
    ]),
  );

/** The subscriptions that apply together, added up over a year and spread over `hours` per month. */
function hourlySubscriptions(
  { intervals, subscriptions }: ResolvedSchedule,
  hours: Decimal | undefined,
  vat: Decimal | undefined,
): HourlySubscriptions {
  const byCharges = new Map<string, number>();
  const roundings: UnmappedFeature[] = [];
  if (hours === undefined) return { byCharges, roundings, invalid: [] };
  const invalid = subscriptions.flatMap(({ price }) =>
    price !== null && parseDecimal(price) === undefined ? [price] : [],
  );
  if (invalid.length > 0) return { byCharges, roundings, invalid };
  const divisor = hours.times(12).times(vat ?? 1);
  for (const interval of intervals) {
    const charges = chargesOn(subscriptions, interval);
    const key = chargesKey(charges);
    if (charges.length === 0 || byCharges.has(key)) continue;
    const amount = charges.reduce(
      (sum, { price, period }) => sum.plus(new Unrounded(price!).times(PERIODS_PER_YEAR[period])),
      new Unrounded(0),
    );
    const rounded = vatExtractedPrice(amount, divisor);
    byCharges.set(key, rounded.toNumber());
    const delta = new Unrounded(rounded).times(divisor).minus(amount);
    if (!delta.isZero()) {
      const versions = [...new Set(charges.map(({ versionId }) => versionId))].join(', ');
      roundings.push({
        code: 'PRICE_PRECISION',
        category: 'PRECISION_LOSS',
        source: versions,
        detail:
          `The subscriptions of version ${versions} are exported as ` +
          `${rounded.toFixed(OCPI_DECIMALS)} per hour (delta ${delta.toFixed()} on the ` +
          `${amount.toFixed()} of a year)`,
      });
    }
  }
  return { byCharges, roundings, invalid };
}

/** A refusal for an input value that is absent or unusable. */
function missing(code: string, detail: string): ConversionFinding {
  return { code, category: 'MISSING_DATA', detail };
}

function parseDecimal(value: string): Decimal | undefined {
  try {
    const decimal = new Exact(value);
    return decimal.isFinite() ? decimal : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The intervals, cut where a subscription that follows an index changes, or
 * stops having a value: energy prices do not change there, and its price per
 * hour does.
 */
function cutAtSubscriptionValues(
  intervals: readonly ResolvedInterval[],
  subscriptions: readonly ScheduleSubscription[],
): readonly ResolvedInterval[] {
  const indexed = subscriptions.filter((s) => isIndexed(s) || s.price === null);
  if (!indexed.some(isIndexed)) return intervals;
  const bounds = [...new Set(indexed.flatMap(({ start, end }) => [epochOf(start), epochOf(end)]))];
  return intervals.flatMap((interval) => {
    const [from, to] = [epochOf(interval.start), epochOf(interval.end)];
    const cuts = bounds.filter((at) => from < at && at < to).sort((a, b) => a - b);
    if (cuts.length === 0) return [interval];
    const zone = Temporal.ZonedDateTime.from(interval.start);
    const at = (epoch: number) => zone.add({ milliseconds: epoch - from });
    const points = [from, ...cuts, to];
    return cuts.concat(to).map((end, i) => ({
      ...interval,
      ...(i === 0
        ? {}
        : { start: at(points[i]!).toString(), startTime: localTime(at(points[i]!).toPlainTime()) }),
      ...(end === to ? {} : { end: at(end).toString(), endTime: timeReachedAt(at(end)) }),
    }));
  });
}

const localTime = (at: Temporal.PlainTime) => at.toString({ smallestUnit: 'minute' });

/** The local time the minute before an instant leads to, which a clock change there would hide. */
const timeReachedAt = (at: Temporal.ZonedDateTime) =>
  localTime(at.subtract({ minutes: 1 }).toPlainTime().add({ minutes: 1 }));

/**
 * The first interval whose local times another one of the same date already
 * has at another price of energy or per hour. A time window gives one price to
 * both passages of a repeated time (§8.7); an index, a version or a contract
 * may change between them.
 */
function repeatedLocalTime(
  intervals: readonly ResolvedInterval[],
  hourlyOf: (interval: ResolvedInterval) => number | undefined,
): { readonly index: number; readonly interval: ResolvedInterval } | undefined {
  let sameDate: (LocalReach & { readonly interval: ResolvedInterval })[] = [];
  for (const [index, interval] of intervals.entries()) {
    if (sameDate[0]?.interval.date !== interval.date) sameDate = [];
    const { from, to } = localReach(interval);
    const clashes = sameDate.some(
      (earlier) =>
        from < earlier.to &&
        earlier.from < to &&
        (interval.pricePerKwh !== earlier.interval.pricePerKwh ||
          hourlyOf(interval) !== hourlyOf(earlier.interval)),
    );
    if (clashes) return { index, interval };
    sameDate.push({ interval, from, to });
  }
  return undefined;
}

/**
 * The intervals as OCPI reads them, by local time alone: on a date whose clock
 * goes back, those that hold the same local times are one, however each passage
 * of the repeated time was divided. They have the same prices, which
 * {@link repeatedLocalTime} has checked.
 */
function joinedOnClock(
  intervals: readonly ResolvedInterval[],
  hourlyOf: (interval: ResolvedInterval) => number | undefined,
): readonly ResolvedInterval[] {
  const joined: ResolvedInterval[] = [];
  let firstOfDate = 0;
  for (const interval of intervals) {
    if (joined[firstOfDate]?.date !== interval.date) firstOfDate = joined.length;
    const { from, to } = localReach(interval);
    // `joined` keeps the reach of what it joined, which its own instants no longer tell.
    const same = joined
      .slice(firstOfDate)
      .filter(
        (earlier) =>
          from < earlier.endTime &&
          earlier.startTime < to &&
          earlier.pricePerKwh === interval.pricePerKwh &&
          hourlyOf(earlier) === hourlyOf(interval),
      );
    const union = {
      ...(same[0] ?? interval),
      startTime: [from, ...same.map(({ startTime }) => startTime)].sort(compareStrings)[0]!,
      endTime: [to, ...same.map(({ endTime }) => endTime)].sort(compareStrings).at(-1)!,
    };
    if (same.length === 0) joined.push(union);
    else {
      const kept = joined.splice(firstOfDate).filter((earlier) => !same.includes(earlier));
      joined.push(union, ...kept);
    }
  }
  return joined;
}

interface LocalReach {
  readonly from: string;
  readonly to: string;
}

/** The local times an interval holds: beyond its own bounds when the clock goes back within it. */
function localReach(interval: ResolvedInterval): LocalReach {
  const { start, end, startTime, endTime } = interval;
  const bounds = { from: startTime, to: endTime };
  const change = Temporal.ZonedDateTime.from(start).getTimeZoneTransition('next');
  if (change === null || change.epochMilliseconds >= epochOf(end)) return bounds;
  const after = localTime(change.toPlainTime());
  const before = timeReachedAt(change);
  if (before < after) return bounds;
  return {
    from: after < startTime ? after : startTime,
    to: before > endTime ? before : endTime,
  };
}

/** ISO zoned date-time, with or without a `[Zone]` annotation, to an OCPI UTC DateTime. */
function toUtc(value: string): string {
  const instant = value.includes('[')
    ? Temporal.ZonedDateTime.from(value).toInstant()
    : Temporal.Instant.from(value);
  return instant.toString({ smallestUnit: 'second' });
}

/** OCPI prices carry 4 decimals; the exporter rounds half-even. */
function roundOcpiPrice(exact: Decimal): Decimal {
  return exact.toDecimalPlaces(OCPI_DECIMALS, Decimal.ROUND_HALF_EVEN);
}

/**
 * The OCPI ENERGY price the exporter writes for a schedule price: VAT at
 * `vatRatePercent` is extracted from a tax-included price, then the result is
 * rounded like {@link exportOcpiTariff221} does.
 *
 * @returns the price, or `undefined` when an input is not a decimal number.
 */
export function exportedOcpiEnergyPrice(
  price: DecimalString,
  priceBasis: ResolvedSchedule['priceBasis'],
  vatRatePercent: DecimalString,
): Decimal | undefined {
  const source = parseDecimal(price);
  if (source === undefined) return undefined;
  if (priceBasis === 'TAX_EXCLUDED') return roundOcpiPrice(source);
  const rate = parseDecimal(vatRatePercent);
  if (rate === undefined) return undefined;
  return vatExtractedPrice(source, vatDivisor(rate));
}

/**
 * `1 + rate / 100`, exact whatever the number of digits of the rate: dividing
 * by 100 only shifts the exponent, so no rounding context applies.
 */
function vatDivisor(rate: Decimal): Decimal {
  return new Unrounded(1).plus(new Unrounded(rate).div(100));
}

/**
 * `source / divisor` rounded half-even to 4 decimals in one step, from the
 * integer quotient and remainder of the scaled operands: no intermediate
 * rounding, whatever the magnitude or the digit count of either operand.
 */
function vatExtractedPrice(source: Decimal, divisor: Decimal): Decimal {
  const price = scaledInteger(source);
  const vat = scaledInteger(divisor);
  // source × 10^4 / divisor = numerator / denominator.
  let numerator = price.mantissa * 10n ** BigInt(OCPI_DECIMALS + vat.decimals);
  let denominator = vat.mantissa * 10n ** BigInt(price.decimals);
  // A -100 % rate: keep the division's own ±Infinity, or NaN for a zero price.
  if (denominator === 0n) return new Exact(source).div(divisor);
  if (denominator < 0n) {
    numerator = -numerator;
    denominator = -denominator;
  }
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  let units = magnitude / denominator;
  const twiceRemainder = 2n * (magnitude % denominator);
  if (twiceRemainder > denominator || (twiceRemainder === denominator && units % 2n === 1n)) {
    units += 1n;
  }
  const digits = units.toString().padStart(OCPI_DECIMALS + 1, '0');
  const sign = negative && units !== 0n ? '-' : '';
  return new Exact(`${sign}${digits.slice(0, -OCPI_DECIMALS)}.${digits.slice(-OCPI_DECIMALS)}`);
}

/** A finite decimal as an integer mantissa and its count of decimals. */
function scaledInteger(value: Decimal): { mantissa: bigint; decimals: number } {
  // `toFixed()` without argument writes every digit in normal notation.
  const [integer = '', fraction = ''] = value.toFixed().split('.');
  return { mantissa: BigInt(`${integer}${fraction}`), decimals: fraction.length };
}

interface ExportedPrices {
  /** 4-decimal OCPI price per source price string. */
  readonly byPrice: ReadonlyMap<DecimalString, number>;
  readonly roundings: readonly UnmappedFeature[];
  readonly invalid: readonly string[];
}

function exportedPrices(
  intervals: readonly ResolvedInterval[],
  divisor: Decimal | undefined,
): ExportedPrices {
  const sources = new Map<DecimalString, string[]>();
  for (const interval of intervals) {
    const elements = interval.contributions.map((c) => c.elementId).join('+');
    const source = `${interval.versionId}/${elements}`;
    const known = sources.get(interval.pricePerKwh) ?? [];
    if (!known.includes(source)) known.push(source);
    sources.set(interval.pricePerKwh, known);
  }
  const byPrice = new Map<DecimalString, number>();
  const roundings: UnmappedFeature[] = [];
  const invalid: string[] = [];
  for (const [price, priceSources] of sources) {
    const source = parseDecimal(price);
    if (source === undefined) {
      invalid.push(price);
      continue;
    }
    const rounded =
      divisor === undefined ? roundOcpiPrice(source) : vatExtractedPrice(source, divisor);
    // The tax-included price the exported one stands for, exact whatever the digit count.
    const backed = divisor === undefined ? rounded : new Unrounded(rounded).times(divisor);
    const lossless = backed.eq(source);
    const ocpiPrice = rounded.toFixed(OCPI_DECIMALS);
    const exported = Number(ocpiPrice);
    byPrice.set(price, exported);
    // The 4-decimal string can still lose digits when it becomes a JSON number.
    const exportedValue = new Exact(String(exported));
    if (!exportedValue.eq(rounded)) {
      roundings.push({
        code: 'PRICE_PRECISION',
        category: 'PRECISION_LOSS',
        source: priceSources.join(', '),
        detail: `Source price ${price} is exported as the JSON number ${String(exported)}: ${ocpiPrice} does not survive as a number (delta ${exportedValue.minus(rounded).toString()})`,
      });
    }
    if (!lossless) {
      // A VAT quotient may not terminate: the delta is stated on the source
      // price, where `exported × divisor - source` is exact.
      const detail =
        divisor === undefined
          ? `Source price ${price} is exported as ${ocpiPrice} (delta ${rounded.minus(source).toString()})`
          : `Source price ${price} / ${divisor.toString()} is exported as ${ocpiPrice} ` +
            `(${ocpiPrice} × ${divisor.toString()} = ${backed.toString()}, ` +
            `delta ${backed.minus(source).toString()} on the source price)`;
      roundings.push({
        code: 'PRICE_PRECISION',
        category: 'PRECISION_LOSS',
        source: priceSources.join(', '),
        detail,
      });
    }
  }
  return { byPrice, roundings, invalid };
}

interface ElementRun {
  readonly startTime: string;
  readonly endTime: string;
  readonly price: number;
  readonly hourlyPrice: number | undefined;
  readonly startDate: LocalDate;
  readonly endDate: LocalDate;
  /** Set only when the range holds other weekdays than these. */
  readonly daysOfWeek?: readonly DayOfWeek[];
}

/** Whether the price of an interval comes from an observation rather than from the plan alone. */
const isObserved = ({ calendarValue, contributions }: ResolvedInterval) =>
  calendarValue !== undefined || contributions.some(isIndexed);

const isIndexed = ({ indexValues }: Pick<ScheduleSubscription, 'indexValues'>) =>
  indexValues !== undefined;

/**
 * The fewest elements that carry each start time, end time and prices on
 * exactly their dates: a date range, limited to some weekdays when the dates
 * repeat every week. No two elements apply at the same time, so their order
 * does not matter. A price that follows announced days or an index keeps plain
 * ranges: days that happen to repeat are no rule, and the next announcement would
 * rewrite the elements already sent.
 */
function elementsOf(
  intervals: readonly ResolvedInterval[],
  prices: ReadonlyMap<DecimalString, number>,
  hourlyOf: (interval: ResolvedInterval) => number | undefined,
  followsObservation: (interval: ResolvedInterval) => boolean,
  hourlyDimensions: readonly TariffDimensionType[],
  vat: number,
): TariffElement[] {
  const onClock = joinedOnClock(intervals, hourlyOf);
  const datesByKey = new Map<string, { interval: ResolvedInterval; dates: Set<LocalDate> }>();
  for (const interval of onClock) {
    const key = JSON.stringify([
      interval.startTime,
      interval.endTime,
      interval.pricePerKwh,
      followsObservation(interval),
      hourlyOf(interval),
    ]);
    const entry = datesByKey.get(key) ?? { interval, dates: new Set<LocalDate>() };
    entry.dates.add(interval.date);
    datesByKey.set(key, entry);
  }

  const runs: ElementRun[] = [];
  for (const { interval, dates } of datesByKey.values()) {
    for (const range of dateRanges(dates, !followsObservation(interval))) {
      runs.push({
        startTime: interval.startTime,
        endTime: interval.endTime,
        price: prices.get(interval.pricePerKwh) ?? Number.NaN,
        hourlyPrice: hourlyOf(interval),
        ...range,
      });
    }
  }

  runs.sort(
    (a, b) =>
      compareStrings(a.startDate, b.startDate) ||
      compareStrings(a.startTime, b.startTime) ||
      compareStrings(a.endTime, b.endTime) ||
      a.price - b.price,
  );
  return runs.map((run) => ({
    // The hourly prices sit in the ENERGY element: a reader that stops at the first element
    // that applies, instead of one per dimension, finds them all.
    price_components: [
      { type: 'ENERGY', price: run.price, vat, step_size: 1 },
      ...(run.hourlyPrice === undefined
        ? []
        : hourlyDimensions.map((type) => ({ type, price: run.hourlyPrice!, vat, step_size: 1 }))),
    ],
    restrictions: restrictionsOf(run),
  }));
}

/**
 * Splits dates into ranges in which every weekday is either always or never
 * one of them, or of consecutive dates only without `mayRepeatWeekly`. Each
 * range starts on the first date left and runs as far as it can, which gives
 * the fewest ranges.
 */
function dateRanges(
  dates: ReadonlySet<LocalDate>,
  mayRepeatWeekly: boolean,
): Pick<ElementRun, 'startDate' | 'endDate' | 'daysOfWeek'>[] {
  const sorted = [...dates].sort(compareStrings);
  const ranges: Pick<ElementRun, 'startDate' | 'endDate' | 'daysOfWeek'>[] = [];
  for (let next = 0; next < sorted.length;) {
    const startDate = sorted[next]!;
    let last = startDate;
    const included = new Map<number, boolean>();
    let date = Temporal.PlainDate.from(startDate);
    while (next < sorted.length) {
      const text = date.toString();
      const isIncluded = dates.has(text);
      if (!isIncluded && !mayRepeatWeekly) break;
      if ((included.get(date.dayOfWeek) ?? isIncluded) !== isIncluded) break;
      included.set(date.dayOfWeek, isIncluded);
      if (isIncluded) {
        last = text;
        next += 1;
      }
      date = date.add({ days: 1 });
    }
    const days = DAYS_OF_WEEK.filter((_, i) => included.get(i + 1) === true);
    const endDate = nextDate(last);
    const length = Temporal.PlainDate.from(startDate).until(endDate).days;
    // Without a skipped day, the date range says it all.
    const isWhole = length <= days.length || days.length === DAYS_OF_WEEK.length;
    ranges.push({ startDate, endDate, ...(isWhole ? {} : { daysOfWeek: days }) });
  }
  return ranges;
}

function restrictionsOf(run: ElementRun): TariffRestrictions {
  const wholeDay = run.startTime === '00:00' && run.endTime === '24:00';
  return {
    ...(wholeDay
      ? {}
      : { start_time: run.startTime, end_time: run.endTime === '24:00' ? '00:00' : run.endTime }),
    start_date: run.startDate,
    end_date: run.endDate,
    ...(run.daysOfWeek === undefined ? {} : { day_of_week: [...run.daysOfWeek] }),
  };
}

function nextDate(date: LocalDate): LocalDate {
  return Temporal.PlainDate.from(date).add({ days: 1 }).toString();
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function calendarDependencies(intervals: readonly ResolvedInterval[]): UnmappedFeature[] {
  const days = new Map<string, LocalDate[]>();
  for (const { calendarValue } of intervals) {
    if (calendarValue === undefined) continue;
    const known = days.get(calendarValue.calendar) ?? [];
    if (!known.includes(calendarValue.calendarDay)) known.push(calendarValue.calendarDay);
    days.set(calendarValue.calendar, known);
  }
  return [...days].map(([calendar, calendarDays]) => ({
    code: 'EXTERNAL_CALENDAR_DEPENDENCY',
    // The exported tariff freezes the observed values: OCPI cannot express a
    // price that follows a calendar.
    category: 'UNSUPPORTED_FEATURE',
    source: calendar,
    detail:
      `Prices follow the ${calendar} observations of ${calendarDays.join(', ')}; the tariff is ` +
      'valid only for its period, and new observations require a new export.',
  }));
}

/** One finding per index that a price or a charge follows: the export holds its values, not the link. */
const indexDependencies = ({ intervals, subscriptions }: ResolvedSchedule): UnmappedFeature[] =>
  [
    ...new Set(
      [...intervals.flatMap(({ contributions }) => contributions), ...subscriptions].flatMap(
        ({ indexValues = [] }) => indexValues.map(({ indexId }) => indexId),
      ),
    ),
  ].map((indexId) => ({
    code: 'EXTERNAL_INDEX_DEPENDENCY',
    category: 'UNSUPPORTED_FEATURE',
    source: indexId,
    detail:
      `Prices or charges follow the values of index ${indexId}; the tariff is valid only for its period, ` +
      'and new values require a new export.',
  }));
