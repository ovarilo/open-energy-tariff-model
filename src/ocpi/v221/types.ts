/**
 * TypeScript shapes of the OCPI 2.2.1 Tariff object (`ocpi/ocpi`, tag
 * `v2.2.1-d2`: `mod_tariffs.asciidoc`, `types.asciidoc` and the EnergyMix
 * classes of `mod_locations.asciidoc`; OCPI © EVRoaming Foundation). Written
 * by this project, not part of OCPI and not endorsed by the EVRoaming
 * Foundation; only interoperability facts come from the specification (object and field names,
 * value types, cardinalities, enumeration values). The comments are this
 * project's own and reproduce no OCPI text; the specification holds the
 * normative rules. See `docs/licensing.md`.
 *
 * A field OCPI marks optional is an optional property here, and a list field
 * an optional array. Prices are JSON numbers, before VAT; `vat` is a rate in
 * percent.
 */

/** RFC 3339 UTC timestamp, for example `2026-03-28T05:00:00Z`. */
export type DateTime = string;

export type TariffType =
  | 'AD_HOC_PAYMENT'
  | 'PROFILE_CHEAP'
  | 'PROFILE_FAST'
  | 'PROFILE_GREEN'
  | 'REGULAR';

export type TariffDimensionType = 'ENERGY' | 'FLAT' | 'PARKING_TIME' | 'TIME';

export type DayOfWeek =
  | 'MONDAY'
  | 'TUESDAY'
  | 'WEDNESDAY'
  | 'THURSDAY'
  | 'FRIDAY'
  | 'SATURDAY'
  | 'SUNDAY';

export type ReservationRestrictionType = 'RESERVATION' | 'RESERVATION_EXPIRES';

export interface DisplayText {
  /** Two-letter language code (ISO 639-1). */
  language: string;
  /** Plain text of at most 512 characters. */
  text: string;
}

export interface Price {
  excl_vat: number;
  incl_vat?: number;
}

export type EnergySourceCategory =
  | 'NUCLEAR'
  | 'GENERAL_FOSSIL'
  | 'COAL'
  | 'GAS'
  | 'GENERAL_GREEN'
  | 'SOLAR'
  | 'WIND'
  | 'WATER';

export type EnvironmentalImpactCategory = 'NUCLEAR_WASTE' | 'CARBON_DIOXIDE';

export interface EnergySource {
  source: EnergySourceCategory;
  percentage: number;
}

export interface EnvironmentalImpact {
  category: EnvironmentalImpactCategory;
  amount: number;
}

export interface EnergyMix {
  is_green_energy: boolean;
  energy_sources?: EnergySource[];
  environ_impact?: EnvironmentalImpact[];
  supplier_name?: string;
  energy_product_name?: string;
}

export interface PriceComponent {
  type: TariffDimensionType;
  /** Amount for one unit of the dimension, before VAT. */
  price: number;
  /** Rate in percent. Absent and `0` differ: absent says that no VAT applies at all. */
  vat?: number;
  step_size: number;
}

export interface TariffRestrictions {
  /** `HH:MM` in the Location's time zone; the window opens at this minute. */
  start_time?: string;
  /**
   * `HH:MM` in the Location's time zone; the window closes at this minute.
   * `00:00` closes it at midnight; a value before `start_time` makes the
   * window run past midnight into the next day.
   */
  end_time?: string;
  /** `YYYY-MM-DD` in the Location's time zone; the first day in the range. */
  start_date?: string;
  /** `YYYY-MM-DD` in the Location's time zone; the first day after the range. */
  end_date?: string;
  min_kwh?: number;
  max_kwh?: number;
  min_current?: number;
  max_current?: number;
  min_power?: number;
  max_power?: number;
  min_duration?: number;
  max_duration?: number;
  day_of_week?: DayOfWeek[];
  reservation?: ReservationRestrictionType;
}

export interface TariffElement {
  price_components: PriceComponent[];
  restrictions?: TariffRestrictions;
}

export interface Tariff {
  country_code: string;
  party_id: string;
  id: string;
  currency: string;
  type?: TariffType;
  tariff_alt_text?: DisplayText[];
  tariff_alt_url?: string;
  min_price?: Price;
  max_price?: Price;
  elements: TariffElement[];
  start_date_time?: DateTime;
  end_date_time?: DateTime;
  energy_mix?: EnergyMix;
  last_updated: DateTime;
}

/** Alias used by the public API to make the OCPI version explicit. */
export type Tariff221 = Tariff;
