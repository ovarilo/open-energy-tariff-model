import type {
  DecimalString,
  EffectiveRange,
  LocalDate,
  LocalTime,
  PriceBasis,
  PriceScopePart,
  PriceValue,
  SpecVersion,
  TariffPlanProvenance,
  TimeWindow,
  YearlyPeriod,
} from './pivot-common.ts';
import type { PublicHolidayStatus } from './public-holiday-calendar.ts';

/**
 * Tariff plan of the Open Energy Tariff Model 0.1
 * (`spec/schemas/0.1/tariff-plan.schema.json`, specification §4): a public
 * offer, its immutable versions and the calendars that select their prices.
 * Mirrors the schema: optional members are optional, decimals are strings.
 */

/** How the elements of a component group are selected (§7.2). */
export const COMPOSITIONS = ['EXCLUSIVE', 'FIRST_MATCH', 'SUM'] as const;
export type Composition = (typeof COMPOSITIONS)[number];

/** Band whose windows the contract defines, not the plan (§4.6). */
export const CONTRACT_TIME_BANDS = ['PEAK', 'OFF_PEAK'] as const;
export type ContractTimeBand = (typeof CONTRACT_TIME_BANDS)[number];

/**
 * ISO 8601 weekdays a `daysOfWeek` condition may list (§4.6), evaluated on
 * the civil local date of the priced instant, not on the tariff day.
 */
export const DAYS_OF_WEEK = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
] as const;
export type DayOfWeek = (typeof DAYS_OF_WEEK)[number];

/** Dimensions a price component may price in 0.1 (§4.7). */
export const PRICE_DIMENSIONS = [
  'ENERGY',
  'FEED_IN_ENERGY',
  'SUBSCRIPTION',
  'CAPACITY',
  'DEMAND',
] as const;
export type PriceDimension = (typeof PRICE_DIMENSIONS)[number];

/** The dimensions priced per kWh, which a schedule resolves one at a time (§7.5). */
export const ENERGY_DIMENSIONS = [
  'ENERGY',
  'FEED_IN_ENERGY',
] as const satisfies readonly PriceDimension[];
export type EnergyDimension = (typeof ENERGY_DIMENSIONS)[number];

/** Periods of a SUBSCRIPTION, CAPACITY or DEMAND price (§4.7). */
export const SUBSCRIPTION_PERIODS = ['DAY', 'MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR'] as const;
export type SubscriptionPeriod = (typeof SUBSCRIPTION_PERIODS)[number];

/**
 * How a subscription period held in part is charged (§4.7): the full price
 * for each period started, or the price times the share of the period held,
 * by real duration.
 */
export const PRORATION_POLICIES = ['PER_STARTED_PERIOD', 'PRO_RATA'] as const;
export type ProrationPolicy = (typeof PRORATION_POLICIES)[number];

/** Unit of power a CAPACITY or DEMAND price is stated for: real or apparent power (§4.7.1). */
export const POWER_UNITS = ['KW', 'KVA'] as const;
export type PowerUnit = (typeof POWER_UNITS)[number];

/** How consumption tiers select the price of a kWh (§4.7.2). */
export const TIER_SELECTIONS = ['PROGRESSIVE', 'WHOLE_VOLUME', 'DECLARED_ANNUAL'] as const;
export type TierSelection = (typeof TIER_SELECTIONS)[number];

/** Period over which consumption is counted for tiers, or that gives one demand peak (§4.7.1, §4.7.2). */
export const METERING_PERIODS = [
  'DAY',
  'MONTH',
  'QUARTER',
  'HALF_YEAR',
  'YEAR',
  'BILLING_PERIOD',
] as const;
export type MeteringPeriod = (typeof METERING_PERIODS)[number];

/** The consumption that fills the tiers of an element: all of it, or what the element prices (§4.7.2). */
export const TIER_COUNTED_ENERGIES = ['ALL_ENERGY', 'ELEMENT_ENERGY'] as const;
export type TierCountedEnergy = (typeof TIER_COUNTED_ENERGIES)[number];

