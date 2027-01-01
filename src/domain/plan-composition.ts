import type { Contract } from './contract.ts';
import { jsonPointer } from './json-pointer.ts';
import type { SemanticRuleCode } from './semantic-rules.ts';
import type { TariffPlan } from './tariff-plan.ts';

/** The rules over plans used together (§13), with their names. */
export const COMPOSITION_RULES = {
  'ETP-SEM-033': 'COMPLEMENTARY_PLANS_MISMATCH',
  'ETP-SEM-034': 'INCOMPATIBLE_COMPLEMENTARY_PLAN',
  'ETP-SEM-035': 'OVERLAPPING_PRICE_SCOPE',
  'ETP-SEM-037': 'REPEATED_PLAN',
} as const satisfies Partial<Record<SemanticRuleCode, string>>;
type CompositionRuleCode = keyof typeof COMPOSITION_RULES;

/** Why plans cannot be added up, and the document that shows it. */
export interface CompositionViolation {
  readonly code: CompositionRuleCode;
  readonly document: 'contract' | 'tariff-plan';
  readonly path: string;
  readonly detail: string;
}

const named = (ids: readonly string[]) => (ids.length === 0 ? 'none' : ids.join(', '));

/** The fields plans must share for their prices to add up: nothing is converted. */
const SHARED_FIELDS = ['currency', 'timeZone', 'priceBasis'] as const;

/**
 * Checks that the prices of `complementary` may be added to those of `plan`
 * (specification §7.6): the plans are those the contract names, if any
 * (ETP-SEM-033); they share their currency, zone and price basis
 * (ETP-SEM-034); and each states its price scope, no part of the bill being
 * priced twice (ETP-SEM-035). Two documents with one id are refused whatever
 * they price, since the schedule names each plan by its id (ETP-SEM-037). Shared by the resolver and the validator.
 */
export function compositionViolations(
  plan: TariffPlan,
  complementary: readonly TariffPlan[],
  contract: Contract | undefined,
): CompositionViolation[] {
  const violations: CompositionViolation[] = [];
  if (contract !== undefined) {
    const expected = contract.complementaryPlanIds ?? [];
    const given = complementary.map(({ id }) => id);
    const missing = expected.filter((id) => !given.includes(id));
    const extra = given.filter((id) => !expected.includes(id));
    if (missing.length > 0 || extra.length > 0) {
      violations.push({
        code: 'ETP-SEM-033',
        document: 'contract',
        path: jsonPointer('complementaryPlanIds'),
        detail:
          `the contract is used without the plans it names (${named(missing)}) or with plans ` +
          `it does not name (${named(extra)})`,
      });
    }
  }
  const ids = new Set([plan.id]);
  for (const other of complementary) {
    if (ids.has(other.id)) {
      violations.push({
        code: 'ETP-SEM-037',
        document: 'tariff-plan',
        path: jsonPointer('id'),
        detail: `two of the plans have the id ${other.id}`,
      });
    }
    ids.add(other.id);
  }
  for (const other of complementary) {
    for (const field of SHARED_FIELDS) {
      if (other[field] === plan[field]) continue;
      violations.push({
        code: 'ETP-SEM-034',
        document: 'tariff-plan',
        path: jsonPointer(field),
        detail: `complementary plan ${other.id} has ${field} ${other[field]}, plan ${plan.id} ${plan[field]}`,
      });
    }
  }
  if (complementary.length === 0) return violations;
  const pricedBy = new Map<string, string>();
  for (const { id, priceScope } of [plan, ...complementary]) {
    const overlap = (priceScope ?? []).filter((part) => pricedBy.has(part));
    if (priceScope === undefined || overlap.length > 0) {
      violations.push({
        code: 'ETP-SEM-035',
        document: 'tariff-plan',
        path: priceScope === undefined ? '' : jsonPointer('priceScope'),
        detail:
          priceScope === undefined
            ? `plan ${id} states no priceScope, so a part of the bill could be priced twice`
            : `plan ${id} prices ${overlap
                .map((part) => `${part}, already priced by ${pricedBy.get(part)}`)
                .join('; ')}`,
      });
    }
    for (const part of priceScope ?? []) if (!pricedBy.has(part)) pricedBy.set(part, id);
  }
  return violations;
}
