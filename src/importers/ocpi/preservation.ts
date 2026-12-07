import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';
import type { Tariff221 } from '../../ocpi/v221/types.ts';

/**
 * Native OCPI 2.2.1 tariffs (charging tariffs published by a CPO) are kept
 * verbatim: they pass through unchanged. The native document holds its own
 * copy, so the caller's input cannot alter it afterwards.
 */
export function preserveNativeOcpiTariff221(tariff: Tariff221): NativeOcpiTariff221 {
  return { kind: 'NATIVE_OCPI_2.2.1', tariff: structuredClone(tariff) };
}
