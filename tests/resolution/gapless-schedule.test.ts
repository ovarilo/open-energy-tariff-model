// The schedule an exporter may project: a resolution without gaps, or a
// refusal whose every warning is a classified MISSING_DATA finding.
import { describe, expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import { lossless } from '../../src/domain/conversion.ts';
import { toConversionReport } from '../../src/domain/conversion-report.ts';
import type { ResolvedScheduleDocument } from '../../src/domain/resolved-schedule.ts';
import { gaplessSchedule } from '../../src/resolution/gapless-schedule.ts';
import { conformanceDir, readJson } from '../support/fixtures.ts';

const schedule = (name: string) =>
  readJson(join(conformanceDir, 'resolution', name)) as ResolvedScheduleDocument;
const source = { format: 'etp-resolved-schedule', sourceId: 'x', licence: 'CC0-1.0' } as const;

describe('gaplessSchedule', () => {
  test('keeps a schedule without gaps, without its specVersion and gaps', () => {
    const { specVersion: _, gaps: __, ...rest } = schedule('resolved-schedule-base.json');
    const result = gaplessSchedule(lossless(schedule('resolved-schedule-base.json')));
    expect(result).toEqual(lossless(rest));
  });

  test('refuses a schedule with a gap, with a MISSING_DATA finding per warning', () => {
    const result = gaplessSchedule(lossless(schedule('resolved-schedule-unknown-price.json')));
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([
      expect.stringMatching(/^Cannot resolve from 2026-08-01T00:00:00\+02:00\[Europe\/Paris\]/),
      'UNKNOWN_PRICE at 2026-08-01T00:00:00+02:00[Europe/Paris]: Tariff day 2026-08-01: ' +
        'element day of example@2026-08-01 has an unknown energy price.',
    ]);
    expect(toConversionReport(result, source).findings).toEqual(
      result.warnings.map((detail) => ({
        code: 'SCHEDULE_GAP',
        category: 'MISSING_DATA',
        path: '/gaps/0',
        detail,
      })),
    );
  });

  test('passes a refusal through', () => {
    const refusal = { status: 'UNSUPPORTED', warnings: ['no'], unmappedFeatures: [] } as const;
    expect(gaplessSchedule(refusal)).toBe(refusal);
  });
});
