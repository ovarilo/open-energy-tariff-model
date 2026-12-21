// Writes the schema site (scripts/schema-site/site.ts) to dist/schema-site, for
// the Pages workflow. Run it with `bun run schemas:site [revision]`; it exits 1
// when a schema's `$id` does not name its served address.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildSchemaSite } from './schema-site/site.ts';

const root = join(import.meta.dirname, '..');
const out = join(root, 'dist', 'schema-site');
const revision = process.argv[2] ?? 'an untagged working tree';
const site = buildSchemaSite(root, revision);
if (!site.ok) {
  console.error('The schema site cannot be built:');
  for (const problem of site.problems) console.error(`- ${problem}`);
  process.exit(1);
}
rmSync(out, { recursive: true, force: true });
for (const [path, content] of Object.entries(site.files)) {
  mkdirSync(dirname(join(out, path)), { recursive: true });
  writeFileSync(join(out, path), content);
}
console.log(`wrote ${site.schemas.length} schemas to dist/schema-site`);
