import type {
  DecimalString,
  LocalDate,
  LocalTime,
  PriceBasis,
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
export const PRICE_DIMENSIONS = ['ENERGY', 'SUBSCRIPTION', 'CAPACITY', 'DEMAND'] as const;
export type PriceDimension = (typeof PRICE_DIMENSIONS)[number];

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
  readonly calendarReferences: readonly CalendarReference[];
  /** The public holiday calendar its `publicHoliday` conditions read (§4.1). */
  readonly publicHolidayCalendarId?: string;
  /** Mixes of this offer, one per year (§4.8, ETP-SEM-032). */
  readonly energyMixes?: readonly EnergyMix[];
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

/** An immutable version, effective over half-open local dates `[from, to)` (§4.3). */
export interface TariffPlanVersion {
  readonly id: string;
  readonly effective: { readonly from: LocalDate; readonly to?: LocalDate };
  readonly parameters?: { readonly subscribedPowerKva?: DecimalString };
  readonly componentGroups: readonly ComponentGroup[];
}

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
}

export type PriceComponent =
  | EnergyPriceComponent
  | TieredEnergyPriceComponent
  | SubscriptionPriceComponent
  | CapacityPriceComponent
  | DemandPriceComponent;

/** Price per kWh of measured active energy consumed. */
export interface EnergyPriceComponent {
  readonly dimension: 'ENERGY';
  readonly price: PriceValue;
  readonly consumptionTiers?: never;
}

/** Price per kWh that depends on the quantity consumed (§4.7.2). */
export interface TieredEnergyPriceComponent {
  readonly dimension: 'ENERGY';
  readonly price?: never;
  readonly consumptionTiers: ConsumptionTiers;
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

/** Price per subscription period (§4.7). */
export interface SubscriptionPriceComponent {
  readonly dimension: 'SUBSCRIPTION';
  readonly price: PriceValue;
  readonly period: SubscriptionPeriod;
  /** How a period held in part is charged; absent when the source does not say, never to be guessed. */
  readonly proration?: ProrationPolicy;
}

/** Price per unit of subscribed power and per period (§4.7.1). */
export interface CapacityPriceComponent {
  readonly dimension: 'CAPACITY';
  readonly price: PriceValue;
  readonly powerUnit: PowerUnit;
  readonly period: SubscriptionPeriod;
  /** As for a subscription. */
  readonly proration?: ProrationPolicy;
}

/**
 * Price per unit of measured peak power and per period (§4.7.1). The
 * conditions of its element select the measurements that count.
 */
export interface DemandPriceComponent {
  readonly dimension: 'DEMAND';
  readonly price: PriceValue;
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
