// Source qualification records (conformance/qualifications/): their schema,
// the checks that tie an outcome to cases that pass, the go/no-go gate and the
// generated report.
import { describe, expect, test } from 'vite-plus/test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { qualificationPaths } from '../../scripts/conformance/discovery.ts';
import {
  familyBlockers,
  familyOutcome,
  type ImportCase,
  type Mechanism,
  type OfferFamily,
  type Qualification,
  type QualificationContext,
  qualificationProblems,
  renderQualifications,
} from '../../scripts/conformance/qualifications.ts';
import { inputSha256 } from '../../scripts/conformance/matrix-files.ts';
import type { ConformanceManifest, ManifestCase } from '../../scripts/conformance/runner.ts';
import { compileSchema } from '../support/conformance.ts';
import { readJson, repositoryRoot } from '../support/fixtures.ts';

const validate = compileSchema(
  readJson(join(repositoryRoot, 'spec/conformance/qualification.schema.json')) as object,
);

const cites = (id: string) => [{ manifest: 'm.json', case: id }];

const imports = (change: Partial<ImportCase> = {}): ImportCase => ({
  manifest: 'i.json',
  case: 'imported',
  document: 'price-sheet',
  covers: [{ mechanism: 'flat-price', feature: 'known' }],
  ...change,
});

const mechanism = (change: Partial<Mechanism> = {}): Mechanism => ({
  id: 'flat-price',
  description: 'One price',
  material: true,
  evidence: ['price-sheet'],
  evidenceGaps: [],
  feature: 'known',
  mapping: 'ENERGY component',
  outcome: 'LOSSLESS',
  limitations: [],
  cases: [{ manifest: 'm.json', case: 'passes' }],
  ...change,
});

const family = (mechanisms: Mechanism[], change: Partial<OfferFamily> = {}): OfferFamily => ({
  id: 'flat',
  title: 'Flat offers',
  suppliers: ['Example Energy'],
  mechanisms,
  importCases: [imports()],
  decision: 'GO',
  rationale: 'All of it is carried.',
  ...change,
});

const record = (
  families: OfferFamily[] = [family([mechanism()])],
  change: Partial<Qualification> = {},
): Qualification => ({
  qualificationVersion: '1.0.0',
  id: 'example',
  title: 'Example source',
  specVersion: '0.1',
  assessedOn: '2026-01-01',
  issues: [1],
  source: {
    kind: 'PRIMARY',
    publisher: 'Example Energy',
    uri: 'https://example.org/prices',
    revision: '1',
    retrievedOn: '2026-01-01',
    format: 'CSV',
    access: 'public',
    provenance: 'the supplier',
  },
  rights: {
    dataLicence: 'CC0-1.0',
    redistribution: { unmodified: 'GRANTED', adapted: 'GRANTED' },
    detail: 'Public domain.',
  },
  evidence: [
    {
      id: 'price-sheet',
      kind: 'PRIMARY',
      title: 'Price sheet',
      uri: 'https://example.org/sheet',
      revision: '1',
      sha256: 'a'.repeat(64),
      retrievedOn: '2026-01-01',
    },
    {
      id: 'comparator',
      kind: 'SECONDARY',
      title: 'Comparator',
      uri: 'https://example.org/comparator',
      revision: '1',
      sha256: 'b'.repeat(64),
      retrievedOn: '2026-01-01',
    },
    {
      id: 'other-sheet',
      kind: 'PRIMARY',
      title: 'Price sheet of another family',
      uri: 'https://example.org/other',
      revision: '1',
      sha256: 'c'.repeat(64),
      retrievedOn: '2026-01-01',
    },
    {
      id: 'web-page',
      kind: 'PRIMARY',
      title: 'Web page',
      uri: 'https://example.org/page',
      revision: 'as read on 2026-01-01',
      retrievedOn: '2026-01-01',
    },
  ],
  families,
  ...change,
});

