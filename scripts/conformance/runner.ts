// Portable runner of the conformance manifests (spec/conformance/README.md):
// it reads one manifest, runs every case against an implementation binding
// and judges the outcome with the comparison rules of the README. It knows
// no implementation: `reference.ts` binds the reference one.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jcsCanonicalJson } from '../../src/domain/identity.ts';

/** Manifest format major version this runner implements. */
export const MANIFEST_MAJOR = 1;

export type ManifestScope =
  | { readonly kind: 'pivot' }
  | { readonly kind: 'source'; readonly source: string; readonly direction: 'import' | 'export' };

/** A case as the manifest holds it; kind-specific members are read by kind. */
export interface ManifestCase {
  readonly id: string;
  readonly kind: string;
  readonly category?: string;
  readonly features?: readonly string[];
  readonly specSections?: readonly string[];
  readonly description?: string;
  readonly [member: string]: unknown;
}

export interface ConformanceManifest {
  readonly manifestVersion: string;
  readonly specVersion: string;
  readonly scope: ManifestScope;
  readonly cases: readonly ManifestCase[];
}

export interface Consumer {
  readonly implementedExtensions: readonly string[];
}

export interface ResolutionInput {
  readonly tariffPlan: unknown;
  readonly contract?: unknown;
  readonly complementaryPlans: readonly unknown[];
  readonly observations: readonly unknown[];
  readonly publicHolidayCalendars: readonly unknown[];
  readonly priceIndexSnapshots: readonly unknown[];
  /** The instant the index values are used at. */
  readonly pricesUsedAt?: string;
  /** Name and parameters of the view the index values are taken through (§6.5.5). */
  readonly priceIndexView?: Readonly<Record<string, unknown>>;
  /** Ranking and conflict policy of the sources of the indexes (§6.5.6). */
  readonly priceIndexSources?: Readonly<Record<string, unknown>>;
  /** The energy to price; absent for `ENERGY`. */
  readonly dimension?: 'FEED_IN_ENERGY';
  readonly period: { readonly fromTariffDay: string; readonly toTariffDay: string };
  readonly consumer: Consumer;
}

/** A span of instants, as RFC 3339 text. */
interface InstantSpan {
  readonly start: string;
  readonly end: string;
}

export interface PriceResamplingInput {
  readonly snapshots: readonly unknown[];
  readonly slots: readonly InstantSpan[];
  readonly fractionDigits?: number;
}

/** A price per slot, and the spans without a price inside the other slots. */
export interface PriceResamplingOutcome {
  readonly prices: readonly (InstantSpan & {
    readonly value: string;
    readonly status: string;
    readonly rounded?: true;
  })[];
  readonly gaps: readonly (InstantSpan & { readonly reason: string })[];
}

export interface ConversionFindingKey {
  readonly code: string;
  readonly category: string;
  readonly path?: string;
}

export interface ConversionOutcome {
  readonly status: string;
  readonly findings: readonly ConversionFindingKey[];
  readonly output?: unknown;
  /** The resolved schedule a semantic round-trip went through, gaps included. */
  readonly schedule?: unknown;
}

/**
 * Converts one source document; bound per source id of a `source` manifest.
 * `document` is the file parsed as JSON, or `undefined` when it is not JSON;
 * `source` holds the file's exact bytes, for converters that read lexemes or
 * must judge text that does not parse.
 */
export type Converter = (
  document: unknown,
  options: Readonly<Record<string, unknown>>,
  source: Uint8Array,
) => ConversionOutcome;

