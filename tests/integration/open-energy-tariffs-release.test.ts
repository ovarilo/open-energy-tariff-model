// Imports every entry of a local open-energy-tariffs checkout. Skipped unless
// OPEN_ENERGY_TARIFFS_DIR points at a clone of
// https://github.com/botts7/open-energy-tariffs; run it with
// `bun run test:open-energy-tariffs-release`.
//
// The catalogue is never vendored: most entries are under `meta.license`
// "other". Only the importer's outcome is checked: every entry gives a valid
// report, every plan is schema- and semantically valid, and every refusal is
// one the mapping documents (docs/sources/open-energy-tariffs.md).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  importOpenEnergyTariffsEntry,
  openEnergyTariffsReportSource,
  toConversionReport,
  validatePivotSemantics,
} from '../../src/index.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const checkout = process.env.OPEN_ENERGY_TARIFFS_DIR;

/** Refusals the mapping documents, and nothing else. */
const DOCUMENTED_REFUSALS = new Set([
  'TIME_ZONE_NOT_STATED',
  'TIME_ZONE_UNKNOWN',
  'SEASONAL_RATES',
  'CONSUMPTION_TIERS',
]);

function entries(directory: string): string[] {
  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => join(directory, name));
}

describe.skipIf(!checkout)('open-energy-tariffs checkout', () => {
  // The body of a skipped describe still runs while tests are collected.
  const files = checkout === undefined ? [] : entries(join(checkout, 'tariffs'));

  test('every entry imports to a valid plan or a documented refusal', () => {
    expect(files.length).toBeGreaterThan(0);
    const statuses: Record<string, number> = {};
    const codes: Record<string, number> = {};
    const refusals: Record<string, number> = {};
    for (const file of files) {
      const entry: unknown = JSON.parse(readFileSync(file, 'utf8'));
      const result = importOpenEnergyTariffsEntry(entry, { priceBasis: 'TAX_INCLUDED' });
      const report = toConversionReport(result, openEnergyTariffsReportSource(entry));
      schemaValid('conversion-report', report);
      statuses[result.status] = (statuses[result.status] ?? 0) + 1;
      for (const finding of report.findings) {
        codes[finding.code] = (codes[finding.code] ?? 0) + 1;
      }
      if (result.data === undefined) {
        expect(report.findings.map((f) => f.code)).toSatisfy((found: string[]) =>
          found.every((code) => DOCUMENTED_REFUSALS.has(code)),
        );
        for (const finding of report.findings) {
          refusals[finding.code] = (refusals[finding.code] ?? 0) + 1;
        }
        continue;
      }
      schemaValid('tariff-plan', result.data);
      expect(validatePivotSemantics({ plan: result.data, report }, consumer), file).toEqual([]);
    }
    console.info(JSON.stringify({ entries: files.length, statuses, codes, refusals }));
    // The caller's tax basis sets every price (§12.3): no plan can be LOSSLESS.
    expect(statuses.LOSSLESS).toBeUndefined();
    // Measured at the pinned revision 2c18d5bfc0e0cfdf7d0882b05e1f07e1265c42b7
    // (docs/sources/open-energy-tariffs.md); another checkout changes them.
    expect({ entries: files.length, statuses, refusals }).toEqual({
      entries: 10_951,
      statuses: { PARTIAL: 10_914, UNSUPPORTED: 37 },
      refusals: { TIME_ZONE_NOT_STATED: 35, SEASONAL_RATES: 2 },
    });
  }, 120_000);
});
