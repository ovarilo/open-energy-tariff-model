// Regenerates the compatibility matrix (docs/compatibility/matrix.json and
// matrix.md) from the conformance manifests and the capability declarations.
// Run it with `bun run conformance:matrix`; it writes nothing and exits 1
// when a case fails or a claim lacks a passing case.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { generateMatrixFiles } from './conformance/matrix-files.ts';

const root = join(import.meta.dirname, '..');
const generated = generateMatrixFiles(root);
if (!generated.ok) {
  console.error('The compatibility matrix cannot be generated:');
  for (const problem of generated.problems) console.error(`- ${problem}`);
  process.exit(1);
}
for (const [path, content] of Object.entries(generated.files)) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
  console.log(`wrote ${path}`);
}