/** What an implementation under test exposes to the runner. */
export interface ConformanceImplementation {
  /** Specification versions the implementation supports; a manifest of another one is refused. */
  readonly specVersions: readonly string[];
  /** Validates `document` against a document schema; errors carry JSON Pointers. */
  validateSchema(
    schema: string,
    document: unknown,
  ): { readonly valid: boolean; readonly errors: readonly { readonly instancePath: string }[] };
  /**
   * Rule codes that schema-valid documents, keyed by schema name, produce
   * together, used for the tariff days of `usagePeriod` when the case gives one (§7.4).
   */
  semanticCodes(
    documents: Readonly<Record<string, unknown>>,
    consumer: Consumer,
    usagePeriod?: ResolutionInput['period'],
  ): readonly string[];
  /** A resolved schedule, or the rule codes of a refusal. */
  resolve(
    input: ResolutionInput,
  ): { readonly schedule: unknown } | { readonly refused: readonly string[] };
  /** The prices retained from snapshots of one price index (§6.5.4), or the refusing rule code. */
  selectPrices(input: {
    readonly snapshots: readonly unknown[];
    readonly asOf?: string;
    /** Name and parameters of the view to apply (§6.5.5). */
    readonly view?: Readonly<Record<string, unknown>>;
    /** Ranking and conflict policy of the sources (§6.5.6). */
    readonly sources?: Readonly<Record<string, unknown>>;
  }):
    | {
        readonly prices: readonly unknown[];
        readonly excluded?: readonly unknown[];
        readonly conflicts?: readonly unknown[];
      }
    | { readonly refused: readonly string[] };
  /** Prices of other spans than those observed (§6.7), or the rule codes of a refusal. */
  resamplePrices(
    input: PriceResamplingInput,
  ): PriceResamplingOutcome | { readonly refused: readonly string[] };
  /** Content identity of a plan revision and of each version, keyed by version id (§10.1). */
  contentHashes(plan: unknown): {
    readonly planContentHash: string;
    readonly versionContentHashes: Readonly<Record<string, string>>;
  };
  /** Converters keyed by the `scope.source` of a source manifest. */
  readonly converters?: Readonly<Record<string, Converter>>;
  /** Round-trips keyed by the `scope.source` of a source manifest, then by `via`. */
  readonly roundTrips?: Readonly<Record<string, Readonly<Record<string, RoundTrip>>>>;
  /** Schedule exporters keyed by the `scope.source` of an export manifest. */
  readonly exporters?: Readonly<Record<string, ScheduleExporter>>;
}

/**
 * Exports a resolved schedule to a source format; bound per source id of an
 * export manifest. `export` takes the schema-valid resolved-schedule document
 * and the case's options; its outcome's `output` is the emitted document as a
 * JSON value. `validate` says why a document is not valid in the format for
 * the schedule it was exported from: empty when it is.
 */
export interface ScheduleExporter {
  export(schedule: unknown, options: Readonly<Record<string, unknown>>): ConversionOutcome;
  validate(document: unknown, schedule: unknown): readonly string[];
}

/** What a semantic round-trip needs beyond the import options. */
export interface SemanticLeg {
  readonly period: ResolutionInput['period'];
  readonly exportOptions: Readonly<Record<string, unknown>>;
}

/**
 * Reads one source document and emits it again in its own format, by the
 * path a round-trip case names in `via`. Called like a `Converter`; the
 * outcome's `output` is the emitted document: bytes (a `Uint8Array`) or a
 * JSON value. A `semantic` round-trip also receives the evaluation period
 * and the export options, and returns the resolved schedule it went through
 * as `schedule`.
 */
export type RoundTrip = (
  document: unknown,
  options: Readonly<Record<string, unknown>>,
  source: Uint8Array,
  leg?: SemanticLeg,
) => ConversionOutcome;

export interface CaseResult {
  readonly caseId: string;
  readonly kind: string;
  readonly passed: boolean;
  /** Set when the runner does not know the case's kind: neither passed nor judged. */
  readonly skipped?: true;
  /** Why the case failed or was skipped; empty when it passed. */
  readonly reason: string;
  /** What the implementation produced (schedule, outcome), for stricter callers. */
  readonly actual?: unknown;
}

export interface RunContext {
  /** Directory that case paths are relative to: the manifest's own. */
  readonly baseDir: string;
  readonly scope: ManifestScope;
  readonly implementation: ConformanceImplementation;
}

/** Reads a manifest file; throws on a major format version this runner does not implement. */
export function loadManifest(path: string): ConformanceManifest {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as ConformanceManifest;
  checkVersion(manifest);
  return manifest;
}

/**
 * Runs every case of `manifest`; case paths are relative to `baseDir`.
 * Throws on a major format version this runner does not implement, or on a
 * specification version the implementation does not support.
 */
export function runManifest(
  manifest: ConformanceManifest,
  options: { readonly baseDir: string; readonly implementation: ConformanceImplementation },
): CaseResult[] {
  checkVersion(manifest);
  const { specVersions } = options.implementation;
  if (!specVersions.includes(manifest.specVersion))
    throw new RangeError(
      `Specification version ${String(manifest.specVersion)} is not supported by the implementation (${specVersions.join(', ')}).`,
    );
  const context: RunContext = { ...options, scope: manifest.scope };
  return manifest.cases.map((c) => runCase(c, context));
}

