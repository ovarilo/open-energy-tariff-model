/**
 * OCPI 2.2.1 Tariff module types, written from the specification text
 * (`mod_tariffs.asciidoc`, `types.asciidoc` and the EnergyMix classes of
 * `mod_locations.asciidoc`, tag `v2.2.1-d2`). Field names and cardinalities
 * follow the spec; `?` cardinality maps to an optional property and `*` to an
 * optional array.
 *
 * Numbers are JSON numbers with at most 4 decimals (`types.asciidoc`); prices
 * exclude VAT and `vat` is a percentage.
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
  /** ISO 639-1 language code, string(2). */
  language: string;
  /** string(512), no markup. */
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
  /** Price per unit, excluding VAT. */
  price: number;
  /** VAT percentage; omitted means no VAT applies (not 0 %). */
  vat?: number;
  step_size: number;
}

export interface TariffRestrictions {
  /** `HH:MM` local time, inclusive. */
  start_time?: string;
  /** `HH:MM` local time, exclusive; `00:00` is the end of the day; wraps when earlier than `start_time`. */
  end_time?: string;
  /** `YYYY-MM-DD` local date, inclusive. */
  start_date?: string;
  /** `YYYY-MM-DD` local date, exclusive. */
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
