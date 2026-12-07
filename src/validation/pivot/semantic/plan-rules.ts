import type { TariffPlan, TariffPlanVersion } from '../../../domain/tariff-plan.ts';
import { type DocumentRule, laterDuplicates } from './document-rules.ts';
import { jsonPointer, type RuleViolation } from './finding.ts';

/**
 * Semantic rules checked on a tariff plan alone (§13): required extensions,
 * identifiers and effective ranges.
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
