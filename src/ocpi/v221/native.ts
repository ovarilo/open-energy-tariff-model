import type { Tariff221 } from './types.ts';

/** A native OCPI 2.2.1 tariff, kept verbatim by the importer and passed through by the exporter. */
export interface NativeOcpiTariff221 {
  readonly kind: 'NATIVE_OCPI_2.2.1';
  readonly tariff: Tariff221;
}
