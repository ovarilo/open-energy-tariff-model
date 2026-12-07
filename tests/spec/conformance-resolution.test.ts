// Resolution conformance of the Energy Tariff Pivot v0.1: every `resolution`
// case of the manifest resolves schema-valid documents with `resolvePlan`
// and gets exactly the expected resolved schedule, or a refusal.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  type CalendarObservationSnapshot,
  type Contract,
  type PivotDocumentKind,
  resolvePlan,
  SEMANTIC_RULE_CODES,
  type SemanticRuleCode,
  type TariffPlan,
  validatePivotDocument,
} from '../../src/index.ts';
import { conformanceDir, jsonFilesIn, readJson } from '../support/fixtures.ts';

interface ResolutionCase {
  readonly id: string;
  readonly kind: 'resolution';
  readonly input: {
    readonly tariffPlan: string;
    readonly contract?: string;
    readonly observations: readonly string[];
    readonly period: { readonly fromTariffDay: string; readonly toTariffDay: string };
  };
  readonly consumer?: { readonly implementedExtensions?: readonly string[] };
  readonly expect:
    | { readonly schedule: string }
    | { readonly refused: true; readonly rule: SemanticRuleCode };
}

const manifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly { readonly kind: string }[];
};
const resolutionCases = manifest.cases.filter((c): c is ResolutionCase => c.kind === 'resolution');

/** Reads a case document and fails the case unless it is schema-valid. */
function load<K extends PivotDocumentKind>(kind: K, document: string) {
  const result = validatePivotDocument(kind, readJson(join(conformanceDir, document)));
  expect(result, `${document} is a valid ${kind}`).toMatchObject({ ok: true });
  if (!result.ok) throw new Error(`${document} is not a valid ${kind}`);
  return result.value;
}

const documentsOf = (c: ResolutionCase) => [
  c.input.tariffPlan,
  ...(c.input.contract === undefined ? [] : [c.input.contract]),
  ...c.input.observations,
  ...('schedule' in c.expect ? [c.expect.schedule] : []),
];

describe('pivot v0.1 resolution conformance manifest', () => {
  test('lists resolution cases, at least one refusal among them', () => {
    expect(resolutionCases.length).toBeGreaterThan(0);
    expect(resolutionCases.some((c) => 'refused' in c.expect)).toBe(true);
  });

  test('names the semantic rule of every refusal', () => {
    for (const c of resolutionCases)
      if ('refused' in c.expect) expect(SEMANTIC_RULE_CODES, c.id).toContain(c.expect.rule);
  });

  test('references every resolution case file, and only existing ones', () => {
    const referenced = new Set(resolutionCases.flatMap(documentsOf));
    for (const document of referenced)
      expect(existsSync(join(conformanceDir, document)), document).toBe(true);
    const onDisk = jsonFilesIn(join(conformanceDir, 'resolution')).map((path) =>
      relative(conformanceDir, path),
    );
    for (const document of onDisk) expect(referenced, document).toContain(document);
  });

  test.each(resolutionCases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const plan: TariffPlan = load('tariff-plan', c.input.tariffPlan);
    const contract: Contract | undefined =
      c.input.contract === undefined ? undefined : load('contract', c.input.contract);
    const observations: CalendarObservationSnapshot[] = c.input.observations.map((document) =>
      load('calendar-observation-snapshot', document),
    );
    const result = resolvePlan({
      plan,
      ...(contract === undefined ? {} : { contract }),
      observations,
      period: c.input.period,
      implementedExtensions: c.consumer?.implementedExtensions ?? [],
    });
    if ('refused' in c.expect) {
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      const rule = c.expect.rule;
      expect(
        result.warnings.some((warning) => warning.startsWith(`${rule} `)),
        `a warning carries ${rule}:\n${result.warnings.join('\n')}`,
      ).toBe(true);
      return;
    }
    const expected = load('resolved-schedule', c.expect.schedule);
    expect(result.data, result.warnings.join('\n')).toEqual(expected);
  });
});
