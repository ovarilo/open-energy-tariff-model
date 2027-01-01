import { expect, test } from 'vite-plus/test';
import { selectPriceObservations } from '../../src/index.ts';
import { priceDates } from '../../src/refresh/price-dates.ts';
import { priceSnapshot, type PriceSpec } from '../support/price-indexes.ts';

/** Dates over a part of the day of the prices retrieved at 10:00, 11:00, 12:00… */
function datesOf(from: string, to: string, ...lists: readonly PriceSpec[][]) {
  const snapshots = lists.map((prices, i) => priceSnapshot(`2026-05-31T1${i}:00:00Z`, prices));
  const selection = selectPriceObservations(snapshots);
  if (!selection.ok) throw new Error(selection.detail);
  const [span] = priceSnapshot('2026-05-31T10:00:00Z', [[from, to, 'UNKNOWN', null]]).observations;
  return priceDates(selection.prices, snapshots.toReversed())
    .within(span!)
    .map((date) => date.slice(11, 13));
}
const at = (
  value: string | null,
  status: PriceSpec[2] = 'CONFIRMED',
  from = '00:00',
  to = '24:00',
): PriceSpec =>
  [
    from,
    to,
    status,
    value,
    ...((status === 'FORECAST' ? ['2026-05-31T06:00:00Z'] : []) as [string?]),
  ] as never;

test.each<[string, PriceSpec[][], string[]]>([
  ['the first of the retrievals that repeat a price', [[at('80')], [at('80')], [at('80')]], ['10']],
  ['the return to an earlier price', [[at('80')], [at('90')], [at('80')]], ['12']],
  ['the price after a withdrawal', [[at('80')], [at(null, 'UNKNOWN')], [at('80')]], ['12']],
  ['a change of status', [[at('80', 'PROVISIONAL')], [at('80')]], ['11']],
  ['a price across a retrieval that does not cover it', [[at('80')], [], [at('80')]], ['10']],
  ['a price across a forecast', [[at('80')], [at('70', 'FORECAST')], [at('80')]], ['10']],
  ['the issue of a forecast', [[at('70', 'FORECAST')]], ['06']],
])('dates %s', (_case, lists, dates) => {
  expect(datesOf('00:00', '24:00', ...lists)).toEqual(dates);
});

test('dates by the snapshot that selection retains among those retrieved together', () => {
  const together = ['07', '08', '09'].map((hour) =>
    priceSnapshot('2026-05-31T10:00:00Z', [
      ['00:00', '24:00', 'CONFIRMED', '80', `2026-05-31T${hour}:00:00Z`],
    ]),
  );
  const [day] = together[0]!.observations;
  const retained = (snapshots: typeof together) => {
    const selection = selectPriceObservations(snapshots);
    if (!selection.ok) throw new Error(selection.detail);
    return selection.prices;
  };
  const expected = [retained(together)[0]!.publishedAt];
  const again = priceSnapshot('2026-05-31T11:00:00Z', [at('80')]);
  const all = [...together, again];
  // Every rotation, and its reverse: each snapshot is once the last one read.
  for (const i of all.keys()) {
    const order = [...all.slice(i), ...all.slice(0, i)];
    for (const list of [order, order.toReversed()]) {
      expect(priceDates(retained(list), list).within(day!)).toEqual(expected);
    }
  }
});

test('dates each part of a price by its own statements', () => {
  const lists = [
    [at('80', 'CONFIRMED', '00:00', '06:00'), at('90', 'CONFIRMED', '06:00', '12:00')],
    [at('80', 'CONFIRMED', '03:00', '24:00')],
    [at('80')],
  ];
  expect(datesOf('00:00', '06:00', ...lists)).toEqual(['10']);
  expect(datesOf('06:00', '24:00', ...lists)).toEqual(['11']);
  expect(datesOf('05:00', '07:00', ...lists)).toEqual(['10', '11']);
});
