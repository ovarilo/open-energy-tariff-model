import { Decimal } from 'decimal.js';
import type {
  CalendarObservationSnapshot,
  ObservationStatus,
} from '../domain/calendar-observation.ts';
import { mergeObservationSnapshots } from '../domain/calendar-observation.ts';
import { addDecimalStrings, isDecimalString } from '../domain/decimal-string.ts';
import { energyPrices, misplacedTiers, tierOf } from '../domain/consumption-tiers.ts';
import type { Contract } from '../domain/contract.ts';
import { lossless, partial, unsupported } from '../domain/conversion.ts';
import type { ConversionResult, UnmappedFeature } from '../domain/conversion.ts';
import { isImplementedSpecVersion, SPEC_VERSION } from '../domain/pivot-common.ts';
import type {
  IntervalContribution,
  ResolvedScheduleDocument,
  ScheduleGap,
  ScheduleInterval,
  ScheduleConditionalCredit,
  SchedulePowerCharge,
  ScheduleSubscription,
} from '../domain/resolved-schedule.ts';
import {
  PUBLIC_HOLIDAY_STATUSES,
  publicHolidayCalendarRefusal,
  publicHolidayStatus,
  type PublicHolidayCalendar,
} from '../domain/public-holiday-calendar.ts';
import { parseLocalDate } from '../domain/tariff-day-range.ts';
import { DAYS_OF_WEEK, ENERGY_DIMENSIONS } from '../domain/tariff-plan.ts';
import type {
  ComponentGroup,
  ConsumptionTiers,
  EnergyDimension,
  PriceComponent,
  PriceDimension,
  TariffElement,
  TariffPlan,
  TariffPlanVersion,
} from '../domain/tariff-plan.ts';
import type { LocalDate, PriceValue, TimeWindow } from '../domain/pivot-common.ts';
import { yearlyPeriodHolds } from '../domain/yearly-period.ts';
import { gapWarning } from './gap-warning.ts';
import { MINUTES_PER_DAY, parseTime } from './time-of-day.ts';

/** Half-open range of TARIFF days `[from, to)` to resolve. */
export interface TariffDayPeriod {
  readonly fromTariffDay: LocalDate;
  readonly toTariffDay: LocalDate;
}

export interface PlanResolutionRequest {
  readonly plan: TariffPlan;
  readonly contract?: Contract;
  /**
   * Snapshots of the plan's calendars, merged per calendar (specification
   * §6.3). Only `CONFIRMED` days with a value select an element (ETP-SEM-021):
   * a `PROVISIONAL`, `UNKNOWN`, conflicting or missing day is a
   * `MISSING_CALENDAR_VALUE` gap.
   */
  readonly observations: readonly CalendarObservationSnapshot[];
  /**
   * Public holiday calendars, matched by `id` with the plan's
   * `publicHolidayCalendarId` (specification §6.4). A date that none covers,
   * or on which two of them disagree, is a `MISSING_PUBLIC_HOLIDAY_CALENDAR`
   * gap where a condition needs it.
   */
  readonly publicHolidayCalendars?: readonly PublicHolidayCalendar[];
  /**
   * Half-open range of tariff days `[from, to)`; a tariff day starts at the
   * calendar reference's `dayStartsAt`, or at 00:00 without calendar reference.
   */
  readonly period: TariffDayPeriod;
  /**
   * The energy to price: consumed (`ENERGY`, the default) or injected into
   * the grid (`FEED_IN_ENERGY`). One resolution gives one of them, and says
   * nothing of the other (§7.5).
   */
  readonly dimension?: EnergyDimension;
  /**
   * Extension namespace URIs the caller implements (default: none). A plan
   * whose `requiredExtensions` lists any other namespace is refused
   * (specification §11, ETP-SEM-002).
   */
  readonly implementedExtensions?: readonly string[];
}

/**
 * A resolved schedule document. Without gaps the status is `LOSSLESS`, or
 * `PARTIAL` when the price of a subscription or of power is `null` (reported as
 * `UNKNOWN_SUBSCRIPTION_PRICE` or `UNKNOWN_POWER_PRICE`, never read as zero). With gaps the status is
 * `UNSUPPORTED` — the schedule must not be billed or exported — but `data`
 * still carries the document, intervals and gaps, so that the gaps can be
 * inspected. A refused request (unimplemented `specVersion` or required
 * extension, invalid period, zone, windows, power, a price outside the decimal grammar of
 * §3.2 in any version) has no `data`; a `null` price is not refused, it
 * stays an `UNKNOWN_PRICE` gap.
 */
export type PlanResolutionResult = ConversionResult<ResolvedScheduleDocument>;

/** Half-open range of minutes of a local date, `[start, end)`, end up to 1440. */
interface Span {
  readonly start: number;
  readonly end: number;
}

/**
 * The CONFIRMED value of a calendar for a tariff day, if any; the value
 * observed when the plan's calendar reference does not declare it
 * (ETP-SEM-020); the status of a day observed but not CONFIRMED, with the
 * finding that made it `UNKNOWN` when sources disagree; or undefined when
 * the day is not observed.
 */
type ConfirmedValue = (
  calendarId: string,
  tariffDay: LocalDate,
) => string | { readonly undeclared: string } | Unconfirmed | undefined;

interface Unconfirmed {
  readonly unconfirmed: Exclude<ObservationStatus, 'CONFIRMED'>;
  readonly conflict?: 'SOURCE_CONFLICT' | 'DUPLICATE_OBSERVATION';
}

type CalendarValue = NonNullable<ScheduleInterval['calendarValue']>;

