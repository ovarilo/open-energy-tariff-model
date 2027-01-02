// Imports every entry of a local open-energy-tariffs checkout. Skipped unless
// OPEN_ENERGY_TARIFFS_DIR points at a clone of
// https://github.com/botts7/open-energy-tariffs; run it with
// `bun run test:open-energy-tariffs-release`.
//
// The catalogue is never vendored: most entries are under `meta.license`
// "other". Only the importer's outcome is checked: every entry gives a valid
// report, every plan is schema- and semantically valid, and every refusal is
// one the mapping documents (docs/sources/open-energy-tariffs.md).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

/** Revision the counts below are measured at (docs/sources/open-energy-tariffs.md). */
const PINNED_REVISION = 'c10e49107b6306892910919bbe4552df1d748a49';

/** Refusals the mapping documents, and nothing else. */
const DOCUMENTED_REFUSALS = new Set([
  'TIME_ZONE_NOT_STATED',
  'TIME_ZONE_UNKNOWN',
  'DEFAULT_SCHEDULE_NOT_MAPPED',
]);

/** Daily supply charge of each EDF Tempo entry at the pin, by meta.id. */
const TEMPO_SUPPLY = {
  'fr-enedis-edf-tarif-bleu-tempo-6-kva': '0.520493952',
  'fr-enedis-edf-tarif-bleu-tempo-9-kva': '0.650256491',
  'fr-enedis-edf-tarif-bleu-tempo-12-kva': '0.775923357',
  'fr-enedis-edf-tarif-bleu-tempo-15-kva': '0.891178845',
  'fr-enedis-edf-tarif-bleu-tempo-18-kva': '1.012290408',
  'fr-enedis-edf-tarif-bleu-tempo-24-kva': '1.261395366',
  'fr-enedis-edf-tarif-bleu-tempo-30-kva': '1.513644168',
  'fr-enedis-edf-tarif-bleu-tempo-36-kva': '1.778147061',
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

/** A basis for the entries that state none: one that contradicts an entry is refused. */
function statedBasis(entry: unknown): { priceBasis?: 'TAX_INCLUDED' } {
  const { taxBasis } = (entry as { meta: { taxBasis?: string } }).meta;
  return taxBasis === undefined ? { priceBasis: 'TAX_INCLUDED' } : {};
}

/** The record an entry names, or nothing when it names none. */
function providerRecord(entry: unknown): { providerRecord?: unknown } {
  const id = (entry as { meta: { providerId?: string } }).meta.providerId;
  if (id === undefined) return {};
  const file = join(checkout!, 'providers', id.slice(0, 2).toUpperCase(), `${id.slice(3)}.json`);
  expect(existsSync(file), file).toBe(true);
  return { providerRecord: JSON.parse(readFileSync(file, 'utf8')) };
}

describe.skipIf(!checkout)('open-energy-tariffs checkout', () => {
  // The body of a skipped describe still runs while tests are collected.
  const files = checkout === undefined ? [] : entries(join(checkout, 'tariffs'));

  test('the checkout is at the pinned revision, without local changes', () => {
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', checkout!, ...args], { encoding: 'utf8' }).trim();
    expect(git('rev-parse', 'HEAD')).toBe(PINNED_REVISION);
    expect(git('status', '--porcelain', '--', 'tariffs', 'providers')).toBe('');
  });

  test('every entry imports to a valid plan or a documented refusal', () => {
    expect(files.length).toBeGreaterThan(0);
    const statuses: Record<string, number> = {};
    const codes: Record<string, number> = {};
    const refusals: Record<string, number> = {};
    const lint: Record<string, number> = {};
    const mixes = { plan: 0, provider: 0 };
    const indices = new Map<string, string>();
    for (const file of files) {
      const entry: unknown = JSON.parse(readFileSync(file, 'utf8'));
      const result = importOpenEnergyTariffsEntry(entry, {
        ...statedBasis(entry),
        ...providerRecord(entry),
      });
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
      if (result.data.energyMixes !== undefined) mixes.plan += 1;
      const { tariff, meta } = entry as {
        tariff: { indices?: { id: string }[] };
        meta: { timezone?: string };
      };
      // One id is one index in the whole catalogue, which the ids of the plans rely on.
      for (const index of tariff.indices ?? []) {
        const definition = JSON.stringify([index, meta.timezone]);
        expect(indices.get(index.id) ?? definition, file).toBe(definition);
        indices.set(index.id, definition);
      }
      if (result.data.provider?.energyMixes !== undefined) mixes.provider += 1;
      for (const code of new Set(lintTariffPlan(result.data).map((f) => f.code))) {
        lint[code] = (lint[code] ?? 0) + 1;
      }
    }
    console.info(JSON.stringify({ entries: files.length, statuses, codes, refusals, lint, mixes }));
    // Measured at PINNED_REVISION; another checkout changes them.
    expect({ entries: files.length, statuses, refusals, lint, mixes }).toEqual({
      entries: 19_081,
      statuses: { LOSSLESS: 6_699, PARTIAL: 12_347, UNSUPPORTED: 35 },
      refusals: { TIME_ZONE_NOT_STATED: 35 },
      // Plans per linter rule (docs/lint.md).
      lint: {},
      // Plans that carry their own mix, or that of their supplier.
      mixes: { plan: 20, provider: 22 },
    });
  }, 120_000);

  test('the eight EDF Tempo entries, and no other daytype entry, import LOSSLESS', () => {
    const results = files
      .map((file) => JSON.parse(readFileSync(file, 'utf8')) as { tariff: { kind: string } })
      .filter((entry) => entry.tariff.kind === 'daytype')
      .map((entry) => importOpenEnergyTariffsEntry(entry, statedBasis(entry)));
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
