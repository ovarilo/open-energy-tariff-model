// Identity conformance of the Open Energy Tariff Model v0.1: every `identity`
// case of the manifest gets the content hashes of section 10.1 it expects.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { type ManifestCase, runCase } from '../../scripts/conformance/runner.ts';
import { pivotContext } from '../support/conformance.ts';
import { conformanceDir, jsonFilesIn, readJson } from '../support/fixtures.ts';

const manifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly ManifestCase[];
};
const identityCases = manifest.cases.filter((c) => c.kind === 'identity');

describe('pivot v0.1 identity conformance manifest', () => {
  test('lists identity cases', () => {
    expect(identityCases.length).toBeGreaterThan(0);
  });

  test('references every identity case file, and only existing ones', () => {
    const referenced = new Set(identityCases.map((c) => c['document'] as string));
    for (const document of referenced)
      expect(existsSync(join(conformanceDir, document)), document).toBe(true);
    const onDisk = jsonFilesIn(join(conformanceDir, 'identity')).map((path) =>
      relative(conformanceDir, path),
    );
    for (const document of onDisk) expect(referenced, document).toContain(document);
  });

  test.each(identityCases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const judged = runCase(c, pivotContext);
    expect(judged.passed, judged.reason).toBe(true);
  });
});
