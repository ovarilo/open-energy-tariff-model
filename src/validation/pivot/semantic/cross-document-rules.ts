import type { CalendarObservationSnapshotDocument } from '../../../domain/calendar-observation-snapshot.ts';
import type { TariffDayRange } from '../../../domain/calendar-observation-provider.ts';
import type { Contract } from '../../../domain/contract.ts';
import {
  contractDateViolations,
  datedTerms,
  powerMismatches,
} from '../../../domain/contract-dates.ts';
import { undeclaredChoices } from '../../../domain/contract-options.ts';
import { zoneOf } from '../../../domain/effective-range.ts';
import type { UsedVersion } from '../../../domain/effective-versions.ts';
import type { TariffPlan } from '../../../domain/tariff-plan.ts';
import type { RuleViolation } from './finding.ts';
import { isUsed, violation } from './helpers.ts';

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
 * each of the versions it is used with that declares one, while both hold; each
 * mismatching version gives one finding for the parameters or the revision.
 */
export const subscribedPowerRule = (
  contract: Contract,
  plan: TariffPlan,
  versions: readonly UsedVersion[],
): readonly RuleViolation[] =>
  powerMismatches(contract, versions, zoneOf(plan)).map(({ at, power, versionId, declared }) =>
    violation(
      'ETP-SEM-016',
      [...at, 'subscribedPowerKva'],
      `contract power ${power} kVA differs from ${declared} kVA in version ${JSON.stringify(versionId)}`,
    ),
  );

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
 * reported. A day of a calendar the plan does not reference, or outside the
 * usage period, is not checked.
 */
export const undeclaredObservedValueRule = (
  snapshot: CalendarObservationSnapshotDocument,
  plan: TariffPlan,
  usagePeriod?: TariffDayRange,
): readonly RuleViolation[] =>
  snapshot.days.flatMap(({ calendar, tariffDay, value }, i) => {
    if (!isUsed(tariffDay, usagePeriod)) return [];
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
