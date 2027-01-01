import type { Contract } from '../../../domain/contract.ts';
import { contractWindowLists, overlappingWindows } from '../../../domain/contract-windows.ts';
import {
  isImplementedSpecVersion,
  type TimeWindow,
  type YearlyPeriod,
} from '../../../domain/pivot-common.ts';
import { isKnownTimeZone } from '../../../domain/tariff-day-range.ts';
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

/** ETP-SEM-029: the bounds of a yearly period differ; `at` locates the list of periods. */
export const emptyYearlyPeriods = (periods: readonly YearlyPeriod[], at: Tokens): RuleViolation[] =>
  periods.flatMap(({ from, to }, p) =>
    from !== to
      ? []
      : [
          violation(
            'ETP-SEM-029',
            [...at, p],
            `yearly period ${from} to ${to} is empty: its bounds are the same day`,
          ),
        ],
  );

/** ETP-SEM-012 and ETP-SEM-029 on the windows of a contract, those of its revisions included. */
export const contractTimeWindowRule: DocumentRule<Contract> = (contract) =>
  contractWindowLists(contract).flatMap(({ windows, at }) => [
    ...emptyTimeWindows(windows, at),
    ...windows.flatMap(({ yearlyPeriods = [] }, w) =>
      emptyYearlyPeriods(yearlyPeriods, [...at, w, 'yearlyPeriods']),
    ),
  ]);

/** ETP-SEM-093: two windows of one band never hold at once. Reported at the later one. */
export const contractWindowOverlapRule: DocumentRule<Contract> = (contract) =>
  contractWindowLists(contract).flatMap(({ windows, at }) =>
    overlappingWindows(windows).map(({ window, earlier }) =>
      violation(
        'ETP-SEM-093',
        [...at, window],
        `window ${windows[window]!.start}–${windows[window]!.end} overlaps window ${earlier}`,
      ),
    ),
  );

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
