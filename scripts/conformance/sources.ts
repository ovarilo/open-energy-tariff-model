// Converters of the reference implementation, keyed by the source id of a
// source manifest (conformance/sources/<source>/manifest.json). Kept apart
// from `reference.ts` so that the pivot run loads no importer.
import {
  type ConversionResult,
  GLADYS_V1_FORMAT,
  type GladysImportOptions,
  importGladysContract,
  importNativeOcpiTariff221,
  importNativeOcpiTariff221Source,
  NATIVE_OCPI_221_FORMAT,
  nativeOcpiToTariffPlan,
  toConversionReport,
} from '../../src/index.ts';
import type { ConversionOutcome, Converter } from './runner.ts';

/**
 * Gladys energy-contracts v1 file to a tariff plan. Options: `key` (the
 * contract key) and `kva` (the subscribed power), both strings, plus the
 * importer's optional `retrievedAt` and `uri`.
 */
const gladysContractsV1: Converter = (document, options) => {
  const { key, kva, ...rest } = options;
  const result = importGladysContract(
    document,
    String(key),
    String(kva),
    rest as GladysImportOptions,
  );
  const { status, findings } = toConversionReport(result, {
    format: GLADYS_V1_FORMAT,
    sourceId: String(key),
    licence: 'NOASSERTION',
  });
  return { status, findings, ...(result.data === undefined ? {} : { output: result.data.plan }) };
};

/** The status and findings of `result`, and its plan when it has one. */
function outcomeOf(result: ConversionResult<unknown>, sourceId: string): ConversionOutcome {
  const { status, findings } = toConversionReport(result, {
    format: NATIVE_OCPI_221_FORMAT,
    sourceId,
    licence: 'NOASSERTION',
  });
  return { status, findings, ...(result.data === undefined ? {} : { output: result.data }) };
}

/**
 * OCPI 2.2.1 Tariff to a tariff plan. Options: `timeZone` (the Location's
 * IANA zone) and `offer` (the plan name), both strings; `input` selects the
 * importer's entry point: the raw bytes by default, which keep the price
 * lexemes, or `"object"` for the parsed document.
 */
const ocpi221: Converter = (document, options, source) => {
  const imported =
    options['input'] === 'object'
      ? importNativeOcpiTariff221(document)
      : importNativeOcpiTariff221Source(source);
  const sourceId = String(imported.data?.tariff.id ?? 'unknown');
  if (imported.data === undefined) return outcomeOf(imported, sourceId);
  const mapped = nativeOcpiToTariffPlan(imported.data, {
    timeZone: options['timeZone'] as string,
    offer: String(options['offer']),
  });
  const before = outcomeOf(imported, sourceId);
  const after = outcomeOf(mapped, sourceId);
  // The import stage only refuses or keeps; its findings would come first.
  return { ...after, findings: [...before.findings, ...after.findings] };
};

/** The reference converters, for `referenceImplementation(referenceConverters)`. */
export const referenceConverters: Readonly<Record<string, Converter>> = {
  'gladys-contracts-v1': gladysContractsV1,
  'ocpi-2.2.1': ocpi221,
};
