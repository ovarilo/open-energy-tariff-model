// Source qualification records (conformance/qualifications/<source>/qualification.json):
// the checks that tie a record to the feature catalog and to conformance
// cases that pass, the go/no-go gate per offer family, and the generated
// report (docs/compatibility/qualifications.md). A pure function of its
// inputs, like the matrix; `matrix-files.ts` reads and writes the files.
import { type CapabilityStatus, demonstrates, outcomesOf } from './capabilities.ts';
import type { CatalogEntry, ManifestRun } from './matrix.ts';

export type QualificationOutcome = 'LOSSLESS' | 'PARTIAL' | 'UNSUPPORTED';

export interface Limitation {
  readonly layer: 'SPECIFICATION' | 'RESOLVER' | 'IMPORTER' | 'EXPORTER';
  readonly detail: string;
  readonly issues: readonly number[];
}

export interface Mechanism {
  readonly id: string;
  readonly description: string;
  readonly material: boolean;
  readonly evidence: readonly string[];
  readonly evidenceStatus: 'COMPLETE' | 'INCOMPLETE';
  readonly feature?: string;
  readonly mapping: string;
  readonly outcome: QualificationOutcome;
  readonly limitations: readonly Limitation[];
  readonly cases: readonly { readonly manifest: string; readonly case: string }[];
}

export interface OfferFamily {
  readonly id: string;
  readonly title: string;
  readonly suppliers: readonly string[];
  readonly mechanisms: readonly Mechanism[];
  readonly decision: 'GO' | 'NO_GO';
  readonly rationale: string;
}

/** A record, as `spec/conformance/qualification.schema.json` describes it. */
export interface Qualification {
  readonly qualificationVersion: string;
  readonly id: string;
  readonly title: string;
  readonly specVersion: string;
  readonly assessedOn: string;
  readonly issues: readonly number[];
  readonly manifest?: string;
  readonly source: {
    readonly kind: 'PRIMARY' | 'DERIVED';
    readonly publisher: string;
    readonly uri: string;
    readonly revision: string;
    readonly retrievedOn: string;
    readonly format: string;
    readonly access: string;
    readonly provenance: string;
  };
  readonly rights: {
    readonly dataLicence: string;
    readonly codeLicence?: string;
    readonly redistribution: 'GRANTED' | 'REFUSED' | 'UNVERIFIED';
    readonly attribution?: string;
    readonly detail: string;
  };
  readonly evidence: readonly {
    readonly id: string;
    readonly kind: 'PRIMARY' | 'SECONDARY';
    readonly title: string;
    readonly uri: string;
    readonly revision: string;
    readonly retrievedOn: string;
  }[];
  readonly families: readonly OfferFamily[];
}

/** What a record is checked against: the inputs of the compatibility matrix. */
export interface QualificationContext {
  readonly specVersion: string;
  readonly catalog: readonly CatalogEntry[];
  readonly runs: readonly ManifestRun[];
}

const RANK: Readonly<Record<QualificationOutcome, number>> = {
  LOSSLESS: 0,
  PARTIAL: 1,
  UNSUPPORTED: 2,
};

/** The layers that decide what an OETM document and its resolution can carry. */
const BLOCKING_LAYERS: ReadonlySet<Limitation['layer']> = new Set(['SPECIFICATION', 'RESOLVER']);

/** The capability status whose evidence rule a positive outcome borrows. */
const CLAIM_OF: Readonly<Partial<Record<QualificationOutcome, CapabilityStatus>>> = {
  LOSSLESS: 'SUPPORTED',
  PARTIAL: 'SUPPORTED_WITH_LOSS',
};

/** The worst outcome of the family's material mechanisms. */
export function familyOutcome(family: OfferFamily): QualificationOutcome {
  return family.mechanisms
    .filter((m) => m.material)
    .reduce<QualificationOutcome>(
      (worst, m) => (RANK[m.outcome] > RANK[worst] ? m.outcome : worst),
      'LOSSLESS',
    );
}

/**
 * Why a family cannot be recommended to a catalogue: a material mechanism
 * that is not LOSSLESS, one whose evidence is incomplete or not primary, or
 * redistribution rights that are not established.
 */
