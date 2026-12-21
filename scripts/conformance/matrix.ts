// Compatibility matrix (docs/compatibility/): a pure function of the feature
// catalog, the capability declarations and the runs of the manifests. It
// holds no timestamp, no revision and no absolute path, so that the
// committed files only change when one of those inputs does. Reading the
// inputs and writing the files is `matrix-files.ts`'s job.
import {
  CAPABILITY_STATUSES,
  type CapabilityDeclaration,
  type CapabilityStatus,
  type CatalogFeature,
  claimProblems,
  statusOf,
} from './capabilities.ts';
import {
  type CaseResult,
  type ConformanceManifest,
  type ManifestScope,
  runProblems,
} from './runner.ts';

/** A feature of the catalog (spec/conformance/<version>/features.json). */
export interface CatalogEntry extends CatalogFeature {
  readonly title: string;
  readonly category: string;
  readonly specSections: readonly string[];
  readonly issues: readonly number[];
}

/** One manifest and the results of running it. */
export interface ManifestRun {
  /** Repository-relative path, with `/` separators. */
  readonly manifestPath: string;
  readonly manifest: ConformanceManifest;
  readonly results: readonly CaseResult[];
}

export interface MatrixInput {
  readonly specVersion: string;
  readonly catalog: readonly CatalogEntry[];
  readonly declarations: readonly CapabilityDeclaration[];
  /** Every manifest run, declared by a component or not. */
  readonly runs: readonly ManifestRun[];
}

export interface MatrixComponent {
  readonly component: string;
  readonly scope: ManifestScope;
  readonly manifest?: string;
  readonly cases?: { readonly total: number; readonly passed: number };
}

export interface MatrixSupport {
  readonly status: CapabilityStatus;
  readonly evidence: readonly string[];
}

export interface MatrixFeature {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly specSections: readonly string[];
  readonly specStatus: 'SPECIFIED' | 'NOT_SPECIFIED';
  readonly issues: readonly number[];
  /** The status of every component, keyed by component, NOT_EVALUATED included. */
  readonly support: Readonly<Record<string, MatrixSupport>>;
}

export interface CompatibilityMatrix {
  readonly specVersion: string;
  readonly statuses: readonly CapabilityStatus[];
  readonly components: readonly MatrixComponent[];
  readonly features: readonly MatrixFeature[];
}

export type MatrixResult =
  | { readonly ok: true; readonly matrix: CompatibilityMatrix }
  | { readonly ok: false; readonly problems: readonly string[] };

/** Code-point order, independent of the locale. */
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (values: readonly string[]) => [...values].sort(byText);

/** What makes the runs unfit as evidence: a failed or skipped case, no case, an unknown feature. */
function runFailures(run: ManifestRun, known: ReadonlySet<string>): string[] {
  const at = (problem: string) => `${run.manifestPath}: ${problem}`;
  return [
    ...runProblems(run.results).map(at),
    ...run.results
      .filter((r) => !r.passed && r.skipped !== true)
      .map((r) => at(`${r.caseId} failed, ${r.reason}`)),
    ...run.manifest.cases.flatMap((c) =>
      (c.features ?? [])
        .filter((f) => !known.has(f))
        .map((f) => at(`case ${c.id} cites ${f}, which is not in the feature catalog`)),
    ),
  ];
}

function declarationFailures(input: MatrixInput): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const declaration of input.declarations) {
    const at = (problem: string) => `${declaration.component}: ${problem}`;
    if (seen.has(declaration.component)) problems.push(at('declared twice'));
    seen.add(declaration.component);
    if (declaration.specVersion !== input.specVersion)
      problems.push(
        at(`specification version ${declaration.specVersion} instead of ${input.specVersion}`),
      );
    const run =
      declaration.manifest === undefined
        ? undefined
        : input.runs.find((r) => r.manifestPath === declaration.manifest);
    if (declaration.manifest !== undefined && run === undefined) {
      problems.push(at(`manifest ${declaration.manifest} was not run`));
      continue;
    }
    problems.push(
      ...claimProblems(declaration, input.catalog, {
        ...(run === undefined ? {} : { manifest: run.manifest }),
        results: run?.results ?? [],
      }).map(at),
    );
  }
  return problems;
}

