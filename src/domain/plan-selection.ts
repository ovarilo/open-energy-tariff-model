import { isEmpty, overlap, versionRanges } from './effective-range.ts';
import { jsonPointer } from './json-pointer.ts';
import type { SemanticRuleCode } from './semantic-rules.ts';
import type { TariffPlan } from './tariff-plan.ts';

/**
 * The rules (§13) without which a resolver would choose by itself: which of
 * two versions prices an instant, which calendar a condition reads, which of two
 * prices an element gives. Shared by the resolver and the validator.
 */
export const SELECTION_RULES = {
  'ETP-SEM-004': 'DUPLICATE_VERSION_ID',
  'ETP-SEM-005': 'EMPTY_EFFECTIVE_RANGE',
  'ETP-SEM-006': 'VERSION_OVERLAP',
  'ETP-SEM-010': 'UNKNOWN_CALENDAR_REFERENCE',
  'ETP-SEM-011': 'UNKNOWN_CALENDAR_VALUE',
  'ETP-SEM-014': 'DUPLICATE_DIMENSION_IN_ELEMENT',
} as const satisfies Partial<Record<SemanticRuleCode, string>>;

/** A violation, located by a JSON Pointer into the plan. */
export interface SelectionViolation {
  readonly code: keyof typeof SELECTION_RULES;
  readonly path: string;
  readonly detail: string;
}

/** ETP-SEM-004: version ids are unique within the plan. */
export const duplicateVersionIds = ({ versions }: TariffPlan): SelectionViolation[] =>
  versions.flatMap(({ id }, i) =>
    versions.slice(0, i).some((earlier) => earlier.id === id)
      ? [
          {
            code: 'ETP-SEM-004',
            path: jsonPointer('versions', i, 'id'),
            detail: `version id ${JSON.stringify(id)} is already used by an earlier version`,
          },
        ]
      : [],
  );

/** ETP-SEM-005: an effective range holds some instant (§8.1). */
export const emptyEffectiveRanges = (plan: TariffPlan): SelectionViolation[] =>
  versionRanges(plan).flatMap((range, i) => {
    if (!isEmpty(range)) return [];
    const { from, to } = plan.versions[i]!.effective;
    return [
      {
        code: 'ETP-SEM-005',
        path: jsonPointer('versions', i, 'effective'),
        detail: `effective range [${from}, ${to}) holds no instant`,
      },
    ];
  });

/**
 * ETP-SEM-006: no two versions share an instant. Reported once per overlapping
 * pair, at the later of the two in document order.
 */
export const overlappingVersions = (plan: TariffPlan): SelectionViolation[] => {
  const ranges = versionRanges(plan);
  return plan.versions.flatMap((later, j) =>
    plan.versions.slice(0, j).flatMap((earlier, i): SelectionViolation[] =>
      overlap(ranges[i]!, ranges[j]!)
        ? [
            {
              code: 'ETP-SEM-006',
              path: jsonPointer('versions', j, 'effective'),
              detail: `version ${JSON.stringify(later.id)} is effective at the same time as version ${JSON.stringify(earlier.id)} at /versions/${i}`,
            },
          ]
        : [],
    ),
  );
};

/** Every element of every version, with the reference tokens of its location. */
export const elementsOf = ({ versions }: TariffPlan) =>
  versions.flatMap((version, v) =>
    version.componentGroups.flatMap((group, g) =>
      group.elements.map((element, e) => ({
        element,
        at: ['versions', v, 'componentGroups', g, 'elements', e] as const,
      })),
    ),
  );

/**
 * ETP-SEM-010 and ETP-SEM-011: a `calendarValue` condition names a declared
 * calendar reference, and one of its values. The value is not checked when
 * the calendar is unknown.
 */
export const unknownCalendarValues = (plan: TariffPlan): SelectionViolation[] =>
  elementsOf(plan).flatMap(({ element, at }): SelectionViolation[] => {
    const condition = element.conditions?.calendarValue;
    if (condition === undefined) return [];
    const { calendarId, value } = condition;
    const reference = plan.calendarReferences.find((r) => r.calendarId === calendarId);
    if (reference === undefined) {
      return [
        {
          code: 'ETP-SEM-010',
          path: jsonPointer(...at, 'conditions', 'calendarValue', 'calendarId'),
          detail: `calendar ${JSON.stringify(calendarId)} is not declared in calendarReferences`,
        },
      ];
    }
    return reference.values.includes(value)
      ? []
      : [
          {
            code: 'ETP-SEM-011',
            path: jsonPointer(...at, 'conditions', 'calendarValue', 'value'),
            detail: `value ${JSON.stringify(value)} is not one of the values of calendar ${JSON.stringify(calendarId)}`,
          },
        ];
  });

/** ETP-SEM-014: no two components of one element have the same dimension. */
export const duplicateDimensions = (plan: TariffPlan): SelectionViolation[] =>
  elementsOf(plan).flatMap(({ element, at }) =>
    element.priceComponents.flatMap(({ dimension }, k): SelectionViolation[] =>
      element.priceComponents.slice(0, k).some((earlier) => earlier.dimension === dimension)
        ? [
            {
              code: 'ETP-SEM-014',
              path: jsonPointer(...at, 'priceComponents', k),
              detail: `element ${JSON.stringify(element.id)} already has a ${dimension} component`,
            },
          ]
        : [],
    ),
  );

/** Every violation of {@link SELECTION_RULES} in a plan whose effective bounds are valid, in code order. */
export const selectionViolations = (plan: TariffPlan): SelectionViolation[] => [
  ...duplicateVersionIds(plan),
  ...emptyEffectiveRanges(plan),
  ...overlappingVersions(plan),
  ...unknownCalendarValues(plan),
  ...duplicateDimensions(plan),
];