export function familyBlockers(record: Qualification, family: OfferFamily): string[] {
  const primary = new Set(record.evidence.filter((e) => e.kind === 'PRIMARY').map((e) => e.id));
  const material = family.mechanisms.filter((m) => m.material);
  const { redistribution } = record.rights;
  return [
    ...material
      .filter((m) => m.outcome !== 'LOSSLESS')
      .map((m) => `semantics: ${m.id} is ${m.outcome}`),
    ...material.flatMap((m) => {
      if (m.evidenceStatus === 'INCOMPLETE') return [`evidence: ${m.id} is incomplete`];
      return m.evidence.some((id) => primary.has(id))
        ? []
        : [`evidence: ${m.id} has no primary document`];
    }),
    ...(redistribution === 'GRANTED'
      ? []
      : [`rights: redistribution is ${redistribution.toLowerCase()}`]),
  ];
}

const duplicates = (ids: readonly string[]) => [
  ...new Set(ids.filter((id, i) => ids.indexOf(id) !== i)),
];

function mechanismProblems(
  m: Mechanism,
  evidence: ReadonlySet<string>,
  context: QualificationContext,
): string[] {
  const problems = m.evidence
    .filter((id) => !evidence.has(id))
    .map((id) => `evidence ${id} is not in the record`);
  const blocking = m.limitations.filter((l) => BLOCKING_LAYERS.has(l.layer));
  if (m.outcome === 'LOSSLESS' && blocking.length > 0)
    problems.push(`LOSSLESS with a ${blocking[0]!.layer} limitation`);
  if (m.outcome !== 'LOSSLESS' && blocking.length === 0)
    problems.push(`${m.outcome} without a SPECIFICATION or RESOLVER limitation`);

  const entry = context.catalog.find((f) => f.id === m.feature);
  if (m.feature !== undefined && entry === undefined)
    problems.push(`feature ${m.feature} is not in the feature catalog`);
  if (entry?.specStatus === 'NOT_SPECIFIED' && m.outcome === 'LOSSLESS')
    problems.push(`LOSSLESS for ${entry.id}, which the specification does not define`);

  const claim = CLAIM_OF[m.outcome];
  if (claim !== undefined && m.cases.length === 0)
    problems.push(`${m.outcome} without a conformance case`);
  let demonstrated = false;
  for (const reference of m.cases) {
    const at = `case ${reference.manifest}#${reference.case}`;
    const run = context.runs.find((r) => r.manifestPath === reference.manifest);
    const c = run?.manifest.cases.find((x) => x.id === reference.case);
    if (run === undefined || c === undefined) problems.push(`${at} was not run`);
    else if (entry !== undefined && !(c.features ?? []).includes(entry.id))
      problems.push(`${at} does not cite ${entry.id}`);
    else if (run.results.find((r) => r.caseId === c.id)?.passed !== true)
      problems.push(`${at} did not pass`);
    else if (claim !== undefined)
      demonstrated ||= entry?.outcomeIndependent === true || demonstrates(c, outcomesOf(claim));
  }
  if (claim !== undefined && m.cases.length > 0 && problems.length === 0 && !demonstrated)
    problems.push(`no case demonstrates ${m.outcome}`);
  return problems;
}

/**
 * What is wrong with a record: an identifier used twice, a reference to an
 * unknown evidence, feature or case, a case that did not pass, an outcome its
 * limitations or cases contradict, or a GO the gate does not allow. NO_GO is
 * always allowed: the gate is necessary, not sufficient.
 */
export function qualificationProblems(
  record: Qualification,
  context: QualificationContext,
): string[] {
  const problems: string[] = [];
  if (record.specVersion !== context.specVersion)
    problems.push(`specification version ${record.specVersion} instead of ${context.specVersion}`);
  for (const id of duplicates(record.evidence.map((e) => e.id)))
    problems.push(`evidence ${id} appears twice`);
  for (const id of duplicates(record.families.map((f) => f.id)))
    problems.push(`family ${id} appears twice`);
  const evidence = new Set(record.evidence.map((e) => e.id));
  for (const family of record.families) {
    for (const id of duplicates(family.mechanisms.map((m) => m.id)))
      problems.push(`${family.id}: mechanism ${id} appears twice`);
    for (const m of family.mechanisms)
      problems.push(
        ...mechanismProblems(m, evidence, context).map((p) => `${family.id}/${m.id}: ${p}`),
      );
    if (!family.mechanisms.some((m) => m.material))
      problems.push(`${family.id}: no material mechanism`);
    if (family.decision === 'GO')
      problems.push(...familyBlockers(record, family).map((b) => `${family.id}: GO refused, ${b}`));
  }
  return problems.map((p) => `qualification ${record.id}: ${p}`);
}

