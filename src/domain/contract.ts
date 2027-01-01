import type { DecimalString, SpecVersion, TimeWindow } from './pivot-common.ts';

/**
 * Contract of the Open Energy Tariff Model 0.1
 * (`spec/schemas/0.1/contract.schema.json`, specification §5): the parameters
 * of a subscribed contract that complete a tariff plan. Private: never part of
 * a public catalogue.
 */
export interface Contract {
  readonly specVersion: SpecVersion;
  readonly tariffPlanId: string;
  /**
   * Plans of other parties that price the parts of the bill the subscribed
   * plan leaves out, such as the network tariff of the delivery point (§7.6).
   */
  readonly complementaryPlanIds?: readonly string[];
  readonly parameters: ContractTerms;
}

export interface ContractTerms {
  /** Positive decimal, in kVA. */
  readonly subscribedPowerKva?: DecimalString;
  /** Yearly consumption agreed with the supplier, in kWh: selects `DECLARED_ANNUAL` tiers (§4.7.2). */
  readonly declaredAnnualConsumptionKwh?: DecimalString;
  /** Off-peak windows of the delivery point; peak is the complement. */
  readonly offPeakWindows?: readonly TimeWindow[];
}
