// Schema conformance of the Energy Tariff Pivot v0.1: every JSON Schema
// compiles under ajv strict mode, every manifest case gives its expected
// outcome.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';

const root = join(import.meta.dirname, '..', '..');
const schemaDir = join(root, 'spec', 'schemas', '0.1');
const conformanceDir = join(root, 'spec', 'conformance', '0.1');
const exampleDir = join(root, 'spec', 'examples', '0.1');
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
  readonly keyword: string;
}

interface SchemaCase {
  readonly id: string;
  readonly kind: 'schema';
  readonly schema: string;
  readonly document: string;
  readonly expect: { readonly valid: true } | { readonly valid: false; errors: ExpectedError[] };
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function jsonFilesIn(directory: string): string[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => join(directory, name));
}

function createValidator() {
  // ajv ships CommonJS; under NodeNext the default import is `module.exports`.
  const ajv = new Ajv2020Module.default({ strict: true, allErrors: true });
  addFormatsModule.default(ajv);
  for (const file of jsonFilesIn(schemaDir)) ajv.addSchema(readJson(file) as object);
  return ajv;
}

const ajv = createValidator();

function validate(schema: string, document: unknown) {
  const validator = ajv.getSchema(`${idBase}${schema}.schema.json`);
  if (validator === undefined) throw new Error(`Schema ${schema} is not registered`);
  const valid = validator(document) as boolean;
  return { valid, errors: validator.errors ?? [], text: ajv.errorsText(validator.errors) };
}

const manifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly SchemaCase[];
};
const schemaCases = manifest.cases.filter((c) => c.kind === 'schema');

describe('pivot v0.1 schemas', () => {
  test.each(documentSchemas)('%s compiles in strict mode', (name) => {
    expect(() => ajv.getSchema(`${idBase}${name}.schema.json`)).not.toThrow();
    expect(ajv.getSchema(`${idBase}${name}.schema.json`)).toBeDefined();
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
    const result = validate(c.schema, readJson(join(conformanceDir, c.document)));
    if (c.expect.valid) {
      expect(result.text).toBe('No errors');
      expect(result.valid).toBe(true);
      return;
    }
    expect(result.valid).toBe(false);
    const actual = result.errors.map((e) => ({ instancePath: e.instancePath, keyword: e.keyword }));
    for (const error of c.expect.errors) expect(actual).toContainEqual(error);
    // Minimal-but-otherwise-valid: no error outside the expected locations.
    const paths = c.expect.errors.map((e) => e.instancePath);
    for (const error of actual) expect(paths).toContain(error.instancePath);
  });
});

describe('pivot v0.1 examples', () => {
  const examples = jsonFilesIn(exampleDir);

  test('exist', () => {
    expect(examples.length).toBeGreaterThan(0);
  });

  test('cover every document schema but the resolved schedule', () => {
    const covered = new Set(examples.map((f) => relative(exampleDir, f).split('.')[0]));
    for (const name of documentSchemas.filter((s) => s !== 'resolved-schedule'))
      expect(covered).toContain(name);
  });

  test.each(examples.map((f) => [relative(exampleDir, f), f] as const))('%s', (name, file) => {
    const schema = name.split('.')[0]!;
    expect(documentSchemas).toContain(schema);
    const result = validate(schema, readJson(file));
    expect(result.text).toBe('No errors');
    expect(result.valid).toBe(true);
  });
});
