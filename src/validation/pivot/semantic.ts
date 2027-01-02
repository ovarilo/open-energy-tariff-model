import type { TariffDayRange } from '../../domain/calendar-observation-provider.ts';
import type { CalendarObservationSnapshotDocument } from '../../domain/calendar-observation-snapshot.ts';
import type { Contract } from '../../domain/contract.ts';
import type { ConversionReport } from '../../domain/conversion-report.ts';
import type { PriceIndexSnapshot } from '../../domain/price-index.ts';
import type { PublicHolidayCalendar } from '../../domain/public-holiday-calendar.ts';
import type { ResolvedScheduleDocument } from '../../domain/resolved-schedule.ts';
import { compositionViolations } from '../../domain/plan-composition.ts';
import { periodRange, versionsUsedDuring } from '../../domain/effective-versions.ts';
import {
  duplicateDimensions,
  duplicateVersionIds,
  emptyEffectiveRanges,
  overlappingVersions,
  unknownCalendarValues,
} from '../../domain/plan-selection.ts';
import type { TariffPlan } from '../../domain/tariff-plan.ts';
import {
  contractRepeatedPlanRule,
  contractTimeWindowRule,
  contractWindowOverlapRule,
  scheduleRepeatedPlanRule,
  specVersionRule,
  timeZoneRule,
} from './semantic/document-rules.ts';
import {
  type DocumentRule,
  type PivotSemanticOptions,
  type RuleViolation,
  type SemanticFinding,
  toFinding,
} from './semantic/finding.ts';
import {
  annualConsumptionRule,
  calendarReferenceIdRule,
  consumptionTierRule,
  contractAgeRule,
  contractDeclarationRule,
  contractOptionRule,
  demandGroupRule,
  creditIdRule,
  elementIdRule,
  energyMixYearRule,
  exclusiveSubscriptionRule,
  groupIdRule,
  namedTimeBandRule,
  planTimeWindowRule,
  planYearlyPeriodRule,
  priceFormulaRule,
  publicHolidayConditionRule,
  requiredExtensionsRule,
  subdivisionCountryRule,
  subscriptionConditionRule,
  subscriptionPeriodRule,
} from './semantic/plan-rules.ts';
import {
  contractChoiceRule,
  contractDateRule,
  contractPlanRule,
  observationTimeZoneRule,
  subscribedPowerRule,
  undeclaredObservedValueRule,
} from './semantic/cross-document-rules.ts';
import {
  losslessWithLossRule,
  scheduleCoverageRule,
  scheduleCreditRule,
  scheduleSnapshotRule,
  scheduleIntervalOrderRule,
  scheduleLocalTimeRule,
  schedulePlanRule,
  scheduleSubscriptionRule,
  statusWithoutFindingRule,
} from './semantic/report-schedule-rules.ts';
import { priceObservationsRule } from './semantic/price-index-rules.ts';
import { publicHolidayCoverageRule } from './semantic/public-holiday-rules.ts';
import { conflictingDayRule, observationCalendarRule } from './semantic/snapshot-rules.ts';
import type { PivotDocumentKind, PivotDocuments } from './validate-document.ts';

export {
  jsonPointer,
  type PivotSemanticOptions,
  SEMANTIC_RULE_NAMES,
  type SemanticFinding,
} from './semantic/finding.ts';

/**
 * Semantic validation of Open Energy Tariff Model 0.1 documents (§13): the rules
 * the JSON Schemas cannot express. Inputs are schema-valid documents (see
 * `validatePivotDocument`); each one given is checked alone, then the
 * documents given together are checked against each other.
 */

/** The documents to check; any subset may be given. */
export interface PivotSemanticInput {
  readonly plan?: TariffPlan;
  /**
   * Plans used together with `plan` (§7.6). They are checked against it and
   * the contract, not alone: validate each as a `plan` of its own.
   */
  readonly complementaryPlans?: readonly TariffPlan[];
  readonly contract?: Contract;
  readonly snapshot?: CalendarObservationSnapshotDocument;
  readonly publicHolidayCalendar?: PublicHolidayCalendar;
  readonly priceIndexSnapshot?: PriceIndexSnapshot;
  readonly schedule?: ResolvedScheduleDocument;
  readonly report?: ConversionReport;
  /**
   * The tariff days the documents are used for (§7.4). The rules that depend on
   * the use then check only the versions effective during them (ETP-SEM-016)
   * and the observations of these days (ETP-SEM-018, ETP-SEM-020), as
   * `resolvePlan` does for its period. Without it, every version and every day
   * count. Document rules hold for the whole documents either way.
   */
  readonly usagePeriod?: TariffDayRange;
}

/** Rules that read several documents of the input together; their violations lie in `document`. */
interface CrossDocumentRule {
  readonly document: PivotDocumentKind;
  readonly run: (input: PivotSemanticInput) => readonly RuleViolation[];
}

