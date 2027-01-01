import type { PriceDimension, TariffPlan } from '../../../domain/tariff-plan.ts';
import { misplacedTiers } from '../../../domain/consumption-tiers.ts';
import { contradictoryBounds, repeatedTerms } from '../../../domain/price-formula.ts';
import { isEmpty, overlap, versionRanges } from '../../../domain/effective-range.ts';
import {
  ageRange,
  canStandTogether,
  conditionsNotStanding,
  isEmptyAge,
} from '../../../domain/standing-conditions.ts';
import { declaresChoice } from '../../../domain/contract-options.ts';
import { emptyTimeWindows, emptyYearlyPeriods } from './document-rules.ts';
import type { DocumentRule, RuleViolation } from './finding.ts';
import { duplicateViolations, violation } from './helpers.ts';

/**
 * Semantic rules checked on a tariff plan alone (§13): required extensions,
 * identifiers, effective ranges, calendar references and values, time
 * windows, yearly periods, public holidays, subscription conditions and dimensions within an element.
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
          violation(
            'ETP-SEM-002',
            ['requiredExtensions', i],
            `required extension ${namespace} is not implemented by the consumer`,
          ),
        ],
  );

/** ETP-SEM-004: version ids are unique within the plan. */
export const versionIdRule: DocumentRule<TariffPlan> = ({ versions }) =>
  duplicateViolations(
    versions.map(({ id }, i) => ({ key: id, path: ['versions', i, 'id'] })),
    'ETP-SEM-004',
    (key) => `version id ${JSON.stringify(key)} is already used by an earlier version`,
  );

/** ETP-SEM-005: an effective range holds some instant. */
export const effectiveRangeRule: DocumentRule<TariffPlan> = (plan) =>
  versionRanges(plan).flatMap((range, i) => {
    if (!isEmpty(range)) return [];
    const { from, to } = plan.versions[i]!.effective;
    return [
      violation(
        'ETP-SEM-005',
        ['versions', i, 'effective'],
        `effective range [${from}, ${to}) holds no instant`,
      ),
    ];
  });

/**
 * ETP-SEM-006: no two versions share an instant. Reported once per overlapping
 * pair, at the later of the two in document order.
 */
export const versionOverlapRule: DocumentRule<TariffPlan> = (plan) => {
  const ranges = versionRanges(plan);
  return plan.versions.flatMap((later, j) =>
    plan.versions
      .slice(0, j)
      .flatMap((earlier, i) =>
        overlap(ranges[i]!, ranges[j]!)
          ? [
              violation(
                'ETP-SEM-006',
                ['versions', j, 'effective'],
                `version ${JSON.stringify(later.id)} is effective at the same time as version ${JSON.stringify(earlier.id)} at /versions/${i}`,
              ),
            ]
          : [],
      ),
  );
};

/** ETP-SEM-007: group ids are unique within a version. */
export const groupIdRule: DocumentRule<TariffPlan> = ({ versions }) =>
  versions.flatMap((version, v) =>
    duplicateViolations(
      version.componentGroups.map(({ id }, g) => ({
        key: id,
        path: ['versions', v, 'componentGroups', g, 'id'],
      })),
      'ETP-SEM-007',
      (key) =>
        `group id ${JSON.stringify(key)} is already used in version ${JSON.stringify(version.id)}`,
    ),
  );

/** ETP-SEM-008: element ids are unique within a version, across its groups. */
export const elementIdRule: DocumentRule<TariffPlan> = ({ versions }) =>
  versions.flatMap((version, v) =>
    duplicateViolations(
      version.componentGroups.flatMap((group, g) =>
        group.elements.map(({ id }, e) => ({
          key: id,
          path: ['versions', v, 'componentGroups', g, 'elements', e, 'id'],
        })),
      ),
      'ETP-SEM-008',
      (key) =>
        `element id ${JSON.stringify(key)} is already used in version ${JSON.stringify(version.id)}`,
    ),
  );

