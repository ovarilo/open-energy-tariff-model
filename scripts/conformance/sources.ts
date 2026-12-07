// Converters of the reference implementation, keyed by the source id of a
// source manifest (conformance/sources/<source>/manifest.json). Kept apart
// from `reference.ts` so that the pivot run loads no importer.
import {
  GLADYS_V1_FORMAT,
  type GladysImportOptions,
  importGladysContract,
  toConversionReport,
} from '../../src/index.ts';
import type { Converter } from './runner.ts';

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

/** The reference converters, for `referenceImplementation(referenceConverters)`. */
export const referenceConverters: Readonly<Record<string, Converter>> = {
  'gladys-contracts-v1': gladysContractsV1,
};