const feature = { title: 'x', category: 'temporal-resolution', specSections: ['7'], issues: [] };
const converts = (id: string, status = 'LOSSLESS'): ManifestCase => ({
  id,
  kind: 'conversion',
  features: ['known'],
  expect: { status },
});
const passes = (caseId: string) => ({ caseId, kind: 'conversion', passed: true, reason: '' });
/** A manifest of one source whose cases read `price-sheet`, unless their id says otherwise. */
const sourceRun = (manifestPath: string, source: string, direction: 'import' | 'export') => ({
  manifestPath,
  manifest: {
    manifestVersion: '1.0.0',
    specVersion: '0.1',
    scope: { kind: 'source' as const, source, direction },
    cases: [
      converts('imported'),
      converts('partial', 'PARTIAL'),
      converts('fails'),
      converts('other-revision'),
      converts('other-sheet'),
      { id: 'resolves', kind: 'resolution', features: ['known'] },
    ],
  },
  results: [
    ...['imported', 'partial', 'other-revision', 'other-sheet', 'resolves'].map(passes),
    { caseId: 'fails', kind: 'conversion', passed: false, reason: 'no' },
  ],
});
const INPUTS: Readonly<Record<string, string>> = {
  'other-revision': 'd'.repeat(64),
  'other-sheet': 'c'.repeat(64),
};

const context: QualificationContext = {
  inputSha256: ({ case: id }) => INPUTS[id] ?? 'a'.repeat(64),
  specVersion: '0.1',
  catalog: [
    { ...feature, id: 'known', specStatus: 'SPECIFIED' },
    { ...feature, id: 'future', specStatus: 'NOT_SPECIFIED', issues: [9] },
  ],
  runs: [
    sourceRun('i.json', 'example', 'import'),
    sourceRun('other-source.json', 'another', 'import'),
    sourceRun('export.json', 'example', 'export'),
    {
      manifestPath: 'm.json',
      manifest: {
        manifestVersion: '1.0.0',
        specVersion: '0.1',
        scope: { kind: 'pivot' },
        cases: [
          { id: 'passes', kind: 'resolution', features: ['known'] },
          { id: 'fails', kind: 'resolution', features: ['known'] },
          { id: 'other', kind: 'resolution', features: ['future'] },
          {
            id: 'partial',
            kind: 'conversion',
            features: ['known'],
            expect: { status: 'PARTIAL' },
          },
          converts('imported'),
        ],
      },
      results: [
        { caseId: 'passes', kind: 'resolution', passed: true, reason: '' },
        { caseId: 'fails', kind: 'resolution', passed: false, reason: 'no' },
        { caseId: 'other', kind: 'resolution', passed: true, reason: '' },
        { caseId: 'partial', kind: 'conversion', passed: true, reason: '' },
        { caseId: 'imported', kind: 'conversion', passed: true, reason: '' },
      ],
    },
  ],
};

const limitation = (layer: 'SPECIFICATION' | 'RESOLVER' | 'IMPORTER' | 'EXPORTER') => ({
  layer,
  detail: 'Not carried.',
  issues: [9],
});

describe('committed records', () => {
  const paths = qualificationPaths(repositoryRoot);

  test('exist', () => expect(paths).not.toEqual([]));

  test.each(paths)('%s follows the schema and is stored under its id', (path) => {
    const committed = readJson(join(repositoryRoot, path)) as Qualification;
    expect(validate(committed), JSON.stringify(validate.errors)).toBe(true);
    expect(basename(dirname(path))).toBe(committed.id);
  });
});

