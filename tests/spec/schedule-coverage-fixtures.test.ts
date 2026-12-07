// Every resolved schedule the repository holds as a fixture covers its period
// (ETP-SEM-025): worked examples, schema-valid cases, resolution expectations
// and the OCPI export and round-trip schedules. Only the semantic cases that
// expect a finding are left out; their manifest judges them.
import { describe, expect, test } from 'vite-plus/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { validatePivotSemantics } from '../../src/index.ts';
import { conformanceDir, readJson, repositoryRoot } from '../support/fixtures.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

/** JSON files below a directory, at any depth, sorted by path. */
const jsonFilesBelow = (directory: string): string[] =>
  readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.json'))
    .map((name) => join(directory, name))
    .sort();

/**
 * Whether a file holds a resolved schedule. Source fixtures that are not JSON
 * on purpose (a byte order mark, a syntax error) hold none.
 */
const isSchedule = (path: string) => {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return false;
  }
  return (
    typeof json === 'object' &&
    json !== null &&
    ['period', 'intervals', 'gaps'].every((key) => key in json)
  );
};

const manifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly {
    readonly kind: string;
    readonly documents?: Readonly<Record<string, string>>;
    readonly expect: { readonly codes?: readonly string[] };
  }[];
};

/** Semantic cases that expect a finding: their documents are defective on purpose. */
const defective = new Set(
  manifest.cases
    .filter((c) => c.kind === 'semantic' && (c.expect.codes ?? []).length > 0)
    .flatMap((c) => Object.values(c.documents ?? {}))
    .map((document) => join(conformanceDir, document)),
);

const schedules = ['spec', 'conformance', 'fixtures']
  .flatMap((directory) => jsonFilesBelow(join(repositoryRoot, directory)))
  .filter((path) => !path.includes(`${sep}schema${sep}invalid${sep}`) && !defective.has(path))
  .filter(isSchedule)
  .map((path) => relative(repositoryRoot, path));

describe('resolved schedule fixtures', () => {
  test('are found in every place that holds them', () => {
    for (const place of [
      'spec/examples/0.1/',
      'spec/conformance/0.1/schema/valid/',
      'spec/conformance/0.1/resolution/',
      'spec/conformance/0.1/semantic/',
      'conformance/sources/ocpi-2.2.1/export/schedules/',
      'conformance/sources/ocpi-2.2.1/export/round-trip/schedules/',
    ])
      expect(
        schedules.some((path) => path.split(sep).join('/').startsWith(place)),
        place,
      ).toBe(true);
  });

  test.each(schedules)('%s covers its period', (path) => {
    const schedule = schemaValid('resolved-schedule', readJson(join(repositoryRoot, path)));
    expect(
      validatePivotSemantics({ schedule }, consumer).filter(({ code }) => code === 'ETP-SEM-025'),
    ).toEqual([]);
  });
});
