import type {
  CalendarObservationSnapshot,
  ObservationStatus,
} from '../domain/calendar-observation.ts';
import { mergeObservationSnapshots } from '../domain/calendar-observation.ts';
import { addDecimalStrings, isDecimalString, isPercentage } from '../domain/decimal-string.ts';
import { energyPrices, misplacedTiers, tierOf } from '../domain/consumption-tiers.ts';
import type { Contract, ContractTerms, ContractTimeWindow } from '../domain/contract.ts';
import { choiceOf, declaresChoice, undeclaredChoices } from '../domain/contract-options.ts';
import { overlappingWindows, windowHoldsOn, windowListsOf } from '../domain/contract-windows.ts';
import { lossless, partial, unsupported } from '../domain/conversion.ts';
import type { ConversionResult, UnmappedFeature } from '../domain/conversion.ts';
import {
  isImplementedSpecVersion,
  PRICE_SCOPE_PARTS,
  SPEC_VERSION,
} from '../domain/pivot-common.ts';
import { contradictoryBounds, formulaDecimals, repeatedTerms } from '../domain/price-formula.ts';
import { COMPOSITION_RULES, compositionViolations } from '../domain/plan-composition.ts';
import { type UsedVersion, versionsUsedDuring } from '../domain/effective-versions.ts';
import { SELECTION_RULES, selectionViolations } from '../domain/plan-selection.ts';
import type {
  IntervalContribution,
  ResolvedScheduleDocument,
  ScheduleGap,
  ScheduleInterval,
  ScheduleConditionalCredit,
  SchedulePowerCharge,
  SchedulePriceConflict,
  ScheduleSubscription,
} from '../domain/resolved-schedule.ts';
import {
  PUBLIC_HOLIDAY_STATUSES,
  publicHolidayCalendarRefusal,
  publicHolidayStatus,
  type PublicHolidayCalendar,
} from '../domain/public-holiday-calendar.ts';
import {
  anniversary,
  CONTRACT_DATE_RULES,
  contractBounds,
  contractDateViolations,
  contractRange,
  powerMismatches,
  datedTerms,
} from '../domain/contract-dates.ts';
import {
  ageInMonths,
  ageRange,
  canStandTogether,
  conditionsNotStanding,
  isEmptyAge,
} from '../domain/standing-conditions.ts';
import {
  boundInstant,
  type EpochRange,
  intersection,
  isEmpty,
  overlap,
  zoneOf,
} from '../domain/effective-range.ts';
import { parseLocalDate } from '../domain/tariff-day-range.ts';
import { DAYS_OF_WEEK, ENERGY_DIMENSIONS } from '../domain/tariff-plan.ts';
import type {
  ComponentGroup,
  ConsumptionTiers,
  ContractAge,
  EnergyDimension,
  PriceComponent,
  PriceDimension,
  PriceFormula,
  TariffConditions,
  TariffElement,
  TariffPlan,
  TariffPlanVersion,
} from '../domain/tariff-plan.ts';
import type {
  DecimalString,
  LocalDate,
  PriceValue,
  TimeWindow,
  YearlyPeriod,
} from '../domain/pivot-common.ts';
import type {
  PriceIndexSnapshot,
  PriceSourceRanking,
  PriceViewChoice,
} from '../domain/price-index.ts';
import { yearlyPeriodHolds } from '../domain/yearly-period.ts';
import { gapWarning } from './gap-warning.ts';
import {
  cutAtIndexValues,
  type FollowedIndexes,
  type IndexSeriesById,
  indexSeries,
  priceOfFormula,
  sameIndexValues,
  type Stretch,
  weakestStatus,
} from './index-values.ts';
import { priceSourcesFault } from './combine-price-sources.ts';
import { priceViewFault } from './price-view.ts';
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
   * Plans of other parties whose prices are added to those of `plan`, such as
   * the network tariff of the delivery point (specification §7.6). Each is
   * resolved against its own versions. With a contract, they are exactly the
   * plans it names.
   */
  readonly complementaryPlans?: readonly TariffPlan[];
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
   * Snapshots of the indexes the plans' formulas follow, matched by `index.id`
   * (specification §4.7.3, §6.5). What `priceIndexView` does not use is a
   * `MISSING_INDEX_VALUE` gap.
   */
  readonly priceIndexSnapshots?: readonly PriceIndexSnapshot[];
  /**
   * The RFC 3339 instant the index values are used at; the instant replayed for
   * a replay. Snapshots retrieved later are left out, and an expired value gives
   * no price, unless its interval has ended (specification §4.7.3). Required
   * when a value to use has an `expiresAt`, and by the `PLANNING` view
   * (ETP-SEM-079); never read from a clock.
   */
  readonly pricesUsedAt?: string;
  /**
   * The view the index values are taken through (specification §6.5.5):
   * `CONFIRMED_ONLY`, the default, or `PLANNING`, which also uses provisional and
   * forecast values and marks each price and subscription they give with a
   * `priceStatus`. A schedule with one is for planning only (ETP-SEM-062).
   */
  readonly priceIndexView?: PriceViewChoice;
  /**
   * The sources accepted for the indexes, in order of preference, and what to do
   * where they confirm different prices (specification §6.5.6). One ranking serves
   * every index. Required when an index has snapshots of several sources
   * (ETP-SEM-063); when given, it must rank them all.
   */
  readonly priceIndexSources?: PriceSourceRanking;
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
  'pricePerKwh' | 'priceStatus' | 'versionId' | 'contributions' | 'calendarValue'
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
 * Intrinsic checks (the decimal grammar of every price, every plan and
 * contract time window under ETP-SEM-012, and the rules of `SELECTION_RULES`,
 * without which a price would be chosen silently) cover the whole plan, every version
 * and dimension whatever the period; only context-dependent rules such as
 * ETP-SEM-016 are limited to the versions effective during the period (§7.1,
 * §7.4). This is not a full validation: use `validatePivotSemantics`.
 *
 * A version takes effect at the bound its plan states (§8.1): the start of a
 * local date, or an instant, even inside a tariff day that started before
 * (Tempo 00:00-06:00 slice). The calendar value of that day does not change.
 *
 * Deterministic: reads neither the clock nor any random source.
 */
