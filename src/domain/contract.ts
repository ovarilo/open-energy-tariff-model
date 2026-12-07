import type { SpecVersion } from './pivot-common.ts';
import type { DecimalString, TimeWindow } from './tariff.ts';

/**
 * Contract of the Energy Tariff Pivot 0.1
 * (`spec/schemas/0.1/contract.schema.json`, specification §5): the parameters
 * of a subscribed contract that complete a tariff plan. Private: never part of
 * a public catalogue.
 */
export interface Contract {
  readonly specVersion: SpecVersion;
  readonly tariffPlanId: string;
  readonly parameters: ContractTerms;
}

export interface ContractTerms {
  /** Positive decimal, in kVA. */
  readonly subscribedPowerKva?: DecimalString;
  /** Off-peak windows of the delivery point; peak is the complement. */
  readonly offPeakWindows?: readonly TimeWindow[];
}
