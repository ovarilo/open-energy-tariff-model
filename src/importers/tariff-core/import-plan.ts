import type { ConversionReportSource } from '../../domain/conversion-report.ts';
import type { ConversionResult } from '../../domain/conversion.ts';
import { canonicalJson } from '../../domain/identity.ts';
import {
  LICENCE_NOT_STATED,
  SPEC_VERSION,
  type LocalDate,
  type TariffPlanProvenance,
} from '../../domain/pivot-common.ts';
import type {
  ComponentGroup,
  Criterion,
  TariffPlan,
  TariffPlanVersion,
} from '../../domain/tariff-plan.ts';
import { fail, Findings, guarded, malformed } from './findings.ts';
import { readVersion, type TariffCoreVersion } from './plan-version.ts';

/**
 * Importer for tariff-core plan versions (https://github.com/cabberley/tariff-core,
 * `docs/schema.md`, schema v1): one `PlanVersion` document, or several
 * versions of one `plan_id`, become one OETM 0.1 tariff plan.
 */

/** `provenance.format` and report format of an imported tariff-core plan. */
export const TARIFF_CORE_PLAN_FORMAT = 'tariff-core/plan-v1';

/** The upstream revision this importer was written against. */
export const TARIFF_CORE_REVISION = '28e9335d6dd9eecdf7fa384ceb9141db8d6a746d';

export interface TariffCorePlanImportOptions {
  /**
   * `NetworkTariffVersion` documents (tariff-core `kind: network` plan
   * versions) that `pass_through` versions name in `network_tariff_ref`,
   * matched on their `id` or `plan_id`. Their paths in findings start with
   * `/networkTariffs/<index>`.
   */
  readonly networkTariffs?: readonly unknown[];
}

/** Fields whose change between two harvests is not a change of the version's prices. */
const METADATA_FIELDS = ['id', 'source', 'confidence'] as const;

/**
 * Imports one tariff-core `PlanVersion` document, or an array of versions of
 * one plan. Never throws: input the importer cannot represent gives an
 * `UNSUPPORTED` result. Every warning is classified.
 */
export function importTariffCorePlan(
  input: unknown,
  options: TariffCorePlanImportOptions = {},
): ConversionResult<TariffPlan> {
  return guarded(() => {
    const findings = new Findings();
    const plan = planOf(input, options, findings);
    return findings.result(plan);
  });
}

/** The `source` of the conversion report of an imported plan. */
export function tariffCoreReportSource(plan: TariffPlan): ConversionReportSource {
  return {
    format: TARIFF_CORE_PLAN_FORMAT,
    sourceId: plan.provenance.sourceId,
    revision: TARIFF_CORE_REVISION,
    licence: plan.provenance.licence,
  };
}

