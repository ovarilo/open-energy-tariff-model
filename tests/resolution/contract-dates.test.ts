import { describe, expect, test } from 'vite-plus/test';
import {
  type Contract,
  type ContractAge,
  resolvePlan,
  type TariffElement,
  type TariffPlan,
  validatePivotDocument,
} from '../../src/index.ts';
import { anniversary } from '../../src/domain/contract-dates.ts';

const element = (id: string, price: string, contractAge?: ContractAge): TariffElement => ({
  id,
  ...(contractAge === undefined ? {} : { conditions: { contractAge } }),
  priceComponents: [
    { dimension: 'ENERGY', price },
    { dimension: 'SUBSCRIPTION', price: '10', period: 'MONTH' },
  ],
});
const plan = (...elements: TariffElement[]): TariffPlan => ({
  specVersion: '0.1',
  id: 'example',
  name: 'example',
  currency: 'EUR',
  timeZone: 'Europe/Paris',
  priceBasis: 'TAX_INCLUDED',
  calendarReferences: [],
  versions: [
    {
      id: 'v1',
      effective: { from: '2020-01-01' },
      componentGroups: [{ id: 'prices', composition: 'EXCLUSIVE', elements }],
    },
  ],
  provenance: { format: 'synthetic', sourceId: 'example', licence: 'CC0-1.0' },
});
const contract = (dates: Omit<Contract, 'specVersion' | 'tariffPlanId' | 'parameters'>) =>
  ({ specVersion: '0.1', tariffPlanId: 'example', parameters: {}, ...dates }) as const;
const resolve = (
  tariffPlan: TariffPlan,
  subscribed: Contract,
  period = { fromTariffDay: '2026-08-01', toTariffDay: '2026-08-02' },
  complementaryPlans?: readonly TariffPlan[],
) =>
  resolvePlan({
    plan: tariffPlan,
    contract: subscribed,
    observations: [],
    period,
    ...(complementaryPlans === undefined ? {} : { complementaryPlans }),
  });

describe('anniversary', () => {
  const local = (...args: Parameters<typeof anniversary>) =>
    Temporal.Instant.fromEpochMilliseconds(anniversary(...args))
      .toZonedDateTimeISO('Europe/Paris')
      .toString({ timeZoneName: 'never' });

  test.each([
    ['2024-02-29', 12, '2025-02-28T00:00:00+01:00'],
    ['2024-02-29', 48, '2028-02-29T00:00:00+01:00'],
    ['2026-01-31', 2, '2026-03-31T00:00:00+02:00'],
    // 02:30 is skipped on 2026-03-29, and repeated on 2026-10-25.
    ['2026-02-28T02:30:00+01:00', 1, '2026-03-28T02:30:00+01:00'],
    ['2025-03-29T02:30:00+01:00', 12, '2026-03-29T03:30:00+02:00'],
    ['2025-10-25T02:30:00+02:00', 12, '2026-10-25T02:30:00+02:00'],
    // The latest one that can be written: the last date plus the longest age.
    ['9999-12-31', 9999 * 12, '+019998-12-31T00:00:00+01:00'],
  ])('of %s after %d months is %s', (commencement, months, expected) => {
    expect(local(commencement, months, 'Europe/Paris')).toBe(expected);
  });
});

describe('the dates of a contract', () => {
  test('count for the ages of every plan it names', () => {
    const network: TariffPlan = {
      ...plan(
        element('network-first', '0.01', { to: 'P1Y' }),
        element('network-then', '0.02', { from: 'P1Y' }),
      ),
      id: 'network',
      priceScope: ['DISTRIBUTION'],
    };
    const { data } = resolve(
      { ...plan(element('all', '0.20')), priceScope: ['SUPPLY'] },
      { ...contract({ commencement: '2025-08-01' }), complementaryPlanIds: ['network'] },
      undefined,
      [network],
    );
    expect(data?.intervals.map((i) => i.pricePerKwh)).toEqual(['0.22']);
  });

  test.each([
    ['a date', 'August', {}],
    [
      'a revision',
      '2026-08-01T10:00',
      { revisions: [{ from: '2026-08-01T10:00', parameters: {} }] },
    ],
  ])('refuse %s that is not a bound', (_what, written, dates) => {
    const { data, warnings } = resolve(
      plan(element('all', '0.20')),
      contract('revisions' in dates ? dates : { commencement: written }),
    );
    expect(data).toBeUndefined();
    expect(warnings[0]).toContain(`Contract date ${written}`);
  });

  test.each(['P30D', 'P0Y', 'P10000M', 'P999999999999999999999M', `P${'9'.repeat(400)}Y`])(
    'refuse the age %s, as the schema does',
    (age) => {
      const tariffPlan = plan(element('all', '0.20', { to: age }));
      expect(validatePivotDocument('tariff-plan', tariffPlan).ok).toBe(false);
      const { data, warnings } = resolve(tariffPlan, contract({ commencement: '2026-08-01' }));
      expect(data).toBeUndefined();
      expect(warnings[0]).toContain(`Contract age ${age}`);
    },
  );

  test('without a contract, an age is a missing parameter', () => {
    const { data } = resolvePlan({
      plan: plan(element('all', '0.20', { to: 'P1Y' })),
      observations: [],
      period: { fromTariffDay: '2026-08-01', toTariffDay: '2026-08-02' },
    });
    expect(data?.gaps.map(({ reason }) => reason)).toEqual(['MISSING_CONTRACT_PARAMETER']);
    expect(data?.subscriptions.map(({ price }) => price)).toEqual([null]);
  });
});
