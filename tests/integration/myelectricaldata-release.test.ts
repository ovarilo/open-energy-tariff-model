// Imports every offer of a downloaded MyElectricalData catalogue. Skipped
// unless MYELECTRICALDATA_OFFERS_JSON names the saved answer of
// https://www.v2.myelectricaldata.fr/api/energy/offers?include_history=true;
// run it with `bun run test:myelectricaldata-release`.
//
// The catalogue states no licence for its data and changes daily, so it is
// neither vendored nor pinned by a hash. Only the importer's outcome is
// checked: valid reports and plans, and refusals the mapping documents.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import {
  importMyElectricalDataOffer,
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

interface OfferRow {
  readonly provider_id: string;
  readonly name: string;
  readonly offer_type: string;
  readonly power_kva: number;
}

describe.skipIf(!file)('MyElectricalData catalogue', () => {
  test('every offer imports to a valid plan or a documented refusal', () => {
    const answer = JSON.parse(readFileSync(file!, 'utf8')) as { data: OfferRow[] };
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
    for (const key of keys.values()) {
      const result = importMyElectricalDataOffer(answer, key);
      const report = toConversionReport(result, myElectricalDataReportSource(key));
      schemaValid('conversion-report', report);
      const status = `${key.offerType} ${result.status}`;
      statuses[status] = (statuses[status] ?? 0) + 1;
      for (const { code } of report.findings) codes[code] = (codes[code] ?? 0) + 1;
      if (result.data === undefined) {
        for (const { code } of report.findings) expect(DOCUMENTED_REFUSALS).toContain(code);
        continue;
      }
      const { plan, contract } = result.data;
      schemaValid('tariff-plan', plan);
      expect(validatePivotSemantics({ plan, contract, report }, consumer)).toEqual([]);
    }
    console.log({ offers: keys.size, statuses, codes });
  });
});