/** Maps versions of one plan; shared with the contract importer. */
export function planOf(
  input: unknown,
  options: TariffCorePlanImportOptions,
  findings: Findings,
  pathPrefix = '',
): TariffPlan {
  const documents = Array.isArray(input) ? input : [input];
  if (documents.length === 0) {
    fail('NO_PLAN_VERSION', 'MISSING_DATA', pathPrefix, 'No tariff-core plan version was given.');
  }
  const read = documents.map((doc, index) =>
    readVersion(doc, Array.isArray(input) ? `${pathPrefix}/${index}` : pathPrefix, findings),
  );
  const [first] = read;
  if (first === undefined) throw new Error('unreachable');
  for (const version of read) sameHeader(first, version, 'plan_id', (v) => v.planId);
  for (const version of read) {
    sameHeader(first, version, 'currency', (v) => v.currency);
    sameHeader(first, version, 'timezone', (v) => v.timeZone);
    sameHeader(first, version, 'tax.inclusive', (v) => v.priceBasis);
    sameHeader(first, version, 'kind', (v) => v.kind);
  }

  const history = effectiveHistory(read, findings);
  // JavaScript callers may pass null options or a non-list: refused, not thrown.
  const networkTariffs: unknown = options?.networkTariffs ?? [];
  if (!Array.isArray(networkTariffs)) malformed('/networkTariffs', 'networkTariffs is not a list.');
  const network = networkTariffs.map((doc, index) =>
    readVersion(doc, `/networkTariffs/${index}`, findings),
  );
  for (const n of network) {
    if (n.kind !== 'network') {
      fail(
        'NOT_A_NETWORK_TARIFF',
        'UNSUPPORTED_FEATURE',
        `${n.path}/kind`,
        `Network tariff ${n.planId} has kind "${n.kind}", not "network".`,
      );
    }
  }
  const used = new Set<TariffCoreVersion>();
  const versions = history.flatMap((entry) => withNetwork(entry, network, used, findings));
  for (const n of network) {
    if (used.has(n)) continue;
    // Prices nothing in the plan, so not a loss; reported so a wrong
    // reference or a mistyped id is not silently ignored.
    findings.warn(
      'NETWORK_TARIFF_UNUSED',
      'ASSUMPTION',
      n.path,
      `Network tariff ${n.id ?? n.planId} (${n.from} to ${n.to ?? 'open'}) is not used: no ` +
        'pass_through version names it over its effective range.',
    );
  }
  const ids = new Set<string>();
  for (const v of versions) {
    if (ids.has(v.id)) {
      fail(
        'DUPLICATE_VERSION_ID',
        'UNSUPPORTED_FEATURE',
        pathPrefix,
        `Two versions of ${first.planId} have the id ${v.id}.`,
      );
    }
    ids.add(v.id);
  }

  const publicHolidayCalendarId = holidayCalendar([...history.map((e) => e.version), ...used]);
  const latest = history.at(-1)!.version;
  const name = latest.displayName ?? latest.planId;
  if (latest.displayName === undefined) {
    findings.warn(
      'NAME_FROM_PLAN_ID',
      'ASSUMPTION',
      `${latest.path}/display_name`,
      `The plan has no display_name; its name is its plan_id ${latest.planId}.`,
    );
  }
  const names = new Set(read.map((v) => JSON.stringify([v.displayName, v.supplier])));
  if (names.size > 1) {
    findings.warn(
      'LATEST_NAME_AND_SUPPLIER',
      'ASSUMPTION',
      `${latest.path}/display_name`,
      'The versions do not share one display_name and supplier; the plan takes those of the ' +
        'latest version.',
    );
  }
  return {
    specVersion: SPEC_VERSION,
    id: first.planId,
    ...(latest.supplier === undefined ? {} : { provider: { ...latest.supplier } }),
    name,
    currency: first.currency,
    timeZone: first.timeZone,
    priceBasis: first.priceBasis,
    calendarReferences: [],
    ...planApplicability(read, used, findings),
    ...(publicHolidayCalendarId === undefined ? {} : { publicHolidayCalendarId }),
    versions,
    provenance: provenance(first.planId, history, network),
  };
}

/**
 * The applicability of the plan, which has one for all its versions (§4.10).
 * Versions that differ, or a network tariff with a restriction of its own, add
 * an `OTHER` criterion: who may hold the plan then depends on the version.
 */
function planApplicability(
  versions: readonly TariffCoreVersion[],
  network: Iterable<TariffCoreVersion>,
  findings: Findings,
): Pick<TariffPlan, 'applicability'> {
  const requires: Criterion[] = [];
  const keepAsText = (path: string, description: string) => {
    if (requires.some((criterion) => criterion.description === description)) return;
    requires.push({ type: 'OTHER', description });
    findings.warn('APPLICABILITY_AS_TEXT', 'DISPLAY_FIELD', path, description);
  };
  for (const path of versions.flatMap(({ applicabilityAsText }) => applicabilityAsText)) {
    findings.warn(
      'APPLICABILITY_AS_TEXT',
      'DISPLAY_FIELD',
      path,
      'No member of the applicability states this restriction: it is kept as an OTHER criterion.',
    );
  }
  const [first, ...others] = versions.map(({ applicability }) => applicability);
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const shared = others.every((other) => same(first, other));
  if (!shared) {
    keepAsText(
      versions[0]!.path,
      'The versions of the plan do not state the same region and customer_type; see ' +
        'provenance.notes',
    );
  }
  for (const { applicability, id, planId, path } of network) {
    if (applicability === undefined || (shared && same(applicability, first))) continue;
    keepAsText(path, `Network tariff ${id ?? planId} applies to: ${JSON.stringify(applicability)}`);
  }
  const stated = shared ? first : undefined;
  if (requires.length === 0) return stated === undefined ? {} : { applicability: stated };
  return { applicability: { ...stated, requires: [...(stated?.requires ?? []), ...requires] } };
}

