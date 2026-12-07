// Capability declarations (conformance/capabilities/<component>.json,
// spec/conformance/capabilities.schema.json): each declaration is valid, and
// every positive claim rests on cases of the declaration's scope that cite
// the feature and pass against the reference implementation.
import { describe, expect, test } from 'vite-plus/test';
import { join, relative } from 'node:path';
import { readdirSync } from 'node:fs';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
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
import { referenceImplementation } from '../../scripts/conformance/reference.ts';
import { referenceConverters } from '../../scripts/conformance/sources.ts';
import { conformanceDir, readJson, repositoryRoot } from '../support/fixtures.ts';

const capabilityDir = join(repositoryRoot, 'conformance', 'capabilities');
const catalog = (readJson(join(conformanceDir, 'features.json')) as { features: CatalogFeature[] })
  .features;

function compile() {
  // ajv ships CommonJS; under NodeNext the default import is `module.exports`.
  const ajv = new Ajv2020Module.default({ strict: true, allErrors: true });
  addFormatsModule.default(ajv);
  return ajv.compile(
    readJson(join(repositoryRoot, 'spec', 'conformance', 'capabilities.schema.json')) as object,
  );
}
const validate = compile();

const declarationPaths = readdirSync(capabilityDir, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((name) => join(capabilityDir, name));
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
    implementation: referenceImplementation(referenceConverters),
  });
  return { manifest, results };
}

describe('capability declarations', () => {
  test('declare the reference core, the Gladys importer and the OCPI exporter', () => {
    expect(declarations.map((d) => d.declaration.component).sort()).toEqual([
      'exporter/ocpi-2.2.1',
      'importer/gladys-contracts-v1',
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
      .filter((f) => f.specStatus === 'SPECIFIED' && f.category !== 'source-import')
      .filter((f) => statusOf(core, f.id) !== 'SUPPORTED')
      .map((f) => f.id);
    expect(missing).toEqual([]);
  });

  test('the OCPI exporter is not evaluated yet', () => {
    const exporter = byComponent('exporter/ocpi-2.2.1');
    expect(
      catalog.map((f) => statusOf(exporter, f.id)).filter((s) => s !== 'NOT_EVALUATED'),
    ).toEqual([]);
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
    { id: 'tiered-pricing', specStatus: 'NOT_SPECIFIED' },
  ];
  const scope = { kind: 'source', source: 'x', direction: 'import' } as const;
  const manifest: ConformanceManifest = {
    manifestVersion: '1.0.0',
    specVersion: '0.1',
    scope,
    cases: [
      { id: 'a', kind: 'conversion', features: ['time-windows'] },
      { id: 'b', kind: 'conversion', features: ['time-windows'] },
      { id: 'c', kind: 'conversion', features: ['currency'] },
    ],
  };
  const results: CaseResult[] = [
    { caseId: 'a', kind: 'conversion', passed: true, reason: '' },
    { caseId: 'b', kind: 'conversion', passed: false, reason: 'status PARTIAL' },
    { caseId: 'c', kind: 'conversion', passed: true, reason: '' },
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
    expect(problems({ 'tiered-pricing': { status: 'NOT_EVALUATED' } })).toEqual([]);
    expect(statusOf(declare({}), 'time-windows')).toBe('NOT_EVALUATED');
  });

  test.each([
    [{ zzz: { status: 'UNSUPPORTED' } }, 'zzz: not in the feature catalog'],
    [
      { 'tiered-pricing': { status: 'SUPPORTED', evidence: ['a'] } },
      'tiered-pricing: SUPPORTED claimed for a feature the specification does not define',
    ],
    [
      { 'tiered-pricing': { status: 'UNSUPPORTED' } },
      'tiered-pricing: UNSUPPORTED claimed for a feature the specification does not define',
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
