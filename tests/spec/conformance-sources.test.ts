// Source manifests (conformance/sources/<source>/manifest.json, and
// <source>/<name>/manifest.json for a further component): each one is a
// valid manifest of a source scope, references only existing documents, and
// passes in full against the reference implementation and its converters.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import {
  type ConversionOutcome,
  type ManifestCase,
  type SemanticLeg,
  loadManifest,
  runManifest,
  runProblems,
} from '../../scripts/conformance/runner.ts';
import { referenceImplementation } from '../../scripts/conformance/reference.ts';
import {
  ocpi221SemanticVia,
  referenceConverters,
  referenceExporters,
  referenceRoundTrips,
} from '../../scripts/conformance/sources.ts';
import { type ConversionStatus, resolvePlan, type UnmappedFeature } from '../../src/index.ts';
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

/** Document paths a conversion or round-trip case reads, relative to its manifest. */
const documentsOf = (c: Record<string, unknown>) => {
  const input = c['input'] as { readonly document: string } | undefined;
  const expected = c['expect'] as { readonly output?: unknown } | undefined;
  return [input?.document, expected?.output].filter((p): p is string => typeof p === 'string');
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

  test('include the OCPI 2.2.1 schedule export', () => {
    expect(sourceManifests.map(([name]) => name)).toContain(
      'conformance/sources/ocpi-2.2.1/export/manifest.json',
    );
  });

  test('include the OCPI 2.2.1 native round-trips', () => {
    expect(sourceManifests.map(([name]) => name)).toContain(
      'conformance/sources/ocpi-2.2.1/native/manifest.json',
    );
  });

  describe.each(sourceManifests)('%s', (_name, path) => {
    const manifest = loadManifest(path);
    const baseDir = dirname(path);

    test('is a valid source manifest whose directory names its source', () => {
      expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true);
      expect(manifest.scope).toMatchObject({ kind: 'source' });
      const [source] = relative(join(repositoryRoot, 'conformance', 'sources'), baseDir).split(sep);
      expect(manifest.scope).toHaveProperty('source', source);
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
        implementation: referenceImplementation(
          referenceConverters,
          referenceRoundTrips,
          referenceExporters,
        ),
      });
      expect(runProblems(results)).toEqual([]);
      expect(results.filter((r) => !r.passed).map((r) => `${r.caseId}: ${r.reason}`)).toEqual([]);
    });
  });
});

describe('OCPI 2.2.1 native round-trips', () => {
  const path = join(
    repositoryRoot,
    'conformance',
    'sources',
    'ocpi-2.2.1',
    'native',
    'manifest.json',
  );
  const manifest = loadManifest(path);
  const judge = (c: ManifestCase) =>
    runManifest(
      { ...manifest, cases: [c] },
      {
        baseDir: dirname(path),
        implementation: referenceImplementation(
          referenceConverters,
          referenceRoundTrips,
          referenceExporters,
        ),
      },
    ).map(({ passed, reason }) => ({ passed, reason }));
  const byId = (id: string) => manifest.cases.find((c) => c.id === id)!;

  test('fail a precision loss expected as lossless', () => {
    const c = byId('round-trip/object/high-precision');
    const expected = c['expect'] as Record<string, unknown>;
    expect(judge({ ...c, expect: { ...expected, status: 'LOSSLESS', findings: [] } })).toEqual([
      { passed: false, reason: 'status PARTIAL, expected LOSSLESS' },
    ]);
  });

  test('fail a precision loss expected at another JSON Pointer', () => {
    const c = byId('round-trip/object/restriction-precision');
    const expected = c['expect'] as { findings: Record<string, unknown>[] };
    const elsewhere = [{ ...expected.findings[0], path: '/elements/0/restrictions/min_kwh' }];
    expect(judge({ ...c, expect: { ...expected, findings: elsewhere } })[0]?.passed).toBe(false);
  });

  test('give every precision loss case the JSON Pointer of the number', () => {
    const losses = manifest.cases.flatMap(
      (c) => (c['expect'] as { findings: { category: string; path?: string }[] }).findings,
    );
    expect(losses.length).toBeGreaterThan(0);
    expect(losses.filter((f) => f.category === 'PRECISION_LOSS' && f.path === undefined)).toEqual(
      [],
    );
  });
});