/** The one holiday calendar of the plan (§4.1): versions that read none do not count. */
function holidayCalendar(versions: readonly TariffCoreVersion[]): string | undefined {
  let found: string | undefined;
  for (const { holidayCalendar: calendar, path } of versions) {
    if (calendar === undefined) continue;
    found ??= calendar;
    if (calendar === found) continue;
    fail(
      'SEVERAL_HOLIDAY_CALENDARS',
      'UNSUPPORTED_FEATURE',
      `${path}/holidays/calendar`,
      `The prices depend on the public holidays of ${found} and of ${calendar}: an OETM 0.1 plan ` +
        'reads one public holiday calendar.',
    );
  }
  return found;
}

function sameHeader(
  first: TariffCoreVersion,
  other: TariffCoreVersion,
  field: string,
  get: (v: TariffCoreVersion) => string,
): void {
  if (get(first) === get(other)) return;
  fail(
    field === 'plan_id' ? 'MIXED_PLAN_IDS' : 'PLAN_HEADER_CHANGES',
    'UNSUPPORTED_FEATURE',
    `${other.path}/${field.split('.')[0]}`,
    `Versions disagree on ${field} (${get(first)} and ${get(other)}): an OETM 0.1 plan holds ` +
      'one value for all its versions.',
  );
}

interface HistoryEntry {
  readonly version: TariffCoreVersion;
  readonly id: string;
  readonly from: LocalDate;
  readonly to: LocalDate | undefined;
}

/** The content of a harvest, without its identity, provenance and end date. */
function pricingContent(version: TariffCoreVersion): string {
  const content: Record<string, unknown> = { ...version.raw };
  for (const field of METADATA_FIELDS) delete content[field];
  const effective = content['effective'];
  content['effective'] =
    typeof effective === 'object' && effective !== null
      ? { ...effective, to: undefined }
      : effective;
  return canonicalJson(content);
}

/**
 * Orders the versions by `effective.from` and settles harvests of one date:
 * - identical content: one version (upstream suppresses duplicates by hash);
 * - identical content, one open-ended and one closed: the version was closed
 *   by a later harvest, the closed one is kept;
 * - otherwise a correction or a conflict, which neither format can order: refused.
 * An open-ended version followed by a later one ends where the next starts.
 */
function effectiveHistory(
  versions: readonly TariffCoreVersion[],
  findings: Findings,
): HistoryEntry[] {
  const byFrom = new Map<LocalDate, TariffCoreVersion[]>();
  for (const v of versions) byFrom.set(v.from, [...(byFrom.get(v.from) ?? []), v]);
  const kept = [...byFrom.entries()]
    .sort(([a], [b]) => Temporal.PlainDate.compare(a, b))
    .map(([from, harvests]) => settleHarvests(from, harvests, findings));

  return kept.map((version, index) => {
    const next = kept[index + 1];
    let to = version.to;
    if (next !== undefined) {
      if (to === undefined) {
        to = next.from;
        findings.assumePrice(
          'IMPLICIT_VERSION_END',
          `${version.path}/effective/to`,
          `Version ${versionId(version, findings)} is open-ended but ${versionId(next, findings)} ` +
            `starts on ${next.from}; it is read as ending there.`,
        );
      } else if (Temporal.PlainDate.compare(to, next.from) > 0) {
        fail(
          'OVERLAPPING_VERSIONS',
          'UNSUPPORTED_FEATURE',
          `${version.path}/effective/to`,
          `Version ${versionId(version, findings)} ends on ${to}, after ` +
            `${versionId(next, findings)} starts on ${next.from}.`,
        );
      }
    }
    return { version, id: versionId(version, findings), from: version.from, to };
  });
}

