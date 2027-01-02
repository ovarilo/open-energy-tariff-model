import type { ContractTerms } from './contract.ts';
import type { ContractOptionValue, TariffPlan } from './tariff-plan.ts';

/** The options of an offer that the customer chooses, and their choices (§4.6, §5.3). */

/** The value that the parameters state for an option, if they state one. */
export const choiceOf = ({ options = {} }: ContractTerms, optionId: string): string | undefined =>
  Object.hasOwn(options, optionId) ? options[optionId] : undefined;

/** ETP-SEM-096: whether a plan declares the option of a condition, with that value. */
export const declaresChoice = (
  { contractOptions = [] }: Pick<TariffPlan, 'contractOptions'>,
  { optionId, value }: ContractOptionValue,
): boolean => contractOptions.some(({ id, values }) => id === optionId && values.includes(value));

/**
 * ETP-SEM-097: the choices whose option the plan declares, without that value.
 * An option that the plan does not declare is another plan's, or is not read.
 */
export const undeclaredChoices = (
  terms: ContractTerms,
  { contractOptions = [] }: Pick<TariffPlan, 'contractOptions'>,
): ContractOptionValue[] =>
  contractOptions.flatMap(({ id: optionId, values }) => {
    const value = choiceOf(terms, optionId);
    return value === undefined || values.includes(value) ? [] : [{ optionId, value }];
  });
