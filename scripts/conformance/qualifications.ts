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

export interface CaseReference {
  readonly manifest: string;
  readonly case: string;
}

/** A conversion case that reads a pinned document of the record's source. */
export interface ImportCase extends CaseReference {
  readonly document: string;
  readonly covers: readonly { readonly mechanism: string; readonly feature: string }[];
}

export interface Mechanism {
  readonly id: string;
  readonly description: string;
  readonly material: boolean;
  readonly evidence: readonly string[];
  readonly evidenceGaps: readonly string[];
  readonly feature?: string;
  /** The status of the feature when the mechanism was assessed. */
  readonly featureStatus?: CatalogEntry['specStatus'];
  readonly mapping: string;
  readonly outcome: QualificationOutcome;
  readonly limitations: readonly Limitation[];
  readonly cases: readonly CaseReference[];
}

export interface OfferFamily {
  readonly id: string;
  readonly title: string;
  readonly suppliers: readonly string[];
  readonly mechanisms: readonly Mechanism[];
  readonly importCases: readonly ImportCase[];
  readonly decision: 'GO' | 'NO_GO';
  readonly rationale: string;
}

type Permission = 'GRANTED' | 'REFUSED' | 'UNVERIFIED';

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
    readonly redistribution: { readonly unmodified: Permission; readonly adapted: Permission };
    readonly attribution?: string;
    readonly detail: string;
  };
  readonly evidence: readonly {
    readonly id: string;
    readonly kind: 'PRIMARY' | 'SECONDARY';
    readonly title: string;
    readonly uri: string;
    readonly revision: string;
    readonly sha256?: string;
    readonly retrievedOn: string;
  }[];
  readonly families: readonly OfferFamily[];
}

/** What a record is checked against: the inputs of the compatibility matrix. */
export interface QualificationContext {
  readonly specVersion: string;
  readonly catalog: readonly CatalogEntry[];
  readonly runs: readonly ManifestRun[];
  /** Hash of the input document of a case; undefined when there is none. */
  readonly inputSha256: (reference: CaseReference) => string | undefined;
}

export const RANK: Readonly<Record<QualificationOutcome, number>> = {
  LOSSLESS: 0,
  PARTIAL: 1,
  UNSUPPORTED: 2,
};

/** The layers that decide what an OETM document and its resolution can carry. */
export const BLOCKING_LAYERS: ReadonlySet<Limitation['layer']> = new Set([
  'SPECIFICATION',
  'RESOLVER',
]);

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

const materialOf = (family: OfferFamily) => family.mechanisms.filter((m) => m.material);

/** What keeps the evidence of a mechanism from being complete and primary. */
function evidenceGapsOf(record: Qualification, m: Mechanism): string[] {
  const secondary = m.evidence.filter((id) =>
    record.evidence.some((e) => e.id === id && e.kind === 'SECONDARY'),
  );
  return [
    ...(m.evidence.length === 0 ? ['no document cited'] : []),
    ...(secondary.length === 0 ? [] : [`relies on secondary ${secondary.join(', ')}`]),
    ...m.evidenceGaps,
  ];
}

/** Documents the material mechanisms rely on whose content no hash pins. */
function unpinnedDocuments(record: Qualification, family: OfferFamily): string[] {
  const cited = new Set(materialOf(family).flatMap((m) => m.evidence));
  return record.evidence.filter((e) => cited.has(e.id) && e.sha256 === undefined).map((e) => e.id);
}

const importedMechanisms = (family: OfferFamily): ReadonlySet<string> =>
  new Set(family.importCases.flatMap((c) => c.covers.map(({ mechanism }) => mechanism)));

/**
 * Why a family cannot be recommended to a catalogue: a material mechanism
 * that is not LOSSLESS or whose evidence is not complete and primary, a
 * document that no hash pins, a material mechanism no import case covers, or no
 * established right to republish the data as a catalogue does, adapted.
 */
export function familyBlockers(record: Qualification, family: OfferFamily): string[] {
  const material = materialOf(family);
  const unpinned = unpinnedDocuments(record, family);
  const { adapted } = record.rights.redistribution;
  return [
    ...material
      .filter((m) => m.outcome !== 'LOSSLESS')
      .map((m) => `semantics: ${m.id} is ${m.outcome}`),
    ...material.flatMap((m) => evidenceGapsOf(record, m).map((gap) => `evidence: ${m.id}: ${gap}`)),
    ...(unpinned.length === 0 ? [] : [`evidence: no file hash for ${unpinned.join(', ')}`]),
    ...(family.importCases.length === 0
      ? ['import: no tested import of this source']
      : material
          .filter((m) => !importedMechanisms(family).has(m.id))
          .map((m) => `import: ${m.id} is in no import case`)),
    ...(adapted === 'GRANTED'
      ? []
      : [`rights: redistribution of adapted data is ${adapted.toLowerCase()}`]),
  ];
}