function settleHarvests(
  from: LocalDate,
  harvests: readonly TariffCoreVersion[],
  findings: Findings,
): TariffCoreVersion {
  const [first, ...others] = harvests;
  if (first === undefined) throw new Error('unreachable');
  if (others.length === 0) return first;
  const content = pricingContent(first);
  const ends = new Set(harvests.map((h) => h.to ?? ''));
  if (harvests.some((h) => pricingContent(h) !== content) || ends.size > 2) {
    fail(
      'CONFLICTING_VERSIONS',
      'UNSUPPORTED_FEATURE',
      harvests[1]!.path,
      `${harvests.length} versions of ${first.planId} start on ${from} with different prices; ` +
        'tariff-core records no publication date or supersession, so the correction cannot be ' +
        'told from the version it corrects.',
    );
  }
  if (ends.size === 1) return first;
  if (!ends.has('')) {
    fail(
      'CONFLICTING_VERSIONS',
      'UNSUPPORTED_FEATURE',
      harvests[1]!.path,
      `Versions of ${first.planId} starting on ${from} end on different dates.`,
    );
  }
  const closed = harvests.find((h) => h.to !== undefined)!;
  // Keeping the closed harvest decides which price applies after its end (§12.3).
  findings.assumePrice(
    'VERSION_CLOSED_BY_LATER_HARVEST',
    `${closed.path}/effective/to`,
    `Two harvests of ${first.planId} from ${from} differ only by effective.to; the closed one ` +
      `(${versionId(closed, findings)}, to ${closed.to}) is kept. Their upstream content hashes ` +
      'differ, since the hash covers effective.to.',
  );
  return closed;
}

const derivedIds = new WeakSet<TariffCoreVersion>();

function versionId(version: TariffCoreVersion, findings: Findings): string {
  if (version.id !== undefined) return version.id;
  const id = `${version.planId}@${version.from}`;
  if (!derivedIds.has(version)) {
    derivedIds.add(version);
    findings.warn(
      'VERSION_ID_DERIVED',
      'ASSUMPTION',
      `${version.path}/id`,
      `The version has no id; it is labelled ${id} (plan_id@effective.from, without the ` +
        'upstream content hash, which this importer does not recompute).',
    );
  }
  return id;
}

const pricesFeedIn = ({ elements }: ComponentGroup): boolean =>
  elements.some(({ priceComponents }) =>
    priceComponents.some(({ dimension }) => dimension === 'FEED_IN_ENERGY'),
  );

/**
 * One OETM version for a bundled version; for a `pass_through` version, one
 * per effective range of its network tariff, whose groups are added as
 * separate groups (§4.4). A range no supplied network version covers gets a
 * network energy price of `null` (§9.4). Adds the network versions it uses to `used`.
 */
