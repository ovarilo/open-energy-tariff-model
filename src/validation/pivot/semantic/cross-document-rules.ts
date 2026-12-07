import type { CalendarObservationSnapshotDocument } from '../../../domain/calendar-observation-snapshot.ts';
import type { Contract } from '../../../domain/contract.ts';
import { decimalStringsEqual } from '../../../domain/decimal-string.ts';
import type { TariffPlan } from '../../../domain/tariff-plan.ts';
import { type SemanticFinding, toFinding } from './finding.ts';
import { violation } from './helpers.ts';

/** A rule over two documents used together; it is checked only when both are given. */
export type PairRule<A, B> = (first: A, second: B) => readonly SemanticFinding[];

/** ETP-SEM-015: a contract used with a plan names that plan. */
export const contractPlanRule: PairRule<Contract, TariffPlan> = (contract, plan) =>
  contract.tariffPlanId === plan.id
    ? []
    : [
        toFinding(
          'contract',
          violation(
            'ETP-SEM-015',
            ['tariffPlanId'],
            `contract names plan ${JSON.stringify(contract.tariffPlanId)}, used with plan ${JSON.stringify(plan.id)}`,
          ),
        ),
      ];

/**
 * ETP-SEM-016: the contract's subscribed power equals, as a decimal, that of
 * every version declaring one. Without a period, every version of the plan
 * counts as used; each mismatching version gives one finding.
 */
export const subscribedPowerRule: PairRule<Contract, TariffPlan> = (contract, plan) => {
  const power = contract.parameters.subscribedPowerKva;
  if (power === undefined) return [];
  return plan.versions.flatMap(({ id, parameters }) => {
    const declared = parameters?.subscribedPowerKva;
    return declared === undefined || decimalStringsEqual(declared, power)
      ? []
      : [
          toFinding(
            'contract',
            violation(
              'ETP-SEM-016',
              ['parameters', 'subscribedPowerKva'],
              `contract power ${power} kVA differs from ${declared} kVA in version ${JSON.stringify(id)}`,
            ),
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
        toFinding(
          'calendar-observation-snapshot',
          violation(
            'ETP-SEM-019',
            ['timeZone'],
            `snapshot zone ${JSON.stringify(snapshot.timeZone)} differs from plan zone ${JSON.stringify(plan.timeZone)}`,
          ),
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
          toFinding(
            'calendar-observation-snapshot',
            violation(
              'ETP-SEM-020',
              ['days', i, 'value'],
              `value ${JSON.stringify(value)} observed for ${calendar} on ${tariffDay} is not declared by the plan; the day is missing`,
            ),
          ),
        ];
  });