const cell = (text: string) => text.replaceAll('|', '\\|');
const row = (cells: readonly string[]) => `| ${cells.map(cell).join(' | ')} |`;
const issueList = (issues: readonly number[]) => issues.map((i) => `#${i}`).join(', ');
const layer = (m: Mechanism, name: Limitation['layer']) =>
  m.limitations
    .filter((l) => l.layer === name)
    .map((l) => (l.issues.length === 0 ? l.detail : `${l.detail} (${issueList(l.issues)})`))
    .join('; ') || '-';

function familySection(record: Qualification, family: OfferFamily): string[] {
  const blockers = familyBlockers(record, family);
  return [
    '',
    `### ${family.title}`,
    '',
    `Suppliers: ${family.suppliers.join(', ')}. Outcome: **${familyOutcome(family)}**. ` +
      `Decision: **${family.decision}**. ${family.rationale}`,
    ...(blockers.length === 0 ? [] : ['', 'Blockers:', '', ...blockers.map((b) => `- ${b}`)]),
    '',
    row([
      'Mechanism',
      'Material',
      'Evidence',
      'OETM mapping',
      'Outcome',
      'Specification',
      'Resolver',
      'Importer',
      'Exporter',
      'Cases',
    ]),
    row(Array.from({ length: 10 }, () => '---')),
    ...family.mechanisms.map((m) =>
      row([
        `\`${m.id}\`: ${m.description}`,
        m.material ? 'yes' : 'no',
        `${m.evidenceStatus}${m.evidence.length === 0 ? '' : ` (${m.evidence.join(', ')})`}`,
        m.feature === undefined ? m.mapping : `${m.mapping} (\`${m.feature}\`)`,
        m.outcome,
        layer(m, 'SPECIFICATION'),
        layer(m, 'RESOLVER'),
        layer(m, 'IMPORTER'),
        layer(m, 'EXPORTER'),
        m.cases.map((c) => `\`${c.case}\``).join(', ') || '-',
      ]),
    ),
  ];
}

function recordSection(record: Qualification): string[] {
  const { source, rights } = record;
  return [
    '',
    `## ${record.title}`,
    '',
    `Assessed on ${record.assessedOn} (${issueList(record.issues)}).`,
    '',
    `- Source: [${source.publisher}](${source.uri}), ${source.kind.toLowerCase()}, ${source.format}; ` +
      `revision ${source.revision}, retrieved on ${source.retrievedOn}`,
    `- Access: ${source.access}`,
    `- Provenance: ${source.provenance}`,
    `- Data licence: ${rights.dataLicence}`,
    ...(rights.codeLicence === undefined ? [] : [`- Code licence: ${rights.codeLicence}`]),
    ...(rights.attribution === undefined ? [] : [`- Attribution: ${rights.attribution}`]),
    `- Redistribution: ${rights.redistribution}. ${rights.detail}`,
    '',
    row(['Evidence', 'Kind', 'Document', 'Revision', 'Retrieved']),
    row(['---', '---', '---', '---', '---']),
    ...record.evidence.map((e) =>
      row([`\`${e.id}\``, e.kind, `[${e.title}](${e.uri})`, e.revision, e.retrievedOn]),
    ),
    ...record.families.flatMap((f) => familySection(record, f)),
  ];
}

/** The report for humans: a summary of every family, then one section per record. */
export function renderQualifications(records: readonly Qualification[]): string {
  const sorted = [...records].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return `${[
    '# Source qualifications',
    '',
    '<!-- Generated by `bun run conformance:matrix`; do not edit by hand. -->',
    '',
    'What each qualified tariff source publishes, and whether OETM carries the pricing',
    'mechanisms of each offer family. [Source qualification](qualification.md) explains the',
    'records, the outcomes and the go/no-go gate.',
    '',
    row(['Source', 'Offer family', 'Outcome', 'Decision', 'Blockers']),
    row(['---', '---', '---', '---', '---']),
    ...sorted.flatMap((record) =>
      record.families.map((family) =>
        row([
          record.title,
          family.title,
          familyOutcome(family),
          family.decision,
          familyBlockers(record, family).join('; ') || '-',
        ]),
      ),
    ),
    ...sorted.flatMap(recordSection),
  ].join('\n')}\n`;
}
