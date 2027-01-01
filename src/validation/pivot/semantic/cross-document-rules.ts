import type { CalendarObservationSnapshotDocument } from '../../../domain/calendar-observation-snapshot.ts';
import type { Contract } from '../../../domain/contract.ts';
import { contractDateViolations, datedTerms } from '../../../domain/contract-dates.ts';
import { undeclaredChoices } from '../../../domain/contract-options.ts';
import { decimalStringsEqual } from '../../../domain/decimal-string.ts';
import { overlap, versionRanges, zoneOf } from '../../../domain/effective-range.ts';
import type { TariffPlan } from '../../../domain/tariff-plan.ts';
import type { RuleViolation } from './finding.ts';
import { violation } from './helpers.ts';

/**
 * A rule over two documents used together; it is checked only when both are
 * given. Its violations lie in the first document.
 */
export type PairRule<A, B> = (first: A, second: B) => readonly RuleViolation[];

/** ETP-SEM-015: a contract used with a plan names that plan. */
export const contractPlanRule: PairRule<Contract, TariffPlan> = (contract, plan) =>
  contract.tariffPlanId === plan.id
    ? []
    : [
        violation(
          'ETP-SEM-015',
          ['tariffPlanId'],
          `contract names plan ${JSON.stringify(contract.tariffPlanId)}, used with plan ${JSON.stringify(plan.id)}`,
        ),
      ];

/**
 * ETP-SEM-016: the contract's subscribed power equals, as a decimal, that of
 * every version declaring one that is effective while those parameters hold.
 * The validator is given no usage period, so the versions the contract itself
 * outlives are the only ones left out; each mismatching version gives one
 * finding. `resolvePlan` also leaves out those outside the requested period
 * (specification §7.4); a period-scoped validation is tracked in #82.
 */
export const subscribedPowerRule: PairRule<Contract, TariffPlan> = (contract, plan) => {
  const versions = versionRanges(plan);
  return datedTerms(contract, zoneOf(plan)).flatMap(({ terms, range, at }) => {
    const power = terms.subscribedPowerKva;
    if (power === undefined) return [];
    return plan.versions.flatMap(({ id, parameters }, v) => {
      const declared = parameters?.subscribedPowerKva;
      return declared === undefined ||
        !overlap(range, versions[v]!) ||
        decimalStringsEqual(declared, power)
        ? []
        : [
            violation(
              'ETP-SEM-016',
              [...at, 'subscribedPowerKva'],
              `contract power ${power} kVA differs from ${declared} kVA in version ${JSON.stringify(id)}`,
            ),
          ];
    });
  });
};

/** ETP-SEM-097: the contract chooses a value that the plan declares, for each option it declares. */
export const contractChoiceRule: PairRule<Contract, TariffPlan> = (contract, plan) =>
  datedTerms(contract, zoneOf(plan)).flatMap(({ terms, at }) =>
    undeclaredChoices(terms, plan).map(({ optionId, value }) =>
      violation(
        'ETP-SEM-097',
        [...at, 'options', optionId],
        `${JSON.stringify(value)} is not a value of option ${JSON.stringify(optionId)}`,
      ),
    ),
  );

/** ETP-SEM-090 and ETP-SEM-091: the dates of a contract, which are those of its plan's zone. */
export const contractDateRule: PairRule<Contract, TariffPlan> = (contract, plan) =>
  contractDateViolations(contract, zoneOf(plan)).map(({ code, at, detail }) =>
    violation(code, at, detail),
  );

/** ETP-SEM-019: a snapshot used with a plan has the plan's time zone. */
export const observationTimeZoneRule: PairRule<CalendarObservationSnapshotDocument, TariffPlan> = (
  snapshot,
  plan,
) =>
  snapshot.timeZone === plan.timeZone
    ? []
    : [
        violation(
          'ETP-SEM-019',
          ['timeZone'],
          `snapshot zone ${JSON.stringify(snapshot.timeZone)} differs from plan zone ${JSON.stringify(plan.timeZone)}`,
        ),
      ];

/**
 * ETP-SEM-020: an observed value not among the values of the plan's
 * calendar reference with the day's calendar id selects nothing; it is
 * reported. A day of a calendar the plan does not reference is not checked.
 */
export const undeclaredObservedValueRule: PairRule<
  CalendarObservationSnapshotDocument,
  TariffPlan
> = (snapshot, plan) =>
  snapshot.days.flatMap(({ calendar, tariffDay, value }, i) => {
    const reference = plan.calendarReferences.find((r) => r.calendarId === calendar);
    return value === undefined || reference === undefined || reference.values.includes(value)
      ? []
      : [
          violation(
            'ETP-SEM-020',
            ['days', i, 'value'],
            `value ${JSON.stringify(value)} observed for ${calendar} on ${tariffDay} is not declared by the plan; the day is missing`,
          ),
        ];
  });