/**
 * What makes a run unfit as evidence: no case executed, or a case skipped
 * because its kind is unknown. A consumer may skip unknown kinds; the
 * reference suite must not.
 */
export function runProblems(results: readonly CaseResult[]): string[] {
  const problems = results
    .filter((r) => r.skipped === true)
    .map((r) => `${r.caseId}: skipped, ${r.reason}`);
  if (results.every((r) => r.skipped === true)) problems.unshift('no case was executed');
  return problems;
}

/** Runs one case; any object with an `id` and a `kind` is accepted, its other members read by kind. */
export function runCase(
  c: { readonly id: string; readonly kind: string },
  context: RunContext,
): CaseResult {
  const members = c as unknown as CaseMembers;
  const judge = JUDGES[c.kind];
  if (judge === undefined) {
    return {
      caseId: c.id,
      kind: c.kind,
      passed: false,
      skipped: true,
      reason: `kind "${c.kind}" is not implemented by this runner`,
    };
  }
  try {
    const { failure, actual, skipped } = judge(members, context);
    if (skipped !== undefined)
      return { caseId: c.id, kind: c.kind, passed: false, skipped: true, reason: skipped };
    return {
      caseId: c.id,
      kind: c.kind,
      passed: failure === undefined,
      reason: failure ?? '',
      ...(actual === undefined ? {} : { actual }),
    };
  } catch (error) {
    return { caseId: c.id, kind: c.kind, passed: false, reason: `threw: ${String(error)}` };
  }
}

function checkVersion(manifest: ConformanceManifest): void {
  const major = Number(/^(\d+)\./.exec(String(manifest.manifestVersion))?.[1]);
  if (major !== MANIFEST_MAJOR)
    throw new RangeError(
      `Manifest format ${String(manifest.manifestVersion)} is not ${MANIFEST_MAJOR}.x.`,
    );
}

/** A failure message, or none, and what the implementation produced; or why the case is skipped. */
interface Judgement {
  readonly failure?: string;
  readonly actual?: unknown;
  readonly skipped?: string;
}
/** A case with its kind-specific members, read by name. */
type CaseMembers = ManifestCase & Readonly<Record<string, unknown>>;
type Judge = (c: CaseMembers, context: RunContext) => Judgement;

const JUDGES: Readonly<Record<string, Judge>> = {
  schema: judgeSchema,
  semantic: judgeSemantic,
  resolution: judgeResolution,
  identity: judgeIdentity,
  'price-selection': judgePriceSelection,
  'price-resampling': judgePriceResampling,
  conversion: judgeConversion,
  'round-trip': judgeRoundTrip,
};

const read = (context: RunContext, path: string): unknown =>
  JSON.parse(readFileSync(join(context.baseDir, path), 'utf8'));

/** Reads a case document and checks it against its schema. */
function load(context: RunContext, schema: string, path: string): unknown {
  const document = read(context, path);
  const { valid, errors } = context.implementation.validateSchema(schema, document);
  if (!valid)
    throw new Error(`${path} is not a valid ${schema}: ${errors.map((e) => e.instancePath)}`);
  return document;
}

const consumerOf = (c: CaseMembers): Consumer => ({
  implementedExtensions:
    (c['consumer'] as Partial<Consumer> | undefined)?.implementedExtensions ?? [],
});

// Schema cases: the set of instance paths, keywords ignored (README).
function judgeSchema(c: CaseMembers, context: RunContext): Judgement {
  const expected = c['expect'] as {
    readonly valid: boolean;
    readonly errors?: readonly { readonly instancePath: string }[];
  };
  const result = context.implementation.validateSchema(
    c['schema'] as string,
    read(context, c['document'] as string),
  );
  const actual = new Set(result.errors.map((e) => e.instancePath));
  if (expected.valid)
    return result.valid ? {} : { failure: `rejected at ${[...actual].join(', ')}` };
  if (result.valid) return { failure: 'accepted, expected a rejection' };
  const paths = new Set((expected.errors ?? []).map((e) => e.instancePath));
  const missing = [...paths].filter((p) => !actual.has(p));
  const unexpected = [...actual].filter((p) => !paths.has(p));
  if (missing.length > 0) return { failure: `no error at ${missing.join(', ')}` };
  if (unexpected.length > 0) return { failure: `unexpected error at ${unexpected.join(', ')}` };
  return {};
}

