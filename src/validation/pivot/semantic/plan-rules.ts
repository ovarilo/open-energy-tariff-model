import type { TariffPlan, TariffPlanVersion } from '../../../domain/tariff-plan.ts';
import { type DocumentRule, emptyTimeWindows, laterDuplicates } from './document-rules.ts';
import { jsonPointer, type RuleViolation } from './finding.ts';

/**
 * Semantic rules checked on a tariff plan alone (§13): required extensions,
 * identifiers, effective ranges, calendar references and values, time
 * windows, subscription conditions and dimensions within an element.
 */

/** ETP-SEM-002: every required namespace is one the consumer implements (§11). */
export const requiredExtensionsRule: DocumentRule<TariffPlan> = (
  { requiredExtensions = [] },
  { implementedExtensions },
) =>
  requiredExtensions.flatMap((namespace, i) =>
    implementedExtensions.includes(namespace)
      ? []
      : [
          {
            code: 'ETP-SEM-002',
            path: jsonPointer('requiredExtensions', i),
            detail: `required extension ${namespace} is not implemented by the consumer`,
          } as const,
        ],
  );

/** ETP-SEM-004: version ids are unique within the plan. */
export const versionIdRule: DocumentRule<TariffPlan> = ({ versions }) =>
  laterDuplicates(versions.map(({ id }, i) => ({ key: id, path: ['versions', i, 'id'] }))).map(
    ({ key, path }) => ({
      code: 'ETP-SEM-004',
      path: jsonPointer(...path),
      detail: `version id ${JSON.stringify(key)} is already used by an earlier version`,
    }),
  );

const isEmptyRange = ({ effective: { from, to } }: TariffPlanVersion) =>
  to !== undefined && Temporal.PlainDate.compare(from, to) >= 0;

/** ETP-SEM-005: `effective.to`, when present, is a later date than `effective.from`. */
export const effectiveRangeRule: DocumentRule<TariffPlan> = ({ versions }) =>
  versions.flatMap((version, i) =>
    isEmptyRange(version)
      ? [
          {
            code: 'ETP-SEM-005',
            path: jsonPointer('versions', i, 'effective'),
            detail: `effective range [${version.effective.from}, ${version.effective.to}) holds no date`,
          } as const,
        ]
      : [],
  );

/** Whether the half-open date ranges of two versions share a date (§8.1). */
const shareADate = (a: TariffPlanVersion, b: TariffPlanVersion) => {
  if (isEmptyRange(a) || isEmptyRange(b)) return false;
  const startsBefore = (version: TariffPlanVersion, end: string | undefined) =>
    end === undefined || Temporal.PlainDate.compare(version.effective.from, end) < 0;
  return startsBefore(a, b.effective.to) && startsBefore(b, a.effective.to);
};

/**
 * ETP-SEM-006: no two versions share a date. Reported once per overlapping
 * pair, at the later of the two in document order.
 */
export const versionOverlapRule: DocumentRule<TariffPlan> = ({ versions }) =>
  versions.flatMap((later, j) =>
    versions.slice(0, j).flatMap((earlier, i) =>
      shareADate(earlier, later)
        ? [
            {
              code: 'ETP-SEM-006',
              path: jsonPointer('versions', j, 'effective'),
              detail: `version ${JSON.stringify(later.id)} shares a date with version ${JSON.stringify(earlier.id)} at /versions/${i}`,
            } as const,
          ]
        : [],
    ),
  );

/** ETP-SEM-007: group ids are unique within a version. */
export const groupIdRule: DocumentRule<TariffPlan> = ({ versions }) =>
  versions.flatMap((version, v) =>
    laterDuplicates(
      version.componentGroups.map(({ id }, g) => ({
        key: id,
        path: ['versions', v, 'componentGroups', g, 'id'],
      })),
    ).map(({ key, path }): RuleViolation => ({
      code: 'ETP-SEM-007',
      path: jsonPointer(...path),
      detail: `group id ${JSON.stringify(key)} is already used in version ${JSON.stringify(version.id)}`,
    })),
  );

/** ETP-SEM-008: element ids are unique within a version, across its groups. */
export const elementIdRule: DocumentRule<TariffPlan> = ({ versions }) =>
  versions.flatMap((version, v) =>
    laterDuplicates(
      version.componentGroups.flatMap((group, g) =>
        group.elements.map(({ id }, e) => ({
          key: id,
          path: ['versions', v, 'componentGroups', g, 'elements', e, 'id'],
        })),
      ),
    ).map(({ key, path }): RuleViolation => ({
      code: 'ETP-SEM-008',
      path: jsonPointer(...path),
      detail: `element id ${JSON.stringify(key)} is already used in version ${JSON.stringify(version.id)}`,
    })),
  );

/** ETP-SEM-009: calendar ids are unique among the plan's calendar references. */
export const calendarReferenceIdRule: DocumentRule<TariffPlan> = ({ calendarReferences }) =>
  laterDuplicates(
    calendarReferences.map(({ calendarId }, j) => ({
      key: calendarId,
      path: ['calendarReferences', j, 'calendarId'],
    })),
  ).map(({ key, path }) => ({
    code: 'ETP-SEM-009',
    path: jsonPointer(...path),
    detail: `calendar ${JSON.stringify(key)} is already declared by an earlier reference`,
  }));

/** Every element of every version, with the reference tokens of its location. */
const elementsOf = ({ versions }: TariffPlan) =>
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
export const calendarValueRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element, at }): RuleViolation[] => {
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

/** ETP-SEM-012 on the time windows of the plan's conditions. */
export const planTimeWindowRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element, at }) =>
    emptyTimeWindows(element.conditions?.timeWindows ?? [], [...at, 'conditions', 'timeWindows']),
  );

/**
 * ETP-SEM-013: an element holding a SUBSCRIPTION component has no
 * `calendarValue`, `timeWindows` or `contractTimeBand` condition.
 */
export const subscriptionConditionRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element: { conditions, priceComponents }, at }) => {
    const conditioned =
      conditions !== undefined &&
      (conditions.calendarValue !== undefined ||
        conditions.timeWindows !== undefined ||
        conditions.contractTimeBand !== undefined);
    return conditioned && priceComponents.some(({ dimension }) => dimension === 'SUBSCRIPTION')
      ? [
          {
            code: 'ETP-SEM-013',
            path: jsonPointer(...at, 'conditions'),
            detail: 'an element holding a SUBSCRIPTION component must not have conditions',
          } as const,
        ]
      : [];
  });

/** ETP-SEM-014: no two components of one element have the same dimension. */
export const componentDimensionRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element, at }) =>
    laterDuplicates(
      element.priceComponents.map(({ dimension }, k) => ({
        key: dimension,
        path: [...at, 'priceComponents', k],
      })),
    ).map(({ key, path }): RuleViolation => ({
      code: 'ETP-SEM-014',
      path: jsonPointer(...path),
      detail: `element ${JSON.stringify(element.id)} already has a ${key} component`,
    })),
  );
