import { describe, expect, test } from 'vite-plus/test';
import {
  lossless,
  partial,
  toConversionReport,
  unsupported,
  type ConversionFinding,
  type ConversionResult,
} from '../../src/index.ts';
import { validatePivotDocument } from '../../src/validation/pivot/validate-document.ts';

const source = { format: 'test/v1', sourceId: 'sample', licence: 'CC0-1.0' };

const assumption: ConversionFinding = {
  code: 'NO_SUPPLIER',
  category: 'ASSUMPTION',
  path: '/sample',
  detail: 'The key names no supplier.',
};

const licensing: ConversionFinding = {
  code: 'SOURCE_LICENCE',
  category: 'LICENSING',
  detail: 'The source licence forbids derivative works.',
};

describe('toConversionReport', () => {
  test('serializes classified warnings, then classified unmapped features', () => {
    const result: ConversionResult<string> = {
      ...partial(
        'data',
        [
          {
            code: 'TAXES',
            source: 'vat',
            detail: 'VAT dropped.',
            category: 'UNMAPPED_FIELD',
            path: '/vat',
          },
        ],
        [assumption.detail],
      ),
      classifiedWarnings: [assumption],
    };

    const report = toConversionReport(result, source);

    expect(report).toEqual({
      specVersion: '0.1',
      status: 'PARTIAL',
      source,
      findings: [
        assumption,
        { code: 'TAXES', category: 'UNMAPPED_FIELD', path: '/vat', detail: 'VAT dropped.' },
      ],
    });
    expect(validatePivotDocument('conversion-report', report).ok).toBe(true);
  });

  test('keeps a LOSSLESS status with assumptions only', () => {
    const result = { ...lossless('data', [assumption.detail]), classifiedWarnings: [assumption] };

    expect(toConversionReport(result, source)).toMatchObject({
      status: 'LOSSLESS',
      findings: [assumption],
    });
  });

  test.each([
    ['licensing findings only', [licensing]],
    ['assumption and licensing findings', [assumption, licensing]],
  ])('keeps a LOSSLESS status with %s (§12.3)', (_, findings) => {
    const result = {
      ...lossless(
        'data',
        findings.map((f) => f.detail),
      ),
      classifiedWarnings: findings,
    };

    const report = toConversionReport(result, source);

    expect(report).toMatchObject({ status: 'LOSSLESS', findings });
    expect(validatePivotDocument('conversion-report', report).ok).toBe(true);
  });

  test('omits the path of a finding that has none', () => {
    const { path: _, ...noPath } = assumption;
    const result = { ...unsupported([noPath.detail]), classifiedWarnings: [noPath] };

    expect(toConversionReport(result, source).findings).toEqual([noPath]);
  });

  test('refuses a warning that is not classified', () => {
    expect(() => toConversionReport(lossless('data', ['Unclassified.']), source)).toThrow(
      /not classified/,
    );
  });

  test('refuses classifications that do not match the warnings', () => {
    const result = { ...lossless('data', ['Another text.']), classifiedWarnings: [assumption] };

    expect(() => toConversionReport(result, source)).toThrow(/not classified/);
  });

  test('refuses an unmapped feature without a category', () => {
    const result = partial('data', [{ code: 'OTHER', source: 'x', detail: 'Unclassified.' }]);

    expect(() => toConversionReport(result, source)).toThrow(/OTHER .*not classified/);
  });

  test.each(['UNSUPPORTED_FEATURE', 'UNMAPPED_FIELD', 'MISSING_DATA', 'PRECISION_LOSS'] as const)(
    'refuses a LOSSLESS result with a %s finding (ETP-SEM-022)',
    (category) => {
      const loss = { ...assumption, category };
      const result = { ...lossless('data', [loss.detail]), classifiedWarnings: [loss] };

      expect(() => toConversionReport(result, source)).toThrow(/LOSSLESS/);
    },
  );

  test.each([
    ['PARTIAL', partial('data', [])],
    ['UNSUPPORTED', unsupported([])],
  ] as const)('refuses a %s result without a finding (ETP-SEM-023)', (status, result) => {
    expect(() => toConversionReport(result, source)).toThrow(
      new RegExp(`${status} result holds no finding`),
    );
  });
});
