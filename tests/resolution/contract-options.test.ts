import { expect, test } from 'vite-plus/test';
import {
  type Contract,
  resolvePlan,
  type TariffConditions,
  type TariffElement,
  type TariffPlan,
  validatePivotSemantics,
} from '../../src/index.ts';

const CONSUMER = { implementedSpecVersion: '0.1', implementedExtensions: [] } as const;
const fee = (id: string, price: string, conditions: TariffConditions): TariffElement => ({
  id,
  conditions,
  priceComponents: [{ dimension: 'SUBSCRIPTION', price, period: 'MONTH' }],
});
const choosing = (value: string) => ({ contractOption: { optionId: 'hours', value } });
const plan = (composition: 'EXCLUSIVE' | 'FIRST_MATCH', fees: TariffElement[]): TariffPlan => ({
  specVersion: '0.1',
  id: 'example',
  name: 'example',
  currency: 'EUR',
  timeZone: 'Europe/Paris',
  priceBasis: 'TAX_INCLUDED',
  calendarReferences: [],
  contractOptions: [{ id: 'hours', values: ['SINGLE', 'NIGHT'] }],
  versions: [
    {
      id: 'v1',
      effective: { from: '2020-01-01' },
      componentGroups: [
        {
          id: 'energy',
          composition: 'SUM',
          elements: [{ id: 'energy', priceComponents: [{ dimension: 'ENERGY', price: '0.2' }] }],
        },
        { id: 'fees', composition, elements: fees },
      ],
    },
  ],
  provenance: { format: 'synthetic', sourceId: 'example', licence: 'CC0-1.0' },
});
const exclusive = plan('EXCLUSIVE', [
  fee('single', '10', choosing('SINGLE')),
  fee('night', '12', choosing('NIGHT')),
]);

/** The subscriptions of five days of August 2026, checked as a schedule. */
function subscriptionsOf(tariffPlan: TariffPlan, contract: Omit<Contract, 'specVersion'>) {
  const { data } = resolvePlan({
    plan: tariffPlan,
    contract: { specVersion: '0.1', ...contract },
    observations: [],
    period: { fromTariffDay: '2026-08-01', toTariffDay: '2026-08-06' },
  });
  expect(validatePivotSemantics({ schedule: data! }, CONSUMER)).toEqual([]);
  return data!.subscriptions.map(({ elementId, price, start, end }) => [
    elementId,
    price,
    start.slice(5, 10),
    end.slice(5, 10),
  ]);
}
const chosen = (...choices: [string, string | undefined][]): Omit<Contract, 'specVersion'> => {
  const [first, ...later] = choices.map(([from, value]) => ({
    from,
    parameters: value === undefined ? {} : { options: { hours: value } },
  }));
  return {
    tariffPlanId: 'example',
    parameters: first!.parameters,
    ...(later.length === 0 ? {} : { revisions: later }),
  };
};

test('a revision that keeps the choice does not cut the charge', () => {
  const revised = chosen(['', 'SINGLE'], ['2026-08-03', 'SINGLE']);
  expect(subscriptionsOf(exclusive, revised)).toEqual([['single', '10', '08-01', '08-06']]);
});

test('a charge may stop and come back', () => {
  const revised = chosen(['', 'SINGLE'], ['2026-08-02', 'NIGHT'], ['2026-08-04', 'SINGLE']);
  expect(subscriptionsOf(exclusive, revised)).toEqual([
    ['single', '10', '08-01', '08-02'],
    ['night', '12', '08-02', '08-04'],
    ['single', '10', '08-04', '08-06'],
  ]);
});

test('an unknown choice gives one unknown charge, which the known one follows', () => {
  const revised = chosen(['', undefined], ['2026-08-03', 'SINGLE'], ['2026-08-05', undefined]);
  expect(subscriptionsOf(exclusive, revised)).toEqual([
    ['single', null, '08-01', '08-03'],
    ['single', '10', '08-03', '08-05'],
    ['single', null, '08-05', '08-06'],
  ]);
});

test('an option named like a member of every object is not taken for a choice', () => {
  const odd: TariffPlan = {
    ...plan('EXCLUSIVE', [
      fee('a', '10', { contractOption: { optionId: 'constructor', value: 'A' } }),
    ]),
    contractOptions: [{ id: 'constructor', values: ['A'] }],
  };
  expect(subscriptionsOf(odd, chosen(['', undefined]))).toEqual([['a', null, '08-01', '08-06']]);
});

test('a charge for one choice comes before that of every other contract', () => {
  const first = plan('FIRST_MATCH', [
    fee('night', '12', choosing('NIGHT')),
    fee('others', '10', {}),
  ]);
  const revised = chosen(['', 'NIGHT'], ['2026-08-03', 'SINGLE']);
  expect(subscriptionsOf(first, revised)).toEqual([
    ['night', '12', '08-01', '08-03'],
    ['others', '10', '08-03', '08-06'],
  ]);
});

test('a choice is counted from the commencement when the charge also has an age', () => {
  const aged = plan('EXCLUSIVE', [
    fee('first-year', '8', { ...choosing('NIGHT'), contractAge: { to: 'P1Y' } }),
    fee('then', '12', { ...choosing('NIGHT'), contractAge: { from: 'P1Y' } }),
  ]);
  const dated = { ...chosen(['', 'NIGHT']), commencement: '2025-08-04' };
  expect(subscriptionsOf(aged, dated)).toEqual([
    ['first-year', '8', '08-01', '08-04'],
    ['then', '12', '08-04', '08-06'],
  ]);
});
