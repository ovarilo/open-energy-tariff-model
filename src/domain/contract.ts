import type {
  DecimalString,
  EffectiveBound,
  EffectiveRange,
  SpecVersion,
  TimeWindow,
  YearlyPeriod,
} from './pivot-common.ts';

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
  /** When the terms of the offer start to run: what a `contractAge` is counted from. */
  readonly commencement?: EffectiveBound;
  /**
   * When this document holds, in the plan's zone: from the commencement when it
   * has no `from`. Outside it nothing is priced.
   */
  readonly effective?: EffectiveRange;
  /** Until the first revision, or for the whole contract without any. */
  readonly parameters: ContractTerms;
  /** Later parameters under the same plans, in the order they start to hold. */
  readonly revisions?: readonly ContractRevision[];
}

/**
 * The parameters from a date or an instant on, until the next revision. They
 * are complete: one it leaves out is unknown, never the earlier value (§5).
 */
export interface ContractRevision {
  readonly from: EffectiveBound;
  readonly parameters: ContractTerms;
}

export interface ContractTerms {
  /** Positive decimal, in kVA. */
  readonly subscribedPowerKva?: DecimalString;
  /** Yearly consumption agreed with the supplier, in kWh: selects `DECLARED_ANNUAL` tiers (§4.7.2). */
  readonly declaredAnnualConsumptionKwh?: DecimalString;
  /**
   * Off-peak windows of the delivery point; peak is the complement on a date
   * that one of them holds on. On any other date the hours are not stated (§5.2).
   */
  readonly offPeakWindows?: readonly ContractTimeWindow[];
  /** Windows of the bands that the plans declare in `contractTimeBands`, by id. */
  readonly timeBands?: Readonly<Record<string, readonly ContractTimeWindow[]>>;
  /** What the customer chose for the `contractOptions` of the plans, by option id. */
  readonly options?: Readonly<Record<string, string>>;
}

/** A window of a delivery point, on every date or in some seasons. */
export interface ContractTimeWindow extends TimeWindow {
  readonly yearlyPeriods?: readonly YearlyPeriod[];
}
