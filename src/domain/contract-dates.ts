import { decimalStringsEqual, isDecimalString } from './decimal-string.ts';
import type { UsedVersion } from './effective-versions.ts';
import type { Contract, ContractTerms } from './contract.ts';
import { boundInstant, type EpochRange, epochRange, isEmpty, overlap } from './effective-range.ts';
import type { EffectiveBound } from './pivot-common.ts';
import { parseLocalDate } from './tariff-day-range.ts';

/** When a contract and its parameters hold, read in the zone of its plan (§5, §5.1). */

/** The parameters that hold over one part of a contract, and where they are written. */
export interface DatedTerms {
  readonly terms: ContractTerms;
  readonly range: EpochRange;
  /** Reference tokens of the parameters in the contract. */
  readonly at: readonly (string | number)[];
}

/** Every bound the contract states, to check before any other function here. */
export const contractBounds = (contract: Contract): EffectiveBound[] =>
  [
    contract.commencement,
    contract.effective?.from,
    contract.effective?.to,
    ...(contract.revisions ?? []).map(({ from }) => from),
  ].filter((bound) => bound !== undefined);

/** When the contract holds: from its commencement when it states no other start. */
export function contractRange(
  { commencement, effective = {} }: Contract,
  timeZone: string,
): EpochRange {
  const from = effective.from ?? commencement;
  return epochRange({ ...effective, ...(from === undefined ? {} : { from }) }, timeZone);
}

/** The parameters of a contract in time order, each until the next. */
export function datedTerms(contract: Contract, timeZone: string): DatedTerms[] {
  const { start, end } = contractRange(contract, timeZone);
  const stated = [
    { terms: contract.parameters, start, at: ['parameters'] },
    ...(contract.revisions ?? []).map(({ from, parameters }, i) => ({
      terms: parameters,
      start: epochRange({ from }, timeZone).start,
      at: ['revisions', i, 'parameters'],
    })),
  ];
  return stated.map(({ terms, start: from, at }, i) => ({
    terms,
    at,
    range: { start: from, end: stated[i + 1]?.start ?? end },
  }));
}

/** A version whose subscribed power is not that of the contract while both hold. */
export interface PowerMismatch {
  /** Reference tokens of the parameters in the contract. */
  readonly at: DatedTerms['at'];
  readonly power: string;
  readonly versionId: string;
  readonly declared: string;
}

/** Equal as decimals; the resolver may meet powers that are not, which are then compared as text. */
const samePower = (a: string, b: string): boolean =>
  a === b || (isDecimalString(a) && isDecimalString(b) && decimalStringsEqual(a, b));

/**
 * ETP-SEM-016: the versions used that declare another power than the contract
 * at an instant that they share with the parameters stating it (§7.4).
 */
export const powerMismatches = (
  contract: Contract,
  versions: readonly UsedVersion[],
  timeZone: string,
): PowerMismatch[] =>
  datedTerms(contract, timeZone).flatMap(({ terms, range, at }) => {
    const power = terms.subscribedPowerKva;
    if (power === undefined) return [];
    return versions.flatMap(({ version: { id, parameters }, range: used }) => {
      const declared = parameters?.subscribedPowerKva;
      return declared === undefined || !overlap(range, used) || samePower(declared, power)
        ? []
        : [{ at, power, versionId: id, declared }];
    });
  });

/** Names of the rules on the dates of a contract (§13). */
export const CONTRACT_DATE_RULES = {
  'ETP-SEM-090': 'CONTRACT_RANGE',
  'ETP-SEM-091': 'CONTRACT_REVISION_ORDER',
} as const;

export interface ContractDateViolation {
  readonly code: keyof typeof CONTRACT_DATE_RULES;
  /** Reference tokens of the offending value in the contract. */
  readonly at: readonly (string | number)[];
  readonly detail: string;
}

/**
 * ETP-SEM-090 and ETP-SEM-091: the contract holds at some instant, none of them
 * before its commencement, and its revisions follow each other inside that range.
 */
export function contractDateViolations(
  contract: Contract,
  timeZone: string,
): ContractDateViolation[] {
  const { commencement, effective } = contract;
  const range = contractRange(contract, timeZone);
  const violations: ContractDateViolation[] = [];
  if (isEmpty(range)) {
    violations.push({
      code: 'ETP-SEM-090',
      at: ['effective'],
      detail: `the contract ends at ${effective?.to}, when or before it starts`,
    });
  } else if (
    commencement !== undefined &&
    range.start < epochRange({ from: commencement }, timeZone).start
  ) {
    violations.push({
      code: 'ETP-SEM-090',
      at: ['effective', 'from'],
      detail: `the contract holds from ${effective?.from}, before its commencement ${commencement}`,
    });
  }
  let previous = range.start;
  for (const [i, { from }] of (contract.revisions ?? []).entries()) {
    const { start } = epochRange({ from }, timeZone);
    if (start <= previous || start >= range.end) {
      violations.push({
        code: 'ETP-SEM-091',
        at: ['revisions', i, 'from'],
        detail:
          start <= previous
            ? `the revision of ${from} does not start after the parameters before it`
            : `the revision of ${from} does not start before the contract ends`,
      });
    }
    previous = start;
  }
  return violations;
}

/**
 * The instant at which a contract reaches an age in months, counted from its
 * commencement and never from the previous anniversary: a commencement on 31
 * January gives 28 February, then 31 March (§4.6).
 * @throws RangeError when the commencement is malformed.
 */
export function anniversary(
  commencement: EffectiveBound,
  months: number,
  timeZone: string,
): number {
  const date = parseLocalDate(commencement);
  if (date !== undefined) {
    return date.add({ months }).toZonedDateTime(timeZone).epochMilliseconds;
  }
  const instant = boundInstant(commencement, timeZone);
  if (instant === undefined) throw new RangeError(`${commencement} is not a date or an instant.`);
  return instant.toZonedDateTimeISO(timeZone).add({ months }).epochMilliseconds;
}
