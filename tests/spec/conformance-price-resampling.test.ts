// Price resampling conformance of the Open Energy Tariff Model v0.1: every
// `price-resampling` case reads schema-valid snapshots and gets exactly the
// expected prices and gaps, or a refusal.
import { describe, expect, test } from 'vite-plus/test';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { runCase } from '../../scripts/conformance/runner.ts';
import { pivotContext } from '../support/conformance.ts';
import { conformanceDir, jsonFilesIn, readJson } from '../support/fixtures.ts';

interface PriceResamplingCase {
  readonly id: string;
  readonly kind: 'price-resampling';
  readonly input: { readonly snapshots: readonly string[] };
  readonly expect: object;
}

const manifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly { readonly kind: string }[];
};
const cases = manifest.cases.filter((c): c is PriceResamplingCase => c.kind === 'price-resampling');

describe('pivot v0.1 price resampling conformance manifest', () => {
  test('references every price case file, and only existing ones', () => {
    const referenced = new Set(cases.flatMap((c) => c.input.snapshots));
    for (const document of referenced)
      expect(existsSync(join(conformanceDir, document)), document).toBe(true);
    for (const path of jsonFilesIn(join(conformanceDir, 'prices')))
      expect(referenced).toContain(relative(conformanceDir, path));
  });

  test.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const judged = runCase(c, pivotContext);
    expect(judged.passed, judged.reason).toBe(true);
  });

  test('a wrong price, a wrong gap and a missed refusal fail', () => {
    const byId = (id: string) => structuredClone(cases.find((c) => c.id === `prices/${id}`)!);
    const wrong = (id: string, expectation: object) =>
      runCase({ ...byId(id), expect: expectation } as PriceResamplingCase, pivotContext).passed;
    expect(wrong('hour-from-quarters', { prices: [], gaps: [] })).toBe(false);
    expect(wrong('hour-with-missing-quarter', { prices: [], gaps: [] })).toBe(false);
    expect(wrong('hour-from-quarters', { refused: true, rule: 'ETP-SEM-074' })).toBe(false);
    expect(wrong('refused-other-currency', { refused: true, rule: 'ETP-SEM-074' })).toBe(false);
    expect(wrong('refused-other-currency', { prices: [], gaps: [] })).toBe(false);
  });
});