/** ETP-SEM-009: calendar ids are unique among the plan's calendar references. */
export const calendarReferenceIdRule: DocumentRule<TariffPlan> = ({ calendarReferences }) =>
  duplicateViolations(
    calendarReferences.map(({ calendarId }, j) => ({
      key: calendarId,
      path: ['calendarReferences', j, 'calendarId'],
    })),
    'ETP-SEM-009',
    (key) => `calendar ${JSON.stringify(key)} is already declared by an earlier reference`,
  );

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
        violation(
          'ETP-SEM-010',
          [...at, 'conditions', 'calendarValue', 'calendarId'],
          `calendar ${JSON.stringify(calendarId)} is not declared in calendarReferences`,
        ),
      ];
    }
    return reference.values.includes(value)
      ? []
      : [
          violation(
            'ETP-SEM-011',
            [...at, 'conditions', 'calendarValue', 'value'],
            `value ${JSON.stringify(value)} is not one of the values of calendar ${JSON.stringify(calendarId)}`,
          ),
        ];
  });

/** ETP-SEM-012 on the time windows of the plan's conditions. */
export const planTimeWindowRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element, at }) =>
    emptyTimeWindows(element.conditions?.timeWindows ?? [], [...at, 'conditions', 'timeWindows']),
  );

/** ETP-SEM-029: the bounds of a yearly period differ. */
export const planYearlyPeriodRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element, at }) =>
    emptyYearlyPeriods(element.conditions?.yearlyPeriods ?? [], [
      ...at,
      'conditions',
      'yearlyPeriods',
    ]),
  );

/** ETP-SEM-030: a plan with a `publicHoliday` condition names its public holiday calendar. */
export const publicHolidayConditionRule: DocumentRule<TariffPlan> = (plan) =>
  plan.publicHolidayCalendarId !== undefined
    ? []
    : elementsOf(plan).flatMap(({ element, at }) =>
        element.conditions?.publicHoliday === undefined
          ? []
          : [
              violation(
                'ETP-SEM-030',
                [...at, 'conditions', 'publicHoliday'],
                'the plan names no publicHolidayCalendarId',
              ),
            ],
      );

const STANDING = ['SUBSCRIPTION', 'CAPACITY'] as const;
const isStanding = (dimension: PriceDimension) =>
  (STANDING as readonly PriceDimension[]).includes(dimension);

/**
 * ETP-SEM-013: an element holding a SUBSCRIPTION or CAPACITY component has no
 * condition but `contractAge` and `contractOption`. Any other member counts, so a condition added to
 * §4.6 later is covered without listing it here; `{}` is no condition.
 */
export const subscriptionConditionRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element: { conditions, priceComponents }, at }) => {
    const [refused] = conditionsNotStanding(conditions);
    const standing = priceComponents.find(({ dimension }) => isStanding(dimension));
    return refused !== undefined && standing !== undefined
      ? [
          violation(
            'ETP-SEM-013',
            [...at, 'conditions'],
            `an element holding a ${standing.dimension} component must not have a ${refused} condition`,
          ),
        ]
      : [];
  });

/**
 * ETP-SEM-027: in an EXCLUSIVE group, no two elements with a SUBSCRIPTION
 * component, nor two with a CAPACITY component, can apply to a contract at
 * once. Reported at each element that meets an earlier one.
 */
export const exclusiveSubscriptionRule: DocumentRule<TariffPlan> = ({ versions }) =>
  versions.flatMap((version, v) =>
    version.componentGroups.flatMap((group, g) =>
      group.composition !== 'EXCLUSIVE'
        ? []
        : STANDING.flatMap((standing) => {
            const holding = group.elements
              .map((element, e) => ({ element, e }))
              .filter(({ element }) =>
                element.priceComponents.some(({ dimension }) => dimension === standing),
              );
            return holding
              .filter(({ element }, i) =>
                holding
                  .slice(0, i)
                  .some((earlier) =>
                    canStandTogether(earlier.element.conditions, element.conditions),
                  ),
              )
              .map(({ e }) =>
                violation(
                  'ETP-SEM-027',
                  ['versions', v, 'componentGroups', g, 'elements', e],
                  `EXCLUSIVE group ${JSON.stringify(group.id)} already holds a ${standing} component for the same contracts`,
                ),
              );
          }),
    ),
  );

