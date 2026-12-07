import type { Tariff221 } from './types.ts';

/** A native OCPI 2.2.1 tariff, kept verbatim by the importer and passed through by the exporter. */
export interface NativeOcpiTariff221 {
  readonly kind: 'NATIVE_OCPI_2.2.1';
  readonly tariff: Tariff221;
  /** Present only when the tariff was imported from its raw text. */
  readonly source?: NativeOcpiSource221;
}

/** What the raw text of a native tariff holds beyond its parsed JSON. */
export interface NativeOcpiSource221 {
  /**
   * Exact JSON lexeme of each price component's `price`, keyed by the JSON
   * Pointer of the price (`/elements/0/price_components/1/price`).
   */
  readonly priceLexemes: ReadonlyMap<string, string>;
}
