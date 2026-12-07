// Test-only helpers shared by the native OCPI 2.2.1 importer suites.
import { toConversionReport, type ConversionReport } from '../../src/domain/conversion-report.ts';
import type { ConversionResult } from '../../src/domain/conversion.ts';
import { NATIVE_OCPI_221_FORMAT } from '../../src/importers/ocpi/import-native.ts';

/** Mapping options for the synthetic tariffs: Paris local time, a synthetic offer. */
export const syntheticMappingOptions = { timeZone: 'Europe/Paris', offer: 'Synthetic offer' };

/** The data of `result`; fails with its warnings when the data is absent. */
export function dataOf<T>(result: Pick<ConversionResult<T>, 'data' | 'warnings'>): T {
  if (result.data === undefined) throw new Error(result.warnings.join('\n'));
  return result.data;
}

/** The conversion report of `result`, read as a CC0-1.0 native OCPI 2.2.1 source. */
export function nativeReport(
  result: ConversionResult<unknown>,
  sourceId: string,
): ConversionReport {
  return toConversionReport(result, {
    format: NATIVE_OCPI_221_FORMAT,
    sourceId,
    licence: 'CC0-1.0',
  });
}

/** The findings of `nativeReport` as `[code, category, path]` rows. */
export function nativeFindingRows(result: ConversionResult<unknown>, sourceId: string) {
  return nativeReport(result, sourceId).findings.map(({ code, category, path }) => [
    code,
    category,
    path,
  ]);
}