export interface TariffPlan {
  readonly specVersion: SpecVersion;
  readonly id: string;
  readonly provider?: TariffPlanProvider;
  /** Name of the offer. */
  readonly name: string;
  /** ISO 4217 alphabetic code. */
  readonly currency: string;
  /** IANA zone in which every local date and time of the plan is expressed. */
  readonly timeZone: string;
  readonly priceBasis: PriceBasis;
  /** Parts of the bill the plan prices in full, VAT apart; absent when unknown, never all by default (§9.6). */
  readonly priceScope?: readonly PriceScopePart[];
  readonly calendarReferences: readonly CalendarReference[];
  /** The public holiday calendar its `publicHoliday` conditions read (§4.1). */
  readonly publicHolidayCalendarId?: string;
  /** Bands whose windows each contract states, read by `namedTimeBand` conditions (§4.6). */
  readonly contractTimeBands?: readonly NamedTimeBand[];
  /** Options the customer chooses, read by `contractOption` conditions (§4.6). */
  readonly contractOptions?: readonly ContractOption[];
  /** Mixes of this offer, one per year (§4.8, ETP-SEM-032). */
  readonly energyMixes?: readonly EnergyMix[];
  /** Where, when and to whom the plan is offered (§4.10). Never read to price. */
  readonly applicability?: Applicability;
  readonly versions: readonly TariffPlanVersion[];
  readonly provenance: TariffPlanProvenance;
  /** Extension data keyed by namespace URI (§11). Opaque to this model. */
  readonly extensions?: Readonly<Record<string, unknown>>;
  /** Namespace URIs a consumer must implement to use the plan (§11). */
  readonly requiredExtensions?: readonly string[];
}

/**
 * The supplier that offers the plan (§4.1): `name`, `website` and `logo` are
 * those of the brand, `legalName`, `country` and `identifiers` those of the
 * company behind it, which several brands may share. Never read to price.
 */
export interface TariffPlanProvider {
  /** Identifier of the supplier in the source. */
  readonly id?: string;
  readonly name: string;
  readonly legalName?: string;
  /** ISO 3166-1 alpha-2 code. */
  readonly country?: string;
  /** Absolute `http` or `https` URI. */
  readonly website?: string;
  /** Absolute `http` or `https` URI: a link, which gives no right to reuse the image. */
  readonly logo?: string;
  /** At least one, no duplicates. */
  readonly identifiers?: readonly OrganizationIdentifier[];
  /** Mixes of everything the supplier sells, one per year: never those of one offer (§4.8). */
  readonly energyMixes?: readonly SupplierEnergyMix[];
}

/**
 * Energy sources a mix may state (§4.8). `GENERAL_FOSSIL` and `GENERAL_GREEN`
 * hold what the publisher does not break down further.
 */
export const ENERGY_SOURCES = [
  'NUCLEAR',
  'COAL',
  'GAS',
  'OIL',
  'GENERAL_FOSSIL',
  'SOLAR',
  'WIND',
  'WATER',
  'BIOMASS',
  'GEOTHERMAL',
  'GENERAL_GREEN',
] as const;
export type EnergySource = (typeof ENERGY_SOURCES)[number];

/**
 * What a publisher declares of a mix as a whole (§4.8), in the sense of the
 * OCPI `is_green_energy`. `GREEN`: all the electricity is renewable, with no
 * carbon dioxide and no nuclear waste. `NOT_GREEN`: it is not, which says
 * nothing of how much of it is renewable.
 */
export const GREEN_DECLARATIONS = ['GREEN', 'NOT_GREEN'] as const;
export type GreenDeclaration = (typeof GREEN_DECLARATIONS)[number];

/**
 * Where the electricity supplied over a year comes from, as published (§4.8).
 * It states at least one of `shares`, `greenDeclaration`, `co2GramsPerKwh` and
 * `nuclearWasteGramsPerKwh`. What is left out is unknown, never zero. Never
 * read to price.
 */
