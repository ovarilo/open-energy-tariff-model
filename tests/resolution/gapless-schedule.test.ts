// The schedule an exporter may project: a resolution without gaps, or a
// refusal whose every warning is a classified MISSING_DATA finding.
import { describe, expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import { lossless } from '../../src/domain/conversion.ts';
import { toConversionReport } from '../../src/domain/conversion-report.ts';
import type { ResolvedScheduleDocument } from '../../src/domain/resolved-schedule.ts';
import { gaplessSchedule } from '../../src/resolution/gapless-schedule.ts';
import { referenceExporters } from '../../scripts/conformance/sources.ts';
import { conformanceDir, readJson } from '../support/fixtures.ts';

const schedule = (name: string) =>
  readJson(join(conformanceDir, 'resolution', name)) as ResolvedScheduleDocument;
const source = { format: 'etp-resolved-schedule', sourceId: 'x', licence: 'CC0-1.0' } as const;
const base = () => schedule('resolved-schedule-base.json');
const at = (time: string) =>
  time === '24:00'
    ? '2026-08-02T00:00:00+02:00[Europe/Paris]'
    : `2026-08-01T${time}:00+02:00[Europe/Paris]`;
/** The base schedule (2026-08-01, 00:00-24:00) priced from `from` to `to` only, with no gap. */
const holed = (from: string, to: string): ResolvedScheduleDocument => {
  const document = base();
  const [interval] = document.intervals;
  return {
    ...document,
    intervals: [{ ...interval!, startTime: from, endTime: to, start: at(from), end: at(to) }],
    gaps: [],
  };
};
const exportOptions = {
  countryCode: 'FR',
  partyId: 'ETP',
  tariffId: 'holed',
  lastUpdated: '2026-01-01T00:00:00Z',
  vatRatePercent: '20',
};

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

  test('refuses a span of the period in no interval and no gap, one finding per hole', () => {
    // gaps: [] but only 06:00-12:00 is priced: 00:00-06:00 and 12:00-24:00 are unaccounted for.
    const result = gaplessSchedule(lossless(holed('06:00', '12:00')));
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(toConversionReport(result, source).findings).toEqual([
      {
        code: 'SCHEDULE_UNCOVERED',
        category: 'MISSING_DATA',
        path: '/period',
        detail:
          'No interval and no gap covers [2026-08-01T00:00:00+02:00[Europe/Paris], ' +
          '2026-08-01T06:00:00+02:00[Europe/Paris]): its price is unknown.',
      },
      {
        code: 'SCHEDULE_UNCOVERED',
        category: 'MISSING_DATA',
        path: '/period',
        detail:
          'No interval and no gap covers [2026-08-01T12:00:00+02:00[Europe/Paris], ' +
          '2026-08-02T00:00:00+02:00[Europe/Paris]): its price is unknown.',
      },
    ]);
  });

  test('reports an undeclared hole after the declared gaps', () => {
    const document: ResolvedScheduleDocument = {
      ...holed('00:00', '06:00'),
      gaps: [
        {
          start: '2026-08-01T06:00:00+02:00[Europe/Paris]',
          end: '2026-08-01T12:00:00+02:00[Europe/Paris]',
          reason: 'UNKNOWN_PRICE',
          detail: 'synthetic',
        },
      ],
    };
    const findings = toConversionReport(gaplessSchedule(lossless(document)), source).findings;
    expect(findings.map((f) => `${f.code} ${f.path}`)).toEqual([
      'SCHEDULE_GAP /gaps/0',
      'SCHEDULE_GAP /gaps/0',
      'SCHEDULE_UNCOVERED /period',
    ]);
  });

  test('refuses, without throwing, a period whose coverage cannot be computed', () => {
    const document = { ...base(), period: { start: 'not a date', end: base().period.end } };
    const result = gaplessSchedule(lossless(document));
    expect(result.status).toBe('UNSUPPORTED');
    expect(toConversionReport(result, source).findings).toEqual([
      expect.objectContaining({
        code: 'PERIOD_INVALID',
        category: 'MISSING_DATA',
        path: '/period',
      }),
    ]);
  });

  describe('refuses a period whose start is not earlier than its end (ETP-SEM-025)', () => {
    const empty = (document: ResolvedScheduleDocument, start: string, end: string) => ({
      ...document,
      period: { start: at(start), end: at(end) },
    });
    const cases: [string, ResolvedScheduleDocument][] = [
      ['an empty period', empty({ ...base(), intervals: [], gaps: [] }, '12:00', '12:00')],
      ['an inverted period', empty({ ...base(), intervals: [], gaps: [] }, '24:00', '12:00')],
      ['an inverted period around an interval', empty(holed('06:00', '12:00'), '24:00', '00:00')],
    ];
    test.each(cases)('%s', (_, document) => {
      const result = gaplessSchedule(lossless(document));
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(toConversionReport(result, source).findings).toEqual([
        expect.objectContaining({
          code: 'PERIOD_INVALID',
          category: 'MISSING_DATA',
          path: '/period',
        }),
      ]);
    });
  });

  test('makes the conformance export refuse an undeclared hole as missing data', () => {
    // Before #98 the hole reached the exporter, which refused it as
    // OCPI_OUTPUT_INVALID (UNSUPPORTED_FEATURE, "would be priced 0").
    const exporter = referenceExporters['ocpi-2.2.1']!;
    const { status, findings, output } = exporter.export(holed('00:00', '12:00'), exportOptions);
    expect({ status, output }).toEqual({ status: 'UNSUPPORTED', output: undefined });
    expect(findings.map((f) => `${f.code} ${f.category} ${f.path}`)).toEqual([
      'SCHEDULE_UNCOVERED MISSING_DATA /period',
    ]);
  });

  test('passes a refusal through', () => {
    const refusal = { status: 'UNSUPPORTED', warnings: ['no'], unmappedFeatures: [] } as const;
    expect(gaplessSchedule(refusal)).toBe(refusal);
  });
});
