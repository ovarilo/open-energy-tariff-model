// Capability declarations (conformance/capabilities/<component>.json,
// spec/conformance/capabilities.schema.json): each declaration is valid, and
// every positive claim rests on cases of the declaration's scope that cite
// the feature and pass against the reference implementation.
import { describe, expect, test } from 'vite-plus/test';
import { join, relative } from 'node:path';
import {
  type CapabilityDeclaration,
  type CatalogFeature,
  claimProblems,
  statusOf,
} from '../../scripts/conformance/capabilities.ts';
import {
  type CaseResult,
  type ConformanceManifest,
  loadManifest,
  runManifest,
} from '../../scripts/conformance/runner.ts';
import { CAPABILITIES, jsonFiles } from '../../scripts/conformance/discovery.ts';
import { referenceImplementation } from '../../scripts/conformance/reference.ts';
import {
  referenceConverters,
  referenceExporters,
  referenceRoundTrips,
} from '../../scripts/conformance/sources.ts';
import { compileSchema } from '../support/conformance.ts';
import { conformanceDir, readJson, repositoryRoot } from '../support/fixtures.ts';

const capabilityDir = join(repositoryRoot, CAPABILITIES);
const catalog = (readJson(join(conformanceDir, 'features.json')) as { features: CatalogFeature[] })
  .features;

const validate = compileSchema(
  readJson(join(repositoryRoot, 'spec', 'conformance', 'capabilities.schema.json')) as object,
);

const declarationPaths = jsonFiles(repositoryRoot, CAPABILITIES).map((path) =>
  join(repositoryRoot, path),
);
const declarations = declarationPaths.map((path) => ({
  path,
  declaration: readJson(path) as CapabilityDeclaration,
}));
const byComponent = (component: string) =>
  declarations.find((d) => d.declaration.component === component)!.declaration;

/** Runs the manifest a declaration names, as the evidence of its claims. */
function evidenceOf(declaration: CapabilityDeclaration) {
  if (declaration.manifest === undefined) return { results: [] };
  const path = join(repositoryRoot, declaration.manifest);
  const manifest = loadManifest(path);
  const results = runManifest(manifest, {
    baseDir: join(path, '..'),
    implementation: referenceImplementation(
      referenceConverters,
      referenceRoundTrips,
      referenceExporters,
    ),
  });
  return { manifest, results };
}

/** Feature categories only a source adapter can support, not the pivot core. */
const ADAPTER_CATEGORIES = new Set(['source-import', 'native-preservation']);

describe('capability declarations', () => {
  test('declare the reference core, the source importers and the OCPI exporters', () => {
    expect(declarations.map((d) => d.declaration.component).sort()).toEqual([
      'exporter/ocpi-2.2.1',
      'exporter/ocpi-2.2.1-native',
      'importer/bo4e',
      'importer/boncourant',
      'importer/cre-trve',
      'importer/energieid',
      'importer/gladys-contracts-v1',
      'importer/gladys-contracts-v2',
      'importer/myelectricaldata',
      'importer/ocpi-2.2.1',
      'importer/open-energy-tariffs',
      'importer/tariff-core',
      'reference-core',
    ]);
  });

  describe.each(declarations.map((d) => [d.declaration.component, d] as const))(
    '%s',
    (component, { path, declaration }) => {
      test('is valid and stored under its component name', () => {
        expect(validate(declaration), JSON.stringify(validate.errors)).toBe(true);
        expect(relative(capabilityDir, path)).toBe(`${component}.json`);
      });

      test('backs every positive claim with passing cases of its scope', () => {
        expect(claimProblems(declaration, catalog, evidenceOf(declaration))).toEqual([]);
      });
    },
  );

  test('the reference core supports every specified pivot feature', () => {
    const core = byComponent('reference-core');
    const missing = catalog
      .filter((f) => f.specStatus === 'SPECIFIED' && !ADAPTER_CATEGORIES.has(String(f.category)))
      .filter((f) => statusOf(core, f.id) !== 'SUPPORTED')
      .map((f) => f.id);
    expect(missing).toEqual([]);
  });

  test('the native OCPI exporter passes native documents through, and claims nothing else', () => {
    const native = byComponent('exporter/ocpi-2.2.1-native');
    expect(native.manifest).toBe('conformance/sources/ocpi-2.2.1/native/manifest.json');
    expect(native.claims).toEqual({
      'native-preservation': { status: 'PASSTHROUGH', evidence: expect.any(Array) },
    });
  });

  test('the OCPI exporter claims only what its export cases show', () => {
    const exporter = byComponent('exporter/ocpi-2.2.1');
    expect(exporter.manifest).toBe('conformance/sources/ocpi-2.2.1/export/manifest.json');
    const evaluated = Object.fromEntries(
      catalog
        .map((f) => [f.id, statusOf(exporter, f.id)] as const)
        .filter(([, status]) => status !== 'NOT_EVALUATED'),
    );
    // Selection, day-of-week and calendar conditions are resolved upstream:
    // the exporter only ever sees their resolved prices.
    expect(evaluated).toEqual({
      'arbitrary-precision': 'SUPPORTED_WITH_LOSS',
      'conditional-credits': 'UNSUPPORTED',
      'conversion-report': 'SUPPORTED',
      currency: 'SUPPORTED',
      'decimal-scale': 'SUPPORTED',
      'decimal-values': 'SUPPORTED',
      'dst-transitions': 'SUPPORTED',
      'energy-mix': 'SUPPORTED_WITH_LOSS',
      'feed-in-energy': 'UNSUPPORTED',
      'finding-categories': 'SUPPORTED',
      'local-dates-and-times': 'SUPPORTED',
      'lossless-rule': 'SUPPORTED',
      'negative-price': 'SUPPORTED',
      'price-scope': 'SUPPORTED_WITH_LOSS',
      'resolved-schedule': 'SUPPORTED',
      'resolved-subscriptions': 'UNSUPPORTED',
      'schedule-gaps': 'UNSUPPORTED',
      'source-refusal': 'SUPPORTED',
      'tax-rates': 'SUPPORTED_WITH_LOSS',
      'time-windows': 'SUPPORTED',
      'time-zones': 'SUPPORTED',
      'zero-price': 'SUPPORTED',
    });
  });
});