/** ETP-SEM-094: a `namedTimeBand` condition names a band that the plan declares. */
export const namedTimeBandRule: DocumentRule<TariffPlan> = (plan) => {
  const declared = (plan.contractTimeBands ?? []).map(({ id }) => id);
  return elementsOf(plan).flatMap(({ element: { conditions }, at }) => {
    const band = conditions?.namedTimeBand;
    return band === undefined || declared.includes(band)
      ? []
      : [
          violation(
            'ETP-SEM-094',
            [...at, 'conditions', 'namedTimeBand'],
            `band ${JSON.stringify(band)} is not declared in contractTimeBands`,
          ),
        ];
  });
};

/** ETP-SEM-096: a `contractOption` condition names an option that the plan declares, and one of its values. */
export const contractOptionRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element: { conditions }, at }) => {
    const chosen = conditions?.contractOption;
    return chosen === undefined || declaresChoice(plan, chosen)
      ? []
      : [
          violation(
            'ETP-SEM-096',
            [...at, 'conditions', 'contractOption'],
            `option ${JSON.stringify(chosen.optionId)} with value ${JSON.stringify(chosen.value)} ` +
              'is not declared in contractOptions',
          ),
        ];
  });

/** ETP-SEM-095: what a plan asks of its contracts is declared once. */
export const contractDeclarationRule: DocumentRule<TariffPlan> = ({
  contractTimeBands = [],
  contractOptions = [],
}) =>
  (
    [
      ['contractTimeBands', 'band', contractTimeBands],
      ['contractOptions', 'option', contractOptions],
    ] as const
  ).flatMap(([member, name, declared]) =>
    duplicateViolations(
      declared.map(({ id }, i) => ({ key: id, path: [member, i, 'id'] })),
      'ETP-SEM-095',
      (id) => `${name} ${JSON.stringify(id)} is already declared`,
    ),
  );

/** ETP-SEM-092: an age condition holds some age. */
export const contractAgeRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element: { conditions }, at }) => {
    const age = conditions?.contractAge;
    return age === undefined || !isEmptyAge(ageRange(age))
      ? []
      : [
          violation(
            'ETP-SEM-092',
            [...at, 'conditions', 'contractAge'],
            `contract age from ${age.from} to ${age.to} is empty`,
          ),
        ];
  });

/** ETP-SEM-014: no two components of one element have the same dimension. */
export const componentDimensionRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element, at }) =>
    duplicateViolations(
      element.priceComponents.map(({ dimension }, k) => ({
        key: dimension,
        path: [...at, 'priceComponents', k],
      })),
      'ETP-SEM-014',
      (key) => `element ${JSON.stringify(element.id)} already has a ${key} component`,
    ),
  );

/**
 * ETP-SEM-032: the mixes of an offer, like those of its supplier, describe
 * different years; at most one of each list states no year.
 */
export const energyMixYearRule: DocumentRule<TariffPlan> = ({ provider, energyMixes = [] }) =>
  [
    { mixes: provider?.energyMixes ?? [], at: ['provider', 'energyMixes'] },
    { mixes: energyMixes, at: ['energyMixes'] },
  ].flatMap(({ mixes, at }) =>
    duplicateViolations(
      mixes.map(({ year }, i) => ({ key: year ?? '', path: [...at, i] })),
      'ETP-SEM-032',
      (year) =>
        year === ''
          ? 'an earlier energy mix already states no year'
          : `an earlier energy mix already describes ${year}`,
    ),
  );

