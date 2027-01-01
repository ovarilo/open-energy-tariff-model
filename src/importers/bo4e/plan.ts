import {
  LICENCE_NOT_STATED,
  SPEC_VERSION,
  type PriceBasis,
  type TariffPlanProvenance,
} from '../../domain/pivot-common.ts';
import { canonicalJson } from '../../domain/identity.ts';
import { contextFromCaller } from '../../domain/stated-context.ts';
import { provenanceOptionViolation } from '../../domain/provenance-options.ts';
import type {
  Applicability,
  TariffPlan,
  TariffPlanProvider,
  TariffPlanVersion,
} from '../../domain/tariff-plan.ts';
import {
  fail,
  optionalString,
  pointer,
  recordAt,
  isSet,
  type Bo4eImportOptions,
  type Findings,
} from './common.ts';

/** Plan identity, offer name and provider read from a BO4E `Tarifinfo`-like object. */
export interface PlanHeader {
  readonly id: string;
  readonly name: string;
  readonly provider?: TariffPlanProvider;
}

/**
 * Reads `_id`, `bezeichnung`, `anbietername` and `anbieter`. BO4E mandates
 * no tariff identifier, so the plan id is the caller's `planId` or `_id`.
 */
export function headerOf(
  document: Record<string, unknown>,
  path: string,
  options: Bo4eImportOptions,
  fallbackName?: string,
): PlanHeader {
  const id = options.planId ?? optionalString(document._id, pointer(path, '_id'));
  if (id === undefined || id === '') {
    fail(
      ['MISSING_PLAN_ID', 'MISSING_DATA'],
      'BO4E mandates no tariff identifier: pass options.planId or set _id.',
      pointer(path, '_id'),
    );
  }
  const name = optionalString(document.bezeichnung, pointer(path, 'bezeichnung')) ?? fallbackName;
  if (name === undefined || name === '') {
    fail(
      ['MISSING_NAME', 'MISSING_DATA'],
      'The tariff has no bezeichnung to name the offer.',
      pointer(path, 'bezeichnung'),
    );
  }
  const providerName = optionalString(document.anbietername, pointer(path, 'anbietername'));
  const anbieter = isSet(document.anbieter)
    ? recordAt(document.anbieter, pointer(path, 'anbieter'))
    : undefined;
  const providerId =
    anbieter === undefined
      ? undefined
      : optionalString(anbieter.rollencodenummer, pointer(path, 'anbieter', 'rollencodenummer'));
  const provider: TariffPlanProvider | undefined =
    providerName === undefined
      ? undefined
      : { ...(providerId === undefined ? {} : { id: providerId }), name: providerName };
  return { id, name, ...(provider === undefined ? {} : { provider }) };
}

/** Time zone and price basis of a standard BO4E document: caller-supplied or refused. */
export function statedContext(
  options: Bo4eImportOptions,
  findings: Findings,
): { readonly timeZone: string; readonly priceBasis: PriceBasis } {
  const { timeZone, priceBasis } = options;
  if (timeZone === undefined) {
    fail(
      ['TIME_ZONE_NOT_STATED', 'MISSING_DATA'],
      'BO4E carries fixed UTC offsets only, no IANA zone: pass options.timeZone.',
    );
  }
  if (priceBasis === undefined) {
    fail(
      ['PRICE_BASIS_NOT_STATED', 'MISSING_DATA'],
      'BO4E prices state no tax basis (Preisgarantietyp scopes a guarantee, not the prices): ' +
        'pass options.priceBasis.',
    );
  }
  for (const [field, value] of [
    ['timeZone', timeZone],
    ['priceBasis', priceBasis],
  ] as const) {
    const { code, detail } = contextFromCaller(field, value, 'BO4E document');
    findings.warn(code, '', detail);
  }
  return { timeZone, priceBasis };
}

export function assertNoOverlap(versions: readonly TariffPlanVersion[]): void {
  versions.forEach((version, index) => {
    const next = versions[index + 1];
    if (next === undefined) return;
    const end = version.effective.to;
    if (end === undefined || Temporal.PlainDate.compare(end, next.effective.from) > 0) {
      fail(
        ['OVERLAPPING_VERSIONS', 'UNSUPPORTED_FEATURE'],
        `Price periods overlap: ${version.id} and ${next.id}.`,
      );
    }
  });
}

export function buildPlan(
  header: PlanHeader,
  context: {
    readonly timeZone: string;
    readonly priceBasis: PriceBasis;
    readonly priceScope?: TariffPlan['priceScope'];
  },
  versions: readonly TariffPlanVersion[],
  provenance: Omit<TariffPlanProvenance, 'licence' | 'uri' | 'retrievedAt'>,
  options: Bo4eImportOptions,
  eligibility: readonly StatedFields[],
  findings: Findings,
): TariffPlan {
  const violation = provenanceOptionViolation(options);
  if (violation !== undefined) fail([violation.code, violation.category], violation.detail);
  const sorted = [...versions].sort((a, b) => a.effective.from.localeCompare(b.effective.from));
  assertNoOverlap(sorted);
  return {
    specVersion: SPEC_VERSION,
    id: header.id,
    ...(header.provider === undefined ? {} : { provider: header.provider }),
    name: header.name,
    currency: 'EUR',
    timeZone: context.timeZone,
    priceBasis: context.priceBasis,
    ...(context.priceScope === undefined ? {} : { priceScope: context.priceScope }),
    calendarReferences: [],
    ...applicabilityAsText(eligibility, findings),
    versions: sorted,
    provenance: {
      ...provenance,
      ...(options.uri === undefined ? {} : { uri: options.uri }),
      ...(options.retrievedAt === undefined ? {} : { retrievedAt: options.retrievedAt }),
      licence: options.licence ?? LICENCE_NOT_STATED,
    },
  };
}

/** An object of the source that may restrict who holds the offer, and where it is. */
export interface StatedFields {
  readonly path: string;
  readonly record: Record<string, unknown>;
}

const ELIGIBILITY_FIELDS = [
  'kundentyp',
  'kundentypen',
  'tarifeinschraenkung',
  'regionszeitscheiben',
] as const;

/**
 * The restrictions on customers and regions, which the importer does not map: as
 * `OTHER` criteria with the value of the source, its object members sorted, so
 * that the plan does not pass for one open to everyone and the reader can tell
 * what it requires (§4.10).
 */
function applicabilityAsText(
  objects: readonly StatedFields[],
  findings: Findings,
): { readonly applicability?: Applicability } {
  const requires = objects.flatMap(({ path, record }) =>
    ELIGIBILITY_FIELDS.filter((field) => isSet(record[field])).map((field) => {
      const at = pointer(path, field);
      findings.warnings.push({
        code: 'APPLICABILITY_AS_TEXT',
        category: 'DISPLAY_FIELD',
        path: at,
        detail: 'The importer does not map this restriction: it is kept as an OTHER criterion.',
      });
      return {
        type: 'OTHER' as const,
        description: `As the source states in ${at}: ${canonicalJson(record[field])}`,
      };
    }),
  );
  return requires.length === 0 ? {} : { applicability: { requires } };
}
