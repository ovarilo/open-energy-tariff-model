// Inputs and outputs of the compatibility matrix and of the qualification
// report: reads the feature catalog, the capability declarations, the
// qualification records and the manifests of a repository checkout, runs every
// manifest against the reference implementation and renders the files of
// docs/compatibility/. Shared by `bun run conformance:matrix` and the drift
// test.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SPEC_VERSION } from '../../src/index.ts';
import type { CapabilityDeclaration } from './capabilities.ts';
import { CAPABILITIES, jsonFiles, qualificationPaths, sourceManifestPaths } from './discovery.ts';
import {
  buildMatrix,
  type CatalogEntry,
  type ManifestRun,
  type MatrixInput,
  renderMatrixJson,
  renderMatrixMarkdown,
} from './matrix.ts';
import {
  type Qualification,
  type CaseReference,
  qualificationProblems,
  renderQualifications,
} from './qualifications.ts';
import { areaProblems, type CapabilityArea, renderRealOffers } from './real-offers.ts';
import { referenceImplementation } from './reference.ts';
import { loadManifest, runManifest } from './runner.ts';
import { referenceConverters, referenceExporters, referenceRoundTrips } from './sources.ts';

export const MATRIX_JSON = 'docs/compatibility/matrix.json';
export const MATRIX_MARKDOWN = 'docs/compatibility/matrix.md';
export const QUALIFICATIONS_MARKDOWN = 'docs/compatibility/qualifications.md';
export const REAL_OFFERS_MARKDOWN = 'docs/compatibility/real-offers.md';

const CAPABILITY_AREAS = 'conformance/qualifications/capability-areas.json';
const PIVOT_MANIFEST = `spec/conformance/${SPEC_VERSION}/manifest.json`;
const CATALOG = `spec/conformance/${SPEC_VERSION}/features.json`;

const readJson = (root: string, path: string): unknown =>
  JSON.parse(readFileSync(join(root, path), 'utf8'));

/** The qualification records of a repository checkout. */
export const loadQualifications = (root: string): Qualification[] =>
  qualificationPaths(root).map((path) => readJson(root, path) as Qualification);

/**
 * The pivot manifest, every source manifest, and any other manifest a
 * declaration or a qualification record names, each run against the
 * reference implementation.
 */
function runs(
  root: string,
  naming: readonly { readonly manifest?: string | undefined }[],
): ManifestRun[] {
  const sources = sourceManifestPaths(root);
  const declared = naming.flatMap((d) => (d.manifest === undefined ? [] : [d.manifest]));
  const paths = [...new Set([PIVOT_MANIFEST, ...sources, ...declared])].sort();
  const implementation = referenceImplementation(
    referenceConverters,
    referenceRoundTrips,
    referenceExporters,
  );
  return paths
    .filter((path) => existsSync(join(root, path)))
    .map((manifestPath) => {
      const manifest = loadManifest(join(root, manifestPath));
      const results = runManifest(manifest, {
        baseDir: dirname(join(root, manifestPath)),
        implementation,
      });
      return { manifestPath, manifest, results };
    });
}

/** Reads the inputs of the matrix from a repository checkout and runs its manifests. */
export function loadMatrixInput(
  root: string,
  qualifications: readonly Qualification[] = [],
): MatrixInput {
  const declarations = jsonFiles(root, CAPABILITIES).map(
    (path) => readJson(root, path) as CapabilityDeclaration,
  );
  const catalog = readJson(root, CATALOG) as { features: CatalogEntry[] };
  return {
    specVersion: SPEC_VERSION,
    catalog: catalog.features,
    declarations,
    runs: runs(root, [...declarations, ...qualifications]),
  };
}

/** Hash of the file a conversion case reads, as stored in the checkout. */
export function inputSha256(
  root: string,
  runs: readonly ManifestRun[],
  { manifest, case: id }: CaseReference,
): string | undefined {
  const found = runs
    .find((r) => r.manifestPath === manifest)
    ?.manifest.cases.find((c) => c.id === id);
  const document = (found?.['input'] as { readonly document?: unknown } | undefined)?.document;
  if (typeof document !== 'string') return undefined;
  return createHash('sha256')
    .update(readFileSync(join(root, dirname(manifest), document)))
    .digest('hex');
}

export type MatrixFiles =
  | { readonly ok: true; readonly files: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly problems: readonly string[] };

/** The content of the matrix files, keyed by repository-relative path, or the problems. */
export function generateMatrixFiles(root: string): MatrixFiles {
  const qualifications = loadQualifications(root);
  const input = loadMatrixInput(root, qualifications);
  const result = buildMatrix(input);
  if (!result.ok) return result;
  const context = {
    ...input,
    inputSha256: (reference: CaseReference) => inputSha256(root, input.runs, reference),
  };
  const areas = readJson(root, CAPABILITY_AREAS) as CapabilityArea[];
  const problems = [
    ...qualifications.flatMap((record) => qualificationProblems(record, context)),
    ...areaProblems(areas, qualifications),
  ];
  if (problems.length > 0) return { ok: false, problems };
  return {
    ok: true,
    files: {
      [MATRIX_JSON]: renderMatrixJson(result.matrix),
      [MATRIX_MARKDOWN]: renderMatrixMarkdown(result.matrix),
      [QUALIFICATIONS_MARKDOWN]: renderQualifications(qualifications),
      [REAL_OFFERS_MARKDOWN]: renderRealOffers(areas, qualifications),
    },
  };
}
