import { describe, expect, test } from 'vite-plus/test';
import { jsonNumbers } from '../../src/domain/json-pointer.ts';

describe('jsonNumbers', () => {
  test('lists every number in document order, with its pointer, holder and key', () => {
    const inner = { 'a/b': 1, 'c~d': 2 };
    const list = [3, 'x', { e: 4 }];
    const value = { inner, list, flag: true, none: null, text: '5' };

    expect(jsonNumbers(value).map(({ pointer, key, value }) => [pointer, key, value])).toEqual([
      ['/inner/a~1b', 'a/b', 1],
      ['/inner/c~0d', 'c~d', 2],
      ['/list/0', '0', 3],
      ['/list/2/e', 'e', 4],
    ]);
    expect(jsonNumbers(value)[0]!.holder).toBe(inner);
    expect(jsonNumbers(value)[2]!.holder).toBe(list);
  });

  test('a scalar holds no addressable number', () => {
    expect(jsonNumbers(7)).toEqual([]);
    expect(jsonNumbers(null)).toEqual([]);
  });
});
