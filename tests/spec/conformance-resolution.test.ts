// Resolution conformance of the Energy Tariff Pivot v0.1: every `resolution`
// case of the manifest resolves schema-valid documents with `resolvePlan`
// and gets exactly the expected resolved schedule, or a refusal.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { runCase } from '../../scripts/conformance/runner.ts';
import { referenceImplementation } from '../../scripts/conformance/reference.ts';
import {
  type PivotDocumentKind,
  resolvePlan,
  SEMANTIC_RULE_CODES,
  type SemanticRuleCode,
  toConversionReport,
  validatePivotDocument,
} from '../../src/index.ts';
import { conformanceDir, jsonFilesIn, readJson } from '../support/fixtures.ts';

const context = {
  baseDir: conformanceDir,
  scope: { kind: 'pivot' },
  implementation: referenceImplementation(),
} as const;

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

  // Reference only: section 7.5 asks a resolver to report the SUBSCRIPTION
  // components of the versions it uses; neither the finding code nor its
  // category is normative, so the manifest cannot state them.
  test('resolution/base reports its subscription in a PARTIAL conversion report', () => {
    const c = resolutionCases.find((r) => r.id === 'resolution/base');
    if (c === undefined) throw new Error('resolution/base is not in the manifest');
    const result = resolvePlan({
      plan: load('tariff-plan', c.input.tariffPlan),
      observations: [],
      period: c.input.period,
    });
    const report = toConversionReport(result, {
      format: 'energy-tariff-pivot',
      sourceId: 'resolution/base',
      licence: 'CC0-1.0',
    });
    expect(report.status).toBe('PARTIAL');
    expect(report.findings.map(({ code, category }) => ({ code, category }))).toEqual([
      { code: 'FIXED_SUBSCRIPTION_CHARGE', category: 'UNSUPPORTED_FEATURE' },
    ]);
    expect(validatePivotDocument('conversion-report', report)).toMatchObject({ ok: true });
  });

  test.each(resolutionCases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    // Portable judgement: normalised schedule under JCS, or refusal by code.
    const judged = runCase(c, context);
    expect(judged.passed, judged.reason).toBe(true);
    // Reference only, stricter: the schedule as produced, gap details included.
    if ('schedule' in c.expect)
      expect(judged.actual).toEqual(load('resolved-schedule', c.expect.schedule));
  });
});
