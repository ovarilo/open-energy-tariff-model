// Test-only helpers: loading fixtures and compiling the JSON Schemas.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';

export const repositoryRoot = join(import.meta.dirname, '..', '..');

/** Conformance cases and their manifest for the Energy Tariff Pivot 0.1. */
export const conformanceDir = join(repositoryRoot, 'spec', 'conformance', '0.1');

/** Worked examples of the Energy Tariff Pivot 0.1. */
export const exampleDir = join(repositoryRoot, 'spec', 'examples', '0.1');

export function fixturePath(...segments: string[]): string {
  return join(repositoryRoot, 'fixtures', ...segments);
}

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function readFixture(...segments: string[]): unknown {
  return readJson(fixturePath(...segments));
}

/** JSON files directly inside a directory, sorted by name. */
export function jsonFilesIn(directory: string): string[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => join(directory, name));
}

/** JSON files directly inside a fixture directory, sorted by name. */
export function jsonFixturesIn(...segments: string[]): string[] {
  return jsonFilesIn(fixturePath(...segments));
}

const schemaNames = ['tariff-definition', 'calendar-observations', 'contract-parameters'] as const;

export type SchemaName = (typeof schemaNames)[number];

const schemaBase = 'https://ovarilo.github.io/energy-tariff-ocpi/schemas/';

function createValidator() {
  // ajv ships CommonJS; under NodeNext the default import is `module.exports`.
  const ajv = new Ajv2020Module.default({ strict: true, allErrors: true });
  addFormatsModule.default(ajv);
  for (const name of schemaNames) {
    ajv.addSchema(readJson(join(repositoryRoot, 'schemas', `${name}.schema.json`)) as object);
  }
  return ajv;
}

const ajv = createValidator();

export function validateAgainst(
  schema: SchemaName,
  data: unknown,
): { valid: boolean; errors: string } {
  const validate = ajv.getSchema(`${schemaBase}${schema}.schema.json`);
  if (validate === undefined) throw new Error(`Schema ${schema} is not registered`);
  const valid = validate(data) as boolean;
  return { valid, errors: ajv.errorsText(validate.errors) };
}