describe('OCPI 2.2.1 schedule export', () => {
  const path = join(
    repositoryRoot,
    'conformance',
    'sources',
    'ocpi-2.2.1',
    'export',
    'manifest.json',
  );
  const manifest = loadManifest(path);
  const judge = (c: ManifestCase) =>
    runManifest(
      { ...manifest, cases: [c] },
      {
        baseDir: dirname(path),
        implementation: referenceImplementation(
          referenceConverters,
          referenceRoundTrips,
          referenceExporters,
        ),
      },
    ).map(({ passed, reason }) => ({ passed, reason }));
  const byId = (id: string) => manifest.cases.find((c) => c.id === id)!;
  const expected = (c: ManifestCase) => c['expect'] as Record<string, unknown>;

  test('fail a rounding expected as lossless', () => {
    const c = byId('export/rounded');
    expect(judge({ ...c, expect: { ...expected(c), status: 'LOSSLESS', findings: [] } })).toEqual([
      { passed: false, reason: 'status PARTIAL, expected LOSSLESS' },
    ]);
  });

  test('fail an expected document the OCPI validator rejects', () => {
    const c = byId('export/flat');
    const [result] = judge({
      ...c,
      expect: { ...expected(c), output: '../tariffs/invalid-document.json' },
    });
    expect(result?.passed).toBe(false);
    expect(result?.reason).toMatch(/^expected output is not valid: /);
  });

  test('fail an output of another schedule', () => {
    const c = byId('export/flat');
    expect(
      judge({ ...c, expect: { ...expected(c), output: 'expected/two-windows.json' } }),
    ).toEqual([{ passed: false, reason: 'output differs from the expected one' }]);
  });
});

describe('OCPI 2.2.1 semantic round-trip legs', () => {
  const path = join(
    repositoryRoot,
    'conformance',
    'sources',
    'ocpi-2.2.1',
    'export',
    'manifest.json',
  );
  const manifest = loadManifest(path);
  const run = (id: string, resolve: typeof resolvePlan = resolvePlan) => {
    const c = manifest.cases.find((x) => x.id === id)!;
    const input = c['input'] as {
      readonly document: string;
      readonly options: Readonly<Record<string, unknown>>;
    } & SemanticLeg;
    const bytes = new Uint8Array(readFileSync(join(dirname(path), input.document)));
    const document = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    const leg = { period: input.period, exportOptions: input.exportOptions };
    return {
      imported: referenceConverters['ocpi-2.2.1']!(document, input.options, bytes),
      result: ocpi221SemanticVia(resolve)(document, input.options, bytes, leg),
    };
  };
  const subscription: UnmappedFeature = {
    code: 'FIXED_SUBSCRIPTION_CHARGE',
    category: 'UNSUPPORTED_FEATURE',
    source: 'element-1',
    detail: 'The plan charges a subscription; a resolved schedule carries energy prices only.',
  };
  const resolvingAs =
    (status: ConversionStatus): typeof resolvePlan =>
    (request) => ({ ...resolvePlan(request), status, unmappedFeatures: [subscription] });
  const keys = (o: ConversionOutcome) => o.findings.map((f) => `${f.category} ${f.code}`);

  test('carry a PARTIAL resolution into the status, its findings between the legs', () => {
    const { imported, result: plain } = run('round-trip/semantic/source-vat');
    const { result } = run('round-trip/semantic/source-vat', resolvingAs('PARTIAL'));
    expect(imported.findings.length).toBeGreaterThan(0);
    expect(result.status).toBe('PARTIAL');
    expect(keys(result)).toEqual([
      ...keys(imported),
      'UNSUPPORTED_FEATURE FIXED_SUBSCRIPTION_CHARGE',
      ...keys(plain).slice(imported.findings.length),
    ]);
    expect(result.output).toEqual(plain.output);
  });

  test('carry an UNSUPPORTED resolution, without an emitted document', () => {
    const { result: plain } = run('round-trip/semantic/flat');
    const { result } = run('round-trip/semantic/flat', resolvingAs('UNSUPPORTED'));
    expect(plain.status).toBe('LOSSLESS');
    expect(result.status).toBe('UNSUPPORTED');
    expect(keys(result)).toContain('UNSUPPORTED_FEATURE FIXED_SUBSCRIPTION_CHARGE');
    expect(result.output).toBeUndefined();
    expect(result.schedule).toEqual(plain.schedule);
  });

  test('report each gap once, as the export leg reports it', () => {
    const { imported, result } = run('round-trip/semantic/partial-day-validity');
    const gaps = (result.schedule as { readonly gaps: readonly unknown[] }).gaps;
    expect(gaps.length).toBeGreaterThan(0);
    const gapFindings = result.findings.filter((f) => f.code === 'SCHEDULE_GAP');
    // The export leg sums the first gap up, then reports each gap at its pointer.
    expect(gapFindings.map((f) => f.path)).toEqual([
      '/gaps/0',
      ...gaps.map((_, i) => `/gaps/${i}`),
    ]);
    expect(imported.findings.some((f) => f.code === 'SCHEDULE_GAP')).toBe(false);
  });
});