/** What the matching elements contribute to an interval. */
type Pricing = Pick<
  ScheduleInterval,
  'pricePerKwh' | 'versionId' | 'contributions' | 'calendarValue'
>;

type Gap = {
  readonly kind: 'gap';
  readonly reason: ScheduleGap['reason'];
  readonly detail: string;
};
type Outcome = { readonly kind: 'interval'; readonly interval: Pricing } | Gap;

type Resolution =
  | { readonly kind: 'refused'; readonly warning: string }
  | {
      readonly kind: 'resolved';
      readonly schedule: ResolvedScheduleDocument;
      readonly unknownCharges: readonly UnmappedFeature[];
    };

/**
 * Resolves the `ENERGY` prices of a pivot 0.1 plan, or its `FEED_IN_ENERGY`
 * ones when the request asks for them, over a bounded period of tariff days (specification §7): per span, the component groups of the
 * effective version add up, each selecting its elements by its composition
 * (`EXCLUSIVE`, `FIRST_MATCH`, `SUM`). Sums are exact decimals. The
 * `SUBSCRIPTION`, `CAPACITY` and `DEMAND` charges of every version effective
 * in the period are listed with the span they apply to; no amount due is
 * computed. An energy price by tiers of metered consumption is a gap: the
 * quantity consumed is not an input (§4.7.2).
 *
 * Intrinsic checks (the decimal grammar of every price, and every plan and
 * contract time window under ETP-SEM-012) cover the whole plan, every version
 * and dimension whatever the period; only context-dependent rules such as
 * ETP-SEM-016 are limited to the versions effective during the period (§7.1,
 * §7.4). This is not a full validation: use `validatePivotSemantics`.
 *
 * ASSUMPTION (specification §8.1, open question #21): a version takes effect
 * at 00:00 local time on its effective date, even inside a tariff day that
 * started the day before (Tempo 00:00-06:00 slice).
 *
 * Deterministic: reads neither the clock nor any random source.
 */
export function resolvePlan(request: PlanResolutionRequest): PlanResolutionResult {
  const { plan, contract, implementedExtensions = [], dimension = 'ENERGY' } = request;
  if (!ENERGY_DIMENSIONS.includes(dimension)) {
    return unsupported([
      `Dimension ${JSON.stringify(dimension)} is not ENERGY or FEED_IN_ENERGY (specification §7.5).`,
    ]);
  }
  if (!isImplementedSpecVersion(plan.specVersion, SPEC_VERSION)) {
    return unsupported([
      `ETP-SEM-001 UNSUPPORTED_SPEC_VERSION: plan ${plan.id} has specVersion ` +
        `${JSON.stringify(plan.specVersion)}; the resolver implements ${SPEC_VERSION}.`,
    ]);
  }
  // ETP-SEM-001 applies to every document the request carries (§10.2, §13).
  // An in-memory snapshot has no specVersion; a snapshot document has one.
  if (contract !== undefined && !isImplementedSpecVersion(contract.specVersion, SPEC_VERSION)) {
    return unsupported([
      `ETP-SEM-001 UNSUPPORTED_SPEC_VERSION: contract for ${contract.tariffPlanId} has ` +
        `specVersion ${JSON.stringify(contract.specVersion)}; the resolver implements ${SPEC_VERSION}.`,
    ]);
  }
  for (const snapshot of request.observations) {
    if (!('specVersion' in snapshot)) continue;
    if (!isImplementedSpecVersion(snapshot.specVersion, SPEC_VERSION)) {
      return unsupported([
        `ETP-SEM-001 UNSUPPORTED_SPEC_VERSION: the ${snapshot.calendar} snapshot has ` +
          `specVersion ${JSON.stringify(snapshot.specVersion)}; the resolver implements ${SPEC_VERSION}.`,
      ]);
    }
  }
  const unimplemented = (plan.requiredExtensions ?? []).filter(
    (namespace) => !implementedExtensions.includes(namespace),
  );
  if (unimplemented.length > 0) {
    return unsupported([
      `ETP-SEM-002 UNSUPPORTED_REQUIRED_EXTENSION: plan ${plan.id}: ` +
        unimplemented
          .map((namespace) => `required extension ${namespace} is not implemented by the consumer`)
          .join('; ') +
        '.',
    ]);
  }
  if (contract !== undefined && contract.tariffPlanId !== plan.id) {
    return unsupported([
      `ETP-SEM-015 CONTRACT_PLAN_MISMATCH: the contract subscribes to ${contract.tariffPlanId}, ` +
        `not to ${plan.id}.`,
    ]);
  }
  const otherZone = request.observations.find((s) => s.timeZone !== plan.timeZone);
  if (otherZone !== undefined) {
    return unsupported([
      `ETP-SEM-019 OBSERVATION_TIME_ZONE_MISMATCH: the ${otherZone.calendar} snapshot is in ` +
        `${otherZone.timeZone}, the plan ${plan.id} in ${plan.timeZone}.`,
    ]);
  }
  const publicHolidayCalendars = (request.publicHolidayCalendars ?? []).filter(
    ({ id }) => id === plan.publicHolidayCalendarId,
  );
  const holidayRefusal = publicHolidayCalendarRefusal(publicHolidayCalendars);
  if (holidayRefusal !== undefined) return unsupported([holidayRefusal]);
  let lookup: ConfirmedValue;
  try {
    lookup = confirmedValues(request.observations, plan);
  } catch (error) {
    return unsupported([`Calendar observations cannot be combined: ${(error as Error).message}`]);
  }
  const undeclared = new Map<string, string>();
  const confirmed: ConfirmedValue = (calendarId, tariffDay) => {
    const value = lookup(calendarId, tariffDay);
    if (typeof value === 'object' && 'undeclared' in value) {
      undeclared.set(
        `${calendarId} ${tariffDay}`,
        `ETP-SEM-020 UNDECLARED_OBSERVED_VALUE: ${calendarId} observed "${value.undeclared}" ` +
          `for ${tariffDay}, which the plan does not declare; the day is not priced.`,
      );
    }
    return value;
  };
  const resolution = resolve(plan, contract, confirmed, publicHolidayCalendars, {
    period: request.period,
    dimension,
  });
  if (resolution.kind === 'refused') return unsupported([resolution.warning]);
  const { schedule, unknownCharges } = resolution;
  const first = schedule.gaps[0];
  if (first !== undefined) {
    return {
      status: 'UNSUPPORTED',
      data: schedule,
      warnings: [gapWarning(first), ...undeclared.values()],
      unmappedFeatures: unknownCharges,
    };
  }
  return unknownCharges.length > 0 ? partial(schedule, unknownCharges) : lossless(schedule);
}

