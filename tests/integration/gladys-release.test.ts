// Imports a real Gladys energy-contracts release asset. Skipped unless
// GLADYS_CONTRACTS_JSON points at the downloaded `contracts.json`; run it with
// `bun run test:gladys-release`.
//
// The asset is never vendored: the energy-contracts repository declares no
// licence. Only the importer's output is compared, against the synthetic
// fixture: the same components, applicability and effective ranges, with the
// prices left out (the synthetic prices are invented; the real ones are checked
// against CRE by tests/integration/cre-source.test.ts).
import { createHash } from 'node:crypto';
import { Decimal } from 'decimal.js';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import type { ConversionStatus } from '../../src/domain/conversion.ts';
import type { TariffPlanVersion } from '../../src/domain/tariff-plan.ts';
import {
  GLADYS_V2_FORMAT,
  importGladysContract,
  LICENCE_NOT_STATED,
  toConversionReport,
} from '../../src/index.ts';
import { readFixture } from '../support/fixtures.ts';

const assetPath = process.env.GLADYS_CONTRACTS_JSON;

/** energy-contracts release `v2026-11-18-207bf96`, asset `contracts.json`. */
const RELEASE_SHA256 = 'ecf48d380f3026e1bfbdaff1f40e188900abe1707fb6a63092c849cc8e4d8297';

/** Real release key and the synthetic fixture key of the same contract type. */
const EDF_KEYS = [
  ['edf-base', 'synthetic-base'],
  ['edf-peak-off-peak', 'synthetic-peak-off-peak'],
  ['edf-tempo', 'synthetic-tempo'],
] as const;

/** The versions without their prices, with the source key replaced by `KEY`. */
function shape(versions: readonly TariffPlanVersion[], key: string): unknown {
  return JSON.parse(
    JSON.stringify(versions, (field, value: unknown) =>
      field === 'price' ? undefined : value,
    ).replaceAll(`${key}/`, 'KEY/'),
  );
}

describe.skipIf(!assetPath)('Gladys energy-contracts release asset', () => {
  // The body of a skipped describe still runs while tests are collected.
  const bytes = assetPath === undefined ? Buffer.alloc(0) : readFileSync(assetPath);
  const release: unknown = assetPath === undefined ? {} : JSON.parse(bytes.toString('utf8'));
  const fixture = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');

  test('is the pinned release asset', () => {
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(RELEASE_SHA256);
  });

  test.each(EDF_KEYS)(
    '%s at 6 kVA: the 2026-02-01 and 2026-08-01 versions have the shape of %s',
    (key, syntheticKey) => {
      const real = importGladysContract(release, key, '6');
      const synthetic = importGladysContract(fixture, syntheticKey, '6');
      expect(real.status, real.warnings.join('\n')).toBe('LOSSLESS');
      expect(synthetic.status).toBe('LOSSLESS');

      const latest = real.data!.plan.versions.slice(-2);
      expect(latest.map((version) => version.effective.from)).toEqual(['2026-02-01', '2026-08-01']);
      expect(shape(latest, key)).toEqual(shape(synthetic.data!.plan.versions, syntheticKey));
    },
  );

  test('every key and subscribed power: report the conversion statuses', () => {
    const file = release as Record<string, Record<string, unknown>>;
    const counts: Record<ConversionStatus, number> = { LOSSLESS: 0, PARTIAL: 0, UNSUPPORTED: 0 };
    const reasons = new Set<string>();
    for (const key of Object.keys(file)) {
      for (const kva of Object.keys(file[key] ?? {})) {
        const result = importGladysContract(release, key, kva);
        counts[result.status] += 1;
        if (result.status === 'UNSUPPORTED') {
          for (const warning of result.warnings) reasons.add(warning);
        }
      }
    }
    console.info('Gladys release import statuses', counts);
    console.info('Distinct UNSUPPORTED reasons', [...reasons]);
    // Only the EDF keys are asserted; the others are recorded in fixtures/README.md.
    expect(counts.LOSSLESS).toBeGreaterThanOrEqual(EDF_KEYS.length);
  });
});

// The v2 asset of the same release, `contracts-v2.json`: run with
// GLADYS_CONTRACTS_V2_JSON set too (it is optional for the script).
const v2AssetPath = process.env.GLADYS_CONTRACTS_V2_JSON;

/** energy-contracts release `v2026-11-18-207bf96`, asset `contracts-v2.json`. */
const RELEASE_V2_SHA256 = '9eea2109925f9f539e2f66e3c64e8dba85b75221ba633981c93d484b6fa8fef4';

