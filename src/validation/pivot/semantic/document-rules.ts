import type { Contract } from '../../../domain/contract.ts';
import { isImplementedSpecVersion, type TimeWindow } from '../../../domain/pivot-common.ts';
import type { ResolvedScheduleDocument } from '../../../domain/resolved-schedule.ts';
import type { DocumentRule, RuleViolation } from './finding.ts';
import { minutesOf, type Tokens, violation } from './helpers.ts';

/**
 * ETP-SEM-001: refuses a document whose major version the consumer does not
 * implement, or whose minor is newer than the newest it implements (§10.2);
 * see {@link isImplementedSpecVersion}, which the resolver shares.
 */
export const specVersionRule: DocumentRule<{ readonly specVersion: string }> = (
  { specVersion },
  { implementedSpecVersion },
) => {
  if (isImplementedSpecVersion(specVersion, implementedSpecVersion)) return [];
  return [
    violation(
      'ETP-SEM-001',
      ['specVersion'],
      `specVersion ${JSON.stringify(specVersion)} is not supported by a consumer implementing ${implementedSpecVersion}`,
    ),
  ];
};

/** Whether the runtime knows the zone or link of that exact name (§3.4). */
export const isKnownTimeZone = (timeZone: string): boolean => {
  try {
    // A fixed instant keeps the check pure; only the zone lookup can fail.
    // Temporal resolves names case-insensitively, but the IANA name is exact:
    // a link keeps its own identifier, a wrong letter case does not.
    return new Temporal.ZonedDateTime(0n, timeZone).timeZoneId === timeZone;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
};

/**
 * ETP-SEM-003: `timeZone` names a zone or a link of the IANA Time Zone
 * Database known to this runtime (§3.4).
 */
export const timeZoneRule: DocumentRule<{ readonly timeZone: string }> = ({ timeZone }) =>
  isKnownTimeZone(timeZone)
    ? []
    : [
        violation(
          'ETP-SEM-003',
          ['timeZone'],
          `time zone ${JSON.stringify(timeZone)} is unknown to the validator`,
        ),
      ];

/**
 * ETP-SEM-012: in each window, `start` is earlier than `end`. Shared by plan
 * time windows and contract off-peak windows; `at` locates the window list.
 */
export const emptyTimeWindows = (windows: readonly TimeWindow[], at: Tokens): RuleViolation[] =>
  windows.flatMap(({ start, end }, w) =>
    minutesOf(start) < minutesOf(end)
      ? []
      : [
          violation(
            'ETP-SEM-012',
            [...at, w],
            `time window ${start}–${end} is empty: its start is not earlier than its end`,
          ),
        ],
  );

/** ETP-SEM-012 on a contract's off-peak windows. */
export const contractTimeWindowRule: DocumentRule<Contract> = ({ parameters }) =>
  emptyTimeWindows(parameters.offPeakWindows ?? [], ['parameters', 'offPeakWindows']);

/** ETP-SEM-037 on a contract or a schedule: its own plan is not one of the complementary ones. */
const repeatedPlan = (planId: string, complementaryPlanIds: readonly string[] = []) =>
  complementaryPlanIds.flatMap((id, i) =>
    id === planId
      ? [violation('ETP-SEM-037', ['complementaryPlanIds', i], `${id} is already the main plan`)]
      : [],
  );

export const contractRepeatedPlanRule: DocumentRule<Contract> = (contract) =>
  repeatedPlan(contract.tariffPlanId, contract.complementaryPlanIds);

export const scheduleRepeatedPlanRule: DocumentRule<ResolvedScheduleDocument> = (schedule) =>
  repeatedPlan(schedule.tariffId, schedule.complementaryPlanIds);
