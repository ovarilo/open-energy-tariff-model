import type { Contract, ContractTerms, ContractTimeWindow } from './contract.ts';
import { yearlyPeriodHolds } from './yearly-period.ts';

/** The time bands whose windows a contract states (§5.2). */

/** The windows of one band, and where they are written in the contract. */
export interface WindowList {
  /** How messages name the band. */
  readonly name: string;
  readonly windows: readonly ContractTimeWindow[];
  /** Reference tokens of the list in the contract, or in the parameters. */
  readonly at: readonly (string | number)[];
}

/** Every list of windows that the parameters state. */
export const windowListsOf = ({ offPeakWindows, timeBands = {} }: ContractTerms): WindowList[] => [
  ...(offPeakWindows === undefined
    ? []
    : [{ name: 'contract off-peak', windows: offPeakWindows, at: ['offPeakWindows'] }]),
  ...Object.entries(timeBands).map(([id, windows]) => ({
    name: `contract ${id}`,
    windows,
    at: ['timeBands', id],
  })),
];

/** Every list of windows of a contract, those of its revisions included. */
export const contractWindowLists = ({ parameters, revisions = [] }: Contract): WindowList[] =>
  [
    { terms: parameters, at: ['parameters'] },
    ...revisions.map((r, i) => ({ terms: r.parameters, at: ['revisions', i, 'parameters'] })),
  ].flatMap(({ terms, at }) =>
    windowListsOf(terms).map((list) => ({ ...list, at: [...at, ...list.at] })),
  );

/** Whether a window holds on a date: every date without a yearly period. */
export const windowHoldsOn = (
  { yearlyPeriods }: ContractTimeWindow,
  date: Temporal.PlainDate,
): boolean => yearlyPeriods === undefined || yearlyPeriods.some((p) => yearlyPeriodHolds(p, date));

/** Whether two windows hold on one day of some year; a leap year has every day. */
function shareADay(a: ContractTimeWindow, b: ContractTimeWindow): boolean {
  if (a.yearlyPeriods === undefined || b.yearlyPeriods === undefined) return true;
  const first = Temporal.PlainDate.from('2000-01-01');
  return Array.from({ length: first.daysInYear }, (_, days) => first.add({ days })).some(
    (day) => windowHoldsOn(a, day) && windowHoldsOn(b, day),
  );
}

/**
 * ETP-SEM-093: the windows that share a time of some date with an earlier one
 * of the list, each with the first it meets. `HH:MM` times compare as text.
 */
export const overlappingWindows = (
  windows: readonly ContractTimeWindow[],
): { readonly window: number; readonly earlier: number }[] =>
  windows.flatMap((window, i) => {
    const earlier = windows
      .slice(0, i)
      .findIndex((w) => w.start < window.end && window.start < w.end && shareADay(w, window));
    return earlier < 0 ? [] : [{ window: i, earlier }];
  });