/**
 * Builds the matrix, or lists why the inputs do not support it: a positive
 * claim without a passing case of its scope citing the feature, a case
 * citing a feature outside the catalog, a manifest that executes no case,
 * a failed or skipped case, a declared manifest that was not run.
 */
export function buildMatrix(input: MatrixInput): MatrixResult {
  const known = new Set(input.catalog.map((f) => f.id));
  const problems = [
    ...input.runs.flatMap((run) => runFailures(run, known)),
    ...declarationFailures(input),
  ];
  if (problems.length > 0) return { ok: false, problems };

  const declarations = [...input.declarations].sort((a, b) => byText(a.component, b.component));
  const components = declarations.map((d): MatrixComponent => {
    const run = input.runs.find((r) => r.manifestPath === d.manifest);
    return {
      component: d.component,
      scope: d.scope,
      ...(run === undefined
        ? {}
        : {
            manifest: run.manifestPath,
            cases: {
              total: run.results.length,
              passed: run.results.filter((r) => r.passed).length,
            },
          }),
    };
  });
  const features = [...input.catalog]
    .sort((a, b) => byText(a.id, b.id))
    .map((f): MatrixFeature => ({
      id: f.id,
      title: f.title,
      category: f.category,
      specSections: [...f.specSections],
      specStatus: f.specStatus,
      issues: [...f.issues].sort((a, b) => a - b),
      support: Object.fromEntries(
        declarations.map((d) => [
          d.component,
          {
            status: statusOf(d, f.id),
            evidence: sorted(d.claims[f.id]?.evidence ?? []),
          },
        ]),
      ),
    }));
  return {
    ok: true,
    matrix: {
      specVersion: input.specVersion,
      statuses: [...CAPABILITY_STATUSES],
      components,
      features,
    },
  };
}

export function renderMatrixJson(matrix: CompatibilityMatrix): string {
  return `${JSON.stringify(matrix, null, 2)}\n`;
}

const cell = (text: string) => text.replaceAll('|', '\\|');
const row = (cells: readonly string[]) => `| ${cells.map(cell).join(' | ')} |`;
const scopeText = (scope: ManifestScope) =>
  scope.kind === 'pivot' ? 'pivot' : `${scope.direction} ${scope.source}`;

/** The matrix for humans: the components, then one table per feature category. */
export function renderMatrixMarkdown(matrix: CompatibilityMatrix): string {
  const names = matrix.components.map((c) => c.component);
  const lines = [
    '# Compatibility matrix',
    '',
    '<!-- Generated by `bun run conformance:matrix`; do not edit by hand. -->',
    '',
    `What each component claims for every feature of the Open Energy Tariff Model ${matrix.specVersion}`,
    'feature catalog, backed by conformance cases that pass. The same data, for',
    'tools, is in [`matrix.json`](matrix.json); [README](README.md) explains the',
    'statuses and how to register a source.',
    '',
    '## Components',
    '',
    row(['Component', 'Scope', 'Manifest', 'Cases passed']),
    row(['---', '---', '---', '---']),
    ...matrix.components.map((c) =>
      row([
        `\`${c.component}\``,
        scopeText(c.scope),
        c.manifest === undefined ? 'none' : `\`${c.manifest}\``,
        c.cases === undefined ? '-' : `${c.cases.passed}/${c.cases.total}`,
      ]),
    ),
  ];
  const categories = sorted([...new Set(matrix.features.map((f) => f.category))]);
  for (const category of categories) {
    lines.push(
      '',
      `## ${category}`,
      '',
      row(['Feature', 'Title', 'Specification', 'Sections', 'Issues', ...names]),
      row(['---', '---', '---', '---', '---', ...names.map(() => '---')]),
      ...matrix.features
        .filter((f) => f.category === category)
        .map((f) =>
          row([
            `\`${f.id}\``,
            f.title,
            f.specStatus,
            f.specSections.join(', '),
            f.issues.map((i) => `#${i}`).join(', '),
            ...names.map((n) => f.support[n]!.status),
          ]),
        ),
    );
  }
  return `${lines.join('\n')}\n`;
}
