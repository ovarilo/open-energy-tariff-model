import { CONTRACT_DATE_RULES } from '../../../domain/contract-dates.ts';
import type { SpecVersion } from '../../../domain/pivot-common.ts';
import { COMPOSITION_RULES } from '../../../domain/plan-composition.ts';
import { SELECTION_RULES } from '../../../domain/plan-selection.ts';
import type { SemanticRuleCode } from '../../../domain/semantic-rules.ts';
import type { PivotDocumentKind } from '../validate-document.ts';

/** Name of each semantic rule, as in the rule table of the specification (§13). */
export const SEMANTIC_RULE_NAMES = {
  'ETP-SEM-001': 'UNSUPPORTED_SPEC_VERSION',
  'ETP-SEM-002': 'UNSUPPORTED_REQUIRED_EXTENSION',
  'ETP-SEM-003': 'UNKNOWN_TIME_ZONE',
  'ETP-SEM-007': 'DUPLICATE_GROUP_ID',
  'ETP-SEM-008': 'DUPLICATE_ELEMENT_ID',
  'ETP-SEM-009': 'DUPLICATE_CALENDAR_REFERENCE',
  'ETP-SEM-012': 'EMPTY_TIME_WINDOW',
  'ETP-SEM-013': 'SUBSCRIPTION_WITH_CONDITION',
  'ETP-SEM-015': 'CONTRACT_PLAN_MISMATCH',
  'ETP-SEM-016': 'SUBSCRIBED_POWER_MISMATCH',
  'ETP-SEM-017': 'OBSERVATION_CALENDAR_MISMATCH',
  'ETP-SEM-018': 'CONFLICTING_DAY_OBSERVATIONS',
  'ETP-SEM-019': 'OBSERVATION_TIME_ZONE_MISMATCH',
  'ETP-SEM-020': 'UNDECLARED_OBSERVED_VALUE',
  'ETP-SEM-021': 'NON_CONFIRMED_OBSERVATION_USED',
  'ETP-SEM-022': 'LOSSLESS_WITH_LOSS',
  'ETP-SEM-023': 'STATUS_WITHOUT_FINDING',
  'ETP-SEM-024': 'SCHEDULE_INTERVAL_ORDER',
  'ETP-SEM-025': 'SCHEDULE_COVERAGE',
  'ETP-SEM-026': 'SEVERAL_CALENDAR_REFERENCES',
  'ETP-SEM-027': 'SEVERAL_EXCLUSIVE_SUBSCRIPTIONS',
  'ETP-SEM-028': 'SCHEDULE_SUBSCRIPTIONS',
  'ETP-SEM-029': 'EMPTY_YEARLY_PERIOD',
  'ETP-SEM-030': 'UNDECLARED_PUBLIC_HOLIDAY_CALENDAR',
  'ETP-SEM-031': 'PUBLIC_HOLIDAY_COVERAGE',
  'ETP-SEM-032': 'DUPLICATE_ENERGY_MIX_YEAR',
  ...SELECTION_RULES,
  ...COMPOSITION_RULES,
  'ETP-SEM-036': 'UNKNOWN_SCHEDULE_PLAN',
  'ETP-SEM-040': 'DEMAND_OUTSIDE_SUM_GROUP',
  'ETP-SEM-041': 'CONSUMPTION_TIER_BOUNDS',
  'ETP-SEM-045': 'SCHEDULE_DIMENSION_MISMATCH',
  'ETP-SEM-051': 'EMPTY_SUBSCRIPTION_PERIOD',
  'ETP-SEM-052': 'SUBDIVISION_OF_ANOTHER_COUNTRY',
  'ETP-SEM-053': 'EMPTY_CONSUMPTION_RANGE',
  'ETP-SEM-054': 'DUPLICATE_CREDIT_ID',
  'ETP-SEM-055': 'SCHEDULE_CREDITS',
  'ETP-SEM-060': 'PRICE_INDEX_MISMATCH',
  'ETP-SEM-061': 'SIMULTANEOUS_PRICE_STATEMENTS',
  'ETP-SEM-062': 'ESTIMATED_PRICE',
  'ETP-SEM-063': 'UNRANKED_PRICE_SOURCE',
  'ETP-SEM-064': 'PRICE_SOURCE_AUTHORITY_CHANGED',
  'ETP-SEM-065': 'DISPUTED_PRICE',
  'ETP-SEM-066': 'UNFOLLOWED_RANKED_INDEX',
  'ETP-SEM-070': 'EMPTY_PRICE_OBSERVATION',
  'ETP-SEM-071': 'PRICE_OBSERVATIONS_OVERLAP',
  'ETP-SEM-072': 'INCOMPLETE_PRICE_MEAN',
  'ETP-SEM-073': 'INCOMPATIBLE_PRICES',
  'ETP-SEM-074': 'UNSTATED_ROUNDING',
  'ETP-SEM-075': 'REPEATED_INDEX_TERM',
  'ETP-SEM-076': 'CONTRADICTORY_PRICE_BOUNDS',
  'ETP-SEM-077': 'INDEX_MISMATCH',
  'ETP-SEM-078': 'UNLISTED_PRICE_INDEX_SNAPSHOT',
  'ETP-SEM-079': 'UNSTATED_PRICE_USE_INSTANT',
  'ETP-SEM-080': 'SCHEDULE_LOCAL_TIME_MISMATCH',
  ...CONTRACT_DATE_RULES,
  'ETP-SEM-092': 'EMPTY_CONTRACT_AGE',
  'ETP-SEM-093': 'OVERLAPPING_CONTRACT_WINDOWS',
  'ETP-SEM-094': 'UNDECLARED_TIME_BAND',
  'ETP-SEM-095': 'DUPLICATE_CONTRACT_DECLARATION',
  'ETP-SEM-096': 'UNDECLARED_CONTRACT_OPTION',
  'ETP-SEM-097': 'UNKNOWN_CONTRACT_CHOICE',
} as const satisfies Readonly<Record<SemanticRuleCode, string>>;

/**
 * A violation of a semantic rule, reported as §13 prescribes: the rule's code
 * and name, the document concerned and, where one exists, a JSON Pointer
 * (RFC 6901) to the offending value in that document.
 */
export interface SemanticFinding {
  readonly code: SemanticRuleCode;
  readonly name: (typeof SEMANTIC_RULE_NAMES)[SemanticRuleCode];
  readonly document: PivotDocumentKind;
  readonly path?: string;
  /** Human-readable explanation; never parsed. */
  readonly detail: string;
}

/** A violation found inside one document, before the document is named. */
export interface RuleViolation {
  readonly code: SemanticRuleCode;
  readonly path: string;
  readonly detail: string;
}

/** What the consumer running the validation implements (§10.2, §11). */
export interface PivotSemanticOptions {
  /** Newest specification version the consumer implements. */
  readonly implementedSpecVersion: SpecVersion;
  /** Extension namespace URIs the consumer implements. */
  readonly implementedExtensions: readonly string[];
}

/** A rule checked on one document alone. */
export type DocumentRule<T> = (
  document: T,
  options: PivotSemanticOptions,
) => readonly RuleViolation[];

export { jsonPointer } from '../../../domain/json-pointer.ts';

/** Names the document and the rule of a violation found in it. */
export const toFinding = (
  document: PivotDocumentKind,
  { code, path, detail }: RuleViolation,
): SemanticFinding => ({ code, name: SEMANTIC_RULE_NAMES[code], document, path, detail });