/**
 * CONFIRMED values of the snapshots, merged per calendar. A value that the
 * plan's reference to that calendar does not declare is returned as
 * `undeclared` and never selects an element (ETP-SEM-020). A day observed
 * but not CONFIRMED is returned as `unconfirmed`, with the conflict finding
 * of the merge that made it `UNKNOWN`, if any.
 */
function confirmedValues(
  snapshots: readonly CalendarObservationSnapshot[],
  plan: TariffPlan,
): ConfirmedValue {
  const byCalendar = Map.groupBy(snapshots, (s) => s.calendar);
  const values = new Map<string, ReadonlyMap<LocalDate, string | Unconfirmed>>();
  for (const [calendar, group] of byCalendar) {
    const merged = mergeObservationSnapshots(group);
    const conflictOf = (tariffDay: LocalDate): Unconfirmed['conflict'] => {
      for (const { code, tariffDay: day } of merged.findings) {
        if (day !== tariffDay) continue;
        if (code === 'SOURCE_CONFLICT' || code === 'DUPLICATE_OBSERVATION') return code;
      }
      return undefined;
    };
    const days = merged.days.flatMap((d): (readonly [LocalDate, string | Unconfirmed])[] => {
      if (d.status === 'CONFIRMED') return d.value === undefined ? [] : [[d.tariffDay, d.value]];
      const conflict = d.status === 'UNKNOWN' ? conflictOf(d.tariffDay) : undefined;
      return [
        [d.tariffDay, { unconfirmed: d.status, ...(conflict === undefined ? {} : { conflict }) }],
      ];
    });
    values.set(calendar, new Map(days));
  }
  return (calendarId, tariffDay) => {
    const value = values.get(calendarId)?.get(tariffDay);
    if (typeof value === 'object') return value;
    const declared = plan.calendarReferences.find((r) => r.calendarId === calendarId)?.values;
    if (value === undefined || declared === undefined || declared.includes(value)) return value;
    return { undeclared: value };
  };
}

/**
 * Refuses intrinsic faults it checks wherever they lie in the plan, then
 * applies the context-dependent power check (ETP-SEM-016) only to the
 * versions effective in the period (§7.1, §7.4).
 */
