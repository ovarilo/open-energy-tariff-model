// Capability declarations (conformance/capabilities/<component>.json): what a
// component claims per feature of the catalog, and the check that every
// positive claim rests on cases of its scope that cite the feature, pass and
// demonstrate the claimed status.
import { jcsCanonicalJson } from '../../src/domain/identity.ts';
import type { CaseResult, ConformanceManifest, ManifestCase, ManifestScope } from './runner.ts';

export const CAPABILITY_STATUSES = [
  'SUPPORTED',
  'SUPPORTED_WITH_LOSS',
  'PASSTHROUGH',
  'UNSUPPORTED',
  'NOT_EVALUATED',
] as const;
export type CapabilityStatus = (typeof CAPABILITY_STATUSES)[number];

/** Statuses that claim support and so need passing evidence. */
export const POSITIVE_STATUSES: ReadonlySet<CapabilityStatus> = new Set([
  'SUPPORTED',
  'SUPPORTED_WITH_LOSS',
  'PASSTHROUGH',
]);

export interface CapabilityClaim {
  readonly status: CapabilityStatus;
  /** Ids of cases of the declaration's manifest; required for a positive status. */
  readonly evidence?: readonly string[];
}

export interface CapabilityDeclaration {
  /** `reference-core`, or `<role>/<source>` such as `importer/gladys-contracts-v1`. */
  readonly component: string;
  readonly specVersion: string;
  readonly scope: ManifestScope;
  /** Repository-relative path of the manifest holding the evidence. */
  readonly manifest?: string;
  /** Claims keyed by feature id; a feature without a claim is NOT_EVALUATED. */
  readonly claims: Readonly<Record<string, CapabilityClaim>>;
}

/** The members of a catalog feature (spec/conformance/0.1/features.json) the check reads. */
export interface CatalogFeature {
  readonly id: string;
  readonly specStatus: 'SPECIFIED' | 'NOT_SPECIFIED';
  /** Set on features about refusing or reporting, which any expected outcome demonstrates. */
  readonly outcomeIndependent?: boolean;
  readonly [member: string]: unknown;
}

/**
 * The conversion statuses an evidence case must expect to demonstrate a
 * positive claim. A case that passes by expecting a refusal (UNSUPPORTED), or
 * a loss under a lossless claim, shows the converter is honest, not capable.
 */
const DEMONSTRATING_OUTCOMES: Readonly<Partial<Record<CapabilityStatus, readonly string[]>>> = {
  SUPPORTED: ['LOSSLESS'],
  PASSTHROUGH: ['LOSSLESS'],
  SUPPORTED_WITH_LOSS: ['LOSSLESS', 'PARTIAL'],
};

/** The expected conversion statuses that demonstrate a claim; none for a claim without evidence. */
export function outcomesOf(status: CapabilityStatus): readonly string[] {
  return DEMONSTRATING_OUTCOMES[status] ?? [];
}

/** Case kinds that check the pivot alone and expect no conversion status. */
const PIVOT_KINDS: ReadonlySet<string> = new Set([
  'schema',
  'semantic',
  'resolution',
  'identity',
  'price-selection',
  'price-resampling',
]);

/**
 * Whether a passing case demonstrates a positive claim: a pivot case (schema,
 * semantic, resolution, identity) always, an invalid document demonstrating
 * that the rule is enforced; any other case (conversion, round-trip) by the
 * conversion status it expects.
 */
export function demonstrates(c: ManifestCase, outcomes: readonly string[]): boolean {
  if (PIVOT_KINDS.has(c.kind)) return true;
  const status = (c['expect'] as { readonly status?: unknown } | undefined)?.status;
  return typeof status === 'string' && outcomes.includes(status);
}

/** The status a declaration gives a feature: its claim, or NOT_EVALUATED. */
export function statusOf(declaration: CapabilityDeclaration, feature: string): CapabilityStatus {
  return declaration.claims[feature]?.status ?? 'NOT_EVALUATED';
}

/**
 * What is wrong with a declaration's claims, given the run of its manifest:
 * a feature missing from the catalog, any claim but NOT_EVALUATED on a feature
 * the specification does not define, a positive claim without evidence, whose evidence is
 * not a case of the manifest that cites the feature and passed, or whose conversion evidence
 * expects no status that demonstrates the claim (unless the catalog flags the feature
 * `outcomeIndependent`, a feature about refusing or reporting).
 */
export function claimProblems(
  declaration: CapabilityDeclaration,
  catalog: readonly CatalogFeature[],
  evidence: { readonly manifest?: ConformanceManifest; readonly results: readonly CaseResult[] },
): string[] {
  const { manifest, results } = evidence;
  const problems: string[] = [];
  if (
    manifest !== undefined &&
    jcsCanonicalJson(manifest.scope) !== jcsCanonicalJson(declaration.scope)
  )
    return ['the manifest scope differs from the declared scope'];
  for (const [feature, { status, evidence: ids = [] }] of Object.entries(declaration.claims)) {
    const entry = catalog.find((f) => f.id === feature);
    if (entry === undefined) {
      problems.push(`${feature}: not in the feature catalog`);
      continue;
    }
    if (status === 'NOT_EVALUATED') continue;
    if (entry.specStatus !== 'SPECIFIED') {
      problems.push(
        `${feature}: ${status} claimed for a feature the specification does not define`,
      );
      continue;
    }
    if (!POSITIVE_STATUSES.has(status)) continue;
    if (ids.length === 0) {
      problems.push(`${feature}: ${status} without evidence`);
      continue;
    }
    if (manifest === undefined) {
      problems.push(`${feature}: evidence without a manifest`);
      continue;
    }
    const before = problems.length;
    const cases: ManifestCase[] = [];
    for (const id of ids) {
      const c = manifest.cases.find((x) => x.id === id);
      if (c === undefined) problems.push(`${feature}: case ${id} is not in the manifest`);
      else if (!(c.features ?? []).includes(feature))
        problems.push(`${feature}: case ${id} does not cite the feature`);
      else if (results.find((r) => r.caseId === id)?.passed !== true)
        problems.push(`${feature}: case ${id} did not pass`);
      else cases.push(c);
    }
    if (problems.length > before || entry.outcomeIndependent === true) continue;
    // Every positive status has an entry; an empty list would refuse the claim.
    const outcomes = outcomesOf(status);
    if (!cases.some((c) => demonstrates(c, outcomes)))
      problems.push(
        `${feature}: ${status} claimed, but no evidence case expects a ` +
          `${outcomes.join(' or ')} conversion: a case that passes by expecting ` +
          'another status does not demonstrate support',
      );
  }
  return problems;
}
