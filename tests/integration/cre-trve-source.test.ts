// Imports the real CRE tables of the regulated tariffs. Skipped unless
// CRE_DATA_DIR points at a directory holding the downloaded files; run it with
// `bun run test:cre-source`, which also runs cre-source.test.ts.
//
// The files are never vendored, and every expected price is read from them at
// run time. cre-source.test.ts checks their sha256.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  creTrveReportSource,
  importCreTrveTariff,
  resolvePlan,
  toConversionReport,
  validatePivotSemantics,
  type CreTrveSelection,
} from '../../src/index.ts';
import { CRE_FILES, parseCreCsv } from '../support/cre-source.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const dataDir = process.env.CRE_DATA_DIR;
const SUFFIX = { TAX_EXCLUDED: 'HT', TAX_INCLUDED: 'TTC' } as const;
const point = (cell: string | undefined) => (cell ? cell.replace(',', '.') : null);

describe.skipIf(!dataDir)('CRE tables through the CRE importer', () => {
  const importAt = (selection: CreTrveSelection, bytes: Buffer) => {
    const csv = bytes.toString('utf8');
    const result = importCreTrveTariff(csv, selection);
    const plan = schemaValid('tariff-plan', result.data);
    const report = schemaValid(
      'conversion-report',
      toConversionReport(result, creTrveReportSource(csv, selection)),
    );
    expect(validatePivotSemantics({ plan, report }, consumer)).toEqual([]);
    // The revision is the sha256 of the downloaded file.
    expect(report.source.revision).toBe(
      `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    );
    expect(report.status).toBe('PARTIAL');
    const unknown = result.classifiedWarnings!.filter(({ code }) => code === 'PRICE_NOT_STATED');
    return { plan, unknown };
  };

  test.each(
    ['3', '6', '9', '12', '15'].flatMap((subscribedPowerKva) =>
      (['TAX_EXCLUDED', 'TAX_INCLUDED'] as const).map((priceBasis): CreTrveSelection => ({
        option: 'BASE',
        subscribedPowerKva,
        priceBasis,
      })),
    ),
  )('Base, $subscribedPowerKva kVA, $priceBasis', (selection) => {
    const bytes = readFileSync(join(dataDir!, CRE_FILES.base));
    const { plan, unknown } = importAt(selection, bytes);
    expect(unknown).toEqual([]);
    const rows = parseCreCsv(bytes).filter(
      (row) => row['P_SOUSCRITE'] === selection.subscribedPowerKva,
    );
    // The history has no hole: one version per row, each starting where the one before ends.
    expect(plan.versions).toHaveLength(rows.length);
    plan.versions.slice(1).forEach((version, i) => {
      expect(plan.versions[i]!.effective.to).toBe(version.effective.from);
    });
    // Each row is found again on its own first day, with its digits.
    const suffix = SUFFIX[selection.priceBasis];
    for (const row of rows) {
      const day = Temporal.PlainDate.from(row['DATE_DEBUT']!.split('/').reverse().join('-'));
      const schedule = resolvePlan({
        plan,
        observations: [],
        period: { fromTariffDay: day.toString(), toTariffDay: day.add({ days: 1 }).toString() },
      }).data!;
      expect(schedule.intervals.map(({ pricePerKwh }) => pricePerKwh)).toEqual([
        point(row[`PART_VARIABLE_${suffix}`]),
      ]);
      expect(schedule.subscriptions.map(({ price, period }) => [price, period])).toEqual([
        [point(row[`PART_FIXE_${suffix}`]), 'YEAR'],
      ]);
    }
  });
});