// Semantic cases: the set of rule codes.
function judgeSemantic(c: CaseMembers, context: RunContext): Judgement {
  const documents = Object.fromEntries(
    Object.entries(c['documents'] as Record<string, string>).map(([schema, path]) => [
      schema,
      load(context, schema, path),
    ]),
  );
  const codes = context.implementation.semanticCodes(
    documents,
    consumerOf(c),
    c['usagePeriod'] as ResolutionInput['period'] | undefined,
  );
  const expected = (c['expect'] as { readonly codes: readonly string[] }).codes;
  return sameSet(codes, expected)
    ? { actual: codes }
    : {
        failure: `codes [${[...new Set(codes)].sort()}], expected [${[...expected].sort()}]`,
        actual: codes,
      };
}

// Resolution cases: a normalised schedule under JCS, or a refusal by rule code.
function judgeResolution(c: CaseMembers, context: RunContext): Judgement {
  const input = c['input'] as {
    readonly tariffPlan: string;
    readonly contract?: string;
    readonly complementaryPlans?: readonly string[];
    readonly observations: readonly string[];
    readonly publicHolidayCalendars?: readonly string[];
    readonly priceIndexSnapshots?: readonly string[];
    readonly pricesUsedAt?: string;
    readonly priceIndexView?: ResolutionInput['priceIndexView'];
    readonly priceIndexSources?: ResolutionInput['priceIndexSources'];
    readonly dimension?: 'FEED_IN_ENERGY';
    readonly period: ResolutionInput['period'];
  };
  const expected = c['expect'] as { readonly schedule: string } | { readonly rule: string };
  const outcome = context.implementation.resolve({
    tariffPlan: load(context, 'tariff-plan', input.tariffPlan),
    ...(input.contract === undefined
      ? {}
      : { contract: load(context, 'contract', input.contract) }),
    complementaryPlans: (input.complementaryPlans ?? []).map((p) =>
      load(context, 'tariff-plan', p),
    ),
    observations: input.observations.map((p) => load(context, 'calendar-observation-snapshot', p)),
    publicHolidayCalendars: (input.publicHolidayCalendars ?? []).map((p) =>
      load(context, 'public-holiday-calendar', p),
    ),
    priceIndexSnapshots: (input.priceIndexSnapshots ?? []).map((p) =>
      load(context, 'price-index-snapshot', p),
    ),
    ...(input.pricesUsedAt === undefined ? {} : { pricesUsedAt: input.pricesUsedAt }),
    ...(input.priceIndexView === undefined ? {} : { priceIndexView: input.priceIndexView }),
    ...(input.priceIndexSources === undefined
      ? {}
      : { priceIndexSources: input.priceIndexSources }),
    period: input.period,
    ...(input.dimension === undefined ? {} : { dimension: input.dimension }),
    consumer: consumerOf(c),
  });
  if ('rule' in expected) {
    if ('schedule' in outcome)
      return {
        failure: `produced a schedule, expected a refusal by ${expected.rule}`,
        actual: outcome,
      };
    return outcome.refused.includes(expected.rule)
      ? { actual: outcome }
      : {
          failure: `refused with [${outcome.refused}], expected ${expected.rule}`,
          actual: outcome,
        };
  }
  const schedule = load(context, 'resolved-schedule', expected.schedule);
  if (!('schedule' in outcome))
    return { failure: `refused with [${outcome.refused}], expected a schedule`, actual: outcome };
  const failure = scheduleFailure(context, outcome.schedule, schedule);
  return failure === undefined
    ? { actual: outcome.schedule }
    : { failure, actual: outcome.schedule };
}

/**
 * Why `produced` does not match the expected resolved `schedule`: it is not
 * a valid resolved-schedule, or differs from it after normalisation.
 */
function scheduleFailure(
  context: RunContext,
  produced: unknown,
  schedule: unknown,
): string | undefined {
  const { valid, errors } = context.implementation.validateSchema('resolved-schedule', produced);
  if (!valid)
    return `produced schedule is not a valid resolved-schedule: ${errors.map((e) => e.instancePath)}`;
  const equal =
    jcsCanonicalJson(normaliseSchedule(produced)) === jcsCanonicalJson(normaliseSchedule(schedule));
  return equal ? undefined : 'schedule differs from the expected one';
}

