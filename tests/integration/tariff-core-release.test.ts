// Imports the plan sample that tariff-core ships in its package. Skipped unless
// TARIFF_CORE_PLAN_JSON points at a downloaded copy of
// `src/tariff_core/data/origin_ergon.json` at revision
// 28e9335d6dd9eecdf7fa384ceb9141db8d6a746d; run it with
// `bun run test:tariff-core-release`.
//
// The file is never vendored: tariff-core's MIT licence covers its software and
// states nothing about the plan data, which comes from the Australian CDR feed.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import { resolvePlan, toConversionReport, validatePivotSemantics } from '../../src/index.ts';
import {
  importTariffCorePlan,
  tariffCoreReportSource,
} from '../../src/importers/tariff-core/index.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const assetPath = process.env.TARIFF_CORE_PLAN_JSON;

/** SHA-256 of `src/tariff_core/data/origin_ergon.json` at 28e9335. */
const SAMPLE_SHA256 = 'f75a820c019e0c5a25b71982efd6990ad98e51d9787b989eba9850924e1bcb53';

describe.skipIf(!assetPath)('tariff-core packaged plan sample', () => {
  test('imports as a PARTIAL plan that resolves a whole day without gaps', () => {
    const bytes = readFileSync(assetPath!);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(SAMPLE_SHA256);
    const result = importTariffCorePlan(JSON.parse(bytes.toString('utf8')));

    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures.map((f) => [f.code, f.path])).toEqual([
      ['OTHER', '/components/4'],
      ['OTHER', '/components/5'],
      ['NON_ENERGY_DIMENSION', '/components/6'],
    ]);
    const plan = schemaValid('tariff-plan', result.data);
    const report = schemaValid(
      'conversion-report',
      toConversionReport(result, tariffCoreReportSource(plan)),
    );
    expect(validatePivotSemantics({ plan, report }, consumer)).toEqual([]);
    expect(plan.versions.map((v) => v.id)).toEqual([
      'au:cdr:ORI1161031MRE3@EME@2026-10-01#3fa1c2d9',
    ]);

    const schedule = resolvePlan({
      plan,
      observations: [],
      period: { fromTariffDay: '2026-10-07', toTariffDay: '2026-10-08' },
    }).data!;
    expect(schedule.gaps).toEqual([]);
    expect(new Set(schedule.intervals.map((i) => i.pricePerKwh))).toEqual(
      new Set(['0.36955', '0.2895', '0.229']),
    );
  });
});
