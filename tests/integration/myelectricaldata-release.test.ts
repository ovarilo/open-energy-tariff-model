// Imports every offer of a downloaded MyElectricalData catalogue. Skipped
// unless MYELECTRICALDATA_OFFERS_JSON names the saved answer of
// https://www.v2.myelectricaldata.fr/api/energy/offers?include_history=true;
// run it with `bun run test:myelectricaldata-release`.
//
// The catalogue is under CC BY 4.0, which does not cover the rights of the suppliers, and changes daily, so it is
// neither vendored nor pinned by a hash. Only the importer's outcome is
// checked: valid reports and plans, and refusals the mapping documents.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import {
  importMyElectricalDataOffer,
  lintTariffPlan,
  type MyElectricalDataOfferKey,
  myElectricalDataReportSource,
  toConversionReport,
  validatePivotSemantics,
} from '../../src/index.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const file = process.env.MYELECTRICALDATA_OFFERS_JSON;

/** Refusals docs/sources/myelectricaldata.md documents for real rows, and nothing else. */
const DOCUMENTED_REFUSALS = [
  'PEAK_DAYS_NOT_STATED',
  'OFFER_HOURS_NOT_STATED',
  'NO_EFFECTIVE_VERSION',
];

/** Assumptions the `conventions` of an answer settle. */
const STATED_BY_CONVENTIONS = [
  'TIME_ZONE_FROM_FORMAT',
  'CURRENCY_FROM_FORMAT',
  'PRICE_BASIS_FROM_FORMAT',
  'TEMPO_HOURS_FROM_FORMAT',
];

interface OfferRow {
  readonly provider_id: string;
  readonly name: string;
  readonly offer_type: string;
  readonly power_kva: number;
}

describe.skipIf(!file)('MyElectricalData catalogue', () => {
  test('every offer imports to a valid plan or a documented refusal', () => {
    const answer = JSON.parse(readFileSync(file!, 'utf8')) as {
      data: OfferRow[];
      conventions?: unknown;
      offer_rules?: readonly Omit<OfferRow, 'power_kva'>[];
    };
    const hasRule = ({ providerId, offerType, name }: MyElectricalDataOfferKey) =>
      (answer.offer_rules ?? []).some(
        (rule) =>
          rule.provider_id === providerId && rule.offer_type === offerType && rule.name === name,
      );
    const keys = new Map<string, MyElectricalDataOfferKey>();
    for (const row of answer.data) {
      const key = {
        providerId: row.provider_id,
        name: row.name,
        offerType: row.offer_type,
        powerKva: row.power_kva,
      };
      keys.set(JSON.stringify(key), key);
    }
    expect(keys.size).toBeGreaterThan(0);
    const statuses: Record<string, number> = {};
    const codes: Record<string, number> = {};
    const lint: Record<string, number> = {};
    // Night offers without a rule are refused without their hours: read them with those of the contract as well.
    const imports = [...keys.values()].flatMap((key) => [
      { key, options: {} },
      ...(key.offerType === 'HC_NUIT_WEEKEND' && !hasRule(key)
        ? [{ key, options: { offPeakHours: 'CONTRACT' as const } }]
        : []),
    ]);
    for (const { key, options } of imports) {
      const result = importMyElectricalDataOffer(answer, key, options);
      const report = toConversionReport(result, myElectricalDataReportSource(key));
      schemaValid('conversion-report', report);
      const stated = Object.keys(options).map((option) => ` with ${option}`);
      const status = `${key.offerType}${stated.join('')} ${result.status}`;
      statuses[status] = (statuses[status] ?? 0) + 1;
      for (const { code } of report.findings) codes[code] = (codes[code] ?? 0) + 1;
      if (result.data === undefined) {
        for (const { code } of report.findings) expect(DOCUMENTED_REFUSALS).toContain(code);
        continue;
      }
      const { plan, contract } = result.data;
      schemaValid('tariff-plan', plan);
      schemaValid('contract', contract);
      expect(validatePivotSemantics({ plan, contract, report }, consumer)).toEqual([]);
      // Shown, not pinned: the catalogue changes daily.
      for (const code of new Set(lintTariffPlan(plan).map((f) => f.code))) {
        lint[code] = (lint[code] ?? 0) + 1;
      }
    }
    if (answer.conventions !== undefined) {
      const { conventions: _, ...unstated } = answer;
      for (const key of keys.values()) {
        const [stated, assumed] = [answer, unstated].map((source) =>
          importMyElectricalDataOffer(source, key),
        );
        // `conventions` settles assumptions, and changes neither the plan nor another finding.
        expect(stated?.data).toEqual(assumed?.data);
        const settled = (assumed?.classifiedWarnings ?? []).filter(
          (finding) => !STATED_BY_CONVENTIONS.includes(finding.code),
        );
        expect(stated?.classifiedWarnings ?? []).toEqual(settled);
      }
    }
    console.log({ offers: keys.size, statuses, codes, lint });
  }, 120_000);
});
