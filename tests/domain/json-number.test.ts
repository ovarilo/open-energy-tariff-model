import { describe, expect, test } from 'vite-plus/test';
import {
  DECIMAL_FROM_JSON_NUMBER,
  decimalFromJsonNumber,
  shortestRoundTripDecimal,
} from '../../src/domain/json-number.ts';
import { isDecimalString } from '../../src/domain/decimal-string.ts';

describe('RFC §9.1: decimals read from parsed JSON numbers', () => {
  test.each([
    [0.1356, '0.1356'],
    [31.87, '31.87'],
    [152.24730000000002, '152.24730000000002'],
    [0.1 + 0.2, '0.30000000000000004'],
    [1e-7, '0.0000001'],
    [1e21, '1000000000000000000000'],
    [-0.5, '-0.5'],
    [-0, '0'],
    [12, '12'],
  ])('%s reads as %s, in the §3.2 grammar', (value, expected) => {
    const text = shortestRoundTripDecimal(value);
    expect(text).toBe(expected);
    expect(isDecimalString(text!)).toBe(true);
    expect(Number(text)).toBe(value === 0 ? 0 : value);
  });

  test('a lexeme past the shortest form is already lost: 20.123400000000002', () => {
    expect(shortestRoundTripDecimal(Number('20.123400000000002'))).toBe('20.123400000000004');
  });

  test.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    '%s has no decimal',
    (value) => {
      expect(shortestRoundTripDecimal(value)).toBeUndefined();
    },
  );

  test('the finding is an ASSUMPTION with the shared code', () => {
    expect(decimalFromJsonNumber('BO4E', '/preis')).toMatchObject({
      code: DECIMAL_FROM_JSON_NUMBER,
      category: 'ASSUMPTION',
      path: '/preis',
    });
    expect(decimalFromJsonNumber('BO4E')).not.toHaveProperty('path');
  });
});
