// Imports every offer of the real Boncourant household file. Skipped unless
// BONCOURANT_HOUSEHOLD_CSV points at a downloaded copy of
// https://boncourant.fr/data/offres-fourniture-electricite/offres-particuliers.csv;
// run it with `bun run test:boncourant-release`.
//
// The file is never vendored: the right to republish its prices is not
// established (docs/sources/boncourant.md). It is replaced every week, so the
// counts are only checked on the copy they were measured on.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import { toConversionReport, validatePivotSemantics } from '../../src/index.ts';
import {
  boncourantReportSource,
  importSurveyedOffer,
} from '../../src/importers/boncourant/import-offer.ts';
import { readSurvey, Refusal } from '../../src/importers/boncourant/survey.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const assetPath = process.env.BONCOURANT_HOUSEHOLD_CSV;

/** The copy downloaded on 2026-12-29, whose last reading is 2026-12-27. */
const MEASURED = {
  sha256: 'a804b948d097a04dea302e70d692b3c1b011af325a57c75c5968a059ee74c518',
  counts: {
    rows: 35719,
    offers: 5322,
    versions: 10555,
    PARTIAL: 4120,
    NO_ENERGY_PRICE: 1202,
    EFFECTIVE_DATES_FROM_READINGS: 4120,
    TIME_ZONE_FROM_FORMAT: 4120,
    PRICE_TYPE_NOT_STATED: 4120,
    PRICE_NOT_STATED: 92,
    CONTRACT_TIME_BANDS: 2168,
    GREEN_SHARE_NOT_CARRIED: 4120,
    REGULATED_COMPARISON_NOT_CARRIED: 4120,
    REUSE_AGREEMENT_NOT_SEEN: 4120,
  },
};

describe.skipIf(!assetPath)('Boncourant household file', () => {
  test('gives a valid plan or a documented refusal for every offer', { timeout: 300_000 }, () => {
    const bytes = readFileSync(assetPath!);
    const survey = readSurvey(bytes.toString('utf8'));
    const counts: Record<string, number> = { rows: 0, offers: survey.offers.size };
    const count = (key: string) => (counts[key] = (counts[key] ?? 0) + 1);

    for (const { selection, rows } of survey.offers.values()) {
      counts['rows']! += rows.length;
      try {
        const result = importSurveyedOffer(survey, selection, {});
        const plan = schemaValid('tariff-plan', result.data);
        const report = schemaValid(
          'conversion-report',
          toConversionReport(result, boncourantReportSource(selection)),
        );
        expect(validatePivotSemantics({ plan, report }, consumer)).toEqual([]);
        count(report.status);
        for (const code of new Set(report.findings.map((f) => f.code))) count(code);
        // Every reading is in one version, with the prices of its row.
        for (const row of rows) {
          const version = plan.versions.filter(
            ({ effective }) => effective.from! <= row.date && row.date < effective.to!,
          );
          expect(version).toHaveLength(1);
          const prices = version[0]!.componentGroups.flatMap(({ elements }) =>
            elements.map((element) => element.priceComponents[0]!.price ?? ''),
          );
          const energy =
            selection.option === 'base'
              ? [row.value('prix_kwh_base_ttc_eur')]
              : [row.value('prix_kwh_hp_ttc_eur'), row.value('prix_kwh_hc_ttc_eur')];
          expect(prices).toEqual([...energy, row.value('abonnement_mensuel_ttc_eur')]);
        }
        counts['versions'] = (counts['versions'] ?? 0) + plan.versions.length;
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        expect(error.finding.code).toBe('NO_ENERGY_PRICE');
        count(error.finding.code);
      }
    }

    console.log(counts);
    if (createHash('sha256').update(bytes).digest('hex') === MEASURED.sha256) {
      expect(counts).toEqual(MEASURED.counts);
    }
  });
});