function resolve(
  plan: TariffPlan,
  contract: Contract | undefined,
  confirmed: ConfirmedValue,
  publicHolidayCalendars: readonly PublicHolidayCalendar[],
  { period, dimension }: { readonly period: TariffDayPeriod; readonly dimension: EnergyDimension },
): Resolution {
  const refuse = (warning: string): Resolution => ({ kind: 'refused', warning });

  if (plan.calendarReferences.length > 1) {
    return refuse(
      `ETP-SEM-026 SEVERAL_CALENDAR_REFERENCES: plan ${plan.id} declares ` +
        `${plan.calendarReferences.length} calendar references; OETM 0.1 resolves a plan with ` +
        'at most one (one period start, one calendar value per interval).',
    );
  }
  const reference = plan.calendarReferences[0];
  const dayStartsAt = reference === undefined ? 0 : parseTime(reference.dayStartsAt);
  if (dayStartsAt === undefined || dayStartsAt >= MINUTES_PER_DAY) {
    return refuse(`Calendar day start ${reference?.dayStartsAt} is not a valid HH:MM time.`);
  }

  const from = parseLocalDate(period.fromTariffDay);
  const to = parseLocalDate(period.toTariffDay);
  if (from === undefined || to === undefined) {
    return refuse(
      `Period ${period.fromTariffDay}..${period.toTariffDay} does not hold valid local dates.`,
    );
  }
  if (Temporal.PlainDate.compare(from, to) >= 0) {
    return refuse(`Period [${period.fromTariffDay}, ${period.toTariffDay}) is empty or inverted.`);
  }
  const timeZone = plan.timeZone;
  try {
    from.toZonedDateTime({ timeZone });
  } catch {
    return refuse(`Time zone ${timeZone} is not a known IANA time zone.`);
  }

  const terms = contract?.parameters;
  const offPeakSpans: Span[] | undefined = terms?.offPeakWindows === undefined ? undefined : [];
  for (const window of terms?.offPeakWindows ?? []) {
    const span = readWindow(window);
    if (typeof span === 'string') return refuse(windowRefusal(span, window, 'contract off-peak'));
    offPeakSpans?.push(span);
  }
  const declared = terms?.declaredAnnualConsumptionKwh;
  if (declared !== undefined && (!isDecimalString(declared) || declared.startsWith('-'))) {
    return refuse(
      `Contract declared annual consumption ${declared} is not a decimal string of zero or more ` +
        '(specification §5).',
    );
  }

  for (const version of plan.versions) {
    for (const group of version.componentGroups) {
      const repeated = (['SUBSCRIPTION', 'CAPACITY'] as const).find(
        (dimension) => group.elements.filter((e) => componentOf(e, dimension)).length > 1,
      );
      if (group.composition === 'EXCLUSIVE' && repeated !== undefined) {
        return refuse(
          `ETP-SEM-027 SEVERAL_EXCLUSIVE_SUBSCRIPTIONS: group ${group.id} of version ` +
            `${version.id} is EXCLUSIVE and holds several ${repeated} components.`,
        );
      }
      for (const element of group.elements) {
        const where = `of element ${element.id} in group ${group.id} of version ${version.id}`;
        const { conditions = {} } = element;
        const standing = componentOf(element, 'SUBSCRIPTION') ?? componentOf(element, 'CAPACITY');
        if (standing !== undefined && Object.values(conditions).some((c) => c !== undefined)) {
          return refuse(
            `ETP-SEM-013 SUBSCRIPTION_WITH_CONDITION: the ${standing.dimension} ${where} has ` +
              'conditions.',
          );
        }
        if (group.composition !== 'SUM' && componentOf(element, 'DEMAND') !== undefined) {
          return refuse(
            `ETP-SEM-040 DEMAND_OUTSIDE_SUM_GROUP: the DEMAND ${where} sits in a group that is ` +
              `${group.composition}, not SUM.`,
          );
        }
        const stated = element.priceComponents.flatMap((c): PriceValue[] =>
          c.dimension === 'ENERGY' ? energyPrices(c).map(({ price }) => price) : [c.price],
        );
        const malformed = stated.findIndex((price) => price !== null && !isDecimalString(price));
        if (malformed >= 0) {
          return refuse(
            `Price ${stated[malformed]} ${where} is not a decimal string (specification §3.2).`,
          );
        }
        const tiers = componentOf(element, 'ENERGY')?.consumptionTiers;
        if (tiers !== undefined) {
          const bound = tiers.steps.find(
            (s) => s.upToKwh !== undefined && !isDecimalString(s.upToKwh),
          );
          if (bound !== undefined) {
            return refuse(
              `Tier bound ${bound.upToKwh} ${where} is not a decimal string (specification §3.2).`,
            );
          }
          const [misplaced] = misplacedTiers(tiers);
          if (misplaced !== undefined) {
            return refuse(
              `ETP-SEM-041 CONSUMPTION_TIER_BOUNDS: step ${misplaced.step} ${where}: ` +
                `${misplaced.reason}.`,
            );
          }
        }
        for (const window of element.conditions?.timeWindows ?? []) {
          const span = readWindow(window);
          if (typeof span === 'string') return refuse(windowRefusal(span, window, 'time', where));
        }
        const { publicHoliday } = conditions;
        if (publicHoliday !== undefined && !PUBLIC_HOLIDAY_STATUSES.includes(publicHoliday)) {
          return refuse(
            `Public holiday condition ${JSON.stringify(publicHoliday)} ${where} is not one of ` +
              `${PUBLIC_HOLIDAY_STATUSES.join(', ')} (specification §4.6).`,
          );
        }
        if (publicHoliday !== undefined && plan.publicHolidayCalendarId === undefined) {
          return refuse(
            `ETP-SEM-030 UNDECLARED_PUBLIC_HOLIDAY_CALENDAR: the public holiday condition ` +
              `${where} needs the plan's publicHolidayCalendarId, and the plan has none.`,
          );
        }
        for (const { from: first, to: end } of conditions.yearlyPeriods ?? []) {
          if (!isMonthDay(first) || !isMonthDay(end)) {
            return refuse(
              `Yearly period ${first} to ${end} ${where} does not hold MM-DD days ` +
                '(specification §3.3).',
            );
          }
          if (first === end) {
            return refuse(
              `ETP-SEM-029 EMPTY_YEARLY_PERIOD: yearly period ${first} to ${end} ${where} is ` +
                'empty: its bounds are the same day.',
            );
          }
        }
      }
    }
  }

  const zoned = (date: Temporal.PlainDate, minute: number): string =>
    zonedAt(date, minute, timeZone).toString();

  const intervals: ScheduleInterval[] = [];
  const gaps: ScheduleGap[] = [];
  const versionsUsed: TariffPlanVersion[] = [];
  const checkedPower = new Set<string>();

  for (let date = from; Temporal.PlainDate.compare(date, to) <= 0; date = date.add({ days: 1 })) {
    const lower = date.equals(from) ? dayStartsAt : 0;
    const upper = date.equals(to) ? dayStartsAt : MINUTES_PER_DAY;
    if (lower >= upper) continue;

    const version = effectiveVersion(plan, date);
    const versionPower = version?.parameters?.subscribedPowerKva;
    if (version !== undefined && terms?.subscribedPowerKva !== undefined) {
      if (!checkedPower.has(version.id)) {
        checkedPower.add(version.id);
        if (versionPower !== undefined && !samePower(versionPower, terms.subscribedPowerKva)) {
          return refuse(
            `ETP-SEM-016 SUBSCRIBED_POWER_MISMATCH: contract subscribed power ` +
              `${terms.subscribedPowerKva} kVA differs from ` +
              `${versionPower} kVA of version ${version.id}.`,
          );
        }
      }
    }

    const cuts = new Set([0, dayStartsAt, MINUTES_PER_DAY, lower, upper]);
    // Only the windows that can select a price of the resolved dimension: a cut
    // of the other direction at a skipped local time would be a gap in this one (§7.5).
    const priced = (version?.componentGroups.flatMap((g) => g.elements) ?? []).filter((element) =>
      element.priceComponents.some((c) => c.dimension === dimension),
    );
    const spans = priced.flatMap(({ conditions }) => [
      ...(conditions?.timeWindows ?? []).map(spanOf),
      ...(conditions?.contractTimeBand === undefined ? [] : (offPeakSpans ?? [])),
    ]);
    for (const span of spans) cuts.add(span.start).add(span.end);
    const points = [...cuts].filter((m) => m >= lower && m <= upper).sort((a, b) => a - b);

    const unsafe = points
      .map((minute) => ({ minute, kind: localTimeKind(date, minute, timeZone) }))
      .find((p) => p.kind !== undefined);
    if (unsafe !== undefined) {
      const local = zonedLocal(date, unsafe.minute);
      const tariffDay = unsafe.minute >= dayStartsAt ? date : date.subtract({ days: 1 });
      gaps.push({
        reason: 'AMBIGUOUS_LOCAL_TIME',
        start: zoned(date, lower),
        end: zoned(date, upper),
        detail:
          `Tariff day ${tariffDay}: boundary at local time ${local.toPlainDate()} ` +
          `${formatTime(unsafe.minute % MINUTES_PER_DAY)} is ${unsafe.kind} in ${timeZone}; ` +
          'OETM 0.1 defines no instant for it (Section 8.7), so the date is reported ' +
          'as a gap instead of guessed. Place window boundaries outside the DST transition.',
      });
      continue;
    }

    const publicHoliday = publicHolidayStatus(
      publicHolidayCalendars,
      plan.publicHolidayCalendarId ?? '',
      date.toString(),
    );
    let previous: Outcome | undefined;
    for (let k = 0; k + 1 < points.length; k++) {
      const span: Span = { start: points[k]!, end: points[k + 1]! };
      const tariffDay = span.start >= dayStartsAt ? date : date.subtract({ days: 1 });
      const scope: SelectionScope = {
        date,
        span,
        tariffDay: tariffDay.toString(),
        confirmed,
        publicHoliday,
        contract,
        offPeakSpans,
        dimension,
      };
      const outcome =
        version === undefined
          ? gap('NO_EFFECTIVE_VERSION', `No version of ${plan.id} is effective on ${date}.`)
          : price(version, scope);

      if (outcome.kind === 'interval') {
        const interval: ScheduleInterval = {
          ...outcome.interval,
          date: date.toString(),
          startTime: formatTime(span.start),
          endTime: formatTime(span.end),
          start: zoned(date, span.start),
          end: zoned(date, span.end),
        };
        const last = intervals.at(-1);
        if (last !== undefined && sameSlot(last, interval)) {
          intervals[intervals.length - 1] = {
            ...last,
            endTime: interval.endTime,
            end: interval.end,
          };
        } else {
          intervals.push(interval);
          if (version !== undefined && !versionsUsed.includes(version)) versionsUsed.push(version);
        }
      } else {
        const sameAsPrevious =
          previous?.kind === 'gap' &&
          previous.reason === outcome.reason &&
          previous.detail === outcome.detail;
        if (sameAsPrevious) {
          gaps[gaps.length - 1] = { ...gaps.at(-1)!, end: zoned(date, span.end) };
        } else {
          gaps.push({
            reason: outcome.reason,
            start: zoned(date, span.start),
            end: zoned(date, span.end),
            detail: `Tariff day ${tariffDay}: ${outcome.detail}`,
          });
        }
      }
      previous = outcome;
    }
  }

  const span = {
    start: zonedAt(from, dayStartsAt, timeZone),
    end: zonedAt(to, dayStartsAt, timeZone),
  };
  const effective = effectiveSpans(plan, span);
  const { subscriptions, powerCharges } = chargesOf(effective);
  const conditionalCredits = creditsOf(effective);
  const schedule: ResolvedScheduleDocument = {
    specVersion: SPEC_VERSION,
    tariffId: plan.id,
    currency: plan.currency,
    timeZone,
    priceBasis: plan.priceBasis,
    ...(dimension === 'FEED_IN_ENERGY' ? { dimension } : {}),
    period: { start: span.start.toString(), end: span.end.toString() },
    intervals,
    versionIds: versionsUsed.map((v) => v.id),
    subscriptions,
    ...(powerCharges.length === 0 ? {} : { powerCharges }),
    ...(conditionalCredits.length === 0 ? {} : { conditionalCredits }),
    gaps,
  };
  return {
    kind: 'resolved',
    schedule,
    unknownCharges: [
      ...unknownPrices('UNKNOWN_SUBSCRIPTION_PRICE', 'subscriptions', subscriptions),
      ...unknownPrices('UNKNOWN_POWER_PRICE', 'powerCharges', powerCharges),
    ],
  };
}