describe('capability declaration schema', () => {
  const minimal = {
    component: 'importer/x',
    specVersion: '0.1',
    scope: { kind: 'source', source: 'x', direction: 'import' },
    manifest: 'conformance/sources/x/manifest.json',
    claims: { 'time-windows': { status: 'SUPPORTED', evidence: ['conversion/a'] } },
  };

  test('accepts a declaration without claims or manifest', () => {
    expect(
      validate(JSON.parse(JSON.stringify({ ...minimal, manifest: undefined, claims: {} }))),
    ).toBe(true);
  });

  test.each([
    ['without component', { ...minimal, component: undefined }],
    ['with a component that is not a path of ids', { ...minimal, component: 'Importer X' }],
    ['with an unknown status', { ...minimal, claims: { 'time-windows': { status: 'YES' } } }],
    [
      'with a positive claim without evidence',
      { ...minimal, claims: { 'time-windows': { status: 'PASSTHROUGH' } } },
    ],
    [
      'with a feature id not in kebab case',
      { ...minimal, claims: { Tou: { status: 'UNSUPPORTED' } } },
    ],
    ['with an unknown member', { ...minimal, support: 'all' }],
  ])('refuses a declaration %s', (_name, declaration) => {
    expect(validate(JSON.parse(JSON.stringify(declaration)))).toBe(false);
  });
});

