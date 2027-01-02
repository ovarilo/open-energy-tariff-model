// Module boundaries of src/, as decided in docs/adr/0002-internal-modules-and-dependency-rules.md.
// Every `import … from` / `export … from` specifier of src/**/*.ts is resolved to a module and
// checked against an explicit table of allowed edges. A new module or a new edge fails here
// until the table (and the ADR, when the rule itself changes) says it is allowed.
import { describe, expect, test } from 'vite-plus/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { repositoryRoot } from '../support/fixtures.ts';

interface ModuleRule {
  /** Other modules this module may import from; `*` allows every module. */
  readonly modules: readonly string[];
  /** Bare specifiers (packages, `node:*` built-ins) this module may import. */
  readonly packages: readonly string[];
  /** Specifiers allowed for one file only, keyed by its path relative to the repository. */
  readonly fileExceptions?: Readonly<Record<string, readonly string[]>>;
}

const CORE = ['domain', 'resolution', 'validation/pivot'] as const;

const RULES: Readonly<Record<string, ModuleRule>> = {
  // Core: domain, resolution and validation/pivot never reach a format, a composition layer
  // or the network.
  domain: {
    modules: [],
    packages: ['decimal.js'],
    // ADR-0002: hashing is pure computation; the only node:* import core may make.
    fileExceptions: { 'src/domain/identity.ts': ['node:crypto'] },
  },
  resolution: { modules: ['domain'], packages: ['decimal.js'] },
  'validation/pivot': {
    modules: ['domain', 'spec/schemas'],
    packages: ['ajv', 'ajv-formats'],
  },
  // Advice on a plan, outside the normative rules; no other module reads it.
  lint: { modules: ['domain'], packages: ['decimal.js'] },
  // Formats: core plus their own format, never another importer or exporter.
  'ocpi/v221': { modules: [], packages: [] },
  'validation/ocpi': {
    modules: ['ocpi/v221', 'schemas/ocpi'],
    packages: ['ajv', 'ajv-formats', 'decimal.js'],
  },
  'importers/bo4e': { modules: [...CORE], packages: ['decimal.js'] },
  'importers/boncourant': { modules: [...CORE], packages: [] },
  'importers/cre-trve': { modules: [...CORE], packages: [] },
  'importers/energieid': { modules: [...CORE], packages: ['decimal.js'] },
  'importers/gladys': { modules: [...CORE], packages: ['decimal.js'] },
  'importers/myelectricaldata': { modules: [...CORE], packages: ['decimal.js'] },
  'importers/ocpi': {
    modules: [...CORE, 'ocpi/v221', 'validation/ocpi'],
    packages: ['decimal.js'],
  },
  'importers/tariff-core': { modules: [...CORE], packages: ['decimal.js'] },
  'importers/open-energy-tariffs': { modules: [...CORE], packages: ['decimal.js'] },
  'exporters/ocpi': {
    modules: [...CORE, 'ocpi/v221', 'validation/ocpi'],
    packages: ['decimal.js'],
  },
  // Adapters and composition layers.
  'calendar-sync': { modules: ['domain'], packages: ['node:crypto', 'node:fs/promises'] },
  'price-sync': { modules: ['domain', 'validation/pivot'], packages: [] },
  pipeline: {
    modules: [...CORE, 'importers/gladys', 'exporters/ocpi', 'ocpi/v221', 'refresh'],
    packages: [],
  },
  // Never `pipeline`, an importer or an exporter: the caller says how to project (#70).
  refresh: {
    modules: [...CORE, 'calendar-sync', 'ocpi/v221'],
    packages: ['node:crypto', 'node:fs/promises', 'node:path'],
  },
  'integrations/etalab': { modules: ['domain'], packages: [] },
  'integrations/http': { modules: ['domain'], packages: [] },
  'integrations/jourtempo': { modules: ['domain', 'integrations/http'], packages: [] },
  'integrations/rte': {
    modules: ['domain', 'integrations/http', 'integrations/jourtempo'],
    packages: [],
  },
  'integrations/selectra': { modules: ['domain'], packages: [] },
  index: { modules: ['*'], packages: [] },
};

