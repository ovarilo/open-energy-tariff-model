import { describe, expect, test } from 'vite-plus/test';
import {
  addDecimalStrings,
  isPercentage,
  multiplyDecimalStrings,
  weightedMean,
} from '../../src/domain/decimal-string.ts';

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

describe('multiplyDecimalStrings', () => {
  test.each([
    ['1.02', '85.40', 3, '0.0871080'],
    ['-1', '0.25', 0, '-0.25'],
    ['-2', '-3', 0, '6'],
    ['0', '-5.0', 0, '0.0'],
    ['12', '5', 3, '0.060'],
  ])('%s × %s, shifted by %i, is %s', (a, b, shift, expected) => {
    expect(multiplyDecimalStrings(a, b, shift)).toBe(expected);
  });

  test('the product is exact whatever the number of digits', () => {
    const tiny = `0.${'0'.repeat(1_000)}1`;
    expect(multiplyDecimalStrings(tiny, '7')).toBe(`0.${'0'.repeat(1_000)}7`);
  });
});

describe('weightedMean', () => {
  const mean = (terms: [string, bigint][], fractionDigits?: number) =>
    weightedMean(
      terms.map(([value, weight]) => ({ value, weight })),
      fractionDigits,
    );

  test.each<[[string, bigint][], string]>([
    [
      [
        ['10.00', 1n],
        ['20.00', 1n],
      ],
      '15.00',
    ],
    [
      [
        ['1', 1n],
        ['2', 1n],
      ],
      '1.5',
    ],
    [
      [
        ['1', 3n],
        ['0', 5n],
      ],
      '0.375',
    ],
    [
      [
        ['-1', 1n],
        ['1', 1n],
      ],
      '0',
    ],
    [
      [
        ['-0.1', 1n],
        ['0', 9n],
      ],
      '-0.01',
    ],
    [
      [
        ['3', 1n],
        ['6', 2n],
      ],
      '5',
    ],
    [
      [
        ['123456789012345678901234567890.1', 1n],
        ['0.1', 1n],
      ],
      '61728394506172839450617283945.1',
    ],
  ])('case %# is exact', (terms, value) => {
    expect(mean(terms)).toEqual({ value, rounded: false });
  });

  test('a mean that never ends needs a number of digits', () => {
    const third: [string, bigint][] = [
      ['1', 1n],
      ['0', 2n],
    ];
    expect(mean(third)).toBeUndefined();
    expect(mean(third, 3)).toEqual({
      value: '0.333',
      rounded: true,
    });
    expect(
      mean(
        [
          ['-2', 1n],
          ['0', 2n],
        ],
        0,
      )!.value,
    ).toBe('-1');
    expect(
      mean(
        [
          ['-0.01', 1n],
          ['0', 2n],
        ],
        1,
      )!.value,
    ).toBe('0.0');
  });

  test('refuses no term, a weight of zero and a bad number of digits, used or not', () => {
    expect(() => mean([])).toThrow(RangeError);
    expect(() => mean([['1', 0n]])).toThrow('not positive');
    for (const fractionDigits of [-1, 1.5, 19]) {
      expect(() => mean([['1', 1n]], fractionDigits)).toThrow('fractional digits');
    }
  });
});
