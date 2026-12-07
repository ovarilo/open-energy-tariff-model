// Source manifests (conformance/sources/<source>/manifest.json): each one is a
// valid manifest of a source scope, references only existing documents, and
// passes in full against the reference implementation and its converters.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { loadManifest, runManifest, runProblems } from '../../scripts/conformance/runner.ts';
import { referenceImplementation } from '../../scripts/conformance/reference.ts';
import { referenceConverters } from '../../scripts/conformance/sources.ts';
import { conformanceManifestPaths, readJson, repositoryRoot } from '../support/fixtures.ts';

function compileManifestSchema() {
  // ajv ships CommonJS; under NodeNext the default import is `module.exports`.
  const ajv = new Ajv2020Module.default({ strict: true, allErrors: true });
  addFormatsModule.default(ajv);
  return ajv.compile(
    readJson(join(repositoryRoot, 'spec', 'conformance', 'manifest.schema.json')) as object,
  );
}
const validate = compileManifestSchema();

const sourceManifests = conformanceManifestPaths()
  .slice(1)
  .map((path) => [relative(repositoryRoot, path), path] as const);

/** Document paths a conversion case reads, relative to its manifest. */
const documentsOf = (c: Record<string, unknown>) => {
  const input = c['input'] as { readonly document: string } | undefined;
  const expected = c['expect'] as { readonly output?: string } | undefined;
  return [input?.document, expected?.output].filter((p): p is string => p !== undefined);
};

describe('source manifests', () => {
  test('include the Gladys contracts v1 import', () => {
    expect(sourceManifests.map(([name]) => name)).toContain(
      'conformance/sources/gladys-contracts-v1/manifest.json',
    );
  });

  test('include the OCPI 2.2.1 import', () => {
    expect(sourceManifests.map(([name]) => name)).toContain(
      'conformance/sources/ocpi-2.2.1/manifest.json',
    );
  });

  describe.each(sourceManifests)('%s', (_name, path) => {
    const manifest = loadManifest(path);
    const baseDir = dirname(path);

    test('is a valid source manifest whose directory names its source', () => {
      expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true);
      expect(manifest.scope).toMatchObject({ kind: 'source' });
      expect(manifest.scope).toHaveProperty('source', relative(join(path, '..', '..'), baseDir));
    });

    test('references only existing documents', () => {
      const missing = manifest.cases
        .flatMap((c) => documentsOf(c))
        .filter((p) => !existsSync(join(baseDir, p)));
      expect(missing).toEqual([]);
    });

    test('executes every case and passes', () => {
      const results = runManifest(manifest, {
        baseDir,
        implementation: referenceImplementation(referenceConverters),
      });
      expect(runProblems(results)).toEqual([]);
      expect(results.filter((r) => !r.passed).map((r) => `${r.caseId}: ${r.reason}`)).toEqual([]);
    });
  });
});