describe('qualificationProblems', () => {
  test('accepts a record whose claims hold, which also follows the schema', () => {
    expect(qualificationProblems(record(), context)).toEqual([]);
    expect(validate(record()), JSON.stringify(validate.errors)).toBe(true);
  });

  test.each<[string, Partial<Mechanism>, string]>([
    ['an unknown evidence', { evidence: ['price-sheet', 'x'] }, 'evidence x is not in the record'],
    ['an unknown feature', { feature: 'x' }, 'feature x is not in the feature catalog'],
    ['a case that was not run', { cases: cites('x') }, 'case m.json#x was not run'],
    ['a case that failed', { cases: cites('fails') }, 'case m.json#fails did not pass'],
    [
      'a case about another feature',
      { cases: cites('other') },
      'case m.json#other does not cite known',
    ],
    ['a positive outcome without a case', { cases: [] }, 'LOSSLESS without a conformance case'],
    [
      'a lossless outcome proven by a lossy conversion',
      { cases: cites('partial') },
      'no case demonstrates LOSSLESS',
    ],
    [
      'a lossless outcome the resolver does not apply',
      { limitations: [limitation('RESOLVER')] },
      'LOSSLESS with a RESOLVER limitation',
    ],
    [
      'a loss without its cause',
      { outcome: 'PARTIAL', limitations: [limitation('IMPORTER')] },
      'PARTIAL without a SPECIFICATION or RESOLVER limitation',
    ],
    [
      'a lossless outcome for an undefined feature',
      { feature: 'future', cases: cites('other') },
      'LOSSLESS for future, which the specification does not define',
    ],
    [
      'a material limitation that no issue tracks',
      {
        outcome: 'UNSUPPORTED',
        feature: 'future',
        featureStatus: 'NOT_SPECIFIED',
        cases: [],
        limitations: [{ ...limitation('SPECIFICATION'), issues: [] }],
      },
      'a limitation of a material mechanism names no issue',
    ],
    [
      'a missing feature that the specification now defines',
      {
        outcome: 'UNSUPPORTED',
        featureStatus: 'NOT_SPECIFIED',
        cases: [],
        limitations: [limitation('SPECIFICATION')],
      },
      'assessed while known was NOT_SPECIFIED, now SPECIFIED: assess it again',
    ],
    [
      'a missing feature without the status it was assessed with',
      { outcome: 'UNSUPPORTED', cases: [], limitations: [limitation('SPECIFICATION')] },
      'no featureStatus: state whether known was specified when it was assessed',
    ],
  ])('refuses %s', (_name, change, problem) => {
    const refused = record([family([mechanism(change)], { decision: 'NO_GO' })]);
    expect(qualificationProblems(refused, context)).toEqual([
      `qualification example: flat/flat-price: ${problem}`,
    ]);
  });

  describe('a mechanism that a specified feature leaves out', () => {
    const residual = (issues: number[]) =>
      mechanism({
        id: 'subtype',
        outcome: 'UNSUPPORTED',
        featureStatus: 'SPECIFIED',
        cases: [],
        limitations: [{ ...limitation('SPECIFICATION'), issues }],
      });

    test('stays unsupported when it was assessed against that feature', () => {
      const assessed = record([family([residual([1])], { decision: 'NO_GO', importCases: [] })]);
      expect(validate(assessed)).toBe(true);
      expect(qualificationProblems(assessed, context)).toEqual([]);
    });

    test('needs an issue, even when it changes no price', () => {
      const untracked = record([family([mechanism(), { ...residual([]), material: false }])]);
      expect(qualificationProblems(untracked, context)).toEqual([
        'qualification example: flat/subtype: no issue tracks what the specified known leaves out',
      ]);
    });
  });

  test('discloses importer and exporter limitations without lowering the outcome', () => {
    const limitations = [limitation('IMPORTER'), limitation('EXPORTER')];
    expect(qualificationProblems(record([family([mechanism({ limitations })])]), context)).toEqual(
      [],
    );
  });

  test('refuses an import case that was not run', () => {
    const refused = record([family([mechanism()], { importCases: [imports({ case: 'x' })] })]);
    expect(qualificationProblems(refused, context)).toEqual([
      'qualification example: flat: import case i.json#x was not run',
    ]);
  });

  // Each of these conversions is real and most of them pass; none imports the
  // qualified source, so none may unlock GO.
  test.each<[string, Partial<ImportCase>, string]>([
    [
      'of another source',
      { manifest: 'other-source.json' },
      'is not in an import manifest of example',
    ],
    ['that exports', { manifest: 'export.json' }, 'is not in an import manifest of example'],
    ['of the pivot', { manifest: 'm.json' }, 'is not in an import manifest of example'],
    ['that failed', { case: 'fails' }, 'did not pass'],
    ['with a loss', { case: 'partial' }, 'is not a lossless conversion'],
    ['that is not a conversion', { case: 'resolves' }, 'is not a lossless conversion'],
    [
      'of another revision',
      { case: 'other-revision' },
      'does not read the pinned content of price-sheet',
    ],
    [
      'of a document of another family',
      { document: 'other-sheet', case: 'other-sheet' },
      'reads other-sheet, which no material mechanism relies on',
    ],
    [
      'for an unknown mechanism',
      {
        covers: [
          { mechanism: 'flat-price', feature: 'known' },
          { mechanism: 'x', feature: 'known' },
        ],
      },
      'covers x, which is not in the family',
    ],
    [
      'that does not cite the feature',
      { covers: [{ mechanism: 'flat-price', feature: 'future' }] },
      'does not cite future for flat-price',
    ],
  ])('refuses an import case %s', (_name, change, problem) => {
    const reference = imports(change);
    const refused = record([family([mechanism()], { importCases: [reference] })]);
    expect(qualificationProblems(refused, context)).toEqual([
      `qualification example: flat: import case ${reference.manifest}#${reference.case} ${problem}`,
    ]);
  });

  test('refuses duplicate ids, another specification version and an immaterial family', () => {
    const m = mechanism({ material: false });
    const base = record(
      [family([m, m], { importCases: [], decision: 'NO_GO' }), family([mechanism()])],
      { specVersion: '0.2' },
    );
    const problems = qualificationProblems(
      { ...base, evidence: [...base.evidence, base.evidence[0]!] },
      context,
    );
    expect(problems).toEqual([
      'qualification example: specification version 0.2 instead of 0.1',
      'qualification example: evidence price-sheet appears twice',
      'qualification example: family flat appears twice',
      'qualification example: flat: mechanism flat-price appears twice',
      'qualification example: flat: no material mechanism',
    ]);
  });
});

