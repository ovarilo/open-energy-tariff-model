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
   * The bytes the tariff was read from, byte order mark included, in a copy
   * of the importer's own. Byte for byte only for a `Uint8Array` input; for
   * a string input, they are its UTF-8 encoding.
   */
  readonly bytes: Uint8Array;
  /**
   * Exact JSON lexeme of every number of the tariff, keyed by its JSON
   * Pointer (`/elements/0/price_components/1/price`,
   * `/elements/0/restrictions/max_duration`, `/min_price/excl_vat`).
   */
  readonly numberLexemes: ReadonlyMap<string, string>;
}
