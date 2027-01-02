import type { CalendarObservationSnapshotDocument } from '../../../domain/calendar-observation-snapshot.ts';
import type { TariffDayRange } from '../../../domain/calendar-observation-provider.ts';
import type { Contract } from '../../../domain/contract.ts';
import { decimalStringsEqual } from '../../../domain/decimal-string.ts';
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
 * each of the versions it is used with that declares one; each mismatching
 * version gives one finding.
 */
export const subscribedPowerRule: PairRule<Contract, readonly UsedVersion[]> = (
  contract,
  versions,
) => {
  const power = contract.parameters.subscribedPowerKva;
  if (power === undefined) return [];
  return versions.flatMap(({ version: { id, parameters } }) => {
    const declared = parameters?.subscribedPowerKva;
    return declared === undefined || decimalStringsEqual(declared, power)
      ? []
      : [
          violation(
            'ETP-SEM-016',
            ['parameters', 'subscribedPowerKva'],
            `contract power ${power} kVA differs from ${declared} kVA in version ${JSON.stringify(id)}`,
          ),
        ];
  });
};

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
