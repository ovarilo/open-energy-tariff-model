// Converters and round-trips of the reference implementation, keyed by the
// source id of a source manifest (conformance/sources/<source>/). Kept apart
// from `reference.ts` so that the pivot run loads no importer.
import {
  type ConversionResult,
  GLADYS_V1_FORMAT,
  type GladysImportOptions,
  exportNativeOcpiTariff221,
  exportNativeOcpiTariff221Source,
  exportOcpiTariff221,
  importGladysContract,
  importNativeOcpiTariff221,
  importNativeOcpiTariff221Source,
  LICENCE_NOT_STATED,
  lossless,
  NATIVE_OCPI_221_FORMAT,
  partial,
  type NativeOcpiTariff221,
  nativeOcpiToTariffPlan,
  type OcpiTariffExportOptions,
  type ResolvedScheduleDocument,
  resolvePlan,
  SPEC_VERSION,
  type TariffPlan,
  toConversionReport,
  validateOcpiTariff221,
} from '../../src/index.ts';
import { gaplessSchedule } from '../../src/resolution/gapless-schedule.ts';
import type { ConversionOutcome, Converter, RoundTrip, ScheduleExporter } from './runner.ts';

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
    licence: LICENCE_NOT_STATED,
  });
  return { status, findings, ...(result.data === undefined ? {} : { output: result.data.plan }) };
};

/** The status and findings of `result`, and its plan when it has one. */
function outcomeOf(result: ConversionResult<unknown>, sourceId: string): ConversionOutcome {
  const { status, findings } = toConversionReport(result, {
    format: NATIVE_OCPI_221_FORMAT,
    sourceId,
    licence: LICENCE_NOT_STATED,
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
  const imported = importOcpi221(document, options, source);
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

/** The native OCPI 2.2.1 import of a case: its raw bytes, or its parsed document. */
const importOcpi221 = (
  document: unknown,
  options: Readonly<Record<string, unknown>>,
  source: Uint8Array,
) =>
  options['input'] === 'object'
    ? importNativeOcpiTariff221(document)
    : importNativeOcpiTariff221Source(source);

/**
 * OCPI 2.2.1 Tariff imported as a native document, then exported again by
 * `exporter`. Options: `input`, as for the converter. The two reports are
 * built apart: `withFindingsOf` would drop the export's classified findings.
 */
const ocpi221Native =
  (exporter: (native: NativeOcpiTariff221) => ConversionResult<unknown>): RoundTrip =>
  (document, options, source) => {
    const imported = importOcpi221(document, options, source);
    const sourceId = String(imported.data?.tariff.id ?? 'unknown');
    if (imported.data === undefined) return outcomeOf(imported, sourceId);
    const before = outcomeOf(imported, sourceId);
    const after = outcomeOf(exporter(imported.data), sourceId);
    // The import only refuses or keeps, so the export status is the worse one.
    return { ...after, findings: [...before.findings, ...after.findings] };
  };

/**
 * Resolved schedule to an OCPI 2.2.1 Tariff. Options: those of
 * `exportOcpiTariff221` (`countryCode`, `partyId`, `tariffId`, `lastUpdated`,
 * `vatRatePercent`), all strings. A schedule with gaps is refused first, as
 * the Gladys pipeline does. The output is validated in the schedule's zone.
 */
const ocpi221Export: ScheduleExporter = {
  export(schedule, options) {
    const document = schedule as ResolvedScheduleDocument;
    const gapless = gaplessSchedule(lossless(document));
    const result =
      gapless.data === undefined
        ? gapless
        : exportOcpiTariff221(gapless.data, options as unknown as OcpiTariffExportOptions);
    const { status, findings } = toConversionReport(result, {
      format: `resolved-schedule/${SPEC_VERSION}`,
      sourceId: document.tariffId,
      licence: LICENCE_NOT_STATED,
    });
    return { status, findings, ...(result.data === undefined ? {} : { output: result.data }) };
  },
  validate: (document, schedule) =>
    validateOcpiTariff221(document, {
      timeZone: (schedule as ResolvedScheduleDocument).timeZone,
    }).errors,
};

const STATUS_RANK: Readonly<Record<string, number>> = { LOSSLESS: 0, PARTIAL: 1, UNSUPPORTED: 2 };
const worst = (...statuses: readonly string[]) =>
  statuses.reduce((a, b) => ((STATUS_RANK[b] ?? 0) > (STATUS_RANK[a] ?? 0) ? b : a));

/**
 * OCPI 2.2.1 Tariff imported into a tariff plan (options as for the
 * converter), resolved by `resolve` without observations over the case's
 * period, then exported as a schedule (export options as for the
 * exporter). The status is the worst of the three legs; the findings are
 * the import's, the resolution's, then the export's, each report built
 * apart. A gap is reported by the export leg alone, one `SCHEDULE_GAP`
 * finding per gap after the first one's summary: the resolver's only
 * warning without observations is that summary, so its classified
 * features are kept and its warnings are not. An `UNSUPPORTED` round-trip
 * emits no document. An import refusal is returned as is; a resolver
 * refusal throws, since an imported plan needs no calendar.
 */
export const ocpi221SemanticVia =
  (resolve: typeof resolvePlan): RoundTrip =>
  (document, options, source, leg) => {
    if (leg === undefined)
      throw new Error('a semantic round-trip needs a period and export options');
    const imported = ocpi221(document, options, source);
    if (imported.output === undefined) return imported;
    const resolution = resolve({
      plan: imported.output as TariffPlan,
      observations: [],
      period: leg.period,
    });
    const schedule = resolution.data;
    if (schedule === undefined)
      throw new Error(`the resolver refused the imported plan: ${resolution.warnings.join(' ')}`);
    if (resolution.warnings.length > 0 && schedule.gaps.length === 0)
      throw new Error(`unclassified resolver warnings: ${resolution.warnings.join(' ')}`);
    const resolved =
      resolution.unmappedFeatures.length === 0
        ? []
        : outcomeOf(partial(schedule, resolution.unmappedFeatures), schedule.tariffId).findings;
    const exported = ocpi221Export.export(schedule, leg.exportOptions);
    const status = worst(imported.status, resolution.status, exported.status);
    return {
      status,
      findings: [...imported.findings, ...resolved, ...exported.findings],
      schedule,
      ...(exported.output === undefined || status === 'UNSUPPORTED'
        ? {}
        : { output: exported.output }),
    };
  };

/** The reference converters, for `referenceImplementation(referenceConverters)`. */
export const referenceConverters: Readonly<Record<string, Converter>> = {
  'gladys-contracts-v1': gladysContractsV1,
  'ocpi-2.2.1': ocpi221,
};

/** The reference round-trips, keyed by source then by `via`. */
export const referenceRoundTrips: Readonly<Record<string, Readonly<Record<string, RoundTrip>>>> = {
  'ocpi-2.2.1': {
    'native-bytes': ocpi221Native(exportNativeOcpiTariff221Source),
    'native-object': ocpi221Native(exportNativeOcpiTariff221),
    semantic: ocpi221SemanticVia(resolvePlan),
  },
};

/** The reference schedule exporters, keyed by source. */
export const referenceExporters: Readonly<Record<string, ScheduleExporter>> = {
  'ocpi-2.2.1': ocpi221Export,
};