describe('go/no-go gate', () => {
  /** A family with a second mechanism, imported too. */
  const withHours = (change: Partial<Mechanism>) =>
    family([mechanism(), mechanism({ id: 'hours', ...change })], {
      importCases: [
        imports({
          covers: [
            { mechanism: 'flat-price', feature: 'known' },
            { mechanism: 'hours', feature: 'known' },
          ],
        }),
      ],
    });
  const unsupported = mechanism({
    feature: 'future',
    featureStatus: 'NOT_SPECIFIED',
    outcome: 'UNSUPPORTED',
    limitations: [limitation('SPECIFICATION')],
    cases: [],
  });

  test.each<[string, Qualification, string]>([
    [
      'a material mechanism is lost',
      record([family([unsupported])]),
      'semantics: flat-price is UNSUPPORTED',
    ],
    [
      'a part of the rule is not documented',
      record([family([mechanism({ evidenceGaps: ['the hours are not stated'] })])]),
      'evidence: flat-price: the hours are not stated',
    ],
    [
      'no document is cited',
      record([withHours({ evidence: [] })]),
      'evidence: hours: no document cited',
    ],
    [
      'only a secondary document was read',
      record([withHours({ evidence: ['comparator'] })]),
      'evidence: hours: relies on secondary comparator',
    ],
    [
      'a primary document comes with a secondary one',
      record([family([mechanism({ evidence: ['price-sheet', 'comparator'] })])]),
      'evidence: flat-price: relies on secondary comparator',
    ],
    [
      'a document has no hash',
      record([family([mechanism({ evidence: ['price-sheet', 'web-page'] })])]),
      'evidence: no file hash for web-page',
    ],
    [
      'no import is tested',
      record([family([mechanism()], { importCases: [] })]),
      'import: no tested import of this source',
    ],
    [
      'an import case leaves a mechanism out',
      record([family([mechanism(), mechanism({ id: 'subscription' })])]),
      'import: subscription is in no import case',
    ],
    [
      'only the unmodified data may be republished',
      record(undefined, {
        rights: {
          dataLicence: 'NONE',
          redistribution: { unmodified: 'GRANTED', adapted: 'UNVERIFIED' },
          detail: 'Reproduction without alteration.',
        },
      }),
      'rights: redistribution of adapted data is unverified',
    ],
  ])('refuses GO when %s, and allows NO_GO', (_name, refused, blocker) => {
    const [f] = refused.families;
    expect(familyBlockers(refused, f!)).toEqual([blocker]);
    expect(qualificationProblems(refused, context)).toEqual([
      `qualification example: flat: GO refused, ${blocker}`,
    ]);
    const noGo = { ...refused, families: [{ ...f!, decision: 'NO_GO' as const }] };
    expect(qualificationProblems(noGo, context)).toEqual([]);
  });

  test('ignores a loss that is not material', () => {
    const mixed = family([mechanism(), { ...unsupported, id: 'label', material: false }]);
    expect(familyOutcome(mixed)).toBe('LOSSLESS');
    expect(qualificationProblems(record([mixed]), context)).toEqual([]);
  });

  test('takes the worst material outcome', () => {
    const partial = mechanism({ outcome: 'PARTIAL', limitations: [limitation('RESOLVER')] });
    expect(familyOutcome(family([mechanism(), partial]))).toBe('PARTIAL');
    expect(familyOutcome(family([unsupported, partial]))).toBe('UNSUPPORTED');
  });
});

