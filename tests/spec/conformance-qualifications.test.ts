// Source qualification records (conformance/qualifications/): their schema,
// the checks that tie an outcome to cases that pass, the go/no-go gate and the
// generated report.
import { describe, expect, test } from 'vite-plus/test';
import { basename, dirname, join } from 'node:path';
import { qualificationPaths } from '../../scripts/conformance/discovery.ts';
import {
  familyBlockers,
  familyOutcome,
  type Mechanism,
  type OfferFamily,
  type Qualification,
  type QualificationContext,
  qualificationProblems,
  renderQualifications,
} from '../../scripts/conformance/qualifications.ts';
import { compileSchema } from '../support/conformance.ts';
import { readJson, repositoryRoot } from '../support/fixtures.ts';

const validate = compileSchema(
  readJson(join(repositoryRoot, 'spec/conformance/qualification.schema.json')) as object,
);

const cites = (id: string) => [{ manifest: 'm.json', case: id }];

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
  importCases: cites('imported'),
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
const context: QualificationContext = {
  specVersion: '0.1',
  catalog: [
    { ...feature, id: 'known', specStatus: 'SPECIFIED' },
    { ...feature, id: 'future', specStatus: 'NOT_SPECIFIED', issues: [9] },
  ],
  runs: [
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
          {
            id: 'imported',
            kind: 'conversion',
            features: ['known'],
            expect: { status: 'LOSSLESS' },
          },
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
  ])('refuses %s', (_name, change, problem) => {
    const refused = record([family([mechanism(change)], { decision: 'NO_GO' })]);
    expect(qualificationProblems(refused, context)).toEqual([
      `qualification example: flat/flat-price: ${problem}`,
    ]);
  });

  test('discloses importer and exporter limitations without lowering the outcome', () => {
    const limitations = [limitation('IMPORTER'), limitation('EXPORTER')];
    expect(qualificationProblems(record([family([mechanism({ limitations })])]), context)).toEqual(
      [],
    );
  });

  test.each([
    ['x', 'was not run'],
    ['fails', 'did not pass'],
    ['passes', 'is not a lossless conversion'],
    ['partial', 'is not a lossless conversion'],
  ])('refuses %s as an import case', (id, problem) => {
    const refused = record([family([mechanism()], { importCases: cites(id) })]);
    expect(qualificationProblems(refused, context)).toEqual([
      `qualification example: flat: import case m.json#${id} ${problem}`,
    ]);
  });

  test('refuses duplicate ids, another specification version and an immaterial family', () => {
    const m = mechanism({ material: false });
    const base = record([family([m, m]), family([mechanism()])], { specVersion: '0.2' });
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
  const unsupported = mechanism({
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
      record([family([mechanism({ evidence: [] })])]),
      'evidence: flat-price: no document cited',
    ],
    [
      'only a secondary document was read',
      record([family([mechanism({ evidence: ['comparator'] })])]),
      'evidence: flat-price: relies on secondary comparator',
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
