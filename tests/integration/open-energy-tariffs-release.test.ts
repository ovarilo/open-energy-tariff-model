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
  lintTariffPlan,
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

/** Daily supply charge of each EDF Tempo entry at the pin, by meta.id. */
const TEMPO_SUPPLY = {
  'fr-enedis-edf-tarif-bleu-tempo-6-kva': '0.52049',
  'fr-enedis-edf-tarif-bleu-tempo-9-kva': '0.65026',
  'fr-enedis-edf-tarif-bleu-tempo-12-kva': '0.77592',
  'fr-enedis-edf-tarif-bleu-tempo-15-kva': '0.89118',
  'fr-enedis-edf-tarif-bleu-tempo-18-kva': '1.01229',
  'fr-enedis-edf-tarif-bleu-tempo-24-kva': '1.2614',
  'fr-enedis-edf-tarif-bleu-tempo-30-kva': '1.51364',
  'fr-enedis-edf-tarif-bleu-tempo-36-kva': '1.77815',
};
const OFF_PEAK = '00:00-06:00,22:00-24:00';
const PEAK = '06:00-22:00';
/** Colour, windows and rate, the same for every subscribed power at the pin. */
const TEMPO_ENERGY = [
  ['BLUE', OFF_PEAK, '0.1356'],
  ['BLUE', PEAK, '0.1654'],
  ['WHITE', OFF_PEAK, '0.1536'],
  ['WHITE', PEAK, '0.1921'],
  ['RED', OFF_PEAK, '0.1615'],
  ['RED', PEAK, '0.7295'],
];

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
    const lint: Record<string, number> = {};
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
      for (const code of new Set(lintTariffPlan(result.data).map((f) => f.code))) {
        lint[code] = (lint[code] ?? 0) + 1;
      }
    }
    console.info(JSON.stringify({ entries: files.length, statuses, codes, refusals, lint }));
    // Measured at the pinned revision 3d2dafd202e3285ffa4f2dc8ffda46b38aa9d84d
    // (docs/sources/open-energy-tariffs.md); another checkout changes them.
    expect({ entries: files.length, statuses, refusals, lint }).toEqual({
      entries: 11_407,
      statuses: { LOSSLESS: 1_343, PARTIAL: 10_027, UNSUPPORTED: 37 },
      refusals: { TIME_ZONE_NOT_STATED: 35, SEASONAL_RATES: 2 },
      // Plans per linter rule (docs/lint.md).
      lint: { NEAR_ZERO_PRICE: 76, UNPRICED_TIME: 3 },
    });
  }, 120_000);

  test('the eight EDF Tempo entries, and no other daytype entry, import LOSSLESS', () => {
    const results = files
      .map((file) => JSON.parse(readFileSync(file, 'utf8')) as { tariff: { kind: string } })
      .filter((entry) => entry.tariff.kind === 'daytype')
      .map((entry) => importOpenEnergyTariffsEntry(entry, { priceBasis: 'TAX_INCLUDED' }));
    expect(results.map((r) => r.data?.id).sort()).toEqual(Object.keys(TEMPO_SUPPLY).sort());
    for (const { status, data } of results) {
      const plan = data!;
      expect(status, plan.id).toBe('LOSSLESS');
      expect(plan).toMatchObject({
        provider: { name: 'EDF' },
        currency: 'EUR',
        timeZone: 'Europe/Paris',
        calendarReferences: [
          { calendarId: 'FR_TEMPO', dayStartsAt: '06:00', values: ['BLUE', 'WHITE', 'RED'] },
        ],
        provenance: { format: 'open-energy-tariffs/v1', sourceId: plan.id },
      });
      expect(plan.provenance.notes?.join(' ')).toContain("Commission de régulation de l'énergie");
      expect(plan.versions).toHaveLength(1);
      const [{ effective, componentGroups }] = plan.versions as [(typeof plan.versions)[number]];
      expect(effective).toEqual({ from: '2026-08-01' });
      const [energy, supply] = componentGroups;
      expect(
        energy!.elements.map(({ conditions, priceComponents }) => [
          conditions?.calendarValue?.value,
          conditions?.timeWindows?.map((w) => `${w.start}-${w.end}`).join(),
          priceComponents[0]!.price,
        ]),
        plan.id,
      ).toEqual(TEMPO_ENERGY);
      expect(supply!.elements[0]!.priceComponents).toEqual([
        {
          dimension: 'SUBSCRIPTION',
          price: TEMPO_SUPPLY[plan.id as keyof typeof TEMPO_SUPPLY],
          period: 'DAY',
        },
      ]);
    }
  }, 120_000);
});
