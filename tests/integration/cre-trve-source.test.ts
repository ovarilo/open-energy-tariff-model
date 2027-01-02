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
import { calendarFixtureSnapshot, type CalendarFixture } from '../../scripts/calendar-fixture.ts';
import {
  creTrveReportSource,
  importCreTrveTariff,
  resolvePlan,
  toConversionReport,
  validatePivotSemantics,
  type CreTrveSelection,
  type TariffPlan,
} from '../../src/index.ts';
import { CRE_FILES, type CreRow, parseCreCsv } from '../support/cre-source.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const dataDir = process.env.CRE_DATA_DIR;
const SUFFIX = { TAX_EXCLUDED: 'HT', TAX_INCLUDED: 'TTC' } as const;
/** The colours of the calendar, as the columns of the CRE name them. */
const TEMPO_COLOURS = { BLUE: 'Bleu', WHITE: 'Blanc', RED: 'Rouge' } as const;
const tempoDay = (day: string, colour: string): CalendarFixture => ({
  calendar: 'FR_TEMPO',
  timeZone: 'Europe/Paris',
  days: { [day]: colour },
  provenance: { sourceId: 'synthetic', retrievedAt: '2026-11-30', licence: 'CC0-1.0' },
});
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

  const bothBases = (option: CreTrveSelection['option'], powers: readonly string[]) =>
    powers.flatMap((subscribedPowerKva) =>
      (['TAX_EXCLUDED', 'TAX_INCLUDED'] as const).map((priceBasis): CreTrveSelection => ({
        option,
        subscribedPowerKva,
        priceBasis,
      })),
    );

  /** The plan of a selection and its rows, which follow each other without a hole. */
  const planAndRows = (selection: CreTrveSelection) => {
    const file = selection.option === 'BASE' ? CRE_FILES.base : CRE_FILES.tempo;
    const bytes = readFileSync(join(dataDir!, file));
    const rows = parseCreCsv(bytes).filter(
      (row) => row['P_SOUSCRITE'] === selection.subscribedPowerKva,
    );
    const { plan, unknown } = importAt(selection, bytes);
    expect(plan.versions).toHaveLength(rows.length);
    plan.versions.slice(1).forEach((version, i) => {
      expect(plan.versions[i]!.effective.to).toBe(version.effective.from);
    });
    return { plan, rows, unknown };
  };

  /** The first day of a row, resolved with a colour when the plan needs one. */
  const firstDayOf = (row: CreRow, plan: TariffPlan, colour?: string) => {
    const day = Temporal.PlainDate.from(row['DATE_DEBUT']!.split('/').reverse().join('-'));
    const tariffDay = day.toString();
    return resolvePlan({
      plan,
      observations:
        colour === undefined ? [] : [calendarFixtureSnapshot(tempoDay(tariffDay, colour))],
      period: { fromTariffDay: tariffDay, toTariffDay: day.add({ days: 1 }).toString() },
    }).data!;
  };

  test.each(bothBases('BASE', ['3', '6', '9', '12', '15']))(
    'Base, $subscribedPowerKva kVA, $priceBasis',
    (selection) => {
      const { plan, rows, unknown } = planAndRows(selection);
      expect(unknown).toEqual([]);
      const suffix = SUFFIX[selection.priceBasis];
      for (const row of rows) {
        const schedule = firstDayOf(row, plan);
        expect(schedule.intervals.map(({ pricePerKwh }) => pricePerKwh)).toEqual([
          point(row[`PART_VARIABLE_${suffix}`]),
        ]);
        expect(schedule.subscriptions.map(({ price, period }) => [price, period])).toEqual([
          [point(row[`PART_FIXE_${suffix}`]), 'YEAR'],
        ]);
      }
    },
  );

  test.each(bothBases('TEMPO', ['6', '9', '12', '15', '18', '24', '30', '36']))(
    'Tempo, $subscribedPowerKva kVA, $priceBasis',
    (selection) => {
      const { plan, rows, unknown } = planAndRows(selection);
      const suffix = SUFFIX[selection.priceBasis];
      // The rows before February 2023 have no price at 6 kVA.
      const empty = rows.filter((row) => row['PART_FIXE_HT'] === '');
      expect(empty).toHaveLength(selection.subscribedPowerKva === '6' ? 12 : 0);
      // The six prices and the subscription.
      expect(unknown).toHaveLength(empty.length === 0 ? 0 : 7);
      for (const row of rows) {
        for (const [colour, name] of Object.entries(TEMPO_COLOURS)) {
          const schedule = firstDayOf(row, plan, colour);
          const offPeak = point(row[`PART_VARIABLE_HC${name}_${suffix}`]);
          const peak = point(row[`PART_VARIABLE_HP${name}_${suffix}`]);
          expect(
            schedule.intervals.map(({ startTime, pricePerKwh }) => [startTime, pricePerKwh]),
          ).toEqual(
            empty.includes(row)
              ? []
              : [
                  ['06:00', peak],
                  ['22:00', offPeak],
                  ['00:00', offPeak],
                ],
          );
          expect(schedule.subscriptions[0]!.price).toBe(point(row[`PART_FIXE_${suffix}`]));
        }
      }
    },
  );
});