export interface EnergyMix {
  /** Calendar year of supply, `"2025"`; absent when the source does not say. */
  readonly year?: string;
  /** Percentage from 0 to 100 per source, at least one. */
  readonly shares?: Readonly<Partial<Record<EnergySource, DecimalString>>>;
  /**
   * The publisher's own statement, kept as made; absent when unknown. A green
   * label, a guarantee of origin or a renewable percentage is not one, and it
   * is never deduced from the other members.
   */
  readonly greenDeclaration?: GreenDeclaration;
  readonly co2GramsPerKwh?: DecimalString;
  readonly nuclearWasteGramsPerKwh?: DecimalString;
  /**
   * Who supplies the electricity, and under which product, when that is not
   * the plan's provider and the plan itself: a charging tariff is sold by an
   * operator that buys its electricity from a supplier.
   */
  readonly supplierName?: string;
  readonly productName?: string;
  /** Where the mix is published: absolute `http` or `https` URI. */
  readonly uri?: string;
}

/** A mix of everything a supplier sells, which names neither itself nor one product. */
export type SupplierEnergyMix = Omit<EnergyMix, 'supplierName' | 'productName'>;

export const CUSTOMER_TYPES = ['RESIDENTIAL', 'BUSINESS'] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

export const CRITERION_TYPES = [
  'ELECTRIC_VEHICLE',
  'COMMUNICATING_METER',
  'GRID_INJECTION',
  'NEW_CUSTOMER',
  'EXISTING_CUSTOMER',
  'NEW_CONNECTION',
  'MAIN_HOME',
  'SECOND_HOME',
  'MEMBERSHIP',
  'OTHER_PURCHASE',
  'OTHER',
] as const;
export type CriterionType = (typeof CRITERION_TYPES)[number];

/** Criteria that mean nothing without their description: which organisation, which product (§4.10). */
type DescribedCriterionType = 'MEMBERSHIP' | 'OTHER_PURCHASE' | 'OTHER';

/** Something that holds or not for a customer or a delivery point (§4.10). */
export type Criterion =
  | {
      readonly type: Exclude<CriterionType, DescribedCriterionType>;
      readonly description?: string;
    }
  | { readonly type: DescribedCriterionType; readonly description: string };

/** A country, narrowed by every other member given (§4.10). */
export interface ApplicationArea {
  /** ISO 3166-1 alpha-2 code. */
  readonly country: string;
  /** ISO 3166-2 codes of the same country (ETP-SEM-052). */
  readonly subdivisions?: readonly string[];
  /** Whole postal codes, never prefixes. */
  readonly postalCodes?: readonly string[];
  readonly excludedPostalCodes?: readonly string[];
  readonly gridAreas?: readonly GridArea[];
  readonly networkOperators?: readonly NetworkOperator[];
}

/** A grid area or a service territory, such as `{ scheme: 'GB-GSP', value: '_B' }` (§4.10). */
export interface GridArea {
  readonly scheme: string;
  /** As the scheme writes it, without spaces. */
  readonly value: string;
}

export interface NetworkOperator {
  readonly name: string;
  readonly identifiers?: readonly OrganizationIdentifier[];
}

/**
 * Yearly consumption in kWh of a customer of the plan, at least one bound
 * (§4.10, ETP-SEM-053). It never selects a price, unlike `consumptionTiers`.
 */
export interface AnnualConsumptionRange {
  /** Zero or more. */
  readonly min?: DecimalString;
  /** Whether `min` itself is accepted; absent when the source does not say, never to be guessed. */
  readonly minIncluded?: boolean;
  /** Zero or more. */
  readonly max?: DecimalString;
  /** Whether `max` itself is accepted; absent when the source does not say, never to be guessed. */
  readonly maxIncluded?: boolean;
}

