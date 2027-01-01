import { describe, expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import {
  type PriceIndexSnapshot,
  priceIndexSnapshotHash,
  selectPriceObservations,
  validatePivotDocument,
} from '../../src/index.ts';
import { exampleDir, readJson } from '../support/fixtures.ts';

const example = (): PriceIndexSnapshot => {
  const json = readJson(join(exampleDir, 'price-index-snapshot.synthetic-day-ahead-fr.json'));
  const result = validatePivotDocument('price-index-snapshot', json);
  if (!result.ok) throw new Error('the example is not valid');
  return result.value;
};

// The retained prices themselves are checked by the conformance cases.
describe('selectPriceObservations', () => {
  test('gives no price without a snapshot', () => {
    expect(selectPriceObservations([])).toEqual({ ok: true, prices: [] });
  });

  test('counts a snapshot given twice as one', () => {
    expect(selectPriceObservations([example(), example()])).toEqual(
      selectPriceObservations([example()]),
    );
  });

  test('leaves what no snapshot covers out of the result', () => {
    const { observations, ...rest } = example();
    const selection = selectPriceObservations([
      { ...rest, observations: [observations[0]!, observations[2]!] },
    ]);
    if (!selection.ok) throw new Error(selection.detail);
    expect(selection.prices.map(({ start, end }) => [start, end])).toEqual([
      ['2026-03-01T23:00:00Z', '2026-03-02T00:00:00Z'],
      ['2026-03-02T01:00:00Z', '2026-03-02T01:15:00Z'],
    ]);
  });

  test('ignores a snapshot of another definition retrieved after the replayed instant', () => {
    const later = {
      ...example(),
      index: { ...example().index, currency: 'GBP' },
      retrievedAt: '2026-03-05T00:00:00Z',
    };
    const asOf = '2026-03-02T00:00:00Z';
    expect(selectPriceObservations([example(), later], { asOf })).toEqual(
      selectPriceObservations([example()]),
    );
    expect(selectPriceObservations([example(), later])).toMatchObject({
      ok: false,
      rule: 'ETP-SEM-060',
    });
  });

  test('refuses several sources until their combination is specified', () => {
    const other = { ...example(), source: { ...example().source, id: 'another-source' } };
    expect(() => selectPriceObservations([example(), other])).toThrow(RangeError);
  });

  test('refuses an observation that does not end after its start', () => {
    const { observations, ...rest } = example();
    const [first] = observations;
    const empty = { ...rest, observations: [{ ...first!, end: first!.start }] };
    expect(selectPriceObservations([empty])).toMatchObject({ ok: false, rule: 'ETP-SEM-070' });
  });

  test('refuses a snapshot that overlaps itself, instead of choosing its published price', () => {
    const { observations, ...rest } = example();
    const first = observations[0]!;
    const forecast = {
      start: first.start,
      end: first.end,
      status: 'FORECAST' as const,
      value: '1',
      publishedAt: rest.retrievedAt,
    };
    const overlapping = { ...rest, observations: [first, forecast] };
    const unsorted = { ...rest, observations: [observations[1]!, first] };
    for (const snapshot of [overlapping, unsorted]) {
      const refused = { ok: false, rule: 'ETP-SEM-071' };
      expect(selectPriceObservations([snapshot])).toMatchObject(refused);
      expect(selectPriceObservations([example(), snapshot])).toMatchObject(refused);
      // A replay that does not read the faulty snapshot is not stopped by it.
      const later = { ...snapshot, retrievedAt: '2026-03-05T00:00:00Z' };
      const asOf = '2026-03-02T00:00:00Z';
      expect(selectPriceObservations([example(), later], { asOf })).toMatchObject({ ok: true });
    }
  });
});

test('a snapshot retrieved again is another snapshot, even with the same prices', () => {
  const again = { ...example(), retrievedAt: '2026-03-01T14:00:00+01:00' };
  expect(priceIndexSnapshotHash(again)).not.toBe(priceIndexSnapshotHash(example()));
});
