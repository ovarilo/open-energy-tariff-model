// The feature catalog of the conformance cases
// (spec/conformance/0.1/features.json, spec/conformance/features.schema.json):
// the schema compiles in strict mode and accepts the catalog; every feature a
// manifest cites is catalogued, every specified feature is cited by a case,
// and every section the catalog names is a section of the specification.
import { describe, expect, test } from 'vite-plus/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import {
  conformanceDir,
  conformanceManifestPaths,
  readJson,
  repositoryRoot,
} from '../support/fixtures.ts';

interface Feature {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly specSections: readonly string[];
  readonly specStatus: 'SPECIFIED' | 'NOT_SPECIFIED';
  readonly issues: readonly number[];
}

const specDir = join(repositoryRoot, 'spec', 'conformance');
const catalogSchema = readJson(join(specDir, 'features.schema.json')) as {
  readonly $defs: { readonly category: { readonly enum: readonly string[] } };
};
const manifestSchema = readJson(join(specDir, 'manifest.schema.json')) as typeof catalogSchema;
const catalog = readJson(join(conformanceDir, 'features.json')) as {
  readonly features: readonly Feature[];
};

function compile() {
  // ajv ships CommonJS; under NodeNext the default import is `module.exports`.
  const ajv = new Ajv2020Module.default({ strict: true, allErrors: true });
  addFormatsModule.default(ajv);
  return ajv.compile(catalogSchema);
}
const validate = compile();

const ids = catalog.features.map((f) => f.id);
const citations = conformanceManifestPaths().flatMap((path) =>
  (readJson(path) as { readonly cases: readonly { id: string; features?: string[] }[] }).cases.map(
    (c) => ({ manifest: path, caseId: c.id, features: c.features ?? [] }),
  ),
);
const cited = new Set(citations.flatMap((c) => c.features));

/** Section numbers and annex letters of the specification's headings. */
const specificationSections = new Set(
  readFileSync(join(repositoryRoot, 'spec', 'energy-tariff-pivot-0.1.md'), 'utf8')
    .split('\n')
    .flatMap((line) => /^#{2,3} (?:Annex )?([0-9]+(?:\.[0-9]+)?|[A-Z])\.? /.exec(line)?.[1] ?? []),
);

const entry = {
  id: 'time-windows',
  title: 'Time windows',
  category: 'temporal-resolution',
  specSections: ['4.6'],
  specStatus: 'SPECIFIED',
  issues: [],
};
const minimal = { specVersion: '0.1', features: [entry] };

describe('feature catalog schema', () => {
  test('accepts the 0.1 catalog', () => {
    expect(validate(catalog), JSON.stringify(validate.errors)).toBe(true);
  });

  test('accepts a feature not specified yet when an issue tracks it', () => {
    const tracked = {
      ...minimal,
      features: [{ ...entry, specStatus: 'NOT_SPECIFIED', issues: [26] }],
    };
    expect(validate(tracked), JSON.stringify(validate.errors)).toBe(true);
  });

  test('shares its categories with the manifest format', () => {
    expect(catalogSchema.$defs.category.enum).toEqual(manifestSchema.$defs.category.enum);
  });

  test.each([
    ['without specVersion', { ...minimal, specVersion: undefined }],
    ['with a feature id not in kebab case', { ...minimal, features: [{ ...entry, id: 'Tou' }] }],
    ['with an unknown category', { ...minimal, features: [{ ...entry, category: 'pricing' }] }],
    ['with an unknown status', { ...minimal, features: [{ ...entry, specStatus: 'PARTIAL' }] }],
    [
      'with a section that is not a number',
      { ...minimal, features: [{ ...entry, specSections: ['§7'] }] },
    ],
    [
      'with an issue that is not a number',
      { ...minimal, features: [{ ...entry, issues: ['#26'] }] },
    ],
    ['without issues', { ...minimal, features: [{ ...entry, issues: undefined }] }],
    ['with an unknown member', { ...minimal, features: [{ ...entry, support: 'yes' }] }],
    [
      'with a feature not specified and tracked by no issue',
      { ...minimal, features: [{ ...entry, specStatus: 'NOT_SPECIFIED', issues: [] }] },
    ],
  ])('refuses a catalog %s', (_name, document) => {
    expect(validate(JSON.parse(JSON.stringify(document)))).toBe(false);
  });
});

describe('0.1 feature catalog', () => {
  test('lists each feature once, sorted by id', () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort());
  });

  test('catalogues every feature a manifest cites', () => {
    const unknown = citations.flatMap((c) =>
      c.features.filter((f) => !ids.includes(f)).map((f) => `${c.caseId}: ${f}`),
    );
    expect(unknown).toEqual([]);
  });

  test('has a case citing every specified feature', () => {
    const uncited = catalog.features
      .filter((f) => f.specStatus === 'SPECIFIED' && !cited.has(f.id))
      .map((f) => f.id);
    expect(uncited).toEqual([]);
  });

  test('names only sections of the specification', () => {
    const unknown = catalog.features.flatMap((f) =>
      f.specSections.filter((s) => !specificationSections.has(s)).map((s) => `${f.id}: ${s}`),
    );
    expect(specificationSections.size).toBeGreaterThan(40);
    expect(unknown).toEqual([]);
  });

  test.each([
    ['dynamic-price-indexes', [26]],
    ['dst-boundary-rule', [71]],
    ['tax-rates', [84]],
    ['ev-charging-profile', [85]],
    ['demand-charges', [88]],
    ['tiered-pricing', [89]],
    ['contract-segments', [21]],
  ])('records %s as not specified, tracked by %j', (id, issues) => {
    expect(catalog.features.find((f) => f.id === id)).toMatchObject({
      specStatus: 'NOT_SPECIFIED',
      issues,
    });
  });
});
