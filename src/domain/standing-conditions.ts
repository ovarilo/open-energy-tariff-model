import type { ContractAge, TariffConditions } from './tariff-plan.ts';

/** The conditions that depend on the contract and not on the hour or the day (§4.6). */

/** At most four digits, as in the schema: every anniversary of a four-digit year is then a date. */
const AGE = /^P([1-9][0-9]{0,3})([YM])$/;

/** An age in months, `P2Y` being 24; `undefined` when it is not 1 to 9999 whole years or months. */
export function ageInMonths(age: string): number | undefined {
  const [, count, unit] = AGE.exec(age) ?? [];
  return count === undefined ? undefined : Number(count) * (unit === 'Y' ? 12 : 1);
}

/** Half-open range of ages in months, from 0, infinite without `to`. */
export interface AgeRange {
  readonly from: number;
  readonly to: number;
}

/**
 * An age condition in months, the whole contract without one.
 * @throws RangeError when a bound is malformed.
 */
export function ageRange({ from, to }: ContractAge = {}): AgeRange {
  const months = (age: string) => {
    const count = ageInMonths(age);
    if (count === undefined) throw new RangeError(`${age} is not an age of a contract.`);
    return count;
  };
  return {
    from: from === undefined ? 0 : months(from),
    to: to === undefined ? Infinity : months(to),
  };
}

/** ETP-SEM-092: the age ranges hold some age. */
export const isEmptyAge = ({ from, to }: AgeRange): boolean => from >= to;

/**
 * The conditions a subscription or a capacity may have (ETP-SEM-013): those
 * that change with the contract, not with the hour or the day.
 */
const STANDING_CONDITIONS: readonly (keyof TariffConditions)[] = ['contractOption', 'contractAge'];

/** The conditions of an element that a standing charge may not have. */
export const conditionsNotStanding = (conditions: TariffConditions = {}): string[] =>
  Object.entries(conditions).flatMap(([name, value]) =>
    value === undefined || (STANDING_CONDITIONS as readonly string[]).includes(name) ? [] : [name],
  );

/** Whether two standing charges can apply to one contract at once (ETP-SEM-027). */
export function canStandTogether(a: TariffConditions = {}, b: TariffConditions = {}): boolean {
  const [chosen, other] = [a.contractOption, b.contractOption];
  if (chosen?.optionId === other?.optionId && chosen?.value !== other?.value) return false;
  const [x, y] = [ageRange(a.contractAge), ageRange(b.contractAge)];
  return Math.max(x.from, y.from) < Math.min(x.to, y.to);
}
