// The LOSSLESS rule (§12.3) has one source in the domain: the converter
// (`toConversionReport`) and the semantic rule ETP-SEM-022 must agree on
// every category, including a finding whose category is missing or unknown,
// which in-memory results can reach although the schema forbids it. The
// expected verdicts are written by hand from the table of §12.2.
import { describe, expect, test } from 'vite-plus/test';
import {
  type ConversionFinding,
  type ConversionReport,
  lossless,
  partial,
  toConversionReport,
  validatePivotSemantics,
} from '../../src/index.ts';
import { consumer } from '../validation/pivot-semantic-fixtures.ts';

const source = { format: 'test/v1', sourceId: 'sample', licence: 'CC0-1.0' };

/** A category as an in-memory finding may carry it, unchecked. */
type AnyCategory = string | undefined;

const finding = (category: AnyCategory, path = '/sample', code = 'EXAMPLE') =>
  ({
    code,
    category,
    path,
    detail: `A ${String(category)} finding at ${path}.`,
  }) as unknown as ConversionFinding;

const converterRefuses = (findings: readonly ConversionFinding[]): boolean => {
  const result = {
    ...lossless(
      'data',
      findings.map(({ detail }) => detail),
    ),
    classifiedWarnings: findings,
  };
  try {
    toConversionReport(result, source);
    return false;
  } catch (error) {
    if (error instanceof RangeError && /LOSSLESS/.test(error.message)) return true;
    throw error;
  }
};

const semanticViolations = (findings: readonly ConversionFinding[]) => {
  const report: ConversionReport = { specVersion: '0.1', status: 'LOSSLESS', source, findings };
  return validatePivotSemantics({ report }, consumer).filter(({ code }) => code === 'ETP-SEM-022');
};

describe('the converter and ETP-SEM-022 agree on the LOSSLESS rule', () => {
  test.each([
    ['UNSUPPORTED_FEATURE', true],
    ['UNMAPPED_FIELD', true],
    ['ASSUMPTION', false],
    ['MISSING_DATA', true],
    ['PRECISION_LOSS', true],
    ['LICENSING', false],
    ['DISPLAY_FIELD', false],
    [undefined, true],
    ['NOT_A_CATEGORY', true],
  ] as const)('a LOSSLESS report with a %s finding marks a loss: %s', (category, loss) => {
    const findings = [finding(category)];

    expect(converterRefuses(findings)).toBe(loss);
    expect(semanticViolations(findings)).toHaveLength(loss ? 1 : 0);
  });

  test('ETP-SEM-022 names only the real categories of the losses it reports', () => {
    const [violation] = semanticViolations([
      finding('PRECISION_LOSS'),
      finding(undefined),
      finding('NOT_A_CATEGORY'),
      finding('ASSUMPTION'),
    ]);

    expect(violation?.detail).toContain('PRECISION_LOSS');
    expect(violation?.detail).toContain('2 finding(s) without a known category');
    expect(violation?.detail).not.toMatch(/NOT_A_CATEGORY|undefined|ASSUMPTION/);
  });
});

describe('findings with the same code and distinct paths stay distinct', () => {
  const sameCode = [
    finding('ASSUMPTION', '/elements/0', 'ROUNDED'),
    finding('PRECISION_LOSS', '/elements/1', 'ROUNDED'),
  ];

  test('the report keeps each of them', () => {
    const result = {
      ...partial(
        'data',
        [],
        sameCode.map(({ detail }) => detail),
      ),
      classifiedWarnings: sameCode,
    };

    expect(toConversionReport(result, source).findings).toEqual(sameCode);
  });

  test('a loss behind a same-code assumption is still a loss', () => {
    expect(converterRefuses(sameCode)).toBe(true);
    expect(semanticViolations(sameCode)).toHaveLength(1);
  });
});