/** The component of an element for a dimension, at most one (ETP-SEM-014). */
const componentOf = <D extends PriceDimension>(element: TariffElement, dimension: D) =>
  element.priceComponents.find(
    (c): c is Extract<PriceComponent, { dimension: D }> => c.dimension === dimension,
  );

interface ZonedSpan {
  readonly start: Temporal.ZonedDateTime;
  readonly end: Temporal.ZonedDateTime;
}

/** A version and the part of the resolved period over which it is effective. */
interface EffectiveSpan {
  readonly version: TariffPlanVersion;
  readonly start: string;
  readonly end: string;
}

/**
 * Every version effective in `[start, end)`, over the part of its effective
 * range that the period covers, ordered by start (§7.5). A version starts at
 * local midnight, as for energy, whatever the calendar's day start (§8.1),
 * and counts even when its energy could not be priced.
 */
function effectiveSpans(plan: TariffPlan, { start, end }: ZonedSpan): EffectiveSpan[] {
  const midnight = (date: LocalDate) => zonedAt(Temporal.PlainDate.from(date), 0, plan.timeZone);
  const spans = plan.versions.flatMap((version) => {
    const { from, to } = version.effective;
    const effectiveFrom = midnight(from);
    const effectiveTo = to === undefined ? end : midnight(to);
    const clipped = {
      start: Temporal.ZonedDateTime.compare(effectiveFrom, start) > 0 ? effectiveFrom : start,
      end: Temporal.ZonedDateTime.compare(effectiveTo, end) < 0 ? effectiveTo : end,
    };
    return Temporal.ZonedDateTime.compare(clipped.start, clipped.end) < 0
      ? [{ version, ...clipped }]
      : [];
  });
  spans.sort((a, b) => Temporal.ZonedDateTime.compare(a.start, b.start));
  return spans.map((s) => ({ ...s, start: s.start.toString(), end: s.end.toString() }));
}