// Identity cases: lowercase hex SHA-256 strings, compared exactly.
function judgeIdentity(c: CaseMembers, context: RunContext): Judgement {
  const plan = load(context, 'tariff-plan', c['document'] as string);
  const expected = c['expect'] as {
    readonly planContentHash?: string;
    readonly versionContentHashes?: Readonly<Record<string, string>>;
  };
  const actual = context.implementation.contentHashes(plan);
  if (expected.planContentHash !== undefined && actual.planContentHash !== expected.planContentHash)
    return { failure: `plan hash ${actual.planContentHash}`, actual };
  if (
    expected.versionContentHashes !== undefined &&
    jcsCanonicalJson(actual.versionContentHashes) !==
      jcsCanonicalJson(expected.versionContentHashes)
  )
    return { failure: `version hashes ${JSON.stringify(actual.versionContentHashes)}`, actual };
  return { actual };
}

// Price selection cases: the retained prices in order, bounds as instants, or a refusal.
function judgePriceSelection(c: CaseMembers, context: RunContext): Judgement {
  const input = c['input'] as {
    readonly snapshots: readonly string[];
    readonly asOf?: string;
    readonly view?: Readonly<Record<string, unknown>>;
    readonly sources?: Readonly<Record<string, unknown>>;
  };
  const expected = c['expect'] as
    | { readonly prices: string; readonly excluded?: string; readonly conflicts?: string }
    | { readonly rule: string };
  const outcome = context.implementation.selectPrices({
    ...input,
    snapshots: input.snapshots.map((p) => load(context, 'price-index-snapshot', p)),
  });
  if ('rule' in expected) {
    if ('prices' in outcome)
      return {
        failure: `selected prices, expected a refusal by ${expected.rule}`,
        actual: outcome,
      };
    return outcome.refused.includes(expected.rule)
      ? { actual: outcome }
      : {
          failure: `refused with [${outcome.refused}], expected ${expected.rule}`,
          actual: outcome,
        };
  }
  if (!('prices' in outcome))
    return { failure: `refused with [${outcome.refused}], expected prices`, actual: outcome };
  const normalised = (prices: readonly unknown[]) =>
    jcsCanonicalJson(
      (prices as readonly SelectedPriceEntry[]).map((p) => ({
        ...p,
        start: instant(p.start),
        end: instant(p.end),
        ...(p.publishedAt === undefined ? {} : { publishedAt: instant(p.publishedAt) }),
        ...(p.retrievedAt === undefined ? {} : { retrievedAt: instant(p.retrievedAt) }),
        ...(p.expiresAt === undefined ? {} : { expiresAt: instant(p.expiresAt) }),
      })),
    );
  const same = (actual: readonly unknown[], path: string) =>
    normalised(actual) === normalised(read(context, path) as readonly unknown[]);
  if (!same(outcome.prices, expected.prices))
    return { failure: 'prices differ from the expected ones', actual: outcome };
  if (expected.excluded !== undefined && !same(outcome.excluded ?? [], expected.excluded))
    return { failure: 'excluded intervals differ from the expected ones', actual: outcome };
  if (expected.conflicts !== undefined && !same(outcome.conflicts ?? [], expected.conflicts))
    return { failure: 'conflicts differ from the expected ones', actual: outcome };
  return { actual: outcome };
}

interface SelectedPriceEntry {
  readonly start: string;
  readonly end: string;
  readonly publishedAt?: string;
  readonly retrievedAt?: string;
  readonly expiresAt?: string;
}

