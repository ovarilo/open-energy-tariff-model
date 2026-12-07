// Schema validation of Energy Tariff Pivot 0.1 documents through the public
// API: every example and every schema case of the conformance manifest gives
// its expected verdict through `validatePivotDocument`.
import { describe, expect, test } from 'vite-plus/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PIVOT_DOCUMENT_KINDS,
  type PivotDocumentKind,
  validatePivotDocument,
} from '../../src/index.ts';
import { repositoryRoot } from '../support/fixtures.ts';

const conformanceDir = join(repositoryRoot, 'spec', 'conformance', '0.1');
const exampleDir = join(repositoryRoot, 'spec', 'examples', '0.1');

interface SchemaCase {
  readonly id: string;
  readonly kind: string;
  readonly schema: PivotDocumentKind;
  readonly document: string;
  readonly expect:
    | { readonly valid: true }
    | {
        readonly valid: false;
        readonly errors: readonly { instancePath: string; keyword: string }[];
      };
}

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const manifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly SchemaCase[];
};
const schemaCases = manifest.cases.filter((c) => c.kind === 'schema');

const examples = readdirSync(exampleDir)
  .filter((name) => name.endsWith('.json'))
  .sort();

describe('validatePivotDocument', () => {
  test('knows the five document kinds of the specification', () => {
    expect(PIVOT_DOCUMENT_KINDS).toEqual([
      'tariff-plan',
      'contract',
      'calendar-observation-snapshot',
      'resolved-schedule',
      'conversion-report',
    ]);
  });

  test.each(examples)('accepts the example %s', (name) => {
    const kind = name.split('.')[0] as PivotDocumentKind;
    expect(PIVOT_DOCUMENT_KINDS).toContain(kind);
    const json = readJson(join(exampleDir, name));
    const result = validatePivotDocument(kind, json);
    expect(result).toEqual({ ok: true, value: json });
  });

  test.each(schemaCases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const result = validatePivotDocument(c.schema, readJson(join(conformanceDir, c.document)));
    if (c.expect.valid) {
      expect(result.ok ? [] : result.errors).toEqual([]);
      return;
    }
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const actual = result.errors.map(({ instancePath, keyword }) => ({ instancePath, keyword }));
    for (const error of c.expect.errors) expect(actual).toContainEqual(error);
    const paths = c.expect.errors.map((e) => e.instancePath);
    for (const error of actual) expect(paths).toContain(error.instancePath);
  });

  test('returns each error as instancePath, keyword and message only', () => {
    const result = validatePivotDocument('contract', {
      specVersion: '0.1',
      tariffPlanId: '',
      parameters: {},
    });
    expect(result).toEqual({
      ok: false,
      errors: [
        {
          instancePath: '/tariffPlanId',
          keyword: 'minLength',
          message: 'must NOT have fewer than 1 characters',
        },
      ],
    });
  });

  test('refuses a document of another kind', () => {
    const plan = readJson(join(exampleDir, 'tariff-plan.gladys-synthetic-base-6kva.json'));
    expect(validatePivotDocument('contract', plan).ok).toBe(false);
  });

  test('refuses an unknown kind instead of accepting the document', () => {
    expect(() => validatePivotDocument('tariff' as PivotDocumentKind, {})).toThrow(/tariff/);
  });

  test('has examples and schema cases to run', () => {
    expect(examples.length).toBeGreaterThan(0);
    expect(schemaCases.length).toBeGreaterThan(0);
  });
});
