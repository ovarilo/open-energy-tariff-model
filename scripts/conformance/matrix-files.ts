// Inputs and outputs of the compatibility matrix: reads the feature catalog,
// the capability declarations and the manifests of a repository checkout,
// runs every manifest against the reference implementation and renders the
// files of docs/compatibility/. Shared by `bun run conformance:matrix` and
// the drift test.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CapabilityDeclaration } from './capabilities.ts';
import {
  buildMatrix,
  type CatalogEntry,
  type ManifestRun,
  type MatrixInput,
  renderMatrixJson,
  renderMatrixMarkdown,
} from './matrix.ts';
import { referenceImplementation } from './reference.ts';
import { loadManifest, runManifest } from './runner.ts';
import { referenceConverters } from './sources.ts';

export const SPEC_VERSION = '0.1';
export const MATRIX_JSON = 'docs/compatibility/matrix.json';
export const MATRIX_MARKDOWN = 'docs/compatibility/matrix.md';

const PIVOT_MANIFEST = `spec/conformance/${SPEC_VERSION}/manifest.json`;
const CATALOG = `spec/conformance/${SPEC_VERSION}/features.json`;
const CAPABILITIES = 'conformance/capabilities';
const SOURCES = 'conformance/sources';

const readJson = (root: string, path: string): unknown =>
  JSON.parse(readFileSync(join(root, path), 'utf8'));

/** Repository-relative `.json` files under `dir`, sorted, with `/` separators. */
function jsonFiles(root: string, dir: string): string[] {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.json'))
    .map((name) => `${dir}/${name.split('\\').join('/')}`)
    .sort();
}

/**
 * The pivot manifest, every source manifest, and any other manifest a
 * declaration names, each run against the reference implementation.
 */
function runs(root: string, declarations: readonly CapabilityDeclaration[]): ManifestRun[] {
  const sources = existsSync(join(root, SOURCES))
    ? readdirSync(join(root, SOURCES))
        .map((source) => `${SOURCES}/${source}/manifest.json`)
        .filter((path) => existsSync(join(root, path)))
    : [];
  const declared = declarations.flatMap((d) => (d.manifest === undefined ? [] : [d.manifest]));
  const paths = [...new Set([PIVOT_MANIFEST, ...sources, ...declared])].sort();
  const implementation = referenceImplementation(referenceConverters);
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
export function loadMatrixInput(root: string): MatrixInput {
  const declarations = jsonFiles(root, CAPABILITIES).map(
    (path) => readJson(root, path) as CapabilityDeclaration,
  );
  const catalog = readJson(root, CATALOG) as { features: CatalogEntry[] };
  return {
    specVersion: SPEC_VERSION,
    catalog: catalog.features,
    declarations,
    runs: runs(root, declarations),
  };
}

export type MatrixFiles =
  | { readonly ok: true; readonly files: Readonly<Record<string, string>> }
  | { readonly ok: false; readonly problems: readonly string[] };

/** The content of the matrix files, keyed by repository-relative path, or the problems. */
export function generateMatrixFiles(root: string): MatrixFiles {
  const result = buildMatrix(loadMatrixInput(root));
  if (!result.ok) return result;
  return {
    ok: true,
    files: {
      [MATRIX_JSON]: renderMatrixJson(result.matrix),
      [MATRIX_MARKDOWN]: renderMatrixMarkdown(result.matrix),
    },
  };
}