/**
 * The SUBSCRIPTION charges of the period, and its CAPACITY and DEMAND prices
 * (§7.5), in document order within a version. The conditions of §7.2 do not
 * matter: a subscription or a capacity has none (ETP-SEM-013), and those of a
 * demand select its measurements (§4.7.1). So a `FIRST_MATCH` group gives its
 * first component of a dimension and the others all of theirs.
 */
function chargesOf(spans: readonly EffectiveSpan[]) {
  const subscriptions: ScheduleSubscription[] = [];
  const powerCharges: SchedulePowerCharge[] = [];
  for (const { version, start, end } of spans) {
    const subscribedPowerKva = version.parameters?.subscribedPowerKva;
    for (const group of version.componentGroups) {
      const selected = new Set<PriceDimension>();
      for (const element of group.elements) {
        for (const component of element.priceComponents) {
          const { dimension } = component;
          if (dimension === 'ENERGY' || dimension === 'FEED_IN_ENERGY') continue;
          if (group.composition === 'FIRST_MATCH' && selected.has(dimension)) continue;
          selected.add(dimension);
          const { price, period, proration } = component;
          const charge: ScheduleSubscription = {
            versionId: version.id,
            groupId: group.id,
            elementId: element.id,
            price,
            period,
            ...(proration === undefined ? {} : { proration }),
            ...(subscribedPowerKva === undefined ? {} : { subscribedPowerKva }),
            start,
            end,
          };
          if (dimension === 'SUBSCRIPTION') subscriptions.push(charge);
          else powerCharges.push({ dimension, powerUnit: component.powerUnit, ...charge });
        }
      }
    }
  }
  return { subscriptions, powerCharges };
}

/** The conditional credits of the versions, as written: whether one is granted is not known here (§4.9). */
const creditsOf = (spans: readonly EffectiveSpan[]): ScheduleConditionalCredit[] =>
  spans.flatMap(({ version, start, end }) =>
    (version.conditionalCredits ?? []).map((credit) => ({
      versionId: version.id,
      credit,
      start,
      end,
    })),
  );

/** One finding per charge whose price the plan does not know (§9.4). */
const unknownPrices = (
  code: 'UNKNOWN_SUBSCRIPTION_PRICE' | 'UNKNOWN_POWER_PRICE',
  member: 'subscriptions' | 'powerCharges',
  charges: readonly (ScheduleSubscription | SchedulePowerCharge)[],
): UnmappedFeature[] =>
  charges.flatMap((charge, i) =>
    charge.price === null
      ? [
          {
            code,
            category: 'MISSING_DATA' as const,
            source: charge.elementId,
            path: `/${member}/${i}`,
            detail:
              `Version ${charge.versionId} charges an unknown amount per ` +
              `${'powerUnit' in charge ? `${charge.powerUnit} per ` : ''}${charge.period}.`,
          },
        ]
      : [],
  );

/** How a gap names each dimension. */
const ENERGY_NAMES = {
  ENERGY: 'energy',
  FEED_IN_ENERGY: 'feed-in energy',
} as const satisfies Record<EnergyDimension, string>;

/** What the selection of one span reads. */
interface SelectionScope {
  /** The local date the span lies on; spans never cross local midnight (§7.1). */
  readonly date: Temporal.PlainDate;
  readonly span: Span;
  readonly tariffDay: LocalDate;
  readonly confirmed: ConfirmedValue;
  /** Status of `date` in the plan's public holiday calendar, or why it is unknown. */
  readonly publicHoliday: ReturnType<typeof publicHolidayStatus>;
  readonly contract: Contract | undefined;
  readonly offPeakSpans: readonly Span[] | undefined;
  readonly dimension: EnergyDimension;
}

/** An element whose conditions all hold, with its price for the resolved dimension. */
interface Match {
  readonly element: TariffElement;
  readonly price: PriceValue | ConsumptionTiers;
  readonly calendarValue?: CalendarValue;
}

/**
 * The price of a span for the resolved dimension (§7.3): the groups add up in document order; the
 * first gap met wins, then the first selected price that is not known, in
 * document order; no contribution at all is a
 * `NO_APPLICABLE_COMPONENT` gap, never a zero price.
 */
