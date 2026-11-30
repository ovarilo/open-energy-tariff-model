/**
 * Experimental intermediate representation (IR) of an energy supply tariff.
 *
 * Scope is deliberately minimal (M0): enough to carry French regulated
 * residential tariffs (BASE, HP/HC, Tempo) from a source format to an OCPI
 * projection without losing what OCPI cannot carry. It is NOT a proposal for a
 * shared specification; see docs/architecture.md.
 *
 * Conventions:
 * - Monetary amounts are decimal strings (`"0.1356"`), never numbers.
 * - Dates are ISO local dates (`YYYY-MM-DD`) in the tariff time zone.
 *   Ranges are half-open: `from` inclusive, `to` exclusive.
 * - Times of day are `HH:MM` local wall-clock times; `"24:00"` is only allowed
 *   as the end of a window.
 */

/** Decimal number serialized as a string, for example `"0.1356"`. */
export type DecimalString = string;
/** ISO 8601 local date, `YYYY-MM-DD`. */
export type LocalDate = string;
/** Local wall-clock time `HH:MM`. */
export type LocalTime = string;

export interface Provenance {
  /** Source format identifier, for example `gladys-energy-contracts/v1`. */
  readonly format: string;
  /** Identifier of the tariff in the source, for example `synthetic-tempo`. */
  readonly sourceId: string;
  readonly uri?: string;
  readonly retrievedAt?: string;
  /** SPDX identifier or free text when no SPDX identifier exists. */
  readonly licence: string;
  readonly attribution?: string;
  readonly notes?: readonly string[];
}

/**
 * Whether prices include taxes. French regulated tariffs published as TTC
 * include VAT, excise (accise) and CTA; HT excludes all of them.
 */
export type PriceBasis = 'TAX_INCLUDED' | 'TAX_EXCLUDED';

/** A public offer as published by a supplier, independent of any customer. */
export interface TariffDefinition {
  readonly id: string;
  readonly supplier?: string;
  readonly offer: string;
  readonly currency: string;
  /** IANA time zone in which dates and times are expressed. */
  readonly timeZone: string;
  readonly priceBasis: PriceBasis;
  /** Calendars whose observations select prices, for example Tempo colours. */
  readonly calendarDependencies: readonly CalendarDependency[];
  /** Immutable, non-overlapping versions ordered by `effective.from`. */
  readonly versions: readonly TariffVersion[];
  readonly provenance: Provenance;
}

export interface CalendarDependency {
  /** Calendar identifier, for example `FR_TEMPO`. */
  readonly calendar: string;
  /**
   * Local time at which a calendar day starts. Tempo days run from 06:00 to
   * 06:00 the next day, so 00:00-06:00 on date D carries the value of D-1.
   */
  readonly dayStartsAt: LocalTime;
  /** Every value the calendar may take, for example BLUE, WHITE, RED. */
  readonly values: readonly string[];
}

export interface TariffVersion {
  /** Stable identifier of this contractual version. */
  readonly id: string;
  readonly effective: { readonly from: LocalDate; readonly to?: LocalDate };
  /** Subscribed power in kVA the prices apply to, when power-dependent. */
  readonly subscribedPowerKva?: string;
  readonly components: readonly TariffComponent[];
}

export type TariffComponent = EnergyCharge | FixedCharge;

/** Price per kWh consumed, applicable under conditions. */
export interface EnergyCharge {
  readonly kind: 'ENERGY';
  readonly id: string;
  readonly pricePerKwh: DecimalString;
  /** All conditions must hold. An empty object means always applicable. */
  readonly applicability: Applicability;
}

export interface Applicability {
  /** Calendar value that must be observed for the tariff day. */
  readonly calendarValue?: { readonly calendar: string; readonly value: string };
  /** Explicit local time windows. */
  readonly timeWindows?: readonly TimeWindow[];
  /**
   * Time band whose windows are defined by the subscribed contract, not by the
   * offer (French HP/HC off-peak hours depend on the delivery point).
   */
  readonly contractTimeBand?: ContractTimeBand;
}

export type ContractTimeBand = 'PEAK' | 'OFF_PEAK';

/** Half-open local window `[start, end)`; `end` may be `"24:00"`. */
export interface TimeWindow {
  readonly start: LocalTime;
  readonly end: LocalTime;
}

/** Recurring charge independent of consumption (subscription, standing charge). */
export interface FixedCharge {
  readonly kind: 'FIXED';
  readonly id: string;
  readonly amount: DecimalString;
  readonly period: 'MONTH' | 'YEAR' | 'DAY';
  readonly notes?: readonly string[];
}

/**
 * Parameters of a subscribed contract that complete a public offer. Private
 * contract parameters must never enter a public catalogue.
 */
export interface ContractParameters {
  readonly tariffId: string;
  readonly subscribedPowerKva?: string;
  /** Off-peak windows of the delivery point; peak is the complement. */
  readonly offPeakWindows?: readonly TimeWindow[];
}
