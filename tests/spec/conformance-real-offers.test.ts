// The matrix of real offers (docs/compatibility/real-offers.md): its areas and
// what a cell says. The drift test of the generated files is in
// conformance-matrix.test.ts.
import { describe, expect, test } from 'vite-plus/test';
import type {
  Mechanism,
  OfferFamily,
  Qualification,
} from '../../scripts/conformance/qualifications.ts';
import {
  areaProblems,
  type CapabilityArea,
  renderRealOffers,
} from '../../scripts/conformance/real-offers.ts';

const mechanism = (
  id: string,
  outcome: Mechanism['outcome'],
  issues: readonly number[] = [],
  material = true,
): Mechanism => ({
  id,
  description: id,
  material,
  evidence: [],
  evidenceGaps: [],
  mapping: id,
  outcome,
  limitations: [
    { layer: 'EXPORTER', detail: 'Not exported.', issues: [99] },
    ...(outcome === 'LOSSLESS'
      ? []
      : [{ layer: 'SPECIFICATION' as const, detail: `No ${id}.`, issues }]),
  ],
  cases: [],
});

const family = (id: string, mechanisms: Mechanism[]): OfferFamily => ({
  id,
  title: `Family ${id}`,
  suppliers: ['Example Energy'],
  mechanisms,
  importCases: [],
  decision: 'NO_GO',
  rationale: 'Example.',
});

const record = (...families: OfferFamily[]) =>
  ({ id: 'example', title: 'Example', families }) as unknown as Qualification;

const areas: CapabilityArea[] = [
  { id: 'prices', title: 'Prices', mechanisms: ['price', 'tier'] },
  { id: 'taxes', title: 'Taxes', mechanisms: ['tax'] },
];

const rowsOf = (page: string, start: string) =>
  page.split('\n').filter((line) => line.startsWith(`| ${start}`));

describe('areaProblems', () => {
  const records = [record(family('a', [mechanism('price', 'LOSSLESS')]))];

  test('accepts areas that hold each mechanism once', () => {
    expect(
      areaProblems([{ id: 'prices', title: 'Prices', mechanisms: ['price'] }], records),
    ).toEqual([]);
  });

  test('refuses a mechanism without an area, twice placed or in no record', () => {
    expect(areaProblems([], records)).toEqual(['capability areas: mechanism price has no area']);
    expect(
      areaProblems([{ id: 'x', title: 'X', mechanisms: ['price', 'price', 'gone'] }], records),
    ).toEqual([
      'capability areas: mechanism gone is in no record',
      'capability areas: mechanism price appears twice',
    ]);
  });
});

describe('renderRealOffers', () => {
  const page = renderRealOffers(areas, [
    record(
      family('a', [
        mechanism('price', 'LOSSLESS'),
        mechanism('tier', 'UNSUPPORTED', [9, 7]),
        mechanism('tax', 'UNSUPPORTED', [8], false),
      ]),
      { ...family('b', [mechanism('price', 'LOSSLESS')]), decision: 'GO' },
      family('c', [mechanism('price', 'PARTIAL', [7]), mechanism('tax', 'LOSSLESS')]),
    ),
  ]);

  test('gives the worst answer of an area with its issues, and brackets what changes no price', () => {
    expect(rowsOf(page, 'Example')).toEqual([
      '| Example | Family a | NO_GO | no | no [#7], [#9] | (no [#8]) |',
      '| Example | Family b | GO | yes | yes |  |',
      '| Example | Family c | NO_GO | partly | partly [#7] | yes |',
    ]);
  });

  test('counts the families whose price the capability changes', () => {
    expect(rowsOf(page, 'Prices')).toEqual(['| Prices | 1 | 1 | 1 | [#7], [#9] |']);
    expect(rowsOf(page, 'Taxes')).toEqual(['| Taxes | 1 | 0 | 0 | [#8] |']);
  });

  test('counts what the model carries apart from what a catalogue can take', () => {
    expect(rowsOf(page, 'Does the model')).toEqual([
      '| Does the model carry the whole offer? | 1 yes, 1 partly, 1 no |',
    ]);
    expect(rowsOf(page, 'Can it be')).toEqual([
      '| Can it be proposed to a catalogue? | 1 GO, 2 NO_GO |',
    ]);
  });

  test('lists each limit under its issue, without those of an exporter', () => {
    expect(rowsOf(page, '[#')).toEqual([
      '| [#7] | No tier. No price. | Example (2) |  |',
      '| [#8] | No tax. |  | Example (1) |',
      '| [#9] | No tier. | Example (1) |  |',
    ]);
    expect(page).toContain('[#7]: https://github.com/ovarilo/open-energy-tariff-model/issues/7\n');
    expect(page).not.toContain('#99');
  });
});
