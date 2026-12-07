// Compatibility matrix (docs/compatibility/): the pure build from the catalog,
// the capability declarations and the runs of the manifests, its failure
// modes, its schema, and the drift between the committed files and a fresh
// generation.
import { describe, expect, test } from 'vite-plus/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import type { CapabilityDeclaration } from '../../scripts/conformance/capabilities.ts';
import {
  buildMatrix,
  type CatalogEntry,
  type ManifestRun,
  type MatrixInput,
  renderMatrixJson,
  renderMatrixMarkdown,
} from '../../scripts/conformance/matrix.ts';
import { generateMatrixFiles } from '../../scripts/conformance/matrix-files.ts';
import { readJson, repositoryRoot } from '../support/fixtures.ts';

const catalog: CatalogEntry[] = [
  {
    id: 'b-feature',
    title: 'B feature',
    category: 'temporal-resolution',
    specSections: ['7.2'],
    specStatus: 'SPECIFIED',
    issues: [],
  },
  {
    id: 'a-feature',
    title: 'A feature',
    category: 'structural-validation',
    specSections: ['4.2'],
    specStatus: 'SPECIFIED',
    issues: [],
  },
  {
    id: 'z-future',
    title: 'Z future | piped',
    category: 'monetary-semantics',
    specSections: ['E'],
    specStatus: 'NOT_SPECIFIED',
    issues: [9],
  },
];

const pivotRun: ManifestRun = {
  manifestPath: 'spec/pivot.json',
  manifest: {
    manifestVersion: '1.0.0',
    specVersion: '0.1',
    scope: { kind: 'pivot' },
    cases: [
      { id: 'x/two', kind: 'schema', features: ['b-feature', 'a-feature'] },
      { id: 'x/one', kind: 'schema', features: ['a-feature'] },
    ],
  },
  results: [
    { caseId: 'x/two', kind: 'schema', passed: true, reason: '' },
    { caseId: 'x/one', kind: 'schema', passed: true, reason: '' },
  ],
};

const core: CapabilityDeclaration = {
  component: 'reference-core',
  specVersion: '0.1',
  scope: { kind: 'pivot' },
  manifest: 'spec/pivot.json',
  claims: {
    'b-feature': { status: 'SUPPORTED', evidence: ['x/two'] },
    'a-feature': { status: 'SUPPORTED', evidence: ['x/two', 'x/one'] },
    'z-future': { status: 'NOT_EVALUATED' },
  },
};

const exporter: CapabilityDeclaration = {
  component: 'exporter/x',
  specVersion: '0.1',
  scope: { kind: 'source', source: 'x', direction: 'export' },
  claims: {},
};

const input: MatrixInput = {
  specVersion: '0.1',
  catalog,
  declarations: [core, exporter],
  runs: [pivotRun],
};

function built(value: MatrixInput) {
  const result = buildMatrix(value);
  if (!result.ok) throw new Error(result.problems.join('\n'));
  return result.matrix;
}

function problems(value: MatrixInput): readonly string[] {
  const result = buildMatrix(value);
  return result.ok ? [] : result.problems;
}

