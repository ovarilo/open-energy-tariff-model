// Consistency between the Open Energy Tariff Model v0.1 prose and its JSON
// Schemas: every enumerated value and every property name a schema accepts
// is named in the RFC, so the normative prose documents the whole structure.
import { describe, expect, test } from 'vite-plus/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repositoryRoot } from '../support/fixtures.ts';

const schemaDir = join(repositoryRoot, 'spec', 'schemas', '0.1');
const prose = readFileSync(join(repositoryRoot, 'spec', 'open-energy-tariff-model-0.1.md'), 'utf8');

const schemas = readdirSync(schemaDir)
  .filter((name) => name.endsWith('.schema.json'))
  .sort()
  .map(
    (name) => [name, JSON.parse(readFileSync(join(schemaDir, name), 'utf8')) as unknown] as const,
  );

// Identifiers written in code spans of the prose: `a.b`, `{ id?, name }` and
// `"0.1"` contribute `a`, `b`, `id`, `name` and `0.1`.
const codeTokens = new Set(
  [...prose.matchAll(/`([^`]+)`/g)].flatMap((m) =>
    m[1]!.split(/[^A-Za-z0-9_.]+/).flatMap((t) => [t, ...t.split('.')]),
  ),
);

interface Found {
  readonly schema: string;
  readonly path: string;
  readonly value: string;
}

function walk(
  node: unknown,
  path: string,
  visit: (key: string, value: unknown, path: string) => void,
) {
  if (Array.isArray(node)) {
    node.forEach((item, i) => walk(item, `${path}/${i}`, visit));
    return;
  }
  if (node === null || typeof node !== 'object') return;
  for (const [key, value] of Object.entries(node)) {
    visit(key, value, path);
    walk(value, `${path}/${key}`, visit);
  }
}

function collect(pick: (key: string, value: unknown) => readonly string[]): Found[] {
  const found: Found[] = [];
  for (const [schema, document] of schemas)
    walk(document, '', (key, value, path) => {
      for (const v of pick(key, value)) found.push({ schema, path: `${path}/${key}`, value: v });
    });
  return found;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

// Enumerated values; `const` inside if/then/else only restates an enum value.
const enumValues = collect((key, value) => {
  if (key === 'enum' && Array.isArray(value)) return value.map(String);
  if (key === 'const' && typeof value === 'string') return [value];
  return [];
});

const propertyNames = collect((key, value) =>
  key === 'properties' && isObject(value) ? Object.keys(value) : [],
);

describe('pivot v0.1 prose names every schema', () => {
  test('enumerated value', () => {
    expect(enumValues.length).toBeGreaterThan(0);
    expect(enumValues.filter((f) => !codeTokens.has(f.value))).toEqual([]);
  });

  test('property name', () => {
    expect(propertyNames.length).toBeGreaterThan(0);
    expect(propertyNames.filter((f) => !codeTokens.has(f.value))).toEqual([]);
  });
});
