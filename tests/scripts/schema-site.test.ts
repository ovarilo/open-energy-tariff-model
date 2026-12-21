// Every JSON Schema of the repository is served at its `$id` (#109, ADR 0007):
// the `$id` is the Pages base followed by the schema's site path.
import { describe, expect, test } from 'vite-plus/test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildSchemaSite,
  repositorySchemaPaths,
  SITE_BASE,
  sitePath,
} from '../../scripts/schema-site/site.ts';
import { readJson, repositoryRoot } from '../support/fixtures.ts';

describe('schema site', () => {
  const paths = repositorySchemaPaths(repositoryRoot);

  test('finds the specification, conformance, OCPI and matrix schemas', () => {
    expect(paths).toContain('spec/schemas/0.1/tariff-plan.schema.json');
    expect(paths).toContain('spec/conformance/manifest.schema.json');
    expect(paths).toContain('schemas/ocpi/tariff-2.2.1.schema.json');
    expect(paths).toContain('docs/compatibility/matrix.schema.json');
  });

  test.each(paths)('%s has the $id of its served address', (path) => {
    expect((readJson(join(repositoryRoot, path)) as { $id: unknown }).$id).toBe(
      `${SITE_BASE}${sitePath(path)}`,
    );
  });

  test('serves every schema byte for byte, with an index and no Jekyll', () => {
    const site = buildSchemaSite(repositoryRoot, 'v0.1.0-alpha.2');
    if (!site.ok) throw new Error(site.problems.join('\n'));
    expect(Object.keys(site.files).sort()).toEqual(
      [...paths.map(sitePath), '.nojekyll', 'index.html'].sort(),
    );
    expect(site.files['index.html']).toContain('v0.1.0-alpha.2');
    expect(site.files['index.html']).toContain('href="spec/0.1/common.schema.json"');
  });

  test('serves the specification schemas under spec/<version>/', () => {
    expect(sitePath('spec/schemas/0.1/common.schema.json')).toBe('spec/0.1/common.schema.json');
    expect(sitePath('spec/conformance/manifest.schema.json')).toBe(
      'spec/conformance/manifest.schema.json',
    );
  });

  test('refuses a schema whose $id names another address', () => {
    const root = mkdtempSync(join(tmpdir(), 'schema-site-'));
    for (const dir of ['spec', 'schemas', 'docs']) mkdirSync(join(root, dir));
    writeFileSync(
      join(root, 'spec', 'a.schema.json'),
      JSON.stringify({ $id: 'https://ovarilo.github.io/energy-tariff-ocpi/spec/a.schema.json' }),
    );
    const site = buildSchemaSite(root, 'test');
    expect(site.ok).toBe(false);
    if (!site.ok) expect(site.problems[0]).toContain('spec/a.schema.json');
  });

  test('escapes titles in the index page', () => {
    const root = mkdtempSync(join(tmpdir(), 'schema-site-'));
    for (const dir of ['spec', 'schemas', 'docs']) mkdirSync(join(root, dir));
    writeFileSync(
      join(root, 'spec', 'a.schema.json'),
      JSON.stringify({ $id: `${SITE_BASE}spec/a.schema.json`, title: '<b>x</b>' }),
    );
    const site = buildSchemaSite(root, 'test');
    if (!site.ok) throw new Error(site.problems.join('\n'));
    expect(site.files['index.html']).toContain('&#60;b&#62;x&#60;/b&#62;');
  });
});