// Price resampling cases: prices and gaps with their bounds as instants, or a
// refusal by rule code.
function judgePriceResampling(c: CaseMembers, context: RunContext): Judgement {
  const input = c['input'] as Omit<PriceResamplingInput, 'snapshots'> & {
    readonly snapshots: readonly string[];
  };
  const expected = c['expect'] as PriceResamplingOutcome | { readonly rule: string };
  const actual = context.implementation.resamplePrices({
    ...input,
    snapshots: input.snapshots.map((path) => load(context, 'price-index-snapshot', path)),
  });
  if ('rule' in expected) {
    if (!('refused' in actual))
      return { failure: `gave prices, expected a refusal by ${expected.rule}`, actual };
    return actual.refused.includes(expected.rule)
      ? { actual }
      : { failure: `refused with [${actual.refused}], expected ${expected.rule}`, actual };
  }
  if ('refused' in actual)
    return { failure: `refused with [${actual.refused}], expected prices`, actual };
  const portable = ({ prices, gaps }: PriceResamplingOutcome) =>
    jcsCanonicalJson({
      prices: prices.map(({ start, end, value, status, rounded }) => ({
        start: instant(start),
        end: instant(end),
        value,
        status,
        rounded: rounded === true,
      })),
      gaps: gaps.map(({ start, end, reason }) => ({
        start: instant(start),
        end: instant(end),
        reason,
      })),
    });
  return portable(actual) === portable(expected)
    ? { actual }
    : { failure: `gave ${portable(actual)}, expected ${portable(expected)}`, actual };
}

// Conversion cases: status, findings as a set, output under JCS; an import
// reads a source document into a tariff plan, an export writes a resolved
// schedule in the source format.
function judgeConversion(c: CaseMembers, context: RunContext): Judgement {
  const { scope } = context;
  if (scope.kind !== 'source') return { failure: 'a conversion case needs a source manifest' };
  return scope.direction === 'export'
    ? judgeExport(c, context, scope.source)
    : judgeImport(c, context, scope.source);
}

function judgeImport(c: CaseMembers, context: RunContext, source: string): Judgement {
  const { implementation } = context;
  const convert = implementation.converters?.[source];
  if (convert === undefined) return { failure: `no converter is bound to ${source}` };
  const input = c['input'] as {
    readonly document: string;
    readonly options?: Readonly<Record<string, unknown>>;
  };
  const expected = c['expect'] as {
    readonly status: string;
    readonly findings: readonly ConversionFindingKey[];
    readonly output?: string;
    readonly compareProvenance?: boolean;
  };
  const bytes = new Uint8Array(readFileSync(join(context.baseDir, input.document)));
  const actual = convert(parseOrUndefined(bytes), input.options ?? {}, bytes);
  const reportFailure = conversionReportFailure(actual, expected);
  if (reportFailure !== undefined) return { failure: reportFailure, actual };
  if (expected.output === undefined) return { actual };
  if (actual.output === undefined) return { failure: 'no output, expected one', actual };
  const wanted = load(context, 'tariff-plan', expected.output);
  const { valid, errors } = implementation.validateSchema('tariff-plan', actual.output);
  if (!valid)
    return {
      failure: `output is not a valid tariff-plan: ${errors.map((e) => e.instancePath)}`,
      actual,
    };
  const codes = implementation.semanticCodes(
    { 'tariff-plan': actual.output },
    { implementedExtensions: [] },
  );
  if (codes.length > 0) return { failure: `output breaks [${codes}]`, actual };
  const strip = (plan: unknown) =>
    expected.compareProvenance === true ? plan : withoutProvenance(plan);
  return jcsCanonicalJson(strip(actual.output)) === jcsCanonicalJson(strip(wanted))
    ? { actual }
    : { failure: 'output differs from the expected one', actual };
}

// Export cases: the input is a resolved schedule, schema-valid and breaking
// no rule; the output and the expected document must both pass the format
// validator, then compare under JCS.
function judgeExport(c: CaseMembers, context: RunContext, source: string): Judgement {
  const { implementation } = context;
  const exporter = implementation.exporters?.[source];
  if (exporter === undefined) return { failure: `no exporter is bound to ${source}` };
  const input = c['input'] as {
    readonly document: string;
    readonly options?: Readonly<Record<string, unknown>>;
  };
  const expected = c['expect'] as {
    readonly status: string;
    readonly findings: readonly ConversionFindingKey[];
    readonly output?: string;
  };
  const schedule = load(context, 'resolved-schedule', input.document);
  const broken = implementation.semanticCodes(
    { 'resolved-schedule': schedule },
    { implementedExtensions: [] },
  );
  if (broken.length > 0) return { failure: `input breaks [${broken}]` };
  const actual = exporter.export(schedule, input.options ?? {});
  const reportFailure = conversionReportFailure(actual, expected);
  if (reportFailure !== undefined) return { failure: reportFailure, actual };
  if (expected.output === undefined) return { actual };
  if (actual.output === undefined) return { failure: 'no output, expected one', actual };
  const invalid = exporter.validate(actual.output, schedule);
  if (invalid.length > 0) return { failure: `output is not valid: ${invalid.join('; ')}`, actual };
  const wanted = read(context, expected.output);
  const wrong = exporter.validate(wanted, schedule);
  if (wrong.length > 0)
    return { failure: `expected output is not valid: ${wrong.join('; ')}`, actual };
  return jcsCanonicalJson(actual.output) === jcsCanonicalJson(wanted)
    ? { actual }
    : { failure: 'output differs from the expected one', actual };
}