describe('renderQualifications', () => {
  test('sorts records, shows blockers and escapes table cells', () => {
    const lost = mechanism({
      description: 'a | b',
      outcome: 'PARTIAL',
      limitations: [limitation('RESOLVER')],
    });
    const markdown = renderQualifications([
      record([family([lost], { decision: 'NO_GO' })], { id: 'z', title: 'Z source' }),
      record(undefined, { id: 'a', title: 'A source' }),
    ]);
    const lines = markdown.split('\n');
    const first = lines.indexOf(
      '| A source | Flat offers | LOSSLESS | 1 of 1 | `imported` | GRANTED | GO |',
    );
    expect(first).toBeGreaterThan(0);
    expect(lines[first + 1]).toBe(
      '| Z source | Flat offers | PARTIAL | 1 of 1 | `imported` | GRANTED | NO_GO |',
    );
    expect(markdown).toContain('- semantics: flat-price is PARTIAL');
    expect(markdown).toContain('`flat-price`: a \\| b');
    expect(markdown).toContain('Not carried. (#9)');
  });
});

describe('inputSha256', () => {
  const manifestPath = 'conformance/sources/tariff-core/manifest.json';
  const manifest = readJson(join(repositoryRoot, manifestPath)) as ConformanceManifest;
  const runs = [{ manifestPath, manifest, results: [] }];
  const hash = (id: string) =>
    inputSha256(repositoryRoot, runs, { manifest: manifestPath, case: id });

  test('hashes the stored file that a case reads', () => {
    const stored = readFileSync(
      join(repositoryRoot, 'conformance/sources/tariff-core/documents/weekday-peak.json'),
    );
    expect(hash('conversion/weekday-peak')).toBe(createHash('sha256').update(stored).digest('hex'));
  });

  test('gives nothing for an unknown case', () => expect(hash('x')).toBeUndefined());
});