export const duplicates = (ids: readonly string[]) => [
  ...new Set(ids.filter((id, i) => ids.indexOf(id) !== i)),
];

/** The case a record cites, and whether it passed. */
function lookUp(reference: CaseReference, context: QualificationContext) {
  const run = context.runs.find((r) => r.manifestPath === reference.manifest);
  const found = run?.manifest.cases.find((c) => c.id === reference.case);
  return {
    at: `case ${reference.manifest}#${reference.case}`,
    scope: run?.manifest.scope,
    found,
    passed: run?.results.find((r) => r.caseId === found?.id)?.passed === true,
  };
}

/**
 * What keeps an import case from showing that this source is imported for this
 * family: a manifest that is not the import of the record's source, a case that
 * is not a passing conversion without loss, an input that is not the pinned
 * document, a document no material mechanism relies on, or a covered mechanism
 * whose feature the case does not cite.
 */
function importProblems(
  record: Qualification,
  family: OfferFamily,
  context: QualificationContext,
): string[] {
  const relied = new Set(materialOf(family).flatMap((m) => m.evidence));
  return family.importCases.flatMap((reference) => {
    const { at, scope, found, passed } = lookUp(reference, context);
    if (found === undefined) return [`import ${at} was not run`];
    const { document, covers } = reference;
    const pinned = record.evidence.find((e) => e.id === document)?.sha256;
    const problems: string[] = [];
    if (scope?.kind !== 'source' || scope.source !== record.id || scope.direction !== 'import')
      problems.push(`is not in an import manifest of ${record.id}`);
    if (!passed) problems.push('did not pass');
    if (found.kind !== 'conversion' || !demonstrates(found, outcomesOf('SUPPORTED')))
      problems.push('is not a lossless conversion');
    if (!relied.has(document))
      problems.push(`reads ${document}, which no material mechanism relies on`);
    if (pinned === undefined || context.inputSha256(reference) !== pinned)
      problems.push(`does not read the pinned content of ${document}`);
    for (const { mechanism, feature } of covers) {
      if (!family.mechanisms.some((m) => m.id === mechanism))
        problems.push(`covers ${mechanism}, which is not in the family`);
      if (!(found.features ?? []).includes(feature))
        problems.push(`does not cite ${feature} for ${mechanism}`);
    }
    return problems.map((problem) => `import ${at} ${problem}`);
  });
}

/**
 * A mechanism the specification cannot carry states the status its feature had
 * when it was assessed. A feature specified since then makes the assessment
 * stale; one assessed as SPECIFIED leaves the mechanism out on purpose, and an
 * issue tracks what remains.
 */
function staleAssessment(m: Mechanism, entry: CatalogEntry | undefined): string[] {
  const missing = m.limitations.filter((l) => l.layer === 'SPECIFICATION');
  if (entry === undefined || m.outcome !== 'UNSUPPORTED' || missing.length === 0) return [];
  if (m.featureStatus === undefined)
    return [`no featureStatus: state whether ${entry.id} was specified when it was assessed`];
  if (m.featureStatus !== entry.specStatus)
    return [
      `assessed while ${entry.id} was ${m.featureStatus}, now ${entry.specStatus}: assess it again`,
    ];
  return entry.specStatus === 'SPECIFIED' && missing.some((l) => l.issues.length === 0)
    ? [`no issue tracks what the specified ${entry.id} leaves out`]
    : [];
}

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

  if (m.material && blocking.some((l) => l.issues.length === 0))
    problems.push('a limitation of a material mechanism names no issue');

  const entry = context.catalog.find((f) => f.id === m.feature);
  if (m.feature !== undefined && entry === undefined)
    problems.push(`feature ${m.feature} is not in the feature catalog`);
  if (entry?.specStatus === 'NOT_SPECIFIED' && m.outcome === 'LOSSLESS')
    problems.push(`LOSSLESS for ${entry.id}, which the specification does not define`);
  problems.push(...staleAssessment(m, entry));

  const claim = CLAIM_OF[m.outcome];
  if (claim !== undefined && m.cases.length === 0)
    problems.push(`${m.outcome} without a conformance case`);
  let demonstrated = false;
  for (const reference of m.cases) {
    const { at, found, passed } = lookUp(reference, context);
    if (found === undefined) problems.push(`${at} was not run`);
    else if (entry !== undefined && !(found.features ?? []).includes(entry.id))
      problems.push(`${at} does not cite ${entry.id}`);
    else if (!passed) problems.push(`${at} did not pass`);
    else if (claim !== undefined)
      demonstrated ||= entry?.outcomeIndependent === true || demonstrates(found, outcomesOf(claim));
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
    problems.push(...importProblems(record, family, context).map((p) => `${family.id}: ${p}`));
    if (!family.mechanisms.some((m) => m.material))
      problems.push(`${family.id}: no material mechanism`);
    if (family.decision === 'GO')
      problems.push(...familyBlockers(record, family).map((b) => `${family.id}: GO refused, ${b}`));
  }
  return problems.map((p) => `qualification ${record.id}: ${p}`);
}

