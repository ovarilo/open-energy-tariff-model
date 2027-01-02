// Resolution conformance of the Open Energy Tariff Model v0.1: every `resolution`
// case of the manifest resolves schema-valid documents with `resolvePlan`
// and gets exactly the expected resolved schedule, or a refusal.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { runCase } from '../../scripts/conformance/runner.ts';
import {
  type PivotDocumentKind,
  priceIndexSnapshotHash,
  resolvePlan,
  SEMANTIC_RULE_CODES,
  type SemanticRuleCode,
  toConversionReport,
  SPEC_VERSION,
  validatePivotDocument,
  validatePivotSemantics,
} from '../../src/index.ts';
import { pivotContext } from '../support/conformance.ts';
import { conformanceDir, jsonFilesIn, readJson } from '../support/fixtures.ts';

interface ResolutionCase {
  readonly id: string;
  readonly kind: 'resolution';
  readonly input: {
    readonly tariffPlan: string;
    readonly contract?: string;
    readonly complementaryPlans?: readonly string[];
    readonly observations: readonly string[];
    readonly publicHolidayCalendars?: readonly string[];
    readonly priceIndexSnapshots?: readonly string[];
    readonly period: { readonly fromTariffDay: string; readonly toTariffDay: string };
  };
  readonly consumer?: { readonly implementedExtensions?: readonly string[] };
  readonly expect:
    | { readonly schedule: string }
    | { readonly refused: true; readonly rule: SemanticRuleCode };
}

const consumer = { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] } as const;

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
  ...(c.input.complementaryPlans ?? []),
  ...c.input.observations,
  ...(c.input.publicHolidayCalendars ?? []),
  ...(c.input.priceIndexSnapshots ?? []),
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

  // Reference only: the manifest compares schedules, not findings.
  test('resolution/unknown-subscription-price reports the null price in a PARTIAL report', () => {
    const id = 'resolution/unknown-subscription-price';
    const c = resolutionCases.find((r) => r.id === id);
    if (c === undefined) throw new Error(`${id} is not in the manifest`);
    const result = resolvePlan({
      plan: load('tariff-plan', c.input.tariffPlan),
      observations: [],
      period: c.input.period,
    });
    const report = toConversionReport(result, {
      format: 'open-energy-tariff-model',
      sourceId: id,
      licence: 'CC0-1.0',
    });
    expect(report.status).toBe('PARTIAL');
    expect(report.findings.map(({ code, category }) => ({ code, category }))).toEqual([
      { code: 'UNKNOWN_SUBSCRIPTION_PRICE', category: 'MISSING_DATA' },
    ]);
    expect(validatePivotDocument('conversion-report', report)).toMatchObject({ ok: true });
  });

  test('every indexed schedule is resolved again from the snapshots it lists', () => {
    const indexed = resolutionCases.filter(
      (c) => 'schedule' in c.expect && c.input.priceIndexSnapshots !== undefined,
    );
    expect(indexed.length).toBeGreaterThan(0);
    for (const c of indexed) {
      const { schedule } = c.expect as { readonly schedule: string };
      const { priceIndexSnapshotIds = [] } = load('resolved-schedule', schedule);
      const listed = c.input.priceIndexSnapshots!.filter((p) =>
        priceIndexSnapshotIds.includes(priceIndexSnapshotHash(load('price-index-snapshot', p))),
      );
      const replay = { ...c, input: { ...c.input, priceIndexSnapshots: listed } };
      const judged = runCase(replay, pivotContext);
      expect(judged.passed, `${c.id}: ${judged.reason}`).toBe(true);
    }
  });

  test.each(resolutionCases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    // Portable judgement: normalised schedule under JCS, or refusal by code.
    const judged = runCase(c, pivotContext);
    expect(judged.passed, judged.reason).toBe(true);
    // Reference only, stricter: the schedule as produced, gap details included.
    if ('schedule' in c.expect) {
      const schedule = load('resolved-schedule', c.expect.schedule);
      expect(judged.actual).toEqual(schedule);
      expect(validatePivotSemantics({ schedule }, consumer)).toEqual([]);
      // What the resolver accepts for a period, the validator accepts for the same use.
      const { tariffPlan, contract, complementaryPlans, period } = c.input;
      const use = {
        plan: load('tariff-plan', tariffPlan),
        ...(contract === undefined ? {} : { contract: load('contract', contract) }),
        ...(complementaryPlans === undefined
          ? {}
          : { complementaryPlans: complementaryPlans.map((p) => load('tariff-plan', p)) }),
        usagePeriod: period,
      };
      expect(validatePivotSemantics(use, consumer)).toEqual([]);
    }
  });
});