function withNetwork(
  entry: HistoryEntry,
  network: readonly TariffCoreVersion[],
  used: Set<TariffCoreVersion>,
  findings: Findings,
): TariffPlanVersion[] {
  const { version, id, from, to } = entry;
  const own = (f: LocalDate, t: LocalDate | undefined, vid: string, groups: ComponentGroup[]) => ({
    id: vid,
    effective: t === undefined ? { from: f } : { from: f, to: t },
    componentGroups: groups,
  });
  if (version.pricingModel !== 'pass_through') return [own(from, to, id, [...version.groups])];

  const ref = version.networkTariffRef!;
  const matches = network
    .filter((n) => n.id === ref || n.planId === ref)
    .sort((a, b) => Temporal.PlainDate.compare(a.from, b.from));
  for (const n of matches) {
    for (const [field, get] of [
      ['currency', (v: TariffCoreVersion) => v.currency],
      ['timezone', (v: TariffCoreVersion) => v.timeZone],
      ['tax.inclusive', (v: TariffCoreVersion) => v.priceBasis],
    ] as const) {
      if (get(n) !== get(version)) {
        fail(
          'NETWORK_TARIFF_MISMATCH',
          'UNSUPPORTED_FEATURE',
          `${n.path}/${field.split('.')[0]}`,
          `Network tariff ${ref} has ${field} ${get(n)}, the retail version ${get(version)}.`,
        );
      }
    }
  }
  matches.forEach((n, index) => {
    const next = matches[index + 1];
    if (
      next !== undefined &&
      (n.to === undefined || Temporal.PlainDate.compare(n.to, next.from) > 0)
    ) {
      fail(
        'OVERLAPPING_VERSIONS',
        'UNSUPPORTED_FEATURE',
        `${n.path}/effective`,
        `Network tariff versions of ${ref} overlap from ${next.from}.`,
      );
    }
  });

  const inside = (d: LocalDate) =>
    Temporal.PlainDate.compare(d, from) > 0 &&
    (to === undefined || Temporal.PlainDate.compare(d, to) < 0);
  const cuts = [
    ...new Set(
      matches.flatMap((n) => [n.from, ...(n.to === undefined ? [] : [n.to])]).filter(inside),
    ),
  ].sort((a, b) => Temporal.PlainDate.compare(a, b));
  const bounds: (LocalDate | undefined)[] = [from, ...cuts, to];
  const pieces = bounds
    .slice(0, -1)
    .map((start, index) => ({ start: start!, end: bounds[index + 1] }));

  return pieces.map(({ start, end }) => {
    const n = matches.find(
      (m) =>
        Temporal.PlainDate.compare(m.from, start) <= 0 &&
        (m.to === undefined || Temporal.PlainDate.compare(start, m.to) < 0),
    );
    const vid = pieces.length === 1 ? id : `${id}~${start}`;
    if (n === undefined) {
      findings.drop(
        'OTHER',
        'MISSING_DATA',
        `${version.path}/network_tariff_ref`,
        `Version ${id} passes network charges through from ${ref}, which was not supplied for ` +
          `${start} onwards; the network energy price is null (unknown).`,
      );
      return own(start, end, vid, [
        ...version.groups,
        {
          id: 'network-energy',
          composition: 'EXCLUSIVE',
          elements: [
            {
              id: 'network-energy-unknown',
              // A network tariff may also charge or pay the energy injected (two-way tariff).
              priceComponents: [
                { dimension: 'ENERGY', price: null },
                ...(version.groups.some(pricesFeedIn)
                  ? [{ dimension: 'FEED_IN_ENERGY' as const, price: null }]
                  : []),
              ],
            },
          ],
        },
      ]);
    }
    used.add(n);
    findings.warn(
      'NETWORK_TARIFF_ADDED',
      'ASSUMPTION',
      `${version.path}/network_tariff_ref`,
      `Version ${vid} adds the prices of network tariff ${n.id ?? n.planId} (${n.from} to ` +
        `${n.to ?? 'open'}) as separate groups: pass_through rates exclude network charges.`,
    );
    return own(start, end, vid, [
      ...version.groups,
      ...n.groups.map((g) => ({
        ...g,
        id: `network-${g.id}`,
        elements: g.elements.map((e) => ({ ...e, id: `network-${e.id}` })),
      })),
    ]);
  });
}

function provenance(
  planId: string,
  history: readonly HistoryEntry[],
  network: readonly TariffCoreVersion[],
): TariffPlanProvenance {
  const latest = history.at(-1)!.version;
  const url = latest.source?.['url'];
  const retrievedAt = latest.source?.['retrieved_at'];
  const notes = [
    'tariff-core states no licence for plan data (its MIT licence covers the software); the ' +
      'source feed may.',
    ...history.flatMap(({ version, id }) => [
      ...(version.source === undefined ? [] : [`${id} source: ${JSON.stringify(version.source)}.`]),
      ...version.notes.map((note) => `${id} ${note}`),
    ]),
    ...network.map(
      (n) => `Network tariff ${n.id ?? n.planId} source: ${JSON.stringify(n.source ?? null)}.`,
    ),
  ];
  return {
    format: TARIFF_CORE_PLAN_FORMAT,
    sourceId: planId,
    ...(typeof url === 'string' && URL.canParse(url) ? { uri: url } : {}),
    ...(typeof retrievedAt === 'string' && isInstant(retrievedAt) ? { retrievedAt } : {}),
    licence: LICENCE_NOT_STATED,
    notes,
  };
}

function isInstant(value: string): boolean {
  try {
    Temporal.Instant.from(value);
    return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value);
  } catch {
    return false;
  }
}