/** The findings of every v2 template of the release: assumptions, back-fill, display fields. */
const V2_EVERY_TEMPLATE: readonly string[] = [
  'KEY_IS_NOT_A_SUPPLIER',
  'PRICE_BASIS_FROM_FORMAT',
  'DECIMAL_FROM_JSON_NUMBER',
  'LATEST_VERSION_RANGE',
  'DISPLAY_FIELDS_NOT_CARRIED',
  'EFFECTIVE_DATES',
];
/** The findings of the HP/HC and Tempo templates only. */
const V2_SOME_TEMPLATES: readonly string[] = [
  'CONTRACT_TIME_BANDS',
  'TEMPO_CALENDAR_DEFINITION',
  'EXTERNAL_CALENDAR_DEPENDENCY',
];

interface V2Template {
  readonly key: string;
  readonly variant: string;
}

/** The prices of a version per dimension, numerically sorted, as plain decimals. */
function pricesOf(version: TariffPlanVersion): Record<string, string[]> {
  const prices: Record<string, string[]> = { ENERGY: [], SUBSCRIPTION: [] };
  for (const group of version.componentGroups) {
    for (const element of group.elements) {
      for (const component of element.priceComponents) {
        prices[component.dimension]!.push(new Decimal(component.price ?? 'NaN').toString());
      }
    }
  }
  for (const list of Object.values(prices)) list.sort((a, b) => new Decimal(a).cmp(b));
  return prices;
}

describe.skipIf(!v2AssetPath)('Gladys energy-contracts release asset, v2', () => {
  const bytes = v2AssetPath === undefined ? Buffer.alloc(0) : readFileSync(v2AssetPath);
  const release: unknown =
    v2AssetPath === undefined ? { templates: [] } : JSON.parse(bytes.toString('utf8'));
  const templates = (release as { templates: V2Template[] }).templates;
  const fixture = readFixture('sources', 'gladys', 'contracts-v2.synthetic-6kva.json');

  test('is the pinned release asset', () => {
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(RELEASE_V2_SHA256);
  });

  test.each(EDF_KEYS)(
    '%s at 6 kVA: the 2026-02-01 and 2026-08-01 versions have the shape of %s',
    (key, syntheticKey) => {
      const real = importGladysContract(release, key, '6');
      const synthetic = importGladysContract(fixture, syntheticKey, '6');
      expect(real.status, real.warnings.join('\n')).toBe('PARTIAL');
      expect(synthetic.status).toBe('PARTIAL');

      const latest = real.data!.plan.versions.slice(-2);
      expect(latest.map((version) => version.effective.from)).toEqual(['2026-02-01', '2026-08-01']);
      expect(shape(latest, key)).toEqual(shape(synthetic.data!.plan.versions, syntheticKey));
    },
  );

  test('every template: the statuses, and the same prices as the v1 asset per version', () => {
    const counts: Record<ConversionStatus, number> = { LOSSLESS: 0, PARTIAL: 0, UNSUPPORTED: 0 };
    const reasons = new Set<string>();
    const v1 = assetPath === undefined ? undefined : JSON.parse(readFileSync(assetPath, 'utf8'));
    let compared = 0;
    for (const { key, variant } of templates) {
      const result = importGladysContract(release, key, variant);
      counts[result.status] += 1;
      if (result.status === 'UNSUPPORTED') {
        for (const warning of result.warnings) reasons.add(warning);
        continue;
      }
      // PARTIAL by design; what is lost is asserted by finding code, per template.
      const codes = toConversionReport(result, {
        format: GLADYS_V2_FORMAT,
        sourceId: key,
        licence: LICENCE_NOT_STATED,
      }).findings.map((f) => f.code);
      expect(codes, `${key} ${variant}`).toEqual(expect.arrayContaining([...V2_EVERY_TEMPLATE]));
      expect(
        codes.filter((c) => !V2_EVERY_TEMPLATE.includes(c) && !V2_SOME_TEMPLATES.includes(c)),
        `${key} ${variant}`,
      ).toEqual([]);
      if (v1 === undefined) continue;
      const other = importGladysContract(v1, key, variant);
      expect(other.status, `${key} ${variant}: v1 ${other.warnings.join('; ')}`).not.toBe(
        'UNSUPPORTED',
      );
      const v1Versions = other.data!.plan.versions;
      const v2Versions = result.data!.plan.versions;
      expect(
        v2Versions.map((v) => v.effective.from),
        `${key} ${variant}`,
      ).toEqual(v1Versions.map((v) => v.effective.from));
      v1Versions.forEach((version, i) => {
        expect(pricesOf(v2Versions[i]!), `${key} ${variant} ${version.id}`).toEqual(
          pricesOf(version),
        );
      });
      compared += 1;
    }
    console.info('Gladys v2 release import statuses', counts, 'compared with v1:', compared);
    console.info('Distinct v2 UNSUPPORTED reasons', [...reasons]);
    expect(counts.UNSUPPORTED).toBe(0);
    if (v1 !== undefined) expect(compared).toBe(templates.length);
  });
});