/**
 * Who may hold the plan, as the supplier states it (§4.10): a customer meets
 * every member present. An absent member is a restriction not stated, which
 * does not mean that there is none; one that no member can hold is an `OTHER`
 * criterion, which a program cannot decide.
 */
export interface Applicability {
  /** The delivery point is in one of them. */
  readonly areas?: readonly ApplicationArea[];
  readonly customerTypes?: readonly CustomerType[];
  /** Half-open local dates on which a contract can be subscribed (ETP-SEM-051). */
  readonly subscriptionPeriod?: { readonly from?: LocalDate; readonly to?: LocalDate };
  readonly annualConsumptionKwh?: AnnualConsumptionRange;
  /** All of them hold. */
  readonly requires?: readonly Criterion[];
  /** None of them holds. */
  readonly excludes?: readonly Criterion[];
}

/** An official identifier of a company, such as `FR-SIREN`, `LEI` or `EIC` (§4.1). */
export interface OrganizationIdentifier {
  readonly scheme: string;
  /** Without spaces. */
  readonly value: string;
}

/** An external categorical calendar whose observed values select prices (§4.2). */
export interface CalendarReference {
  readonly calendarId: string;
  /** Local time at which a calendar day starts (Tempo: 06:00). */
  readonly dayStartsAt: LocalTime;
  readonly values: readonly string[];
}

/** An immutable version, effective over `[from, to)` (§4.3, §8.1). Without `from`, its prices have no start. */
export interface TariffPlanVersion {
  readonly id: string;
  readonly effective: EffectiveRange;
  readonly parameters?: { readonly subscribedPowerKva?: DecimalString };
  readonly componentGroups: readonly ComponentGroup[];
  /** Amounts a customer may be credited later, at least one (§4.9). Never read to price. */
  readonly conditionalCredits?: readonly ConditionalCredit[];
}

/** A version over whole local dates with a first one, as a source that dates its prices by day gives it. */
export interface DatedPlanVersion extends TariffPlanVersion {
  readonly effective: { readonly from: LocalDate; readonly to?: LocalDate };
}

/** Events the delay of a credit may be counted from (§4.9). */
export const CREDIT_DELAY_STARTS = ['CONTRACT_CONCLUSION', 'SUPPLY_START'] as const;
export type CreditDelayStart = (typeof CREDIT_DELAY_STARTS)[number];

/** Kinds of condition a credit may state beside its delay (§4.9). */
export const CREDIT_CONDITION_TYPES = ['MINIMUM_CONSUMPTION', 'OTHER'] as const;
export type CreditConditionType = (typeof CREDIT_CONDITION_TYPES)[number];

/**
 * An amount taken off a bill, at most once per contract, when every condition
 * is met (§4.9). Whether it is granted depends on the contract and the
 * consumption: never assumed here.
 */
export interface ConditionalCredit {
  /** Unique within the version (ETP-SEM-054). */
  readonly id: string;
  /** Above zero, in the plan's currency. */
  readonly amount: DecimalString;
  /** Basis of `amount`, which may differ from the plan's. */
  readonly priceBasis: PriceBasis;
  /** How long the contract must have run: `P12M`, `P30D`, `P1Y`. Absent when no delay is stated. */
  readonly dueAfter?: string;
  /** What `dueAfter` is counted from; absent when the source does not say, never to be guessed. */
  readonly dueFrom?: CreditDelayStart;
  /** At least one; all must hold. */
  readonly conditions?: readonly CreditCondition[];
}

export type CreditCondition =
  | {
      readonly type: 'MINIMUM_CONSUMPTION';
      /** Least energy consumed in each `period`, above zero. */
      readonly energyKwh: DecimalString;
      readonly period: SubscriptionPeriod;
      /** The source's own words, such as what the periods are counted from. */
      readonly description?: string;
    }
  /** A condition only a person can read. */
  | { readonly type: 'OTHER'; readonly description: string };

export interface ComponentGroup {
  readonly id: string;
  readonly composition: Composition;
  readonly elements: readonly TariffElement[];
}