export function resolvePlan(request: PlanResolutionRequest): PlanResolutionResult {
  const { contract, implementedExtensions = [], dimension = 'ENERGY' } = request;
  if (!ENERGY_DIMENSIONS.includes(dimension)) {
    return unsupported([
      `Dimension ${JSON.stringify(dimension)} is not ENERGY or FEED_IN_ENERGY (specification §7.5).`,
    ]);
  }
  const named = contract?.complementaryPlanIds ?? [];
  const plans = [
    request.plan,
    // In the contract's order, so that the schedule does not depend on the caller's.
    ...(request.complementaryPlans ?? []).toSorted(
      (a, b) => named.indexOf(a.id) - named.indexOf(b.id),
    ),
  ] as const;
  for (const plan of plans) {
    if (isImplementedSpecVersion(plan.specVersion, SPEC_VERSION)) continue;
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
  for (const plan of plans) {
    const unimplemented = (plan.requiredExtensions ?? []).filter(
      (namespace) => !implementedExtensions.includes(namespace),
    );
    if (unimplemented.length === 0) continue;
    return unsupported([
      `ETP-SEM-002 UNSUPPORTED_REQUIRED_EXTENSION: plan ${plan.id}: ` +
        unimplemented
          .map((namespace) => `required extension ${namespace} is not implemented by the consumer`)
          .join('; ') +
        '.',
    ]);
  }
  const [plan, ...complementary] = plans;
  if (contract !== undefined && contract.tariffPlanId !== plan.id) {
    return unsupported([
      `ETP-SEM-015 CONTRACT_PLAN_MISMATCH: the contract subscribes to ${contract.tariffPlanId}, ` +
        `not to ${plan.id}.`,
    ]);
  }
  const incompatible = compositionViolations(plan, complementary, contract);
  if (incompatible.length > 0) {
    return unsupported(
      incompatible.map(({ code, detail }) => `${code} ${COMPOSITION_RULES[code]}: ${detail}.`),
    );
  }
  const otherZone = request.observations.find((s) => s.timeZone !== plan.timeZone);
  if (otherZone !== undefined) {
    return unsupported([
      `ETP-SEM-019 OBSERVATION_TIME_ZONE_MISMATCH: the ${otherZone.calendar} snapshot is in ` +
        `${otherZone.timeZone}, the plan ${plan.id} in ${plan.timeZone}.`,
    ]);
  }
  for (const { calendar, days } of request.observations) {
    const other = days.find((day) => day.calendar !== calendar);
    if (other === undefined) continue;
    return unsupported([
      `ETP-SEM-017 OBSERVATION_CALENDAR_MISMATCH: the ${calendar} snapshot holds a day of ` +
        `${other.calendar} (${other.tariffDay}).`,
    ]);
  }
  const publicHolidayCalendars = (request.publicHolidayCalendars ?? []).filter(({ id }) =>
    plans.some((p) => p.publicHolidayCalendarId === id),
  );
  const holidayRefusal = publicHolidayCalendarRefusal(publicHolidayCalendars);
  if (holidayRefusal !== undefined) return unsupported([holidayRefusal]);
  let lookups: readonly ConfirmedValue[];
  try {
    lookups = plans.map((p) => confirmedValues(request.observations, p));
  } catch (error) {
    return unsupported([`Calendar observations cannot be combined: ${(error as Error).message}`]);
  }
  const undeclared = new Map<string, string>();
  const confirmed = lookups.map((lookup): ConfirmedValue => (calendarId, tariffDay) => {
    const value = lookup(calendarId, tariffDay);
    if (typeof value === 'object' && 'undeclared' in value) {
      undeclared.set(
        `${calendarId} ${tariffDay}`,
        `ETP-SEM-020 UNDECLARED_OBSERVED_VALUE: ${calendarId} observed "${value.undeclared}" ` +
          `for ${tariffDay}, which the plan does not declare; the day is not priced.`,
      );
    }
    return value;
  });
  let usedAt: Temporal.Instant | undefined;
  try {
    usedAt =
      request.pricesUsedAt === undefined ? undefined : Temporal.Instant.from(request.pricesUsedAt);
  } catch {
    return unsupported([`pricesUsedAt ${request.pricesUsedAt} is not an instant.`]);
  }
  const { priceIndexView: view = { name: 'CONFIRMED_ONLY' } } = request;
  const viewFault = priceViewFault(view);
  if (viewFault !== undefined) {
    return unsupported([`priceIndexView: ${viewFault} (specification §6.5.5).`]);
  }
  const { priceIndexSources: sources } = request;
  const sourcesFault = sources === undefined ? undefined : priceSourcesFault(sources);
  if (sourcesFault !== undefined) {
    return unsupported([`priceIndexSources: ${sourcesFault} (specification §6.5.6).`]);
  }
  const followed = indexSeries(plans, request.priceIndexSnapshots ?? [], {
    view,
    ...(usedAt === undefined ? {} : { usedAt }),
    ...(sources === undefined ? {} : { sources }),
  });
  if ('refusal' in followed) return unsupported([followed.refusal]);
  const resolution = resolve(
    plans.map((p, i) => ({
      plan: p,
      confirmed: confirmed[i]!,
      publicHolidayCalendars: publicHolidayCalendars.filter(
        ({ id }) => id === p.publicHolidayCalendarId,
      ),
    })),
    contract,
    { period: request.period, dimension, indexes: followed },
  );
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

/** A plan to price and the calendars it reads. */
interface PlanInput {
  readonly plan: TariffPlan;
  readonly confirmed: ConfirmedValue;
  readonly publicHolidayCalendars: readonly PublicHolidayCalendar[];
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
  inputs: readonly PlanInput[],
  contract: Contract | undefined,
  {
    period,
    dimension,
    indexes: {
      series: indexes,
      snapshotIds: priceIndexSnapshotIds,
      usedAt: pricesUsedAt,
      view: priceIndexView,
      sources: priceIndexSources,
      conflicts = [],
    },
  }: {
    readonly period: TariffDayPeriod;
    readonly dimension: EnergyDimension;
    readonly indexes: FollowedIndexes;
  },
): Resolution {
  const refuse = (warning: string): Resolution => ({ kind: 'refused', warning });

  const plans = inputs.map(({ plan }) => plan);
  const plan = plans[0]!;
  const several = plans.find((p) => p.calendarReferences.length > 1);
  if (several !== undefined) {
    return refuse(
      `ETP-SEM-026 SEVERAL_CALENDAR_REFERENCES: plan ${several.id} declares ` +
        `${several.calendarReferences.length} calendar references; OETM 0.1 resolves a plan with ` +
        'at most one (one period start, one calendar value per interval).',
    );
  }
  for (const p of plans) {
    for (const { id, effective } of p.versions) {
      const bad = [effective.from, effective.to].find(
        (bound) => bound !== undefined && boundInstant(bound, zoneOf(p)) === undefined,
      );
      if (bad !== undefined) {
        return refuse(
          `Effective bound ${bad} of version ${id} of plan ${p.id} is neither a local date nor ` +
            'an instant to the minute with its offset (specification §3.3).',
        );
      }
    }
    const [choice] = selectionViolations(p);
    if (choice !== undefined) {
      const { code, path, detail } = choice;
      return refuse(`${code} ${SELECTION_RULES[code]}: plan ${p.id}, ${path}: ${detail}.`);
    }
  }
  const [reference, ...others] = plans.flatMap((p) => p.calendarReferences);
  const otherReference = others.find(
    (r) => r.calendarId !== reference?.calendarId || r.dayStartsAt !== reference.dayStartsAt,
  );
  if (otherReference !== undefined) {
    return refuse(
      `ETP-SEM-026 SEVERAL_CALENDAR_REFERENCES: the plans read calendars ` +
        `${reference?.calendarId} (day start ${reference?.dayStartsAt}) and ` +
        `${otherReference.calendarId} (day start ${otherReference.dayStartsAt}); OETM 0.1 ` +
        'resolves plans together with at most one.',
    );
  }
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

  for (const { id, contractTimeBands = [], contractOptions = [] } of plans) {
    for (const [name, declared] of [
      ['time band', contractTimeBands],
      ['contract option', contractOptions],
    ] as const) {
      const repeated = repeatedId(declared);
      if (repeated !== undefined) {
        return refuse(
          `ETP-SEM-095 DUPLICATE_CONTRACT_DECLARATION: plan ${id} declares the ${name} ` +
            `${repeated} more than once.`,
        );
      }
    }
  }

  const subscription = readContract(contract, timeZone);
  if (typeof subscription === 'string') return refuse(subscription);
  const [unknownChoice] = plans.flatMap((p) =>
    subscription.dated.flatMap(({ terms }) =>
      undeclaredChoices(terms, p).map((choice) => ({ ...choice, planId: p.id })),
    ),
  );
  if (unknownChoice !== undefined) {
    const { planId, optionId, value } = unknownChoice;
    return refuse(
      `ETP-SEM-097 UNKNOWN_CONTRACT_CHOICE: the contract chooses ${JSON.stringify(value)} for ` +
        `option ${optionId}, which is not one of its values in plan ${planId}.`,
    );
  }

  for (const { plan: owner, version } of plans.flatMap((p) =>
    p.versions.map((v) => ({ plan: p, version: v })),
  )) {
    for (const group of version.componentGroups) {
      for (const { id, conditions: { contractAge } = {} } of group.elements) {
        if (contractAge === undefined) continue;
        const where = `of element ${id} in group ${group.id} of version ${version.id}`;
        const malformed = [contractAge.from, contractAge.to].find(
          (age) => age !== undefined && ageInMonths(age) === undefined,
        );
        if (malformed !== undefined) {
          return refuse(
            `Contract age ${malformed} ${where} is not 1 to 9999 whole years or months (specification §4.6).`,
          );
        }
        if (isEmptyAge(ageRange(contractAge))) {
          return refuse(
            `ETP-SEM-092 EMPTY_CONTRACT_AGE: the contract age from ${contractAge.from} to ` +
              `${contractAge.to} ${where} is empty.`,
          );
        }
      }
      const repeated = (['SUBSCRIPTION', 'CAPACITY'] as const).find((dimension) => {
        const standing = group.elements.filter((e) => componentOf(e, dimension));
        return standing.some((element, i) =>
          standing
            .slice(0, i)
            .some((earlier) => canStandTogether(earlier.conditions, element.conditions)),
        );
      });
      if (group.composition === 'EXCLUSIVE' && repeated !== undefined) {
        return refuse(
          `ETP-SEM-027 SEVERAL_EXCLUSIVE_SUBSCRIPTIONS: group ${group.id} of version ` +
            `${version.id} is EXCLUSIVE and holds several ${repeated} components that apply together.`,
        );
      }
      for (const element of group.elements) {
        const where = `of element ${element.id} in group ${group.id} of version ${version.id}`;
        const { conditions = {} } = element;
        const standing = componentOf(element, 'SUBSCRIPTION') ?? componentOf(element, 'CAPACITY');
        const [refused] = conditionsNotStanding(conditions);
        if (standing !== undefined && refused !== undefined) {
          return refuse(
            `ETP-SEM-013 SUBSCRIPTION_WITH_CONDITION: the ${standing.dimension} ${where} has ` +
              `a ${refused} condition.`,
          );
        }
        if (group.composition !== 'SUM' && componentOf(element, 'DEMAND') !== undefined) {
          return refuse(
            `ETP-SEM-040 DEMAND_OUTSIDE_SUM_GROUP: the DEMAND ${where} sits in a group that is ` +
              `${group.composition}, not SUM.`,
          );
        }
        const stated = element.priceComponents.flatMap((c): PriceValue[] => {
          if (c.priceFormula !== undefined) {
            return formulaDecimals(c.priceFormula).map(({ value }) => value);
          }
          return c.dimension === 'ENERGY' ? energyPrices(c).map(({ price }) => price) : [c.price];
        });
        const malformed = stated.findIndex((price) => price !== null && !isDecimalString(price));
        if (malformed >= 0) {
          return refuse(
            `Price ${stated[malformed]} ${where} is not a decimal string (specification §3.2).`,
          );
        }
        for (const { priceFormula } of element.priceComponents) {
          if (priceFormula === undefined) continue;
          const [repeated] = repeatedTerms(priceFormula);
          if (repeated !== undefined) {
            return refuse(
              `ETP-SEM-075 REPEATED_INDEX_TERM: index ` +
                `${priceFormula.terms[repeated]!.indexId} has several terms in a formula ${where}.`,
            );
          }
          if (contradictoryBounds(priceFormula)) {
            return refuse(
              `ETP-SEM-076 CONTRADICTORY_PRICE_BOUNDS: minimum ${priceFormula.minimum} is above ` +
                `maximum ${priceFormula.maximum} in a formula ${where}.`,
            );
          }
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
        const badRate = element.priceComponents.find(
          ({ vatRatePercent: rate }) => rate !== undefined && !isPercentage(rate),
        );
        if (badRate !== undefined) {
          return refuse(
            `VAT rate ${badRate.vatRatePercent} ${where} is not a percentage from 0 to 100 ` +
              '(specification §9.3).',
          );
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
        if (publicHoliday !== undefined && owner.publicHolidayCalendarId === undefined) {
          return refuse(
            `ETP-SEM-030 UNDECLARED_PUBLIC_HOLIDAY_CALENDAR: the public holiday condition ` +
              `${where} needs the plan's publicHolidayCalendarId, and the plan has none.`,
          );
        }
        const periodFault = yearlyPeriodFault(conditions.yearlyPeriods, where);
        if (periodFault !== undefined) return refuse(periodFault);
        const { namedTimeBand, contractOption } = conditions;
        if (contractOption !== undefined && !declaresChoice(owner, contractOption)) {
          return refuse(
            `ETP-SEM-096 UNDECLARED_CONTRACT_OPTION: the option ${contractOption.optionId} with ` +
              `value ${contractOption.value} ${where} is not one of the plan's contractOptions.`,
          );
        }
        if (
          namedTimeBand !== undefined &&
          !(owner.contractTimeBands ?? []).some(({ id }) => id === namedTimeBand)
        ) {
          return refuse(
            `ETP-SEM-094 UNDECLARED_TIME_BAND: the named time band ${namedTimeBand} ${where} is ` +
              "not one of the plan's contractTimeBands.",
          );
        }
      }
    }
  }

  const used = versionsUsedDuring(plans, period);
  const [mismatch] = contract === undefined ? [] : powerMismatches(contract, used.flat(), timeZone);
  if (mismatch !== undefined) {
    return refuse(
      `ETP-SEM-016 SUBSCRIBED_POWER_MISMATCH: contract subscribed power ${mismatch.power} kVA ` +
        `differs from ${mismatch.declared} kVA of version ${mismatch.versionId}.`,
    );
  }

  const zoned = (date: Temporal.PlainDate, minute: number): string =>
    zonedAt(date, minute, timeZone).toString();

  const intervals: ScheduleInterval[] = [];
  const gaps: ScheduleGap[] = [];
  const versionsUsed: TariffPlanVersion[] = [];

  const periodSpan = {
    start: zonedAt(from, dayStartsAt, timeZone),
    end: zonedAt(to, dayStartsAt, timeZone),
  };

  for (let date = from; Temporal.PlainDate.compare(date, to) <= 0; date = date.add({ days: 1 })) {
    const lower = date.equals(from) ? dayStartsAt : 0;
    const upper = date.equals(to) ? dayStartsAt : MINUTES_PER_DAY;
    if (lower >= upper) continue;

    const covered: EpochRange = {
      start: zonedAt(date, lower, timeZone).epochMilliseconds,
      end: zonedAt(date, upper, timeZone).epochMilliseconds,
    };
    // Several versions of a plan when one starts inside the date.
    const versionsOfDate = used.flat().filter(({ range }) => overlap(range, covered));

    const cuts = new Set([0, dayStartsAt, MINUTES_PER_DAY, lower, upper]);
    // Only the windows that can select a price of the resolved dimension: a cut
    // of the other direction at a skipped local time would be a gap in this one (§7.5).
    const priced = versionsOfDate
      .flatMap(({ version }) => version.componentGroups)
      .flatMap((g) => g.elements)
      .filter((element) => componentOf(element, dimension) !== undefined);
    const termsOfDate = subscription.dated.filter(({ range }) => overlap(range, covered));
    const spans = priced.flatMap(({ conditions }) => [
      ...(conditions?.timeWindows ?? []).map(spanOf),
      ...bandsRead(conditions).flatMap((band) =>
        termsOfDate.flatMap(({ bands }) => bandSpans(bands.get(band), date) ?? []),
      ),
    ]);
    // Where the prices or the contract change, which may be inside a span.
    const changes = [
      ...[...versionsOfDate, ...termsOfDate].flatMap(({ range }) => [range.start, range.end]),
      ...priced.flatMap(({ conditions }) => {
        const held = subscription.ageSpan(conditions?.contractAge);
        return held === undefined ? [] : [held.start, held.end];
      }),
    ];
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

    const publicHolidays = inputs.map((input) =>
      publicHolidayStatus(
        input.publicHolidayCalendars,
        input.plan.publicHolidayCalendarId ?? '',
        date.toString(),
      ),
    );
    let previous: Outcome | undefined;
    for (let k = 0; k + 1 < points.length; k++) {
      const span: Span = { start: points[k]!, end: points[k + 1]! };
      const tariffDay = span.start >= dayStartsAt ? date : date.subtract({ days: 1 });
      const whole: Stretch = {
        start: zonedAt(date, span.start, timeZone).epochMilliseconds,
        end: zonedAt(date, span.end, timeZone).epochMilliseconds,
      };
      const stretches = cutAtChanges(whole, changes, timeZone).flatMap((piece) => {
        const versions = used.map(
          (dated) =>
            dated.find(({ range }) => range.start <= piece.start && piece.start < range.end)
              ?.version,
        );
        const terms = subscription.dated.find(
          ({ range }) => range.start <= piece.start && piece.start < range.end,
        );
        const selection = selectAll(
          inputs.map((input, p) => ({
            plan: input.plan,
            version: versions[p],
            scope: {
              date,
              span,
              tariffDay: tariffDay.toString(),
              confirmed: input.confirmed,
              publicHoliday: publicHolidays[p]!,
              subscription,
              terms,
              instant: piece.start,
              dimension,
            },
          })),
        );
        const parts =
          selection.kind === 'gap'
            ? [piece]
            : cutAtIndexValues(piece, formulasOf(selection.matches), indexes);
        return parts.map((stretch) => ({ stretch, selection, version: versions[0] }));
      });
      for (const { stretch, selection, version } of stretches) {
        const outcome =
          selection.kind === 'gap' ? selection : price(selection, { stretch, indexes });
        // The bounds of the span are wall-clock times of the plan; those inside it are instants.
        const startsSpan = stretch.start === whole.start;
        const endsSpan = stretch.end === whole.end;
        const at = (instant: number) =>
          Temporal.Instant.fromEpochMilliseconds(instant).toZonedDateTimeISO(timeZone);
        const start = startsSpan ? zoned(date, span.start) : at(stretch.start).toString();
        const end = endsSpan ? zoned(date, span.end) : at(stretch.end).toString();
        if (outcome.kind === 'interval') {
          const interval: ScheduleInterval = {
            ...outcome.interval,
            date: date.toString(),
            startTime: formatTime(startsSpan ? span.start : minuteOfDay(at(stretch.start))),
            // The time the last minute leads to, which a clock change at the end hides (§7.5).
            endTime: formatTime(endsSpan ? span.end : minuteOfDay(at(stretch.end - 60_000)) + 1),
            start,
            end,
          };
          const last = intervals.at(-1);
          if (last !== undefined && sameSlot(last, interval)) {
            intervals[intervals.length - 1] = { ...last, endTime: interval.endTime, end };
          } else {
            intervals.push(interval);
            if (version !== undefined && !versionsUsed.includes(version))
              versionsUsed.push(version);
          }
        } else {
          const sameAsPrevious =
            previous?.kind === 'gap' &&
            previous.reason === outcome.reason &&
            previous.detail === outcome.detail;
          if (sameAsPrevious) {
            gaps[gaps.length - 1] = { ...gaps.at(-1)!, end };
          } else {
            gaps.push({
              reason: outcome.reason,
              start,
              end,
              detail: `Tariff day ${tariffDay}: ${outcome.detail}`,
            });
          }
        }
        previous = outcome;
      }
    }
  }

  const priceIndexConflicts = conflictsIn(periodSpan, conflicts);
  const effective = effectiveSpans(plans, used, subscription.range, timeZone);
  const { subscriptions, powerCharges } = chargesOf(effective, subscription, indexes);
  const conditionalCredits = creditsOf(effective);
  const complementaryPlanIds = plans.slice(1).map(({ id }) => id);
  const covered = plans.filter((p) => speaksOf(p, dimension)).flatMap((p) => p.priceScope ?? []);
  const schedule: ResolvedScheduleDocument = {
    specVersion: SPEC_VERSION,
    tariffId: plan.id,
    currency: plan.currency,
    timeZone,
    priceBasis: plan.priceBasis,
    ...(dimension === 'FEED_IN_ENERGY' ? { dimension } : {}),
    ...(covered.length === 0
      ? {}
      : { priceScope: PRICE_SCOPE_PARTS.filter((part) => covered.includes(part)) }),
    ...(complementaryPlanIds.length === 0 ? {} : { complementaryPlanIds }),
    period: { start: periodSpan.start.toString(), end: periodSpan.end.toString() },
    intervals,
    versionIds: versionsUsed.map((v) => v.id),
    subscriptions,
    ...(powerCharges.length === 0 ? {} : { powerCharges }),
    ...(conditionalCredits.length === 0 ? {} : { conditionalCredits }),
    ...(priceIndexSnapshotIds === undefined ? {} : { priceIndexSnapshotIds }),
    ...(pricesUsedAt === undefined ? {} : { pricesUsedAt }),
    ...(priceIndexView === undefined ? {} : { priceIndexView }),
    ...(priceIndexSources === undefined ? {} : { priceIndexSources }),
    ...(priceIndexConflicts.length === 0 ? {} : { priceIndexConflicts }),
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

/** The parts of the conflicts inside the period. */
function conflictsIn(
  { start, end }: ZonedSpan,
  conflicts: readonly SchedulePriceConflict[],
): SchedulePriceConflict[] {
  const [from, to] = [start.toInstant(), end.toInstant()];
  return conflicts.flatMap((conflict) => {
    const starts = Temporal.Instant.from(conflict.start);
    const ends = Temporal.Instant.from(conflict.end);
    if (Temporal.Instant.compare(ends, from) <= 0 || Temporal.Instant.compare(starts, to) >= 0) {
      return [];
    }
    return [
      {
        ...conflict,
        start: (Temporal.Instant.compare(starts, from) < 0 ? from : starts).toString(),
        end: (Temporal.Instant.compare(ends, to) > 0 ? to : ends).toString(),
      },
    ];
  });
}

/** The component of an element for a dimension, at most one (ETP-SEM-014). */
const componentOf = <D extends PriceDimension>(element: TariffElement, dimension: D) =>
  element.priceComponents.find(
    (c): c is Extract<PriceComponent, { dimension: D }> => c.dimension === dimension,
  );

const versionPrices = ({ componentGroups }: TariffPlanVersion, dimension: EnergyDimension) =>
  componentGroups.some((g) => g.elements.some((e) => componentOf(e, dimension) !== undefined));

/** Whether some version of the plan prices the dimension. */
const prices = (plan: TariffPlan, dimension: EnergyDimension) =>
  plan.versions.some((version) => versionPrices(version, dimension));

/**
 * Whether the scope of a plan holds for a direction of energy (§7.6): that of a
 * plan which prices the direction, and, for the energy consumed, that of a
 * plan of fees alone. A plan says nothing about a direction it leaves out.
 */
const speaksOf = (plan: TariffPlan, dimension: EnergyDimension) =>
  prices(plan, dimension) || (dimension === 'ENERGY' && !prices(plan, 'FEED_IN_ENERGY'));

interface ZonedSpan {
  readonly start: Temporal.ZonedDateTime;
  readonly end: Temporal.ZonedDateTime;
}

/** A version and the part of the resolved period over which it is effective. */
interface EffectiveSpan {
  /** The id of the version's plan, when it is a complementary one (§7.6). */
  readonly owner: { readonly tariffId?: string };
  readonly version: TariffPlanVersion;
  readonly range: EpochRange;
  readonly timeZone: string;
}

/** The parameters of a contract over a range, its windows read as spans. */
interface SubscriptionTerms {
  readonly terms: ContractTerms;
  readonly range: EpochRange;
  /** Windows by band; a band that the contract does not state is absent. */
  readonly bands: ReadonlyMap<string, readonly BandWindow[]>;
}

/** A window of the contract, read. */
interface BandWindow {
  readonly window: ContractTimeWindow;
  readonly span: Span;
}

/** The key of the off-peak windows in the bands; the ids of plans are never empty. */
const OFF_PEAK_BAND = '';

/** The first id that a list of declarations holds twice, if any. */
const repeatedId = (declared: readonly { readonly id: string }[]): string | undefined =>
  declared.find(({ id }, i) => declared.findIndex((d) => d.id === id) < i)?.id;

/** The bands of the contract that the conditions of an element read. */
const bandsRead = ({ contractTimeBand, namedTimeBand }: TariffConditions = {}): string[] => [
  ...(contractTimeBand === undefined ? [] : [OFF_PEAK_BAND]),
  ...(namedTimeBand === undefined ? [] : [namedTimeBand]),
];

/**
 * The windows of a band on a date, or `undefined` when the contract states none
 * for it: a band without a window on a date is not a band without hours (§5.2).
 */
function bandSpans(
  windows: readonly BandWindow[] | undefined,
  date: Temporal.PlainDate,
): Span[] | undefined {
  const spans = (windows ?? [])
    .filter(({ window }) => windowHoldsOn(window, date))
    .map(({ span }) => span);
  return spans.length === 0 ? undefined : spans;
}

/** What a resolution reads of a contract; without one, every parameter is unknown. */
interface Subscription {
  readonly given: boolean;
  /** When it holds; always, without a contract. */
  readonly range: EpochRange;
  readonly dated: readonly SubscriptionTerms[];
  /**
   * When an age condition holds, or `undefined` when the contract states no
   * commencement to count from. Without a condition, always.
   */
  readonly ageSpan: (age: ContractAge | undefined) => EpochRange | undefined;
}

const ALWAYS: EpochRange = { start: -Infinity, end: Infinity };

/** Reads a contract in the zone of its plan, or says why it is refused. */
function readContract(contract: Contract | undefined, timeZone: string): Subscription | string {
  const commencement = contract?.commencement;
  const ageSpan: Subscription['ageSpan'] = (age) => {
    if (age === undefined) return ALWAYS;
    if (commencement === undefined) return undefined;
    const { from, to } = ageRange(age);
    return {
      start: anniversary(commencement, from, timeZone),
      end: to === Infinity ? Infinity : anniversary(commencement, to, timeZone),
    };
  };
  if (contract === undefined) return { given: false, range: ALWAYS, dated: [], ageSpan };
  const malformed = contractBounds(contract).find((b) => boundInstant(b, timeZone) === undefined);
  if (malformed !== undefined) {
    return (
      `Contract date ${malformed} is neither a local date nor an instant to the minute with its ` +
      'offset (specification §3.3).'
    );
  }
  const [violation] = contractDateViolations(contract, timeZone);
  if (violation !== undefined) {
    const { code, detail } = violation;
    return `${code} ${CONTRACT_DATE_RULES[code]}: ${detail}.`;
  }
  const dated: SubscriptionTerms[] = [];
  for (const { terms, range } of datedTerms(contract, timeZone)) {
    const declared = terms.declaredAnnualConsumptionKwh;
    const bands = new Map<string, readonly BandWindow[]>();
    for (const { name, windows, at } of windowListsOf(terms)) {
      const read: BandWindow[] = [];
      for (const window of windows) {
        const span = readWindow(window);
        if (typeof span === 'string') return windowRefusal(span, window, name);
        const fault = yearlyPeriodFault(window.yearlyPeriods, `of a ${name} window`);
        if (fault !== undefined) return fault;
        read.push({ window, span });
      }
      const [overlapping] = overlappingWindows(windows);
      if (overlapping !== undefined) {
        const { start, end } = windows[overlapping.window]!;
        return (
          `ETP-SEM-093 OVERLAPPING_CONTRACT_WINDOWS: ${name} window ${start}–${end} overlaps ` +
          'another window of the same band.'
        );
      }
      bands.set(at.length === 1 ? OFF_PEAK_BAND : String(at[1]), read);
    }
    if (declared !== undefined && (!isDecimalString(declared) || declared.startsWith('-'))) {
      return (
        `Contract declared annual consumption ${declared} is not a decimal string of zero or more ` +
        '(specification §5).'
      );
    }
    dated.push({ terms, range, bands });
  }
  return { given: true, range: contractRange(contract, timeZone), dated, ageSpan };
}

/**
 * The stretch, cut at the instants given. A stretch cut this way is also
 * cut at a clock change, so that the local times of each part run forward (§7.5).
 */
function cutAtChanges(
  { start, end }: Stretch,
  instants: readonly number[],
  timeZone: string,
): Stretch[] {
  const inside = (instant: number) => instant > start && instant < end;
  const cuts = new Set(instants.filter(inside));
  if (cuts.size === 0) return [{ start, end }];
  const change = Temporal.Instant.fromEpochMilliseconds(start)
    .toZonedDateTimeISO(timeZone)
    .getTimeZoneTransition('next')?.epochMilliseconds;
  if (change !== undefined && inside(change)) cuts.add(change);
  const points = [start, ...[...cuts].sort((a, b) => a - b), end];
  return points.slice(1).map((point, i) => ({ start: points[i]!, end: point }));
}

/**
 * Every version effective in the period while the contract holds, over the
 * part of its effective range that both cover, ordered by start (§7.5). A version starts at
 * its own bound, as for energy, whatever the calendar's day start (§8.1),
 * and counts even when its energy could not be priced. The versions of a
 * complementary plan, after the first, carry its id (§7.6).
 */
function effectiveSpans(
  plans: readonly TariffPlan[],
  used: readonly (readonly UsedVersion[])[],
  contract: EpochRange,
  timeZone: string,
): EffectiveSpan[] {
  return used
    .flatMap((versions, p) =>
      versions.map(({ version, range }) => ({
        version,
        owner: p === 0 ? {} : { tariffId: plans[p]!.id },
        range: intersection(range, contract),
        timeZone,
      })),
    )
    .filter(({ range }) => !isEmpty(range))
    .sort((a, b) => a.range.start - b.range.start);
}

/** The parts of `range` that none of `taken` covers, in order. */
const remaining = (range: EpochRange, taken: readonly EpochRange[]): EpochRange[] =>
  taken.reduce<EpochRange[]>(
    (left, other) =>
      left.flatMap((part) =>
        !overlap(part, other)
          ? [part]
          : [
              { start: part.start, end: other.start },
              { start: other.end, end: part.end },
            ].filter(({ start, end }) => start < end),
      ),
    [range],
  );

/** A range of a schedule, as the zoned date-times it writes. */
const zonedRange = ({ start, end }: EpochRange, timeZone: string) => {
  const at = (instant: number) =>
    Temporal.Instant.fromEpochMilliseconds(instant).toZonedDateTimeISO(timeZone).toString();
  return { start: at(start), end: at(end) };
};

/**
 * The SUBSCRIPTION charges of the period, and its CAPACITY and DEMAND prices
 * (§7.5), in time order, then in document order. Each is listed over the time
 * its conditions hold, all of which depend on the contract (ETP-SEM-013); the
 * conditions of a demand select its measurements (§4.7.1) and are not read. A
 * `FIRST_MATCH` group gives its first component of a dimension at each instant
 * and the others all of theirs. When the contract does not say what a condition
 * needs, the charge is listed with an unknown price, once in a group of which one
 * element at most applies. A subscription that follows an index gives one charge
 * per value, in time order.
 */
function chargesOf(
  spans: readonly EffectiveSpan[],
  subscription: Subscription,
  indexes: IndexSeriesById,
) {
  const subscriptions: ScheduleSubscription[] = [];
  const powerCharges: SchedulePowerCharge[] = [];
  for (const { version, owner, range, timeZone } of spans) {
    const subscribedPowerKva = version.parameters?.subscribedPowerKva;
    for (const group of version.componentGroups) {
      const taken = new Map<PriceDimension, EpochRange[]>();
      for (const element of group.elements) {
        for (const component of element.priceComponents) {
          const { dimension } = component;
          if (dimension === 'ENERGY' || dimension === 'FEED_IN_ENERGY') continue;
          const earlier = taken.get(dimension) ?? [];
          // The conditions of a peak say which measurements count, not when it is charged (§4.7.1).
          const standing = dimension === 'DEMAND' ? {} : element.conditions;
          const applying = standingStretches(range, standing, subscription);
          if (group.composition !== 'SUM') {
            const taking =
              group.composition === 'FIRST_MATCH' ? applying : applying.filter((s) => !s.isKnown);
            taken.set(dimension, [...earlier, ...taking]);
          }
          const { vatRatePercent, period, proration } = component;
          const charge: Omit<ScheduleSubscription, 'start' | 'end' | 'price'> = {
            ...owner,
            versionId: version.id,
            groupId: group.id,
            elementId: element.id,
            ...(vatRatePercent === undefined ? {} : { vatRatePercent }),
            period,
            ...(proration === undefined ? {} : { proration }),
            ...(subscribedPowerKva === undefined ? {} : { subscribedPowerKva }),
          };
          const parts = applying.flatMap(({ isKnown, ...stretch }) =>
            remaining(stretch, earlier).map((part) => ({ part, isKnown })),
          );
          for (const { part, isKnown } of parts) {
            const price = isKnown ? (component.price ?? null) : null;
            const dated = { ...charge, price, ...zonedRange(part, timeZone) };
            if (component.priceFormula !== undefined && isKnown) {
              subscriptions.push(...indexedCharges(dated, component.priceFormula, indexes));
            } else if (dimension === 'SUBSCRIPTION') subscriptions.push(dated);
            else powerCharges.push({ dimension, powerUnit: component.powerUnit, ...dated });
          }
        }
      }
    }
  }
  // Several values of an index, or ages of the contract, within one version would break the order
  // by start (ETP-SEM-028).
  const byStart = (a: { readonly start: string }, b: { readonly start: string }) =>
    Temporal.ZonedDateTime.compare(a.start, b.start);
  return {
    subscriptions: subscriptions.toSorted(byStart),
    powerCharges: powerCharges.toSorted(byStart),
  };
}

interface StandingStretch extends EpochRange {
  /** Whether the contract states all that the conditions read. */
  readonly isKnown: boolean;
}

/**
 * The parts of `range` in which the conditions of a standing charge hold, or
 * may hold as far as the contract says. Parameters that change without
 * changing the answer do not cut a part.
 */
function standingStretches(
  range: EpochRange,
  { contractAge, contractOption }: TariffConditions = {},
  { dated, ageSpan }: Subscription,
): StandingStretch[] {
  const aged = ageSpan(contractAge);
  const isAgeKnown = aged !== undefined;
  const within = intersection(range, aged ?? range);
  if (within.start >= within.end) return [];
  if (contractOption === undefined) return [{ ...within, isKnown: isAgeKnown }];
  const { optionId, value } = contractOption;
  const choices =
    dated.length === 0
      ? [{ ...within, choice: undefined }]
      : dated.map((d) => ({
          ...intersection(within, d.range),
          choice: choiceOf(d.terms, optionId),
        }));
  return choices.reduce<StandingStretch[]>((stretches, { start, end, choice }) => {
    if (start >= end || (choice !== undefined && choice !== value)) return stretches;
    const isKnown = isAgeKnown && choice !== undefined;
    const last = stretches.at(-1);
    return last !== undefined && last.end === start && last.isKnown === isKnown
      ? [...stretches.slice(0, -1), { ...last, end }]
      : [...stretches, { start, end, isKnown }];
  }, []);
}

/** A charge cut where its index changes value, `null` where the index has none (§7.5). */
function indexedCharges(
  charge: ScheduleSubscription,
  formula: PriceFormula,
  indexes: IndexSeriesById,
): ScheduleSubscription[] {
  const [from, to] = [charge.start, charge.end].map((t) => Temporal.ZonedDateTime.from(t));
  const whole = { start: from!.epochMilliseconds, end: to!.epochMilliseconds };
  const zoned = (instant: number) =>
    Temporal.Instant.fromEpochMilliseconds(instant).toZonedDateTimeISO(from!.timeZoneId).toString();
  const charges: ScheduleSubscription[] = [];
  for (const stretch of cutAtIndexValues(whole, [formula], indexes)) {
    const found = priceOfFormula(formula, stretch, indexes);
    const priced = 'missing' in found ? { price: null } : found;
    const last = charges.at(-1);
    const isSame =
      last !== undefined &&
      last.price === priced.price &&
      last.priceStatus === ('missing' in found ? undefined : found.priceStatus) &&
      sameIndexValues(last.indexValues, 'missing' in found ? [] : found.indexValues);
    if (isSame) charges[charges.length - 1] = { ...last, end: zoned(stretch.end) };
    else {
      charges.push({
        ...charge,
        ...priced,
        start: zoned(stretch.start),
        end: zoned(stretch.end),
      });
    }
  }
  return charges;
}

/** The conditional credits of the versions, as written: whether one is granted is not known here (§4.9). */
const creditsOf = (spans: readonly EffectiveSpan[]): ScheduleConditionalCredit[] =>
  spans.flatMap(({ version, owner, range, timeZone }) =>
    (version.conditionalCredits ?? []).map((credit) => ({
      ...owner,
      versionId: version.id,
      credit,
      ...zonedRange(range, timeZone),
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
              `Version ${charge.versionId} ` +
              `${charge.tariffId === undefined ? '' : `of ${charge.tariffId} `}charges an unknown amount per ` +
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
  readonly subscription: Subscription;
  /** The parameters that hold at `instant`, `undefined` when none is given for it. */
  readonly terms: SubscriptionTerms | undefined;
  /** The first instant priced: no condition changes after it. */
  readonly instant: number;
  readonly dimension: EnergyDimension;
}

/** An element whose conditions all hold, with its price for the resolved dimension. */
interface Match {
  readonly element: TariffElement;
  readonly price: PriceValue | ConsumptionTiers | PriceFormula;
  readonly vatRatePercent?: DecimalString;
  readonly calendarValue?: CalendarValue;
}

/** One of the plans priced together, on the span its scope describes. */
interface PricedPlan {
  readonly plan: TariffPlan;
  /** The version effective on the span's date. */
  readonly version: TariffPlanVersion | undefined;
  readonly scope: SelectionScope;
}

/** An element selected in one of the plans, and where it comes from. */
type OwnedMatch = Match &
  Pick<IntervalContribution, 'groupId' | 'tariffId'> & { readonly version: TariffPlanVersion };

/** The elements that price a span, at least one, before their prices are read. */
interface Selection {
  readonly kind: 'selection';
  readonly matches: readonly OwnedMatch[];
  /** The version of the resolved plan. */
  readonly version: TariffPlanVersion;
  readonly terms: ContractTerms | undefined;
  readonly dimension: EnergyDimension;
}

/**
 * The elements that price a span for the resolved dimension (§7.3, §7.6): the
 * groups of every plan select theirs in document order, and the first gap met
 * wins; no element at all is a `NO_APPLICABLE_COMPONENT` gap, never a zero price.
 * Every plan needs an effective version, or the span is a gap: a charge
 * whose price is not known for the date is never left out of the sum.
 */
function selectAll(priced: readonly PricedPlan[]): Selection | Gap {
  const effective: (PricedPlan & { readonly version: TariffPlanVersion })[] = [];
  const { subscription, terms, date } = priced[0]!.scope;
  if (subscription.given && terms === undefined) {
    return gap('NO_EFFECTIVE_CONTRACT', `the contract does not hold on ${date}.`);
  }
  for (const { plan, version, scope } of priced) {
    if (version === undefined) {
      return gap('NO_EFFECTIVE_VERSION', `No version of ${plan.id} is effective on ${scope.date}.`);
    }
    effective.push({ plan, version, scope });
  }
  const matches: OwnedMatch[] = [];
  for (const [p, { plan, version, scope }] of effective.entries()) {
    const owner = p === 0 ? {} : { tariffId: plan.id };
    // A feed-in price the plan drops is unstated, never zero; an energy price may give way to fees (§7.6).
    if (
      scope.dimension === 'FEED_IN_ENERGY' &&
      prices(plan, scope.dimension) &&
      !versionPrices(version, scope.dimension)
    ) {
      return gap(
        'NO_APPLICABLE_COMPONENT',
        `no ${ENERGY_NAMES[scope.dimension]} component of ${version.id} applies.`,
      );
    }
    for (const group of version.componentGroups) {
      const selected = select(group, version, scope);
      if ('kind' in selected) return selected;
      matches.push(...selected.map((m) => ({ ...m, ...owner, version, groupId: group.id })));
    }
  }
  const {
    version,
    scope: { dimension },
  } = effective[0]!;
  if (matches.length === 0) {
    const ids = effective.map(({ version: v }) => v.id).join(', ');
    return gap(
      'NO_APPLICABLE_COMPONENT',
      `no ${ENERGY_NAMES[dimension]} component of ${ids} applies.`,
    );
  }
  return { kind: 'selection', matches, version, terms: terms?.terms, dimension };
}

const isFormula = (price: Match['price']): price is PriceFormula =>
  price !== null && typeof price === 'object' && 'terms' in price;

const formulasOf = (matches: readonly Match[]): PriceFormula[] =>
  matches.map(({ price }) => price).filter(isFormula);

/**
 * The price of a stretch of a span over which every index keeps its value: the
 * sum of the selected prices, or the reason of the first one, in document
 * order, that is not known (§7.3).
 */
function price(
  { matches, version: first, terms, dimension }: Selection,
  { stretch, indexes }: { readonly stretch: Stretch; readonly indexes: IndexSeriesById },
): Outcome {
  const contributions: IntervalContribution[] = [];
  const statuses: ScheduleInterval['priceStatus'][] = [];
  for (const { groupId, element, price: stated, vatRatePercent, tariffId, version } of matches) {
    const where =
      `element ${element.id} of ${version.id}` + (tariffId === undefined ? '' : ` of ${tariffId}`);
    const priced = isFormula(stated)
      ? priceOfFormula(stated, stretch, indexes)
      : {
          price:
            stated !== null && typeof stated === 'object'
              ? tierPrice(stated, terms, where)
              : stated,
        };
    if ('missing' in priced) {
      return gap(
        'MISSING_INDEX_VALUE',
        `${where} follows index ${priced.missing}, which has no value to use.`,
      );
    }
    const { price } = priced;
    if (price !== null && typeof price === 'object') return price;
    if (price === null) {
      return gap('UNKNOWN_PRICE', `${where} has an unknown ${ENERGY_NAMES[dimension]} price.`);
    }
    if ('priceStatus' in priced) statuses.push(priced.priceStatus);
    contributions.push({
      groupId,
      elementId: element.id,
      price,
      ...('indexValues' in priced ? { indexValues: priced.indexValues } : {}),
      ...(vatRatePercent === undefined ? {} : { vatRatePercent }),
      ...(tariffId === undefined ? {} : { tariffId, versionId: version.id }),
    });
  }
  const priceStatus = weakestStatus(statuses);
  const calendarValue = matches.find((m) => m.calendarValue !== undefined)?.calendarValue;
  return {
    kind: 'interval',
    interval: {
      pricePerKwh: addDecimalStrings(contributions.map((c) => c.price)),
      ...(priceStatus === undefined ? {} : { priceStatus }),
      versionId: first.id,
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
  terms: ContractTerms | undefined,
  where: string,
): PriceValue | Gap {
  if (tiers.selection !== 'DECLARED_ANNUAL') {
    return gap(
      'PRICE_DEPENDS_ON_CONSUMPTION',
      `${where} is priced by tiers of metered consumption.`,
    );
  }
  const declared = terms?.declaredAnnualConsumptionKwh;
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
    const { vatRatePercent } = energy;
    matches.push({
      element,
      price: energy.priceFormula ?? energy.consumptionTiers ?? energy.price,
      ...(vatRatePercent === undefined ? {} : { vatRatePercent }),
      ...evaluated,
    });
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
 * periods, days of the week, time windows, contract option, public holiday,
 * contract time band, named time band, contract age (§7.2), stopping at the first that
 * does not hold (undefined). A missing input is a gap, never a false
 * condition. The season, the day of the week and the public holiday are those of the span's local
 * date, never of its tariff day (§4.6).
 */
function evaluate(
  element: TariffElement,
  scope: SelectionScope,
): { readonly calendarValue?: CalendarValue } | Gap | undefined {
  const {
    calendarValue,
    yearlyPeriods,
    daysOfWeek,
    timeWindows,
    contractOption,
    publicHoliday,
    contractTimeBand,
    namedTimeBand,
    contractAge,
  } = element.conditions ?? {};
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
  if (contractOption !== undefined) {
    const { optionId, value } = contractOption;
    const choice = scope.terms && choiceOf(scope.terms.terms, optionId);
    if (choice === undefined)
      return missingParameter(element, `choice for option ${optionId}`, scope);
    if (choice !== value) return undefined;
  }
  if (publicHoliday !== undefined) {
    if (typeof scope.publicHoliday === 'object') {
      return gap('MISSING_PUBLIC_HOLIDAY_CALENDAR', scope.publicHoliday.unknown);
    }
    if (publicHoliday !== scope.publicHoliday) return undefined;
  }
  if (contractTimeBand !== undefined) {
    const offPeak = bandSpans(scope.terms?.bands.get(OFF_PEAK_BAND), scope.date);
    if (offPeak === undefined) return missingWindows(element, OFF_PEAK_BAND, scope);
    if ((contractTimeBand === 'OFF_PEAK') !== covers(offPeak, scope.span)) return undefined;
  }
  if (namedTimeBand !== undefined) {
    const band = bandSpans(scope.terms?.bands.get(namedTimeBand), scope.date);
    if (band === undefined) return missingWindows(element, namedTimeBand, scope);
    if (!covers(band, scope.span)) return undefined;
  }
  if (contractAge !== undefined) {
    const held = scope.subscription.ageSpan(contractAge);
    if (held === undefined) return missingParameter(element, 'commencement', scope);
    if (scope.instant < held.start || scope.instant >= held.end) return undefined;
  }
  return observed === undefined ? {} : { calendarValue: observed };
}

/** The gap of a band the contract does not state, or states for other dates only. */
const missingWindows = (element: TariffElement, band: string, scope: SelectionScope): Gap => {
  const named = band === OFF_PEAK_BAND ? 'off-peak windows' : `windows of band ${band}`;
  return scope.terms?.bands.has(band)
    ? gap(
        'MISSING_CONTRACT_PARAMETER',
        `component ${element.id} needs the contract ${named}; none holds on ${scope.date}.`,
      )
    : missingParameter(element, named, scope);
};

/** The gap of a condition that reads what the contract does not state. */
const missingParameter = (
  { id }: TariffElement,
  parameter: string,
  { subscription }: SelectionScope,
): Gap =>
  gap(
    'MISSING_CONTRACT_PARAMETER',
    `component ${id} needs the contract ${parameter}; ` +
      `${subscription.given ? 'none' : 'no contract'} given.`,
  );

function gap(reason: ScheduleGap['reason'], detail: string): Gap {
  return { kind: 'gap', reason, detail };
}

function sameSlot(a: ScheduleInterval, b: ScheduleInterval): boolean {
  return (
    a.date === b.date &&
    a.end === b.start &&
    // Two parts of a repeated hour: one interval would end at a time before its start.
    a.startTime < b.endTime &&
    a.versionId === b.versionId &&
    a.pricePerKwh === b.pricePerKwh &&
    a.priceStatus === b.priceStatus &&
    a.contributions.length === b.contributions.length &&
    a.contributions.every(
      (c, i) =>
        c.tariffId === b.contributions[i]!.tariffId &&
        c.versionId === b.contributions[i]!.versionId &&
        c.groupId === b.contributions[i]!.groupId &&
        c.elementId === b.contributions[i]!.elementId &&
        c.price === b.contributions[i]!.price &&
        sameIndexValues(c.indexValues, b.contributions[i]!.indexValues),
    ) &&
    a.calendarValue?.calendar === b.calendarValue?.calendar &&
    a.calendarValue?.calendarDay === b.calendarValue?.calendarDay &&
    a.calendarValue?.value === b.calendarValue?.value
  );
}

/** Why the yearly periods are refused, if they are; `where` locates them. */
function yearlyPeriodFault(
  periods: readonly YearlyPeriod[] | undefined,
  where: string,
): string | undefined {
  for (const { from, to } of periods ?? []) {
    if (!isMonthDay(from) || !isMonthDay(to)) {
      return (
        `Yearly period ${from} to ${to} ${where} does not hold MM-DD days ` +
        '(specification §3.3).'
      );
    }
    if (from === to) {
      return (
        `ETP-SEM-029 EMPTY_YEARLY_PERIOD: yearly period ${from} to ${to} ${where} is ` +
        'empty: its bounds are the same day.'
      );
    }
  }
  return undefined;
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

/** Minutes from local midnight, as the clock shows them. */
const minuteOfDay = ({ hour, minute }: Temporal.ZonedDateTime) => hour * 60 + minute;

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
