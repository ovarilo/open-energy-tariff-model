// Discovery of the conformance files of a repository checkout: capability
// declarations and source manifests. File-system only, so the test fixtures
// can share it without loading the runner or the reference implementation.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const CAPABILITIES = 'conformance/capabilities';
const SOURCES = 'conformance/sources';
const QUALIFICATIONS = 'conformance/qualifications';

/** Repository-relative `.json` files under `dir`, sorted, with `/` separators. */
export function jsonFiles(root: string, dir: string): string[] {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.json'))
    .map((name) => `${dir}/${name.split('\\').join('/')}`)
    .sort();
}

/**
 * Repository-relative source manifests, sorted: one directory per source,
 * holding `manifest.json` and, for a further component of the same source,
 * `<name>/manifest.json`.
 */
export function sourceManifestPaths(root: string): string[] {
  if (!existsSync(join(root, SOURCES))) return [];
  const below = (dir: string) =>
    readdirSync(join(root, dir), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `${dir}/${entry.name}`)
      .sort();
  return below(SOURCES)
    .flatMap((source) => [source, ...below(source)])
    .map((dir) => `${dir}/manifest.json`)
    .filter((path) => existsSync(join(root, path)));
}

/** Repository-relative qualification records, sorted: `<source>/qualification.json`. */
export function qualificationPaths(root: string): string[] {
  return jsonFiles(root, QUALIFICATIONS).filter((path) => path.endsWith('/qualification.json'));
}