export interface TariffElement {
  readonly id: string;
  readonly conditions?: TariffConditions;
  readonly priceComponents: readonly PriceComponent[];
}

/** Conditions that must all hold for an element to apply (§4.6). */
export interface TariffConditions {
  readonly calendarValue?: { readonly calendarId: string; readonly value: string };
  /** Seasons that recur every year, on the civil local date. */
  readonly yearlyPeriods?: readonly YearlyPeriod[];
  /** Non-empty, duplicate-free weekdays of the civil local date. */
  readonly daysOfWeek?: readonly DayOfWeek[];
  /** Local half-open windows; `end` may be `"24:00"`. */
  readonly timeWindows?: readonly TimeWindow[];
  /** Status of the civil local date in the plan's public holiday calendar. */
  readonly publicHoliday?: PublicHolidayStatus;
  readonly contractTimeBand?: ContractTimeBand;
  /** Id of a band of `contractTimeBands`; holds inside its windows. */
  readonly namedTimeBand?: string;
  /** What the customer chose for an option of `contractOptions`. */
  readonly contractOption?: ContractOptionValue;
  /** How long the contract has run, counted from its commencement. */
  readonly contractAge?: ContractAge;
}

/** A band that the offer defines and whose hours are set per delivery point. */
export interface NamedTimeBand {
  readonly id: string;
  /** For people to read. */
  readonly name?: string;
}

/** An option of the offer that each customer chooses, such as a weekday with a lower price. */
export interface ContractOption {
  readonly id: string;
  /** For people to read. */
  readonly name?: string;
  /** Every value the customer may choose. */
  readonly values: readonly string[];
}

/** One value of an option. */
export interface ContractOptionValue {
  readonly optionId: string;
  readonly value: string;
}

/**
 * Half-open range of ages of a contract, in whole years (`P2Y`) or months
 * (`P18M`); from its commencement without `from`, for good without `to` (§4.6).
 */
export interface ContractAge {
  readonly from?: string;
  readonly to?: string;
}

export type PriceComponent =
  | EnergyPriceComponent
  | TieredEnergyPriceComponent
  | IndexedEnergyPriceComponent
  | IndexedFeedInEnergyPriceComponent
  | IndexedSubscriptionPriceComponent
  | FeedInEnergyPriceComponent
  | SubscriptionPriceComponent
  | CapacityPriceComponent
  | DemandPriceComponent;

/** What every component may state of its VAT (§9.3). */
interface VatRated {
  /** Percentage from 0 to 100; absent when the source does not state it, which is not `"0"`. */
  readonly vatRatePercent?: DecimalString;
}

/** Price per kWh of measured active energy consumed. */
export interface EnergyPriceComponent extends VatRated {
  readonly dimension: 'ENERGY';
  readonly price: PriceValue;
  readonly consumptionTiers?: never;
  readonly priceFormula?: never;
}

/** Price per kWh that depends on the quantity consumed (§4.7.2). */
export interface TieredEnergyPriceComponent extends VatRated {
  readonly dimension: 'ENERGY';
  readonly price?: never;
  readonly consumptionTiers: ConsumptionTiers;
  readonly priceFormula?: never;
}

/** A price that follows indexes published apart from the plan (§4.7.3). */
interface Indexed extends VatRated {
  readonly price?: never;
  readonly consumptionTiers?: never;
  readonly priceFormula: PriceFormula;
}

/** Price per kWh of measured active energy consumed. */
export interface IndexedEnergyPriceComponent extends Indexed {
  readonly dimension: 'ENERGY';
}

/** Price per kWh injected, signed as {@link FeedInEnergyPriceComponent}. */
export interface IndexedFeedInEnergyPriceComponent extends Indexed {
  readonly dimension: 'FEED_IN_ENERGY';
}

/** Price per subscription period. */
export interface IndexedSubscriptionPriceComponent extends Indexed {
  readonly dimension: 'SUBSCRIPTION';
  readonly period: SubscriptionPeriod;
  readonly proration?: ProrationPolicy;
}