/** ETP-SEM-040: a DEMAND component sits in a SUM group. Reported at the component. */
export const demandGroupRule: DocumentRule<TariffPlan> = ({ versions }) =>
  versions.flatMap((version, v) =>
    version.componentGroups.flatMap((group, g) =>
      group.composition === 'SUM'
        ? []
        : group.elements.flatMap(({ priceComponents }, e) =>
            priceComponents.flatMap(({ dimension }, c) =>
              dimension === 'DEMAND'
                ? [
                    violation(
                      'ETP-SEM-040',
                      ['versions', v, 'componentGroups', g, 'elements', e, 'priceComponents', c],
                      `a DEMAND component needs a SUM group, and ${JSON.stringify(group.id)} is ${group.composition}`,
                    ),
                  ]
                : [],
            ),
          ),
    ),
  );

/**
 * ETP-SEM-041: the `upToKwh` of consumption tiers increase strictly, and only
 * the last step has none. Reported at each offending step.
 */
export const consumptionTierRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element, at }) =>
    element.priceComponents.flatMap((component, c) =>
      component.dimension !== 'ENERGY' || component.consumptionTiers === undefined
        ? []
        : misplacedTiers(component.consumptionTiers).map(({ step, reason }) =>
            violation(
              'ETP-SEM-041',
              [...at, 'priceComponents', c, 'consumptionTiers', 'steps', step],
              reason,
            ),
          ),
    ),
  );

/** ETP-SEM-075 and ETP-SEM-076: a price formula names each index once, and its bounds leave a price. */
export const priceFormulaRule: DocumentRule<TariffPlan> = (plan) =>
  elementsOf(plan).flatMap(({ element, at }) =>
    element.priceComponents.flatMap((component, c): RuleViolation[] => {
      const formula = component.priceFormula;
      if (formula === undefined) return [];
      const where = [...at, 'priceComponents', c, 'priceFormula'];
      return [
        ...repeatedTerms(formula).map((i) =>
          violation(
            'ETP-SEM-075',
            [...where, 'terms', i, 'indexId'],
            `index ${JSON.stringify(formula.terms[i]!.indexId)} already has a term in this formula`,
          ),
        ),
        ...(contradictoryBounds(formula)
          ? [
              violation(
                'ETP-SEM-076',
                [...where, 'minimum'],
                `minimum ${formula.minimum} is above maximum ${formula.maximum}`,
              ),
            ]
          : []),
      ];
    }),
  );

/** ETP-SEM-051: a subscription period with both bounds holds at least one date. */
export const subscriptionPeriodRule: DocumentRule<TariffPlan> = ({ applicability }) => {
  const { from, to } = applicability?.subscriptionPeriod ?? {};
  return from !== undefined && to !== undefined && Temporal.PlainDate.compare(from, to) >= 0
    ? [
        violation(
          'ETP-SEM-051',
          ['applicability', 'subscriptionPeriod'],
          `subscription period [${from}, ${to}) holds no date`,
        ),
      ]
    : [];
};

/** ETP-SEM-052: the subdivisions of an area belong to its country. */
export const subdivisionCountryRule: DocumentRule<TariffPlan> = ({ applicability }) =>
  (applicability?.areas ?? []).flatMap(({ country, subdivisions = [] }, i) =>
    subdivisions.flatMap((code, j) =>
      code.startsWith(`${country}-`)
        ? []
        : [
            violation(
              'ETP-SEM-052',
              ['applicability', 'areas', i, 'subdivisions', j],
              `${code} is not a subdivision of ${country}`,
            ),
          ],
    ),
  );

/** ETP-SEM-054: within a version, conditional credits have distinct ids. */
export const creditIdRule: DocumentRule<TariffPlan> = ({ versions }) =>
  versions.flatMap(({ conditionalCredits = [] }, v) =>
    duplicateViolations(
      conditionalCredits.map(({ id }, i) => ({
        key: id,
        path: ['versions', v, 'conditionalCredits', i, 'id'],
      })),
      'ETP-SEM-054',
      (id) => `an earlier credit of the version already has the id ${JSON.stringify(id)}`,
    ),
  );
