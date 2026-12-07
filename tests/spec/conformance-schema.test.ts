// Schema conformance of the Energy Tariff Pivot v0.1: every JSON Schema
// compiles under ajv strict mode, every manifest case gives its expected
// outcome under the portable runner, and ajv reports the keyword hints.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { runCase } from '../../scripts/conformance/runner.ts';
import {
  referenceAjv,
  referenceImplementation,
  validateWithAjv,
} from '../../scripts/conformance/reference.ts';
import { conformanceDir, exampleDir, jsonFilesIn, readJson } from '../support/fixtures.ts';

const idBase = 'https://ovarilo.github.io/energy-tariff-ocpi/spec/0.1/';

const documentSchemas = [
  'tariff-plan',
  'contract',
  'calendar-observation-snapshot',
  'resolved-schedule',
  'conversion-report',
] as const;

interface ExpectedError {
  readonly instancePath: string;
  /** Non-normative hint: the keyword ajv reports at that path. */
  readonly keyword?: string;
}

interface SchemaCase {
  readonly id: string;
  readonly kind: 'schema';
  readonly schema: string;
  readonly document: string;
  readonly expect: { readonly valid: true } | { readonly valid: false; errors: ExpectedError[] };
}

const validate = validateWithAjv;
const context = {
  baseDir: conformanceDir,
  scope: { kind: 'pivot' },
  implementation: referenceImplementation(),
} as const;

const manifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly SchemaCase[];
};
const schemaCases = manifest.cases.filter((c) => c.kind === 'schema');

describe('pivot v0.1 schemas', () => {
  test.each(documentSchemas)('%s compiles in strict mode', (name) => {
    expect(() => referenceAjv.getSchema(`${idBase}${name}.schema.json`)).not.toThrow();
    expect(referenceAjv.getSchema(`${idBase}${name}.schema.json`)).toBeDefined();
  });
});

describe('pivot v0.1 schema conformance manifest', () => {
  test('lists cases with unique ids', () => {
    expect(schemaCases.length).toBeGreaterThan(0);
    expect(new Set(manifest.cases.map((c) => c.id)).size).toBe(manifest.cases.length);
  });

  test('references every case file, and only existing ones', () => {
    const referenced = schemaCases.map((c) => c.document).sort();
    for (const document of referenced)
      expect(existsSync(join(conformanceDir, document))).toBe(true);
    const onDisk = ['valid', 'invalid'].flatMap((d) =>
      jsonFilesIn(join(conformanceDir, 'schema', d)).map((f) => relative(conformanceDir, f)),
    );
    expect(onDisk.sort()).toEqual(referenced);
  });

  test('gives every document schema at least one valid case', () => {
    const validCases = schemaCases.filter((c) => c.expect.valid).map((c) => c.schema);
    for (const name of documentSchemas) expect(validCases).toContain(name);
  });

  test.each(schemaCases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    // Portable judgement: instance paths only, no error outside them.
    const judged = runCase(c, context);
    expect(judged.passed, judged.reason).toBe(true);
    // Reference only: ajv's text and the keyword hints, which a portable
    // runner does not compare.
    const result = validate(c.schema, readJson(join(conformanceDir, c.document)));
    if (c.expect.valid) {
      expect(result.text).toBe('No errors');
      return;
    }
    const actual = result.errors.map((e) => ({ instancePath: e.instancePath, keyword: e.keyword }));
    for (const error of c.expect.errors)
      if (error.keyword !== undefined) expect(actual).toContainEqual(error);
  });
});

describe('pivot v0.1 examples', () => {
  const examples = jsonFilesIn(exampleDir);

  test('exist', () => {
    expect(examples.length).toBeGreaterThan(0);
  });

  test('cover every document schema', () => {
    const covered = new Set(examples.map((f) => relative(exampleDir, f).split('.')[0]));
    for (const name of documentSchemas) expect(covered).toContain(name);
  });

  test.each(examples.map((f) => [relative(exampleDir, f), f] as const))('%s', (name, file) => {
    const schema = name.split('.')[0]!;
    expect(documentSchemas).toContain(schema);
    const result = validate(schema, readJson(file));
    expect(result.text).toBe('No errors');
    expect(result.valid).toBe(true);
  });
});
