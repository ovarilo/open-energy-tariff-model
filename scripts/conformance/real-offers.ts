// The matrix of real offers against the capabilities of OETM
// (docs/compatibility/real-offers.md): what each qualified offer family needs,
// whether OETM carries it, and the issue behind each limit. It is derived from
// the qualification records, grouped by the areas of
// conformance/qualifications/capability-areas.json.
import {
  BLOCKING_LAYERS,
  duplicates,
  familyOutcome,
  type Mechanism,
  type OfferFamily,
  type Qualification,
  type QualificationOutcome,
  RANK,
  row,
} from './qualifications.ts';

/** One column of the matrix: the mechanisms, by id, that belong together. */
export interface CapabilityArea {
  readonly id: string;
  readonly title: string;
  readonly mechanisms: readonly string[];
}

const ISSUES = 'https://github.com/ovarilo/open-energy-tariff-model/issues';
const LABEL: Readonly<Record<QualificationOutcome, string>> = {
  LOSSLESS: 'yes',
  PARTIAL: 'partly',
  UNSUPPORTED: 'no',
};

const byId = (a: { readonly id: string }, b: { readonly id: string }) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
/** A shortcut link; its address is at the end of the page. */
const link = (issue: number) => `[#${issue}]`;
const links = (issues: Iterable<number>) =>
  [...new Set(issues)]
    .sort((a, b) => a - b)
    .map(link)
    .join(', ');
const separator = (columns: number) => row(Array.from({ length: columns }, () => '---'));

/** The limitations that keep a mechanism from being carried. */
const limitsOf = (m: Mechanism) => m.limitations.filter((l) => BLOCKING_LAYERS.has(l.layer));

/** Every mechanism belongs to one area, and every id of an area is in use. */
export function areaProblems(
  areas: readonly CapabilityArea[],
  records: readonly Qualification[],
): string[] {
  const placed = areas.flatMap((a) => a.mechanisms);
  const used = new Set(
    records.flatMap((r) => r.families.flatMap((f) => f.mechanisms.map((m) => m.id))),
  );
  return [
    ...[...used].filter((id) => !placed.includes(id)).map((id) => `mechanism ${id} has no area`),
    ...placed.filter((id) => !used.has(id)).map((id) => `mechanism ${id} is in no record`),
    ...duplicates(placed).map((id) => `mechanism ${id} appears twice`),
  ].map((problem) => `capability areas: ${problem}`);
}

interface AreaResult {
  readonly outcome: QualificationOutcome;
  readonly material: boolean;
  readonly issues: readonly number[];
}

/**
 * What OETM carries of an area for one family: the worst outcome of the
 * material mechanisms, or of the others when none is material.
 */
function areaResult(area: CapabilityArea, family: OfferFamily): AreaResult | undefined {
  const all = family.mechanisms.filter((m) => area.mechanisms.includes(m.id));
  if (all.length === 0) return undefined;
  const material = all.filter((m) => m.material);
  const counted = material.length > 0 ? material : all;
  return {
    outcome: counted
      .map((m) => m.outcome)
      .reduce((worst, outcome) => (RANK[outcome] > RANK[worst] ? outcome : worst)),
    material: material.length > 0,
    issues: counted.flatMap((m) => limitsOf(m).flatMap((l) => l.issues)),
  };
}

function resultCell(result: AreaResult | undefined): string {
  if (result === undefined) return '';
  const text = [LABEL[result.outcome], links(result.issues)].filter((t) => t !== '').join(' ');
  return result.material ? text : `(${text})`;
}

interface Limit {
  readonly details: Set<string>;
  /** Per source, the families whose price it changes and those where it does not. */
  readonly sources: Map<string, { material: Set<string>; immaterial: Set<string> }>;
}

/** The limits by issue; those no issue tracks are under `undefined`. */
function limitsByIssue(records: readonly Qualification[]): Map<number | undefined, Limit> {
  const limits = new Map<number | undefined, Limit>();
  for (const record of records)
    for (const family of record.families)
      for (const m of family.mechanisms)
        for (const { issues, detail } of limitsOf(m))
          for (const issue of issues.length === 0 ? [undefined] : issues) {
            const limit = limits.get(issue) ?? { details: new Set(), sources: new Map() };
            limits.set(issue, limit);
            limit.details.add(detail);
            const families = limit.sources.get(record.title) ?? {
              material: new Set(),
              immaterial: new Set(),
            };
            limit.sources.set(record.title, families);
            families[m.material ? 'material' : 'immaterial'].add(family.id);
          }
  return limits;
}