/** Rules of each kind of document alone, in code order, as §13 "Applies to" lists them. */
const DOCUMENT_RULES: {
  readonly [K in PivotDocumentKind]: readonly DocumentRule<PivotDocuments[K]>[];
} = {
  'tariff-plan': [
    specVersionRule,
    requiredExtensionsRule,
    timeZoneRule,
    duplicateVersionIds,
    emptyEffectiveRanges,
    overlappingVersions,
    groupIdRule,
    elementIdRule,
    calendarReferenceIdRule,
    unknownCalendarValues,
    planTimeWindowRule,
    planYearlyPeriodRule,
    subscriptionConditionRule,
    duplicateDimensions,
    exclusiveSubscriptionRule,
    publicHolidayConditionRule,
    energyMixYearRule,
    demandGroupRule,
    consumptionTierRule,
    subscriptionPeriodRule,
    subdivisionCountryRule,
    annualConsumptionRule,
    creditIdRule,
    priceFormulaRule,
    contractAgeRule,
    namedTimeBandRule,
    contractDeclarationRule,
    contractOptionRule,
  ],
  contract: [
    specVersionRule,
    contractTimeWindowRule,
    contractRepeatedPlanRule,
    contractWindowOverlapRule,
  ],
  'calendar-observation-snapshot': [specVersionRule, timeZoneRule, observationCalendarRule],
  'public-holiday-calendar': [specVersionRule, publicHolidayCoverageRule],
  'price-index-snapshot': [specVersionRule, priceObservationsRule],
  'resolved-schedule': [
    specVersionRule,
    timeZoneRule,
    scheduleIntervalOrderRule,
    scheduleCoverageRule,
    scheduleSubscriptionRule,
    schedulePlanRule,
    scheduleRepeatedPlanRule,
    scheduleCreditRule,
    scheduleSnapshotRule,
    scheduleLocalTimeRule,
  ],
  'conversion-report': [specVersionRule, losslessWithLossRule, statusWithoutFindingRule],
};

/** The versions that count of the plan, then of each complementary one. */
const versionsUsed = ({ plan, complementaryPlans = [], usagePeriod }: PivotSemanticInput) =>
  versionsUsedDuring(plan === undefined ? [] : [plan, ...complementaryPlans], usagePeriod);

/** Rules over documents combined, or depending on their use: contract with plan, snapshot with plan, in code order. */
const CROSS_DOCUMENT_RULES: readonly CrossDocumentRule[] = [
  {
    document: 'contract',
    run: (input) =>
      input.contract && input.plan
        ? [
            ...contractPlanRule(input.contract, input.plan),
            ...subscribedPowerRule(input.contract, input.plan, versionsUsed(input)[0]!),
            ...contractDateRule(input.contract, input.plan),
            ...contractChoiceRule(input.contract, input.plan),
          ]
        : [],
  },
  {
    document: 'calendar-observation-snapshot',
    run: ({ snapshot, plan, usagePeriod }) =>
      snapshot && plan
        ? [
            ...observationTimeZoneRule(snapshot, plan),
            ...undeclaredObservedValueRule(snapshot, plan, usagePeriod),
          ]
        : [],
  },
];

/** Rules over plans used together, their violations in the contract or in a plan. */
const compositionFindings = (input: PivotSemanticInput): SemanticFinding[] => {
  const { plan, contract, complementaryPlans } = input;
  if (plan === undefined || complementaryPlans === undefined) return [];
  const [, ...complementaryVersions] = versionsUsed(input);
  return [
    ...complementaryVersions.flatMap((versions, i) =>
      contract === undefined
        ? []
        : [
            ...subscribedPowerRule(contract, complementaryPlans[i]!, versions),
            ...contractChoiceRule(contract, complementaryPlans[i]!),
          ].map((v) => toFinding('contract', v)),
    ),
    ...compositionViolations(plan, complementaryPlans, contract).map(({ document, ...violation }) =>
      toFinding(document, violation),
    ),
  ];
};

/** The findings of the rules of one kind of document; none when it is not given. */
const checkDocument = <K extends PivotDocumentKind>(
  kind: K,
  document: PivotDocuments[K] | undefined,
  options: PivotSemanticOptions,
): SemanticFinding[] =>
  document === undefined
    ? []
    : DOCUMENT_RULES[kind].flatMap((rule) =>
        rule(document, options).map((violation) => toFinding(kind, violation)),
      );

/**
 * Checks the given documents against the semantic rules. Returns every
 * violation, documents in the order plan, contract, snapshot, public
 * holiday calendar, price index snapshot, schedule, report, then the cross-document rules; an empty list means none.
 *
 * Give the `usagePeriod` to know whether the documents can be used together
 * for some tariff days: without it, a version or an observation that the use
 * never meets is reported too (specification §7.4).
 * @throws RangeError when `usagePeriod` is not a range of at least one valid date.
 */
export function validatePivotSemantics(
  input: PivotSemanticInput,
  options: PivotSemanticOptions,
): SemanticFinding[] {
  // An empty range would leave nothing to check, and report documents as usable.
  if (input.usagePeriod !== undefined) periodRange([], input.usagePeriod, 'UTC');
  return [
    ...checkDocument('tariff-plan', input.plan, options),
    ...checkDocument('contract', input.contract, options),
    ...checkDocument('calendar-observation-snapshot', input.snapshot, options),
    ...(input.snapshot === undefined
      ? []
      : conflictingDayRule(input.snapshot, input.usagePeriod).map((v) =>
          toFinding('calendar-observation-snapshot', v),
        )),
    ...checkDocument('public-holiday-calendar', input.publicHolidayCalendar, options),
    ...checkDocument('price-index-snapshot', input.priceIndexSnapshot, options),
    ...checkDocument('resolved-schedule', input.schedule, options),
    ...checkDocument('conversion-report', input.report, options),
    ...CROSS_DOCUMENT_RULES.flatMap(({ document, run }) =>
      run(input).map((violation) => toFinding(document, violation)),
    ),
    ...compositionFindings(input),
  ];
}
