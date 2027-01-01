// Price selection conformance of the Open Energy Tariff Model v0.1: every
// `price-selection` case of the manifest retains the expected prices from its
// snapshots, or refuses them, whatever the order they are given in.
import { describe, expect, test } from 'vite-plus/test';
import { join, relative } from 'node:path';
import { type ManifestCase, runCase } from '../../scripts/conformance/runner.ts';
import { pivotContext } from '../support/conformance.ts';
import { conformanceDir, jsonFilesIn, readJson } from '../support/fixtures.ts';

type PriceSelectionCase = ManifestCase & {
  readonly input: { readonly snapshots: readonly string[] };
  readonly expect:
    | { readonly prices: string; readonly excluded?: string; readonly conflicts?: string }
    | { readonly rule: string };
};

const manifest = readJson(join(conformanceDir, 'manifest.json')) as {
  readonly cases: readonly ManifestCase[];
};
const cases = manifest.cases.filter((c): c is PriceSelectionCase => c.kind === 'price-selection');

describe('pivot v0.1 price selection conformance manifest', () => {
  test('references every price selection file', () => {
    const referenced = cases.flatMap((c) => [
      ...c.input.snapshots,
      ...('prices' in c.expect
        ? [c.expect.prices, c.expect.excluded ?? [], c.expect.conflicts ?? []].flat()
        : []),
    ]);
    const onDisk = jsonFilesIn(join(conformanceDir, 'price-selection')).map((path) =>
      relative(conformanceDir, path),
    );
    expect(onDisk.length).toBeGreaterThan(0);
    for (const document of onDisk) expect(referenced, document).toContain(document);
  });

  test.each(cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const reversed = { ...c, input: { ...c.input, snapshots: c.input.snapshots.toReversed() } };
    for (const variant of [c, reversed]) {
      const judged = runCase(variant, pivotContext);
      expect(judged.passed, judged.reason).toBe(true);
    }
  });
});