// Round-trip cases: status, findings as a set, then the emitted document:
// byte for byte against the input, or under JCS against an expected one.
function judgeRoundTrip(c: CaseMembers, context: RunContext): Judgement {
  const { scope, implementation } = context;
  if (scope.kind !== 'source') return { failure: 'a round-trip case needs a source manifest' };
  const via = c['via'] as string;
  const input = c['input'] as {
    readonly document: string;
    readonly options?: Readonly<Record<string, unknown>>;
  } & Partial<SemanticLeg>;
  const expected = c['expect'] as {
    readonly status: string;
    readonly findings: readonly ConversionFindingKey[];
    readonly output?: string | { readonly sameBytesAsInput: true };
    readonly schedule?: string;
  };
  const sameBytes = typeof expected.output === 'object';
  if (sameBytes && (via !== 'native-bytes' || (input.options?.['input'] ?? 'raw') !== 'raw'))
    return { failure: 'sameBytesAsInput needs via native-bytes and a raw input' };
  const roundTrip = implementation.roundTrips?.[scope.source]?.[via];
  if (roundTrip === undefined)
    return { skipped: `no ${via} round-trip is bound to ${scope.source}` };
  const bytes = new Uint8Array(readFileSync(join(context.baseDir, input.document)));
  const leg =
    via === 'semantic'
      ? { period: input.period as SemanticLeg['period'], exportOptions: input.exportOptions ?? {} }
      : undefined;
  const actual = roundTrip(parseOrUndefined(bytes), input.options ?? {}, bytes, leg);
  const reportFailure = conversionReportFailure(actual, expected);
  if (reportFailure !== undefined) return { failure: reportFailure, actual };
  // A semantic round-trip: the schedule is compared even when the export is refused.
  if (expected.schedule !== undefined) {
    if (actual.schedule === undefined) return { failure: 'no schedule, expected one', actual };
    const wanted = load(context, 'resolved-schedule', expected.schedule);
    const failure = scheduleFailure(context, actual.schedule, wanted);
    if (failure !== undefined) return { failure, actual };
  }
  if (expected.output === undefined) return { actual };
  if (actual.output === undefined) return { failure: 'no output, expected one', actual };
  if (sameBytes)
    return actual.output instanceof Uint8Array && sameBytesAs(actual.output, bytes)
      ? { actual }
      : { failure: 'output bytes differ from the input bytes', actual };
  const emitted =
    actual.output instanceof Uint8Array
      ? (JSON.parse(new TextDecoder().decode(actual.output)) as unknown)
      : actual.output;
  return jcsCanonicalJson(emitted) === jcsCanonicalJson(read(context, expected.output))
    ? { actual }
    : { failure: 'output differs from the expected one', actual };
}

/**
 * The first failure of a conversion report against the case: its status,
 * then its findings as a set, then a refusal that still carries an output.
 * UNSUPPORTED means no usable output (RFC section 12.1): a refusal that still
 * hands a document over fails, whether or not the case names an output.
 */
function conversionReportFailure(
  actual: {
    readonly status: string;
    readonly findings: readonly ConversionFindingKey[];
    readonly output?: unknown;
  },
  expected: { readonly status: string; readonly findings: readonly ConversionFindingKey[] },
): string | undefined {
  if (actual.status !== expected.status)
    return `status ${actual.status}, expected ${expected.status}`;
  const findingFailure = compareFindings(actual.findings, expected.findings);
  if (findingFailure !== undefined) return findingFailure;
  if (actual.status === 'UNSUPPORTED' && actual.output !== undefined)
    return 'an UNSUPPORTED result carries an output';
  return undefined;
}

const sameBytesAs = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);

/**
 * The JSON value of `bytes` read as UTF-8 like `readFileSync(path, 'utf8')`
 * (a BOM kept, so refused), or `undefined`, which no JSON text denotes.
 */
