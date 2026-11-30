// Imports a real Gladys energy-contracts release asset. Skipped unless
// GLADYS_CONTRACTS_JSON points at the downloaded `contracts.json`; run it with
// `bun run test:gladys-release`.
//
// The asset is never vendored: the energy-contracts repository declares no
// licence. Only the importer's output is compared, against the derived fixture.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import type { ConversionStatus } from '../../src/domain/conversion.ts';
import { importGladysContract } from '../../src/index.ts';
import { readFixture } from '../support/fixtures.ts';

const assetPath = process.env.GLADYS_CONTRACTS_JSON;

/** energy-contracts release `v2026-11-18-207bf96`, asset `contracts.json`. */
const RELEASE_SHA256 = 'ecf48d380f3026e1bfbdaff1f40e188900abe1707fb6a63092c849cc8e4d8297';

const EDF_KEYS = ['edf-base', 'edf-peak-off-peak', 'edf-tempo'] as const;

describe.skipIf(!assetPath)('Gladys energy-contracts release asset', () => {
  // The body of a skipped describe still runs while tests are collected.
  const bytes = assetPath === undefined ? Buffer.alloc(0) : readFileSync(assetPath);
  const release: unknown = assetPath === undefined ? {} : JSON.parse(bytes.toString('utf8'));
  const fixture = readFixture('sources', 'gladys', 'contracts-v1.edf-6kva.json');

  test('is the pinned release asset', () => {
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(RELEASE_SHA256);
  });

  test.each(EDF_KEYS)(
    '%s at 6 kVA: the 2026-02-01 and 2026-08-01 versions match the derived fixture',
    (key) => {
      const real = importGladysContract(release, key, '6');
      const derived = importGladysContract(fixture, key, '6');
      expect(real.status, real.warnings.join('\n')).toBe('LOSSLESS');
      expect(derived.status).toBe('LOSSLESS');

      const latest = real.data!.versions.slice(-2);
      expect(latest.map((version) => version.effective.from)).toEqual(['2026-02-01', '2026-08-01']);
      expect(latest).toEqual(derived.data!.versions);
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