describe('buildMatrix', () => {
  test('has one row per catalog feature, sorted by id, with every component', () => {
    const matrix = built(input);
    expect(matrix.features.map((f) => f.id)).toEqual(['a-feature', 'b-feature', 'z-future']);
    expect(matrix.features[0]).toEqual({
      id: 'a-feature',
      title: 'A feature',
      category: 'structural-validation',
      specSections: ['4.2'],
      specStatus: 'SPECIFIED',
      issues: [],
      support: {
        'exporter/x': { status: 'NOT_EVALUATED', evidence: [] },
        'reference-core': { status: 'SUPPORTED', evidence: ['x/one', 'x/two'] },
      },
    });
  });

  test('keeps not specified features with their issues', () => {
    expect(built(input).features[2]).toMatchObject({
      id: 'z-future',
      specStatus: 'NOT_SPECIFIED',
      issues: [9],
      support: {
        'exporter/x': { status: 'NOT_EVALUATED', evidence: [] },
        'reference-core': { status: 'NOT_EVALUATED', evidence: [] },
      },
    });
  });

  test('lists the components sorted, with the cases their manifest ran', () => {
    const matrix = built(input);
    expect(matrix.specVersion).toBe('0.1');
    expect(matrix.components).toEqual([
      {
        component: 'exporter/x',
        scope: { kind: 'source', source: 'x', direction: 'export' },
      },
      {
        component: 'reference-core',
        scope: { kind: 'pivot' },
        manifest: 'spec/pivot.json',
        cases: { total: 2, passed: 2 },
      },
    ]);
  });

  test('does not depend on the order of its inputs', () => {
    const shuffled: MatrixInput = {
      ...input,
      catalog: [...catalog].reverse(),
      declarations: [exporter, core],
    };
    expect(renderMatrixJson(built(shuffled))).toBe(renderMatrixJson(built(input)));
    expect(renderMatrixMarkdown(built(shuffled))).toBe(renderMatrixMarkdown(built(input)));
  });

  test.each<[string, MatrixInput, string]>([
    [
      'a positive claim without a passing case of its scope',
      {
        ...input,
        declarations: [
          { ...core, claims: { 'b-feature': { status: 'SUPPORTED', evidence: ['x/one'] } } },
          exporter,
        ],
      },
      'reference-core: b-feature: case x/one does not cite the feature',
    ],
    [
      'a positive claim without evidence',
      {
        ...input,
        declarations: [{ ...core, claims: { 'b-feature': { status: 'SUPPORTED' } } }, exporter],
      },
      'reference-core: b-feature: SUPPORTED without evidence',
    ],
    [
      'a case citing a feature outside the catalog',
      {
        ...input,
        runs: [
          {
            ...pivotRun,
            manifest: {
              ...pivotRun.manifest,
              cases: [
                pivotRun.manifest.cases[0]!,
                { id: 'x/one', kind: 'schema', features: ['nope'] },
              ],
            },
          },
        ],
      },
      'spec/pivot.json: case x/one cites nope, which is not in the feature catalog',
    ],
    [
      'a manifest that executes no case',
      {
        ...input,
        declarations: [{ ...core, claims: {} }, exporter],
        runs: [{ ...pivotRun, manifest: { ...pivotRun.manifest, cases: [] }, results: [] }],
      },
      'spec/pivot.json: no case was executed',
    ],
    [
      'a failing case',
      {
        ...input,
        runs: [
          {
            ...pivotRun,
            results: [
              pivotRun.results[0]!,
              { caseId: 'x/one', kind: 'schema', passed: false, reason: 'expected valid' },
            ],
          },
        ],
      },
      'spec/pivot.json: x/one failed, expected valid',
    ],
    [
      'a skipped case',
      {
        ...input,
        runs: [
          {
            ...pivotRun,
            results: [
              pivotRun.results[0]!,
              {
                caseId: 'x/one',
                kind: 'later',
                passed: false,
                skipped: true,
                reason: 'unknown kind',
              },
            ],
          },
        ],
      },
      'spec/pivot.json: x/one: skipped, unknown kind',
    ],
    [
      'a declared manifest that was not run',
      { ...input, runs: [] },
      'reference-core: manifest spec/pivot.json was not run',
    ],
    [
      'two declarations of one component',
      { ...input, declarations: [core, exporter, { ...exporter }] },
      'exporter/x: declared twice',
    ],
    [
      'a declaration of another specification version',
      { ...input, declarations: [core, { ...exporter, specVersion: '0.2' }] },
      'exporter/x: specification version 0.2 instead of 0.1',
    ],
  ])('fails on %s', (_name, value, problem) => {
    expect(problems(value)).toContain(problem);
  });
});

describe('matrix rendering', () => {
  test('writes JSON with a final newline', () => {
    const json = renderMatrixJson(built(input));
    expect(json.endsWith('}\n')).toBe(true);
    expect(JSON.parse(json)).toEqual(built(input));
  });

  test('writes one Markdown row per feature with every status spelled out', () => {
    const markdown = renderMatrixMarkdown(built(input));
    expect(markdown).toContain('bun run conformance:matrix');
    expect(markdown).toContain(
      '| `z-future` | Z future \\| piped | NOT_SPECIFIED | E | #9 | NOT_EVALUATED | NOT_EVALUATED |',
    );
    expect(markdown.endsWith('\n')).toBe(true);
  });
});

describe('matrix schema', () => {
  const ajv = new Ajv2020Module.default({ strict: true, allErrors: true });
  addFormatsModule.default(ajv);
  const validate = ajv.compile(
    readJson(join(repositoryRoot, 'docs', 'compatibility', 'matrix.schema.json')) as object,
  );

  test('accepts a built matrix and the committed one', () => {
    expect(validate(built(input)), JSON.stringify(validate.errors)).toBe(true);
    const committed = readJson(join(repositoryRoot, 'docs', 'compatibility', 'matrix.json'));
    expect(validate(committed), JSON.stringify(validate.errors)).toBe(true);
  });

  test.each([
    ['without features', (m: Record<string, unknown>) => ({ ...m, features: undefined })],
    ['with an unknown member', (m: Record<string, unknown>) => ({ ...m, extra: true })],
    [
      'with an unknown status',
      (m: Record<string, unknown>) => {
        const [first, ...rest] = m.features as { support: object }[];
        return {
          ...m,
          features: [
            { ...first, support: { 'exporter/x': { status: 'MAYBE', evidence: [] } } },
            ...rest,
          ],
        };
      },
    ],
  ])('refuses a matrix %s', (_name, change) => {
    const matrix = JSON.parse(renderMatrixJson(built(input))) as Record<string, unknown>;
    expect(validate(JSON.parse(JSON.stringify(change(matrix))))).toBe(false);
  });
});

describe('committed matrix', () => {
  const generated = generateMatrixFiles(repositoryRoot);

  test('generates without problems', () => {
    expect(generated.ok ? [] : generated.problems).toEqual([]);
  });

  test.each(['docs/compatibility/matrix.json', 'docs/compatibility/matrix.md'])(
    '%s matches a fresh generation',
    (path) => {
      if (!generated.ok) throw new Error(generated.problems.join('\n'));
      expect(
        readFileSync(join(repositoryRoot, path), 'utf8') === generated.files[path],
        `${path} is out of date: run \`mise exec -- bun run conformance:matrix\` and commit the result`,
      ).toBe(true);
    },
  );
});