function parseOrUndefined(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)) as unknown;
  } catch {
    return undefined;
  }
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const x = new Set(a);
  const y = new Set(b);
  return x.size === y.size && [...x].every((v) => y.has(v));
}

/**
 * Findings as a set: each expected finding matches an actual one with the
 * same code and category, and the same path when it gives one; each actual
 * finding matches an expected one the same way.
 */
export function compareFindings(
  actual: readonly ConversionFindingKey[],
  expected: readonly ConversionFindingKey[],
): string | undefined {
  const matches = (e: ConversionFindingKey, a: ConversionFindingKey) =>
    e.code === a.code && e.category === a.category && (e.path === undefined || e.path === a.path);
  const key = (f: ConversionFindingKey) => `${f.code}/${f.category}${f.path ?? ''}`;
  const missing = expected.filter((e) => !actual.some((a) => matches(e, a)));
  const unexpected = actual.filter((a) => !expected.some((e) => matches(e, a)));
  if (missing.length > 0) return `missing findings ${missing.map(key).join(', ')}`;
  if (unexpected.length > 0) return `unexpected findings ${unexpected.map(key).join(', ')}`;
  return undefined;
}

function withoutProvenance(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([name]) => name !== 'provenance'));
}

interface Gap {
  readonly reason: string;
  readonly start: string;
  readonly end: string;
}
interface Interval {
  readonly date: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly start: string;
  readonly end: string;
  readonly pricePerKwh: string;
  readonly versionId: string;
  readonly contributions: unknown;
  readonly calendarValue?: unknown;
}

/**
 * A boundary as the instant it denotes, written in UTC: the same instant
 * written with another offset compares equal. Throws a RangeError on a
 * date-time without offset, which denotes no instant.
 */
const instant = (dateTime: string): string => Temporal.Instant.from(dateTime).toString();

/**
 * The README's schedule normalisation: period, interval and gap boundaries
 * rewritten as instants, gap `detail` dropped, adjacent gaps of one reason
 * merged, adjacent intervals of one date with equal price, version,
 * contributions and calendar value merged. Adjacent means that both the
 * local times and the instants touch: on a fall-back day, 02:30 local can
 * denote two instants. Arrays keep their order: the
 * specification orders every array of a schedule (section 7.5).
 */
export function normaliseSchedule(schedule: unknown): unknown {
  type Charge = { readonly start: string; readonly end: string };
  const s = schedule as {
    readonly period: { readonly start: string; readonly end: string };
    readonly gaps: readonly Gap[];
    readonly intervals: readonly Interval[];
    readonly subscriptions: readonly Charge[];
    readonly powerCharges?: readonly Charge[];
  };
  const normalised = (charge: Charge) => ({
    ...charge,
    start: instant(charge.start),
    end: instant(charge.end),
  });
  const subscriptions = s.subscriptions.map(normalised);
  const period = { ...s.period, start: instant(s.period.start), end: instant(s.period.end) };
  const gaps: Gap[] = [];
  for (const g of s.gaps) {
    const [reason, start, end] = [g.reason, instant(g.start), instant(g.end)];
    const last = gaps.at(-1);
    if (last !== undefined && last.reason === reason && last.end === start)
      gaps[gaps.length - 1] = { ...last, end };
    else gaps.push({ reason, start, end });
  }
  const same = (a: Interval, b: Interval) =>
    a.date === b.date &&
    a.endTime === b.startTime &&
    a.end === b.start &&
    a.pricePerKwh === b.pricePerKwh &&
    a.versionId === b.versionId &&
    jcsCanonicalJson(a.contributions) === jcsCanonicalJson(b.contributions) &&
    jcsCanonicalJson(a.calendarValue ?? null) === jcsCanonicalJson(b.calendarValue ?? null);
  const intervals: Interval[] = [];
  for (const written of s.intervals) {
    const interval = { ...written, start: instant(written.start), end: instant(written.end) };
    const last = intervals.at(-1);
    if (last !== undefined && same(last, interval))
      intervals[intervals.length - 1] = { ...last, endTime: interval.endTime, end: interval.end };
    else intervals.push(interval);
  }
  return {
    ...s,
    period,
    gaps,
    intervals,
    subscriptions,
    ...(s.powerCharges === undefined ? {} : { powerCharges: s.powerCharges.map(normalised) }),
  };
}
