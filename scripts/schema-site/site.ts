// The GitHub Pages site that serves every JSON Schema of this repository at its
// `$id` (#109, ADR 0007). A schema's `$id` is SITE_BASE followed by its site
// path: its path in the repository, except that the specification schemas of
// `spec/schemas/<version>/` are served under `spec/<version>/`, the form RFC
// Section 10.4 gives.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** Where GitHub Pages serves this repository: `<owner>.github.io/<repository>/`. */
export const SITE_BASE = 'https://ovarilo.github.io/open-energy-tariff-model/';

/** The trees that hold schemas; `node_modules` and build output are never walked. */
const SCHEMA_ROOTS = ['spec', 'schemas', 'docs'] as const;

export interface SiteSchema {
  /** Path in the repository, with `/` separators. */
  readonly source: string;
  /** Path on the site, relative to SITE_BASE. */
  readonly path: string;
  readonly id: string;
  readonly title: string;
}

export type SiteResult =
  | {
      readonly ok: true;
      readonly schemas: readonly SiteSchema[];
      readonly files: Readonly<Record<string, string>>;
    }
  | { readonly ok: false; readonly problems: readonly string[] };

function schemaPathsUnder(root: string, directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return schemaPathsUnder(root, path);
    return entry.isFile() && entry.name.endsWith('.schema.json') ? [path] : [];
  });
}

/** Every `*.schema.json` of the schema trees, relative to `root`, sorted. */
export function repositorySchemaPaths(root: string): string[] {
  return SCHEMA_ROOTS.flatMap((directory) => schemaPathsUnder(root, directory))
    .map((path) => relative(root, join(root, path)).split(sep).join('/'))
    .sort();
}

/** The site path of the schema at `source` in the repository. */
export const sitePath = (source: string) => source.replace(/^spec\/schemas\//, 'spec/');

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function indexPage(schemas: readonly SiteSchema[], revision: string): string {
  const rows = schemas
    .map(
      (s) =>
        `      <li><a href="${escapeHtml(s.path)}">${escapeHtml(s.path)}</a> — ${escapeHtml(s.title)}</li>`,
    )
    .join('\n');
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Open Energy Tariff Model JSON Schemas</title>
  </head>
  <body>
    <h1>Open Energy Tariff Model JSON Schemas</h1>
    <p>Experimental draft, not stable. Each schema is served at its <code>$id</code>.
      Served from ${escapeHtml(revision)}; the exact schemas of a revision are those of its git tag.</p>
    <ul>
${rows}
    </ul>
    <p><a href="https://github.com/ovarilo/open-energy-tariff-model">Source repository</a></p>
  </body>
</html>
`;
}

/**
 * The files of the site, keyed by path: each schema byte for byte, an index
 * page and `.nojekyll`. Refuses a schema whose `$id` is not SITE_BASE plus its
 * site path, since it would be served at an address it does not name.
 */
export function buildSchemaSite(root: string, revision: string): SiteResult {
  const problems: string[] = [];
  const schemas: SiteSchema[] = [];
  const files: Record<string, string> = {};
  for (const source of repositorySchemaPaths(root)) {
    const text = readFileSync(join(root, source), 'utf8');
    const schema = JSON.parse(text) as { $id?: unknown; title?: unknown };
    const path = sitePath(source);
    const expected = `${SITE_BASE}${path}`;
    if (schema.$id !== expected) {
      problems.push(`${source}: $id is ${JSON.stringify(schema.$id)}, expected ${expected}`);
      continue;
    }
    if (Object.hasOwn(files, path)) {
      problems.push(`${source}: another schema is already served at ${path}`);
      continue;
    }
    const title = typeof schema.title === 'string' ? schema.title : '';
    schemas.push({ source, path, id: expected, title });
    files[path] = text;
  }
  if (problems.length > 0) return { ok: false, problems };
  files['index.html'] = indexPage(schemas, revision);
  files['.nojekyll'] = '';
  return { ok: true, schemas, files };
}