/** Modules split by their first folder below src/ (`importers/ocpi`), the others by the folder. */
const NESTED = new Set(['validation', 'importers', 'exporters', 'integrations', 'ocpi']);

/** Maps a repository-relative POSIX path to its module, or undefined when it has none. */
function moduleOf(path: string): string | undefined {
  const segments = path.split('/');
  if (segments[0] !== 'src') {
    // Data outside src/ (JSON Schemas): `schemas/ocpi`, `spec/schemas`.
    return segments.length > 2 ? segments.slice(0, 2).join('/') : undefined;
  }
  if (segments.length === 2) return segments[1] === 'index.ts' ? 'index' : undefined;
  if (NESTED.has(segments[1]!) && segments.length > 3) return `${segments[1]}/${segments[2]}`;
  return segments[1];
}

const SPECIFIER =
  /^\s*(?:import|export)\b[^'"]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm;

/** Specifiers of every static `import … from`, `export … from` and side-effect import. */
function specifiersOf(source: string): string[] {
  return [...source.matchAll(SPECIFIER)].map((match) => (match[1] ?? match[2])!);
}

function packageName(specifier: string): string {
  if (specifier.startsWith('node:')) return specifier;
  const segments = specifier.split('/');
  return specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0]!;
}

interface SourceFile {
  /** Repository-relative POSIX path, e.g. `src/domain/tariff.ts`. */
  readonly path: string;
  readonly source: string;
}

function checkBoundaries(
  files: readonly SourceFile[],
  rules: Readonly<Record<string, ModuleRule>> = RULES,
): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const from = moduleOf(file.path);
    const rule = from === undefined ? undefined : rules[from];
    if (from === undefined || rule === undefined) {
      violations.push(`${file.path}: module ${from ?? '(none)'} has no boundary rule`);
      continue;
    }
    for (const specifier of specifiersOf(file.source)) {
      if (specifier.startsWith('.')) {
        const target = posix.normalize(posix.join(posix.dirname(file.path), specifier));
        const to = moduleOf(target);
        if (to === from) continue;
        if (to !== undefined && (rule.modules.includes('*') || rule.modules.includes(to))) continue;
        violations.push(
          `${file.path}: import '${specifier}' reaches module ${to ?? target}, ` +
            `which ${from} may not import (allowed: ${rule.modules.join(', ') || 'none'})`,
        );
        continue;
      }
      const name = packageName(specifier);
      const fileAllowed = rule.fileExceptions?.[file.path] ?? [];
      if (rule.packages.includes(name) || fileAllowed.includes(name)) continue;
      violations.push(
        `${file.path}: import '${specifier}' is package ${name}, ` +
          `which ${from} may not import (allowed: ${rule.packages.join(', ') || 'none'})`,
      );
    }
  }
  return violations;
}

function sourceFiles(): SourceFile[] {
  const root = join(repositoryRoot, 'src');
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts'))
    .sort()
    .map((name) => {
      const absolute = join(root, name);
      return {
        path: relative(repositoryRoot, absolute).split(sep).join('/'),
        source: readFileSync(absolute, 'utf8'),
      };
    });
}

describe('module boundaries', () => {
  test('every src module imports only what its rule allows', () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(files.every((file) => file.path.startsWith('src/'))).toBe(true);
    expect(files.flatMap((file) => specifiersOf(file.source)).length).toBeGreaterThan(0);

    expect(checkBoundaries(files)).toEqual([]);
  });

  test('the scan sees nested modules and the entry point', () => {
    const paths = sourceFiles().map((file) => file.path);

    expect(paths).toContain('src/index.ts');
    expect(paths).toContain('src/importers/ocpi/import-native.ts');
  });
});

