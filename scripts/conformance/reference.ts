// Binding of the reference implementation to the conformance runner: ajv for
// the schemas, the pivot validator, `resolvePlan` and the content hashes.
// Converters are bound by the caller per source, so the pivot run loads no
// importer.
import { join } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import {
  type PivotDocumentKind,
  type PivotSemanticInput,
  planContentHash,
  resamplePrices,
  resolvePlan,
  type PriceViewChoice,
  viewPriceObservations,
  combinePriceSources,
  type PriceIndexSources,
  type PriceSourceRanking,
  type PriceViewOptions,
  selectPriceObservations,
  SPEC_VERSION,
  type TariffPlan,
  validatePivotDocument,
  validatePivotSemantics,
  versionContentHash,
} from '../../src/index.ts';
import type {
  ConformanceImplementation,
  Converter,
  RoundTrip,
  ScheduleExporter,
} from './runner.ts';

const repositoryRoot = join(import.meta.dirname, '..', '..');
const schemaDir = join(repositoryRoot, 'spec', 'schemas', SPEC_VERSION);
const idBase = `https://ovarilo.github.io/open-energy-tariff-model/spec/${SPEC_VERSION}/`;

/** ajv in strict mode with every schema of the spec version registered, collecting all errors. */
function createValidator() {
  // ajv ships CommonJS; under NodeNext the default import is `module.exports`.
  const ajv = new Ajv2020Module.default({ strict: true, allErrors: true });
  addFormatsModule.default(ajv);
  for (const name of readdirSync(schemaDir)
    .filter((n) => n.endsWith('.json'))
    .sort())
    ajv.addSchema(JSON.parse(readFileSync(join(schemaDir, name), 'utf8')) as object);
  return ajv;
}

/** The reference validator, exported for the schema suite's strict-mode checks. */
export const referenceAjv = createValidator();

/** The reference schema validation, with ajv's keyword and message text. */
export function validateWithAjv(schema: string, document: unknown) {
  const validator = referenceAjv.getSchema(`${idBase}${schema}.schema.json`);
  if (validator === undefined) throw new Error(`Schema ${schema} is not registered`);
  const valid = validator(document) as boolean;
  return { valid, errors: validator.errors ?? [], text: referenceAjv.errorsText(validator.errors) };
}

const SLOT_OF: Readonly<Record<PivotDocumentKind, keyof PivotSemanticInput>> = {
  'tariff-plan': 'plan',
  contract: 'contract',
  'calendar-observation-snapshot': 'snapshot',
  'public-holiday-calendar': 'publicHolidayCalendar',
  'price-index-snapshot': 'priceIndexSnapshot',
  'resolved-schedule': 'schedule',
  'conversion-report': 'report',
};

/** Reads a document through the typed validator; the runner has checked its schema. */
function typed<K extends PivotDocumentKind>(kind: K, document: unknown) {
  const result = validatePivotDocument(kind, document);
  if (!result.ok) throw new Error(`not a valid ${kind}`);
  return result.value;
}

/** Rule codes the reference resolver starts its refusal warnings with. */
const refusalCodes = (warnings: readonly string[]) =>
  warnings.flatMap((w) => /^(ETP-SEM-\d{3}) /.exec(w)?.[1] ?? []);

export function referenceImplementation(
  converters: Readonly<Record<string, Converter>> = {},
  roundTrips: Readonly<Record<string, Readonly<Record<string, RoundTrip>>>> = {},
  exporters: Readonly<Record<string, ScheduleExporter>> = {},
): ConformanceImplementation {
  return {
    specVersions: [SPEC_VERSION],
    validateSchema: validateWithAjv,
    semanticCodes(documents, consumer, usagePeriod) {
      const input: Record<string, unknown> = usagePeriod === undefined ? {} : { usagePeriod };
      for (const [kind, document] of Object.entries(documents))
        input[SLOT_OF[kind as PivotDocumentKind]] = typed(kind as PivotDocumentKind, document);
      const findings = validatePivotSemantics(input as PivotSemanticInput, {
        implementedSpecVersion: SPEC_VERSION,
        implementedExtensions: consumer.implementedExtensions,
      });
      return [...new Set(findings.map((f) => f.code))];
    },
    resolve({
      tariffPlan,
      contract,
      complementaryPlans,
      observations,
      publicHolidayCalendars,
      priceIndexSnapshots,
      pricesUsedAt,
      priceIndexView,
      priceIndexSources,
      period,
      dimension,
      consumer,
    }) {
      const result = resolvePlan({
        plan: typed('tariff-plan', tariffPlan),
        ...(contract === undefined ? {} : { contract: typed('contract', contract) }),
        complementaryPlans: complementaryPlans.map((p) => typed('tariff-plan', p)),
        observations: observations.map((o) => typed('calendar-observation-snapshot', o)),
        publicHolidayCalendars: publicHolidayCalendars.map((c) =>
          typed('public-holiday-calendar', c),
        ),
        priceIndexSnapshots: priceIndexSnapshots.map((s) => typed('price-index-snapshot', s)),
        ...(pricesUsedAt === undefined ? {} : { pricesUsedAt }),
        ...(priceIndexView === undefined
          ? {}
          : { priceIndexView: priceIndexView as unknown as PriceViewChoice }),
        ...(priceIndexSources === undefined
          ? {}
          : { priceIndexSources: priceIndexSources as unknown as PriceIndexSources }),
        period,
        ...(dimension === undefined ? {} : { dimension }),
        implementedExtensions: consumer.implementedExtensions,
      });
      if (result.data !== undefined) return { schedule: result.data };
      // No schedule at all, not even a gapped one: a refusal (§7.5, §11).
      if (result.status !== 'UNSUPPORTED')
        throw new Error(`${result.status} result without a schedule`);
      return { refused: refusalCodes(result.warnings) };
    },
    selectPrices({ snapshots, view, asOf, sources }) {
      const typedSnapshots = snapshots.map((s) => typed('price-index-snapshot', s));
      const ranked = sources as unknown as PriceSourceRanking | undefined;
      // One instant selects and judges freshness: a view brings its own (§6.5.5).
      if (view !== undefined && asOf !== undefined) throw new Error('a view excludes asOf');
      const replay = asOf === undefined ? {} : { asOf };
      const result =
        view !== undefined
          ? viewPriceObservations(typedSnapshots, view as unknown as PriceViewOptions, ranked)
          : ranked === undefined
            ? selectPriceObservations(typedSnapshots, replay)
            : combinePriceSources(typedSnapshots, { ...ranked, ...replay });
      if (!result.ok) return { refused: [result.rule] };
      const { ok: _, ...outcome } = result;
      return outcome;
    },
    resamplePrices({ snapshots, ...request }) {
      const result = resamplePrices({
        ...request,
        series: snapshots.map((s) => typed('price-index-snapshot', s)),
      });
      return result.data === undefined
        ? { refused: (result.classifiedWarnings ?? []).map(({ code }) => code) }
        : {
            prices: result.data.prices,
            gaps: result.data.gaps.flatMap(({ missing }) => missing),
          };
    },
    contentHashes(plan) {
      const p = plan as TariffPlan;
      return {
        planContentHash: planContentHash(p),
        versionContentHashes: Object.fromEntries(
          p.versions.map((v) => [v.id, versionContentHash(v)]),
        ),
      };
    },
    converters,
    roundTrips,
    exporters,
  };
}