function price(version: TariffPlanVersion, scope: SelectionScope): Outcome {
  const matches: (Match & { readonly groupId: string })[] = [];
  for (const group of version.componentGroups) {
    const selected = select(group, version, scope);
    if ('kind' in selected) return selected;
    matches.push(...selected.map((m) => ({ ...m, groupId: group.id })));
  }
  if (matches.length === 0) {
    return gap(
      'NO_APPLICABLE_COMPONENT',
      `no ${ENERGY_NAMES[scope.dimension]} component of ${version.id} applies.`,
    );
  }
  const contributions: IntervalContribution[] = [];
  for (const { groupId, element, price: stated } of matches) {
    const where = `element ${element.id} of ${version.id}`;
    const price =
      stated !== null && typeof stated === 'object'
        ? tierPrice(stated, scope.contract, where)
        : stated;
    if (price !== null && typeof price === 'object') return price;
    if (price === null) {
      return gap(
        'UNKNOWN_PRICE',
        `${where} has an unknown ${ENERGY_NAMES[scope.dimension]} price.`,
      );
    }
    contributions.push({ groupId, elementId: element.id, price });
  }
  const calendarValue = matches.find((m) => m.calendarValue !== undefined)?.calendarValue;
  return {
    kind: 'interval',
    interval: {
      pricePerKwh: addDecimalStrings(contributions.map((c) => c.price)),
      versionId: version.id,
      contributions,
      ...(calendarValue === undefined ? {} : { calendarValue }),
    },
  };
}

/**
 * The price a contract's declared consumption selects, or the gap of a price
 * that depends on what is consumed (§4.7.2).
 */
function tierPrice(
  tiers: ConsumptionTiers,
  contract: Contract | undefined,
  where: string,
): PriceValue | Gap {
  if (tiers.selection !== 'DECLARED_ANNUAL') {
    return gap(
      'PRICE_DEPENDS_ON_CONSUMPTION',
      `${where} is priced by tiers of metered consumption.`,
    );
  }
  const declared = contract?.parameters.declaredAnnualConsumptionKwh;
  return declared === undefined
    ? gap(
        'MISSING_CONTRACT_PARAMETER',
        `${where} needs the contract's declared annual consumption; none given.`,
      )
    : tierOf(tiers, declared).price;
}

/** The matching elements of a group for the resolved dimension of the span (§7.2), or a gap. */
function select(
  group: ComponentGroup,
  version: TariffPlanVersion,
  scope: SelectionScope,
): readonly Match[] | Gap {
  const matches: Match[] = [];
  let candidates = 0;
  for (const element of group.elements) {
    const energy = element.priceComponents.find(
      (c): c is Extract<PriceComponent, { dimension: EnergyDimension }> =>
        c.dimension === scope.dimension,
    );
    if (energy === undefined) continue;
    candidates++;
    const evaluated = evaluate(element, scope);
    if (evaluated === undefined) continue;
    if ('kind' in evaluated) return evaluated;
    matches.push({ element, price: energy.consumptionTiers ?? energy.price, ...evaluated });
    if (group.composition === 'FIRST_MATCH') break;
  }
  if (matches.length === 0 && candidates > 0 && group.composition !== 'SUM') {
    return gap(
      'NO_APPLICABLE_COMPONENT',
      `no ${ENERGY_NAMES[scope.dimension]} component of ${version.id} applies.`,
    );
  }
  if (matches.length > 1 && group.composition === 'EXCLUSIVE') {
    return gap(
      'AMBIGUOUS_COMPONENTS',
      `components ${matches.map((m) => m.element.id).join(', ')} of ${version.id} all apply.`,
    );
  }
  return matches;
}

/**
 * Tests an element's conditions in the order calendar value, yearly
 * periods, days of the week, time windows, public holiday, contract time band
 * (§7.2), stopping at the first that
 * does not hold (undefined). A missing input is a gap, never a false
 * condition. The season, the day of the week and the public holiday are those of the span's local
 * date, never of its tariff day (§4.6).
 */
function evaluate(
  element: TariffElement,
  scope: SelectionScope,
): { readonly calendarValue?: CalendarValue } | Gap | undefined {
  const { calendarValue, yearlyPeriods, daysOfWeek, timeWindows, publicHoliday, contractTimeBand } =
    element.conditions ?? {};
  let observed: CalendarValue | undefined;
  if (calendarValue !== undefined) {
    const day = scope.tariffDay;
    const value = scope.confirmed(calendarValue.calendarId, day);
    if (value === undefined) {
      return gap(
        'MISSING_CALENDAR_VALUE',
        `no ${calendarValue.calendarId} observation for ${day}.`,
      );
    }
    if (typeof value === 'object' && 'unconfirmed' in value) {
      return gap(
        'MISSING_CALENDAR_VALUE',
        value.conflict === undefined
          ? `${calendarValue.calendarId} observation for ${day} is ${value.unconfirmed}, ` +
              'not CONFIRMED.'
          : `${calendarValue.calendarId} observations for ${day} conflict ` +
              `(${value.conflict}), so the day is UNKNOWN, not CONFIRMED.`,
      );
    }
    if (typeof value === 'object') {
      return gap(
        'MISSING_CALENDAR_VALUE',
        `${calendarValue.calendarId} observed "${value.undeclared}" for ${day}, which the plan ` +
          'does not declare (ETP-SEM-020).',
      );
    }
    if (value !== calendarValue.value) return undefined;
    observed = { calendar: calendarValue.calendarId, calendarDay: day, value };
  }
  if (yearlyPeriods !== undefined && !yearlyPeriods.some((p) => yearlyPeriodHolds(p, scope.date))) {
    return undefined;
  }
  if (daysOfWeek !== undefined && !daysOfWeek.includes(DAYS_OF_WEEK[scope.date.dayOfWeek - 1]!)) {
    return undefined;
  }
  if (timeWindows !== undefined && !timeWindows.some((w) => covers([spanOf(w)], scope.span))) {
    return undefined;
  }
  if (publicHoliday !== undefined) {
    if (typeof scope.publicHoliday === 'object') {
      return gap('MISSING_PUBLIC_HOLIDAY_CALENDAR', scope.publicHoliday.unknown);
    }
    if (publicHoliday !== scope.publicHoliday) return undefined;
  }
  if (contractTimeBand !== undefined) {
    if (scope.offPeakSpans === undefined) {
      return gap(
        'MISSING_CONTRACT_PARAMETER',
        scope.contract === undefined
          ? `component ${element.id} needs the contract off-peak windows; no contract given.`
          : `component ${element.id} needs the contract off-peak windows; none given.`,
      );
    }
    const isOffPeak = covers(scope.offPeakSpans, scope.span);
    if ((contractTimeBand === 'OFF_PEAK') !== isOffPeak) return undefined;
  }
  return observed === undefined ? {} : { calendarValue: observed };
}