const cell = (text: string) => text.replaceAll('|', '\\|');
export const row = (cells: readonly string[]) => `| ${cells.map(cell).join(' | ')} |`;
const issueList = (issues: readonly number[]) => issues.map((i) => `#${i}`).join(', ');
const layer = (m: Mechanism, name: Limitation['layer']) =>
  m.limitations
    .filter((l) => l.layer === name)
    .map((l) => (l.issues.length === 0 ? l.detail : `${l.detail} (${issueList(l.issues)})`))
    .join('; ') || '-';

const importsOf = (family: OfferFamily) =>
  family.importCases.map((c) => `\`${c.case}\``).join(', ') || 'none';

/** "3 of 8": the material mechanisms whose evidence has no gap. */
function evidenceCoverage(record: Qualification, family: OfferFamily): string {
  const material = materialOf(family);
  const complete = material.filter((m) => evidenceGapsOf(record, m).length === 0);
  return `${complete.length} of ${material.length}`;
}

function familySection(record: Qualification, family: OfferFamily): string[] {
  const blockers = familyBlockers(record, family);
  const imports = importsOf(family);
  return [
    '',
    `### ${family.title}`,
    '',
    `Suppliers: ${family.suppliers.join(', ')}. Decision: **${family.decision}**. ${family.rationale}`,
    '',
    `- What OETM can carry: **${familyOutcome(family)}**`,
    `- Mechanisms with complete primary evidence: ${evidenceCoverage(record, family)}`,
    `- Tested import of this source: ${imports}`,
    ...(blockers.length === 0 ? [] : ['', 'Blockers:', '', ...blockers.map((b) => `- ${b}`)]),
    '',
    row([
      'Mechanism',
      'Material',
      'Evidence',
      'OETM mapping',
      'OETM can carry it',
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
        `${evidenceGapsOf(record, m).length === 0 ? 'complete' : 'incomplete'}${m.evidence.length === 0 ? '' : ` (${m.evidence.join(', ')})`}`,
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
    `- Redistribution: ${rights.redistribution.unmodified} as published, ` +
      `${rights.redistribution.adapted} when adapted. ${rights.detail}`,
    '',
    row(['Evidence', 'Kind', 'Document', 'Revision', 'SHA-256', 'Retrieved']),
    row(['---', '---', '---', '---', '---', '---']),
    ...record.evidence.map((e) =>
      row([
        `\`${e.id}\``,
        e.kind,
        `[${e.title}](${e.uri})`,
        e.revision,
        e.sha256 === undefined ? 'none' : `\`${e.sha256.slice(0, 12)}…\``,
        e.retrievedOn,
      ]),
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
    'The columns answer separate questions, and none stands for another:',
    '',
    '- **OETM can carry**: what a plan and its resolution can express, shown by synthetic cases.',
    '  It does not say that the terms or prices of the real offer were captured.',
    '- **Complete evidence**: material mechanisms whose whole rule was read in primary documents.',
    '- **Tested import**: conversion cases that read a pinned document of this source.',
    '- **Adapted reuse**: the right to republish converted or rounded data, as a catalogue does.',
    '',
    row([
      'Source',
      'Offer family',
      'OETM can carry',
      'Complete evidence',
      'Tested import',
      'Adapted reuse',
      'Decision',
    ]),
    row(Array.from({ length: 7 }, () => '---')),
    ...sorted.flatMap((record) =>
      record.families.map((family) =>
        row([
          record.title,
          family.title,
          familyOutcome(family),
          evidenceCoverage(record, family),
          importsOf(family),
          record.rights.redistribution.adapted,
          family.decision,
        ]),
      ),
    ),
    ...sorted.flatMap(recordSection),
  ].join('\n')}\n`;
}