// ADR 0015: the example is a consumer. `src` cannot reach it, for its modules have no rule above.
describe('the consumption-cost example', () => {
  const folder = 'examples/consumption-cost';
  const files = readdirSync(join(repositoryRoot, folder)).filter((name) => name.endsWith('.ts'));

  test('imports the public API only', () => {
    const outside = files.flatMap((name) =>
      specifiersOf(readFileSync(join(repositoryRoot, folder, name), 'utf8')).filter((specifier) =>
        specifier.startsWith('../'),
      ),
    );

    expect(outside.length).toBeGreaterThan(0);
    expect(new Set(outside)).toEqual(new Set(['../../src/index.ts']));
  });

  test('is out of reach of src', () => {
    const source =
      "import { energyCost } from '../../examples/consumption-cost/consumption-cost.ts';";

    expect(checkBoundaries([{ path: 'src/resolution/x.ts', source }])).toHaveLength(1);
  });
});

describe('boundary checker', () => {
  test('reads import, export and side-effect specifiers, multi-line included', () => {
    const source = [
      "import { a } from './a.ts';",
      'import type {',
      '  B,',
      "} from '../b.ts';",
      "export * from './c.ts';",
      "export type { D } from 'pkg/sub';",
      "import 'side-effect';",
      "const text = 'not from here';",
    ].join('\n');

    expect(specifiersOf(source)).toEqual(['./a.ts', '../b.ts', './c.ts', 'pkg/sub', 'side-effect']);
  });

  test('maps paths to modules', () => {
    expect(moduleOf('src/domain/tariff.ts')).toBe('domain');
    expect(moduleOf('src/importers/ocpi/import-native.ts')).toBe('importers/ocpi');
    expect(moduleOf('src/ocpi/v221/types.ts')).toBe('ocpi/v221');
    expect(moduleOf('src/index.ts')).toBe('index');
    expect(moduleOf('schemas/ocpi/tariff-2.2.1.schema.json')).toBe('schemas/ocpi');
  });

  test('refuses an exporter importing an importer, naming file, import and rule', () => {
    const violations = checkBoundaries([
      {
        path: 'src/exporters/ocpi/export-native.ts',
        source: "import type { X } from '../../importers/ocpi/import-native.ts';",
      },
    ]);

    expect(violations).toEqual([
      "src/exporters/ocpi/export-native.ts: import '../../importers/ocpi/import-native.ts' " +
        'reaches module importers/ocpi, which exporters/ocpi may not import ' +
        '(allowed: domain, resolution, validation/pivot, ocpi/v221, validation/ocpi)',
    ]);
  });

  test('refuses core reaching a format, and an undeclared package', () => {
    const violations = checkBoundaries([
      { path: 'src/domain/tariff.ts', source: "import type { T } from '../ocpi/v221/types.ts';" },
      { path: 'src/resolution/x.ts', source: "import { readFile } from 'node:fs/promises';" },
    ]);

    expect(violations).toHaveLength(2);
    expect(violations[0]).toContain('reaches module ocpi/v221, which domain may not import');
    expect(violations[1]).toContain('is package node:fs/promises, which resolution may not import');
  });

  test('allows node:crypto in domain only from domain/identity.ts', () => {
    const source = "import { createHash } from 'node:crypto';";

    expect(checkBoundaries([{ path: 'src/domain/identity.ts', source }])).toEqual([]);
    expect(checkBoundaries([{ path: 'src/domain/tariff.ts', source }])).toHaveLength(1);
  });

  test('refuses refresh reaching a pipeline, an importer or an exporter', () => {
    const violations = checkBoundaries([
      {
        path: 'src/refresh/refresh.ts',
        source: [
          "import { p } from '../pipeline/gladys-to-ocpi.ts';",
          "import { i } from '../importers/gladys/index.ts';",
          "import { e } from '../exporters/ocpi/export-tariff.ts';",
        ].join('\n'),
      },
    ]);

    expect(violations).toHaveLength(3);
  });

  test('refuses a module without a rule', () => {
    expect(checkBoundaries([{ path: 'src/new-module/a.ts', source: '' }])).toEqual([
      'src/new-module/a.ts: module new-module has no boundary rule',
    ]);
  });

  test('allows imports inside a module and declared edges', () => {
    expect(
      checkBoundaries([
        { path: 'src/importers/ocpi/index.ts', source: "export * from './import-native.ts';" },
        {
          path: 'src/pipeline/refresh-gladys.ts',
          source: "import { r } from '../refresh/refresh.ts';",
        },
      ]),
    ).toEqual([]);
  });
});