function gap(reason: ScheduleGap['reason'], detail: string): Gap {
  return { kind: 'gap', reason, detail };
}

function effectiveVersion(
  plan: TariffPlan,
  date: Temporal.PlainDate,
): TariffPlanVersion | undefined {
  return plan.versions.find(
    (v) =>
      Temporal.PlainDate.compare(Temporal.PlainDate.from(v.effective.from), date) <= 0 &&
      (v.effective.to === undefined ||
        Temporal.PlainDate.compare(date, Temporal.PlainDate.from(v.effective.to)) < 0),
  );
}

function sameSlot(a: ScheduleInterval, b: ScheduleInterval): boolean {
  return (
    a.date === b.date &&
    a.end === b.start &&
    a.versionId === b.versionId &&
    a.pricePerKwh === b.pricePerKwh &&
    a.contributions.length === b.contributions.length &&
    a.contributions.every(
      (c, i) =>
        c.groupId === b.contributions[i]!.groupId &&
        c.elementId === b.contributions[i]!.elementId &&
        c.price === b.contributions[i]!.price,
    ) &&
    a.calendarValue?.calendar === b.calendarValue?.calendar &&
    a.calendarValue?.calendarDay === b.calendarValue?.calendarDay &&
    a.calendarValue?.value === b.calendarValue?.value
  );
}

/** Whether `value` is a `MM-DD` day of some year; 2000, a leap year, has them all. */
function isMonthDay(value: string): boolean {
  return /^\d{2}-\d{2}$/.test(value) && parseLocalDate(`2000-${value}`) !== undefined;
}

/** Whether `span` lies inside one of `spans`. */
function covers(spans: readonly Span[], span: Span): boolean {
  return spans.some((s) => s.start <= span.start && span.end <= s.end);
}

type WindowFault = 'MALFORMED' | 'EMPTY';

/**
 * A window as the span of one local date it covers; `MALFORMED` when a bound
 * is not `HH:MM` (§3.3), `EMPTY` when its start is not earlier than its end,
 * `24:00` read as the end of the date (ETP-SEM-012). A window never wraps
 * midnight: one that crosses it is written as two windows.
 */
function readWindow(window: TimeWindow): Span | WindowFault {
  const start = parseTime(window.start);
  const end = parseTime(window.end);
  if (start === undefined || end === undefined) return 'MALFORMED';
  return start < end ? { start, end } : 'EMPTY';
}

/** The span of a window that {@link resolve} has already checked with {@link readWindow}. */
function spanOf(window: TimeWindow): Span {
  const span = readWindow(window);
  if (typeof span === 'string') throw new Error(`unchecked ${span} window`);
  return span;
}

/** The refusal for a window `readWindow` cannot read; `where` locates it in the plan. */
function windowRefusal(fault: WindowFault, window: TimeWindow, kind: string, where = ''): string {
  const shown = `${kind} window ${window.start}–${window.end}${where === '' ? '' : ` ${where}`}`;
  return fault === 'MALFORMED'
    ? `${shown[0]!.toUpperCase()}${shown.slice(1)} is not an HH:MM window (specification §3.3).`
    : `ETP-SEM-012 EMPTY_TIME_WINDOW: ${shown} is empty: its start is not earlier than its end ` +
        '(a window that crosses midnight is written as two windows).';
}

function formatTime(minutes: number): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** Local date-time of `date` at `minute` of the day; 1440 is 00:00 of the next date. */
function zonedLocal(date: Temporal.PlainDate, minute: number): Temporal.PlainDateTime {
  const day = minute === MINUTES_PER_DAY ? date.add({ days: 1 }) : date;
  const m = minute % MINUTES_PER_DAY;
  return day.toPlainDateTime(new Temporal.PlainTime(Math.floor(m / 60), m % 60));
}

/** Local `date` at `minute` of the day; 1440 is 00:00 of the next date. */
function zonedAt(date: Temporal.PlainDate, minute: number, timeZone: string) {
  return zonedLocal(date, minute).toZonedDateTime(timeZone, { disambiguation: 'compatible' });
}

/**
 * Whether the local date-time at `minute` of `date` does not exist (spring
 * gap) or occurs twice (autumn overlap) in `timeZone`; undefined when it maps
 * to exactly one instant.
 */
function localTimeKind(
  date: Temporal.PlainDate,
  minute: number,
  timeZone: string,
): 'nonexistent' | 'repeated' | undefined {
  const local = zonedLocal(date, minute);
  const earlier = local.toZonedDateTime(timeZone, { disambiguation: 'earlier' });
  const later = local.toZonedDateTime(timeZone, { disambiguation: 'later' });
  if (earlier.epochNanoseconds === later.epochNanoseconds) return undefined;
  return earlier.toPlainDateTime().equals(local) ? 'repeated' : 'nonexistent';
}

function samePower(a: string, b: string): boolean {
  try {
    return new Decimal(a).equals(new Decimal(b));
  } catch {
    return a === b;
  }
}
