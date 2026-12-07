import type { CalendarObservationSnapshotDocument } from '../../domain/calendar-observation-snapshot.ts';
import type { Contract } from '../../domain/contract.ts';
import type { ConversionReport } from '../../domain/conversion-report.ts';
import type { ResolvedScheduleDocument } from '../../domain/resolved-schedule.ts';
import type { TariffPlan } from '../../domain/tariff-plan.ts';
import {
  contractTimeWindowRule,
  type DocumentRule,
  type PivotSemanticOptions,
  specVersionRule,
  timeZoneRule,
} from './semantic/document-rules.ts';
import { type SemanticFinding, toFinding } from './semantic/finding.ts';
import {
  calendarReferenceIdRule,
  calendarValueRule,
  componentDimensionRule,
  effectiveRangeRule,
  elementIdRule,
  groupIdRule,
  planTimeWindowRule,
  requiredExtensionsRule,
  subscriptionConditionRule,
  versionIdRule,
  versionOverlapRule,
} from './semantic/plan-rules.ts';
import {
  contractPlanRule,
  observationTimeZoneRule,
  subscribedPowerRule,
  undeclaredObservedValueRule,
} from './semantic/cross-document-rules.ts';
import {
  losslessWithLossRule,
  scheduleIntervalOrderRule,
  statusWithoutFindingRule,
} from './semantic/report-schedule-rules.ts';
import { conflictingDayRule, observationCalendarRule } from './semantic/snapshot-rules.ts';
import type { PivotDocumentKind, PivotDocuments } from './validate-document.ts';

export { jsonPointer, SEMANTIC_RULE_NAMES, type SemanticFinding } from './semantic/finding.ts';
export type { PivotSemanticOptions } from './semantic/document-rules.ts';

/**
 * Semantic validation of Energy Tariff Pivot 0.1 documents (§13): the rules
 * the JSON Schemas cannot express. Inputs are schema-valid documents (see
 * `validatePivotDocument`); each one given is checked alone, then the
 * documents given together are checked against each other.
 */

/** The documents to check; any subset may be given. */
export interface PivotSemanticInput {
  readonly plan?: TariffPlan;
  readonly contract?: Contract;
  readonly snapshot?: CalendarObservationSnapshotDocument;
  readonly schedule?: ResolvedScheduleDocument;
  readonly report?: ConversionReport;
}

/** A rule that reads several documents of the input together. */
export type CrossDocumentRule = (
  input: PivotSemanticInput,
  options: PivotSemanticOptions,
) => readonly SemanticFinding[];

/** The kind of document each input slot holds, in reporting order. */
const SLOTS = [
  ['plan', 'tariff-plan'],
  ['contract', 'contract'],
  ['snapshot', 'calendar-observation-snapshot'],
  ['schedule', 'resolved-schedule'],
  ['report', 'conversion-report'],
] as const satisfies readonly (readonly [keyof PivotSemanticInput, PivotDocumentKind])[];

/** Rules of each kind of document alone, in code order, as §13 "Applies to" lists them. */
const DOCUMENT_RULES: {
  readonly [K in PivotDocumentKind]: readonly DocumentRule<PivotDocuments[K]>[];
} = {
  'tariff-plan': [
    specVersionRule,
    requiredExtensionsRule,
    timeZoneRule,
    versionIdRule,
    effectiveRangeRule,
    versionOverlapRule,
    groupIdRule,
    elementIdRule,
    calendarReferenceIdRule,
    calendarValueRule,
    planTimeWindowRule,
    subscriptionConditionRule,
    componentDimensionRule,
  ],
  contract: [specVersionRule, contractTimeWindowRule],
  'calendar-observation-snapshot': [
    specVersionRule,
    timeZoneRule,
    observationCalendarRule,
    conflictingDayRule,
  ],
  'resolved-schedule': [specVersionRule, timeZoneRule, scheduleIntervalOrderRule],
  'conversion-report': [specVersionRule, losslessWithLossRule, statusWithoutFindingRule],
};

/** Rules over documents combined: contract with plan, snapshot with plan, in code order. */
const CROSS_DOCUMENT_RULES: readonly CrossDocumentRule[] = [
  ({ contract, plan }) =>
    contract && plan
      ? [...contractPlanRule(contract, plan), ...subscribedPowerRule(contract, plan)]
      : [],
  ({ snapshot, plan }) =>
    snapshot && plan
      ? [...observationTimeZoneRule(snapshot, plan), ...undeclaredObservedValueRule(snapshot, plan)]
      : [],
];

const checkDocument = <K extends PivotDocumentKind>(
  kind: K,
  document: PivotDocuments[K],
  options: PivotSemanticOptions,
): SemanticFinding[] =>
  DOCUMENT_RULES[kind].flatMap((rule) =>
    rule(document, options).map((violation) => toFinding(kind, violation)),
  );

/**
 * Checks the given documents against the semantic rules. Returns every
 * violation, documents in the order plan, contract, snapshot, schedule,
 * report, then the cross-document rules; an empty list means none.
 */
export function validatePivotSemantics(
  input: PivotSemanticInput,
  options: PivotSemanticOptions,
): SemanticFinding[] {
  const findings = SLOTS.flatMap(([slot, kind]) => {
    const document = input[slot];
    return document === undefined
      ? []
      : checkDocument(kind, document as PivotDocuments[typeof kind], options);
  });
  return [...findings, ...CROSS_DOCUMENT_RULES.flatMap((rule) => rule(input, options))];
}
