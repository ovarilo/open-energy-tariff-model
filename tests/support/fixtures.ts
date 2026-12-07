// Test-only helpers: loading fixtures.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const repositoryRoot = join(import.meta.dirname, '..', '..');

/** Conformance cases and their manifest for the Energy Tariff Pivot 0.1. */
export const conformanceDir = join(repositoryRoot, 'spec', 'conformance', '0.1');

/** Source manifests (one directory per source), outside the pivot cases. */
export const sourceManifestDir = join(repositoryRoot, 'conformance', 'sources');

/** The pivot manifest of 0.1, then every source manifest, sorted by source. */
export function conformanceManifestPaths(): string[] {
  const sources = existsSync(sourceManifestDir)
    ? readdirSync(sourceManifestDir)
        .sort()
        .map((source) => join(sourceManifestDir, source, 'manifest.json'))
        .filter((path) => existsSync(path))
    : [];
  return [join(conformanceDir, 'manifest.json'), ...sources];
}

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
