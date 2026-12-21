// Packs the package as npm would publish it, checks what the tarball holds,
// then installs it into a clean consumer project outside the repository and
// imports it from JavaScript and TypeScript (#165). Run it with
// `bun run package:smoke`; it needs npm and the registry for the runtime
// dependencies, and exits 1 on the first failure.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const work = mkdtempSync(join(tmpdir(), 'oetm-package-'));
const run = (command: string, args: string[], cwd: string) =>
  execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

const [packed] = JSON.parse(run('npm', ['pack', '--json', '--pack-destination', work], root)) as {
  filename: string;
  files: { path: string }[];
}[];
if (packed === undefined) throw new Error('npm pack produced no tarball');
const paths = packed.files.map((file) => file.path).sort();

// Only built code, its declarations, the schemas it reads and the files npm
// always ships: no TypeScript sources, tests, fixtures or conformance data.
const allowed = (path: string) =>
  ['package.json', 'README.md', 'LICENSE'].includes(path) ||
  /^dist\/package\/src\/.+\.(js|d\.ts)$/.test(path) ||
  /^dist\/package\/(spec\/schemas\/0\.1|schemas\/ocpi)\/[^/]+\.schema\.json$/.test(path);
const unexpected = paths.filter((path) => !allowed(path));
if (unexpected.length > 0)
  throw new Error(`Unexpected files in the tarball:\n${unexpected.join('\n')}`);
for (const required of ['dist/package/src/index.js', 'dist/package/src/index.d.ts', 'LICENSE'])
  if (!paths.includes(required)) throw new Error(`Missing from the tarball: ${required}`);
console.log(`packed ${packed.filename}: ${paths.length} files`);

const consumer = join(work, 'consumer');
run('mkdir', ['-p', consumer], work);
writeFileSync(
  join(consumer, 'package.json'),
  JSON.stringify({ name: 'oetm-consumer', private: true, type: 'module' }, null, 2),
);
// TypeScript consumers need Node's type declarations: the HTTP integrations'
// declarations name `fetch`, `Response` and `RequestInit` from them.
const typesNode = (
  JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    devDependencies: Record<string, string>;
  }
).devDependencies['@types/node'];
run(
  'npm',
  ['install', '--no-audit', '--no-fund', join(work, packed.filename), `@types/node@${typesNode}`],
  consumer,
);

const example = readFileSync(
  join(root, 'spec', 'examples', '0.1', 'tariff-plan.gladys-synthetic-tempo-6kva.json'),
  'utf8',
);
writeFileSync(join(consumer, 'plan.json'), example);
writeFileSync(
  join(consumer, 'consumer.mjs'),
  `import { readFileSync } from 'node:fs';
import { SPEC_VERSION, validatePivotDocument } from '@ovarilo/oetm';
import schema from '@ovarilo/oetm/schemas/0.1/tariff-plan.schema.json' with { type: 'json' };
const plan = JSON.parse(readFileSync('plan.json', 'utf8'));
const result = validatePivotDocument('tariff-plan', plan);
if (SPEC_VERSION !== '0.1' || !result.ok) throw new Error(JSON.stringify(result));
if (!schema.$id.startsWith('https://ovarilo.github.io/open-energy-tariff-model/')) throw new Error(schema.$id);
console.log('consumer import ok');
`,
);
process.stdout.write(run('node', ['consumer.mjs'], consumer));

writeFileSync(
  join(consumer, 'consumer.ts'),
  `import { validatePivotDocument, type TariffPlan } from '@ovarilo/oetm';
const result = validatePivotDocument('tariff-plan', {});
const plan: TariffPlan | undefined = result.ok ? result.value : undefined;
export { plan };
`,
);
writeFileSync(
  join(consumer, 'tsconfig.json'),
  JSON.stringify({
    compilerOptions: {
      target: 'ES2023',
      lib: ['ES2024', 'ESNext.Temporal'],
      module: 'NodeNext',
      strict: true,
      noEmit: true,
      types: ['node'],
    },
    files: ['consumer.ts'],
  }),
);
run(join(root, 'node_modules', '.bin', 'tsc'), ['-p', 'tsconfig.json'], consumer);
console.log('consumer type check ok');