describe('claimProblems', () => {
  const features: CatalogFeature[] = [
    { id: 'time-windows', specStatus: 'SPECIFIED' },
    { id: 'tax-rates', specStatus: 'NOT_SPECIFIED' },
    { id: 'source-refusal', specStatus: 'SPECIFIED', outcomeIndependent: true },
  ];
  const scope = { kind: 'source', source: 'x', direction: 'import' } as const;
  const converts = (id: string, status: string, cited = ['time-windows', 'source-refusal']) => ({
    id,
    kind: 'conversion',
    features: cited,
    expect: { status },
  });
  const manifest: ConformanceManifest = {
    manifestVersion: '1.0.0',
    specVersion: '0.1',
    scope,
    cases: [
      converts('a', 'LOSSLESS', ['time-windows']),
      converts('b', 'LOSSLESS', ['time-windows']),
      converts('c', 'LOSSLESS', ['currency']),
      converts('u1', 'UNSUPPORTED'),
      converts('u2', 'UNSUPPORTED'),
      converts('p', 'PARTIAL'),
      {
        id: 'r',
        kind: 'round-trip',
        features: ['time-windows'],
        expect: { status: 'UNSUPPORTED' },
      },
      { id: 'i', kind: 'schema', features: ['time-windows'], expect: { valid: false } },
    ],
  };
  const results: CaseResult[] = [
    { caseId: 'a', kind: 'conversion', passed: true, reason: '' },
    { caseId: 'b', kind: 'conversion', passed: false, reason: 'status PARTIAL' },
    { caseId: 'c', kind: 'conversion', passed: true, reason: '' },
    { caseId: 'r', kind: 'round-trip', passed: true, reason: '' },
    ...['u1', 'u2', 'p'].map((caseId) => ({
      caseId,
      kind: 'conversion',
      passed: true,
      reason: '',
    })),
    { caseId: 'i', kind: 'schema', passed: true, reason: '' },
  ];
  const declare = (claims: CapabilityDeclaration['claims']): CapabilityDeclaration => ({
    component: 'importer/x',
    specVersion: '0.1',
    scope,
    manifest: 'm.json',
    claims,
  });
  const problems = (claims: CapabilityDeclaration['claims'], evidence = { manifest, results }) =>
    claimProblems(declare(claims), features, evidence);

  test('accepts a claim whose cases cite the feature and pass', () => {
    expect(problems({ 'time-windows': { status: 'SUPPORTED', evidence: ['a'] } })).toEqual([]);
  });

  test('accepts negative and absent claims without evidence', () => {
    expect(problems({ 'time-windows': { status: 'UNSUPPORTED' } })).toEqual([]);
    expect(problems({ 'tax-rates': { status: 'NOT_EVALUATED' } })).toEqual([]);
    expect(statusOf(declare({}), 'time-windows')).toBe('NOT_EVALUATED');
  });

  test.each([
    [{ zzz: { status: 'UNSUPPORTED' } }, 'zzz: not in the feature catalog'],
    [
      { 'tax-rates': { status: 'SUPPORTED', evidence: ['a'] } },
      'tax-rates: SUPPORTED claimed for a feature the specification does not define',
    ],
    [
      { 'tax-rates': { status: 'UNSUPPORTED' } },
      'tax-rates: UNSUPPORTED claimed for a feature the specification does not define',
    ],
    [{ 'time-windows': { status: 'PASSTHROUGH' } }, 'time-windows: PASSTHROUGH without evidence'],
    [
      { 'time-windows': { status: 'SUPPORTED', evidence: ['z'] } },
      'time-windows: case z is not in the manifest',
    ],
    [
      { 'time-windows': { status: 'SUPPORTED', evidence: ['c'] } },
      'time-windows: case c does not cite the feature',
    ],
    [
      { 'time-windows': { status: 'SUPPORTED_WITH_LOSS', evidence: ['a', 'b'] } },
      'time-windows: case b did not pass',
    ],
  ] as const)('reports %j', (claims, problem) => {
    expect(problems(claims as CapabilityDeclaration['claims'])).toEqual([problem]);
  });

  describe('what conversion evidence demonstrates', () => {
    const claim = (status: string, evidence: string[], feature = 'time-windows') =>
      problems({ [feature]: { status, evidence } } as CapabilityDeclaration['claims']);

    test('a positive claim backed only by refusals is reported', () => {
      expect(claim('SUPPORTED', ['u1', 'u2'])).toEqual([
        'time-windows: SUPPORTED claimed, but no evidence case expects a LOSSLESS conversion: ' +
          'a case that passes by expecting another status does not demonstrate support',
      ]);
      expect(claim('PASSTHROUGH', ['u1'])).toEqual([
        'time-windows: PASSTHROUGH claimed, but no evidence case expects a LOSSLESS conversion: ' +
          'a case that passes by expecting another status does not demonstrate support',
      ]);
    });

    test('a lossless conversion next to a refusal backs SUPPORTED', () => {
      expect(claim('SUPPORTED', ['a', 'u1'])).toEqual([]);
    });

    test('a partial conversion backs SUPPORTED_WITH_LOSS, not SUPPORTED', () => {
      expect(claim('SUPPORTED', ['p'])).toEqual([
        'time-windows: SUPPORTED claimed, but no evidence case expects a LOSSLESS conversion: ' +
          'a case that passes by expecting another status does not demonstrate support',
      ]);
      expect(claim('SUPPORTED_WITH_LOSS', ['p'])).toEqual([]);
      expect(claim('SUPPORTED_WITH_LOSS', ['a'])).toEqual([]);
      expect(claim('SUPPORTED_WITH_LOSS', ['u1'])).toEqual([
        'time-windows: SUPPORTED_WITH_LOSS claimed, but no evidence case expects a LOSSLESS or ' +
          'PARTIAL conversion: a case that passes by expecting another status does not ' +
          'demonstrate support',
      ]);
    });

    test('any expected outcome demonstrates an outcome-independent feature', () => {
      expect(claim('SUPPORTED', ['u1', 'u2'], 'source-refusal')).toEqual([]);
    });

    test('a refused round-trip does not back a positive claim', () => {
      expect(claim('PASSTHROUGH', ['r'])).toEqual([
        'time-windows: PASSTHROUGH claimed, but no evidence case expects a LOSSLESS conversion: ' +
          'a case that passes by expecting another status does not demonstrate support',
      ]);
      expect(claim('SUPPORTED_WITH_LOSS', ['r'])).toHaveLength(1);
    });

    test('an invalid pivot case still demonstrates enforcement', () => {
      expect(claim('SUPPORTED', ['i'])).toEqual([]);
    });
  });

  test('reports evidence without a manifest, or a manifest of another scope', () => {
    const claims = { 'time-windows': { status: 'SUPPORTED', evidence: ['a'] } } as const;
    expect(problems(claims, { results: [] } as never)).toEqual([
      'time-windows: evidence without a manifest',
    ]);
    expect(
      problems(claims, { manifest: { ...manifest, scope: { kind: 'pivot' } }, results }),
    ).toEqual(['the manifest scope differs from the declared scope']);
  });
});
