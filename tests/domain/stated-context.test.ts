import { describe, expect, test } from 'vite-plus/test';
import {
  contextConflict,
  contextFromCaller,
  contextFromFormat,
  contextNotStated,
} from '../../src/domain/stated-context.ts';

describe('ADR 0004 finding codes', () => {
  test.each(['timeZone', 'currency', 'priceBasis'] as const)('%s', (field) => {
    expect(
      [
        contextFromFormat(field, 'd'),
        contextFromCaller(field, 'v', 'source'),
        contextNotStated(field, 'd', '/x'),
        contextConflict(field, 'a', 'b'),
      ].map((f) => [f.code.replace(/^[A-Z_]+?_(FROM|NOT|CONFLICT)/, '$1'), f.category]),
    ).toEqual([
      ['FROM_FORMAT', 'ASSUMPTION'],
      ['FROM_CALLER', 'ASSUMPTION'],
      ['NOT_STATED', 'MISSING_DATA'],
      ['CONFLICT', 'MISSING_DATA'],
    ]);
  });

  test('codes follow the RFC §12.2 pattern', () => {
    for (const f of [contextFromCaller('priceBasis', 'TAX_INCLUDED', 'entry')]) {
      expect(f.code).toBe('PRICE_BASIS_FROM_CALLER');
      expect(f.code).toMatch(/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/);
      expect('path' in f).toBe(false);
    }
  });
});