/**
 * `constant + Σ factor × index`, then held between `minimum` and `maximum`
 * (§4.7.3). Amounts have the unit of the component's price, in the plan's
 * currency and price basis. The values of the indexes are observations, never
 * members of the plan.
 */
export interface PriceFormula {
  /** `"0"` when the source adds nothing. */
  readonly constant: DecimalString;
  /** At least one, each index once (ETP-SEM-075). */
  readonly terms: readonly IndexTerm[];
  readonly minimum?: DecimalString;
  /** Not below `minimum` (ETP-SEM-076). */
  readonly maximum?: DecimalString;
}

export interface IndexTerm {
  /** The `index.id` of a price index snapshot, compared as an exact string. */
  readonly indexId: string;
  /** Applied to the value of the index in the unit of the price; `"1"` for the index itself, never zero. */
  readonly factor: DecimalString;
}

/** What the source does not state is absent, never to be guessed. */
export interface ConsumptionTiers {
  readonly selection?: TierSelection;
  /** Never with `DECLARED_ANNUAL`, which reads a yearly quantity of the contract. */
  readonly period?: MeteringPeriod;
  /** Never with `DECLARED_ANNUAL`. */
  readonly counts?: TierCountedEnergy;
  /** At least two, by increasing `upToKwh` (ETP-SEM-041). */
  readonly steps: readonly ConsumptionTier[];
}

export interface ConsumptionTier {
  /** Upper bound, included; absent on the last step only. */
  readonly upToKwh?: DecimalString;
  /** Price per kWh. */
  readonly price: PriceValue;
}

/**
 * Price per kWh of active energy injected into the grid at the delivery
 * point (§4.7). Like every price it is what the customer pays: a
 * remuneration is negative, a charge for injecting positive (§9.4).
 */
export interface FeedInEnergyPriceComponent extends VatRated {
  readonly dimension: 'FEED_IN_ENERGY';
  readonly price: PriceValue;
  readonly consumptionTiers?: never;
  readonly priceFormula?: never;
}

/** Price per subscription period (§4.7). */
export interface SubscriptionPriceComponent extends VatRated {
  readonly dimension: 'SUBSCRIPTION';
  readonly price: PriceValue;
  readonly priceFormula?: never;
  readonly period: SubscriptionPeriod;
  /** How a period held in part is charged; absent when the source does not say, never to be guessed. */
  readonly proration?: ProrationPolicy;
}

/** Price per unit of subscribed power and per period (§4.7.1). */
export interface CapacityPriceComponent extends VatRated {
  readonly dimension: 'CAPACITY';
  readonly price: PriceValue;
  readonly priceFormula?: never;
  readonly powerUnit: PowerUnit;
  readonly period: SubscriptionPeriod;
  /** As for a subscription. */
  readonly proration?: ProrationPolicy;
}

/**
 * Price per unit of measured peak power and per period (§4.7.1). The
 * conditions of its element select the measurements that count.
 */
export interface DemandPriceComponent extends VatRated {
  readonly dimension: 'DEMAND';
  readonly price: PriceValue;
  readonly priceFormula?: never;
  readonly powerUnit: PowerUnit;
  /** Period the price is stated for, which may differ from `measurement.peakPeriod`. */
  readonly period: SubscriptionPeriod;
  readonly proration?: ProrationPolicy;
  readonly measurement?: DemandMeasurement;
}

/** How the billed peak is measured, at least one member. What the source does not state is absent. */
export interface DemandMeasurement {
  /** Minutes over which the power is averaged: a positive integer. */
  readonly averagingMinutes?: string;
  /** Period that gives one peak, its highest average power. */
  readonly peakPeriod?: MeteringPeriod;
  /** How many successive peaks, the current one included, the billed power averages: `"1"` for none. */
  readonly averagedPeaks?: string;
  /** The billed power is never lower, in `powerUnit`. */
  readonly minimumPower?: DecimalString;
}
