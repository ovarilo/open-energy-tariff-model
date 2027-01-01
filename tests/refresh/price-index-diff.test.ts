import { describe, expect, test } from 'vite-plus/test';
import { diffPrices, retainedPricesRevision, selectPriceObservations } from '../../src/index.ts';
import { priceSnapshot, type PriceSpec } from '../support/price-indexes.ts';

function retained(...lists: readonly PriceSpec[][]) {
  const selection = selectPriceObservations(
    lists.map((prices, i) => priceSnapshot(`2026-05-31T1${i}:00:00Z`, prices)),
  );
  if (!selection.ok) throw new Error(selection.detail);
  return selection.prices;
}
const day = (
  status: PriceSpec[2],
  value: string | null,
  publishedAt = '2026-05-31T09:00:00Z',
): PriceSpec => ['00:00', '24:00', status, value, publishedAt];

describe('diffPrices', () => {
  test.each([
    ['CONFIRMED', '80', 'CONFIRMED', '90', 'CORRECTED'],
    ['CONFIRMED', '80', 'PROVISIONAL', '80', 'CORRECTED'],
    ['CONFIRMED', '80', 'UNKNOWN', null, 'WITHDRAWN'],
    ['PROVISIONAL', '80', 'UNKNOWN', null, 'WITHDRAWN'],
    ['PROVISIONAL', '80', 'PROVISIONAL', '90', 'ESTIMATE_CHANGED'],
    ['FORECAST', '80', 'CONFIRMED', '80', 'PUBLISHED'],
    ['PROVISIONAL', '80', 'CONFIRMED', '90', 'PUBLISHED'],
    ['FORECAST', '80', 'FORECAST', '90', 'ESTIMATE_CHANGED'],
    ['FORECAST', '80', 'PROVISIONAL', '90', 'ESTIMATE_CHANGED'],
  ] as const)('%s %s to %s %s is %s', (status, value, nextStatus, nextValue, change) => {
    const before = [day(status, value)];
    const changes = diffPrices(retained(before), retained(before, [day(nextStatus, nextValue)]));
    expect(changes).toEqual([
      {
        start: '2026-05-31T22:00:00Z',
        end: '2026-06-01T22:00:00Z',
        change,
        previous: { status, value },
        current: { status: nextStatus, value: nextValue },
      },
    ]);
  });

  test.each(['CONFIRMED', 'PROVISIONAL'] as const)(
    'a %s price that leaves a forecast is withdrawn',
    (status) => {
      const before = [[day('FORECAST', '70')], [day(status, '80')]];
      expect(
        diffPrices(retained(...before), retained(...before, [day('UNKNOWN', null)])),
      ).toMatchObject([{ change: 'WITHDRAWN', current: { status: 'FORECAST', value: '70' } }]);
    },
  );

  test('a first UNKNOWN is no change, a first forecast is an estimate', () => {
    expect(diffPrices([], retained([day('UNKNOWN', null)]))).toEqual([]);
    expect(diffPrices([], retained([day('FORECAST', '70')]))).toMatchObject([
      { change: 'ESTIMATE_CHANGED' },
    ]);
  });

  test('a price stated again, cut otherwise and published later, is no change', () => {
    const before = [day('CONFIRMED', '80')];
    const again: PriceSpec[] = [
      ['00:00', '06:00', 'CONFIRMED', '80', '2026-05-31T12:00:00Z'],
      ['06:00', '24:00', 'CONFIRMED', '80'],
    ];
    const prices = retained(before, again);
    expect(diffPrices(retained(before), prices)).toEqual([]);
    expect(retainedPricesRevision(prices)).toBe(retainedPricesRevision(retained(before)));
  });

  test('reports only the hours that change', () => {
    const before: PriceSpec[] = [
      ['00:00', '06:00', 'CONFIRMED', '80'],
      ['06:00', '12:00', 'CONFIRMED', '90'],
    ];
    const after = retained(before, [
      ['05:00', '07:00', 'CONFIRMED', '85', '2026-05-31T09:30:00Z'],
      ['12:00', '13:00', 'CONFIRMED', '95'],
    ]);
    const changes = diffPrices(retained(before), after);
    expect(changes.map((c) => [c.start, c.end, c.change, c.previous?.value])).toEqual([
      ['2026-06-01T03:00:00Z', '2026-06-01T04:00:00Z', 'CORRECTED', '80'],
      ['2026-06-01T04:00:00Z', '2026-06-01T05:00:00Z', 'CORRECTED', '90'],
      ['2026-06-01T10:00:00Z', '2026-06-01T11:00:00Z', 'PUBLISHED', undefined],
    ]);
  });
});