/** "EDF offers (2)": the sources of a limit with their number of families. */
const sourceList = (limit: Limit, kind: 'material' | 'immaterial') =>
  [...limit.sources]
    .flatMap(([title, families]) => {
      const counted = [...families[kind]].filter(
        (id) => kind === 'material' || !families.material.has(id),
      );
      return counted.length === 0 ? [] : [`${title} (${counted.length})`];
    })
    .join('<br>');

/** The matrix for humans: a summary by capability, every offer family, then the limits by issue. */
export function renderRealOffers(
  areas: readonly CapabilityArea[],
  records: readonly Qualification[],
): string {
  const sorted = [...records].sort(byId);
  const families = sorted.flatMap((record) =>
    record.families.map((family) => ({ record, family })),
  );
  const count = (area: CapabilityArea, outcome: QualificationOutcome) =>
    families.filter(({ family }) => {
      const result = areaResult(area, family);
      return result?.material === true && result.outcome === outcome;
    }).length;
  const whole = (outcome: QualificationOutcome) =>
    families.filter(({ family }) => familyOutcome(family) === outcome).length;
  const decided = (decision: OfferFamily['decision']) =>
    families.filter(({ family }) => family.decision === decision).length;
  const limits = [...limitsByIssue(sorted)].sort(
    ([a = Number.MAX_SAFE_INTEGER], [b = Number.MAX_SAFE_INTEGER]) => a - b,
  );
  return `${[
    '# Real offers against OETM',
    '',
    '<!-- Generated by `bun run conformance:matrix`; do not edit by hand. -->',
    '',
    `What ${families.length} families of real offers, from ${sorted.length} sources, need from a tariff model, and`,
    'whether an OETM document and its resolution carry it today. Each limit links to the issue',
    'that tracks it. [Source qualifications](qualifications.md) has the documents and the',
    'conformance cases behind every answer.',
    '',
    '- **yes**: a plan represents it and the resolver handles it as the specification says, shown',
    '  by a synthetic case. Some information is only reported, not evaluated.',
    '- **partly**: a part is lost, and the loss is known.',
    '- **no**: OETM cannot carry it.',
    '- An empty cell: the record of the offer has no such mechanism.',
    '- In brackets: it does not change the price a customer pays under this offer.',
    '',
    'The sources were chosen for their mechanisms: the counts below are not shares of a market.',
    '',
    '## Coverage is not qualification',
    '',
    '"Yes" is about the model. It does not say that the real offer was imported, nor that its',
    'prices were checked. The decision does: **GO** means that the family can be proposed to a',
    'catalogue, which also takes complete primary evidence, a tested import and the right to',
    'republish ([go or no-go](qualification.md#go-or-no-go)).',
    '',
    row(['Question', 'Answers, in offer families']),
    separator(2),
    row([
      'Does the model carry the whole offer?',
      `${whole('LOSSLESS')} yes, ${whole('PARTIAL')} partly, ${whole('UNSUPPORTED')} no`,
    ]),
    row(['Can it be proposed to a catalogue?', `${decided('GO')} GO, ${decided('NO_GO')} NO_GO`]),
    '',
    '## By capability',
    '',
    'The number of offer families where it changes the price, by answer.',
    '',
    row(['Capability', 'Yes', 'Partly', 'No', 'Issues']),
    separator(5),
    ...areas.map((area) =>
      row([
        area.title,
        ...(['LOSSLESS', 'PARTIAL', 'UNSUPPORTED'] as const).map((o) => String(count(area, o))),
        links(families.flatMap(({ family }) => areaResult(area, family)?.issues ?? [])),
      ]),
    ),
    '',
    '## By offer',
    '',
    'The model column has the worst answer among the mechanisms that change the price. The',
    'decision is the one of the qualification record.',
    '',
    row(['Source', 'Offer family', 'Decision', 'Model, whole offer', ...areas.map((a) => a.title)]),
    separator(areas.length + 4),
    ...families.map(({ record, family }) =>
      row([
        record.title,
        family.title,
        family.decision,
        LABEL[familyOutcome(family)],
        ...areas.map((area) => resultCell(areaResult(area, family))),
      ]),
    ),
    '',
    '## Limits by issue',
    '',
    'With the number of offer families of each source.',
    '',
    row(['Issue', 'What is missing', 'Changes the price of', 'Present without changing the price']),
    separator(4),
    ...limits.map(([issue, limit]) =>
      row([
        issue === undefined ? 'none' : link(issue),
        [...limit.details].join(' '),
        sourceList(limit, 'material'),
        sourceList(limit, 'immaterial'),
      ]),
    ),
    '',
    ...limits.flatMap(([issue]) =>
      issue === undefined ? [] : [`[#${issue}]: ${ISSUES}/${issue}`],
    ),
  ].join('\n')}\n`;
}
