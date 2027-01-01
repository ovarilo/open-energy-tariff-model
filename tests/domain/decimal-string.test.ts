import { describe, expect, test } from 'vite-plus/test';
import { addDecimalStrings, isPercentage } from '../../src/domain/decimal-string.ts';

describe('addDecimalStrings', () => {
  test.each([
    [['0.1800', '0.0250'], '0.2050'],
    [['0.18', '0.025'], '0.205'],
    [['1', '2'], '3'],
    [['-1', '-2'], '-3'],
    [['-0.30', '0.1'], '-0.20'],
    [['-0.10', '0.10'], '0.00'],
    [['-0', '-0'], '0'],
    [['007.5', '1'], '8.5'],
    [['0.5', '0.5'], '1.0'],
    [['9.99', '0.01', '-10'], '0.00'],
  ])('%j add up to %s', (terms, expected) => {
    expect(addDecimalStrings(terms)).toBe(expected);
  });

  test('a single term is returned unchanged', () => {
    expect(addDecimalStrings(['007.50'])).toBe('007.50');
    expect(addDecimalStrings(['-0'])).toBe('-0');
  });

  test('the sum is exact whatever the number of digits', () => {
    const tiny = `0.${'0'.repeat(1_000)}1`;
    expect(addDecimalStrings(['1', tiny])).toBe(`1.${'0'.repeat(1_000)}1`);
    expect(addDecimalStrings([`9${'9'.repeat(1_200)}`, '1'])).toBe(`1${'0'.repeat(1_201)}`);
  });

  test.each([[[]], [['1e3', '1']], [['+1', '1']], [['.5', '1']], [['1.', '1']]])(
    '%j is refused',
    (terms) => {
      expect(() => addDecimalStrings(terms)).toThrow(RangeError);
    },
  );
});

describe('isPercentage', () => {
  test.each(['0', '5.5', '20', '99.99', '100', '100.0'])('accepts %s', (value) => {
    expect(isPercentage(value)).toBe(true);
  });

  test.each(['', '-5', '100.1', '120', '1e1', '.5'])('refuses %j', (value) => {
    expect(isPercentage(value)).toBe(false);
  });
});
