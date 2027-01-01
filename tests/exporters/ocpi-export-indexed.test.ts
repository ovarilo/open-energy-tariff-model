import { describe, expect, test } from 'vite-plus/test';
import {
  exportOcpiTariff221,
  type PriceIndexSnapshot,
  resolvePlan,
  SPEC_VERSION,
  type TariffPlan,
} from '../../src/index.ts';

const snapshot = (
  id: string,
  unit: 'MWH' | 'MONTH',
  values: readonly (readonly [start: string, end: string, value: string])[],
): PriceIndexSnapshot => ({
  specVersion: SPEC_VERSION,
  index: { id, currency: 'EUR', unit, priceBasis: 'TAX_EXCLUDED' },
  source: {
    id: 'synthetic',
    authority: 'AUTHORITATIVE',
    licence: 'CC0-1.0',
    attribution: 'Synthetic',
  },
  retrievedAt: '2026-01-01T00:00:00Z',
  observations: values.map(([start, end, value]) => ({ start, end, status: 'CONFIRMED', value })),
  findings: [],
});

const plan: TariffPlan = {
  specVersion: SPEC_VERSION,
  id: 'synthetic',
  name: 'Synthetic',
  currency: 'EUR',
  timeZone: 'Europe/Paris',
  priceBasis: 'TAX_EXCLUDED',
  calendarReferences: [],
  versions: [
    {
      id: 'v1',
      effective: { from: '2026-01-01' },
      componentGroups: [
        {
          id: 'energy',
          composition: 'EXCLUSIVE',
          elements: [
            {
              id: 'energy',
              priceComponents: [
                {
                  dimension: 'ENERGY',
                  priceFormula: { constant: '0', terms: [{ indexId: 'spot', factor: '1' }] },
                },
                {
                  dimension: 'SUBSCRIPTION',
                  period: 'MONTH',
                  priceFormula: { constant: '0', terms: [{ indexId: 'fee', factor: '1' }] },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  provenance: { format: 'synthetic', sourceId: 'synthetic', licence: 'CC0-1.0' },
};

/** The same plan with a fixed price of energy, so that only the subscription changes. */
const fixedEnergy: TariffPlan = {
  ...plan,
  versions: plan.versions.map((v) => ({
    ...v,
    componentGroups: v.componentGroups.map((g) => ({
      ...g,
      elements: g.elements.map((e) => ({
        ...e,
        priceComponents: [
          { dimension: 'ENERGY', price: '0.2' } as const,
          ...e.priceComponents.filter((c) => c.dimension === 'SUBSCRIPTION'),
        ],
      })),
    })),
  })),
};

const exported = (
  [fromTariffDay, toTariffDay]: readonly [string, string],
  snapshots: readonly PriceIndexSnapshot[],
  of = plan,
) => {
  const { data, warnings } = resolvePlan({
    plan: of,
    observations: [],
    priceIndexSnapshots: snapshots,
    period: { fromTariffDay, toTariffDay },
  });
  if (data === undefined) throw new Error(warnings.join());
  return exportOcpiTariff221(data, {
    countryCode: 'FR',
    partyId: 'EXA',
    tariffId: 'indexed',
    lastUpdated: '2026-01-01T00:00:00Z',
    vatRatePercent: '20',
    subscriptionSpread: { basis: 'CHARGING_TIME', hoursPerMonth: '10' },
  });
};

test('exports the values of an index as dates of their own, and says it', () => {
  const day = (d: number) => `2026-06-${String(d).padStart(2, '0')}T00:00:00+02:00`;
  // The same price on two Mondays: no rule that the next Monday would follow.
  const result = exported(
    ['2026-06-01', '2026-06-09'],
    [
      snapshot('spot', 'MWH', [
        [day(1), day(2), '100'],
        [day(2), day(8), '50'],
        [day(8), day(9), '100'],
      ]),
      snapshot('fee', 'MONTH', [
        [day(1), day(8), '10'],
        [day(8), day(9), '20'],
      ]),
    ],
  );
  expect(result.status).toBe('PARTIAL');
  expect(
    result.data?.elements.map(({ restrictions, price_components: [energy, time] }) => [
      restrictions?.start_date,
      restrictions?.day_of_week,
      energy?.price,
      time?.price,
    ]),
  ).toEqual([
    ['2026-06-01', undefined, 0.1, 1],
    ['2026-06-02', undefined, 0.05, 1],
    ['2026-06-08', undefined, 0.1, 2],
  ]);
  expect(
    result.unmappedFeatures.filter((u) => u.code === 'EXTERNAL_INDEX_DEPENDENCY'),
  ).toMatchObject([{ source: 'spot' }, { source: 'fee' }]);
});

test('refuses two prices for one local time when the clock goes back', () => {
  const values = (second: string, change = '2026-10-25T01:00:00Z') => [
    snapshot('spot', 'MWH', [
      ['2026-10-24T22:00:00Z', change, '10'],
      [change, '2026-10-25T23:00:00Z', second],
    ]),
    snapshot('fee', 'MONTH', [['2026-10-01T00:00:00Z', '2026-11-01T00:00:00Z', '10']]),
  ];
  const day = ['2026-10-25', '2026-10-26'] as const;
  for (const change of ['2026-10-25T00:30:00Z', '2026-10-25T01:00:00Z', '2026-10-25T01:30:00Z']) {
    const refused = exported(day, values('20', change));
    expect(refused.data).toBeUndefined();
    expect(refused.classifiedWarnings?.map((w) => w.code)).toEqual(['REPEATED_LOCAL_TIME']);
  }
  expect(exported(day, values('20', '2026-10-25T02:00:00Z')).data).toBeDefined();
  expect(exported(day, values('10')).data).toBeDefined();
});

describe('a subscription that changes inside a day', () => {
  const [start, noon, end] = [
    '2026-06-01T00:00:00+02:00',
    '2026-06-01T12:00:00+02:00',
    '2026-06-02T00:00:00+02:00',
  ] as const;
  const hourly = (result: ReturnType<typeof exported>) =>
    result.data?.elements.map(({ restrictions, price_components: components }) => [
      restrictions?.start_time,
      restrictions?.end_time,
      components.find(({ type }) => type === 'TIME')?.price,
    ]);

  test('each part of the day has its own price per hour', () => {
    const result = exported(
      ['2026-06-01', '2026-06-02'],
      [
        snapshot('fee', 'MONTH', [
          [start, noon, '10'],
          [noon, end, '20'],
        ]),
      ],
      fixedEnergy,
    );
    expect(hourly(result)).toEqual([
      ['00:00', '12:00', 1],
      ['12:00', '00:00', 2],
    ]);
    expect(result.unmappedFeatures.map((u) => u.code)).toContain('EXTERNAL_INDEX_DEPENDENCY');
  });

  test('a part without a value has no price per hour, and is reported', () => {
    for (const [from, to, expected] of [
      [start, noon, [1, undefined]],
      [noon, end, [undefined, 1]],
    ] as const) {
      const result = exported(
        ['2026-06-01', '2026-06-02'],
        [snapshot('fee', 'MONTH', [[from, to, '10']])],
        fixedEnergy,
      );
      expect(hourly(result)?.map(([, , price]) => price)).toEqual(expected);
      expect(
        result.unmappedFeatures.filter((u) => u.detail.includes('an unknown amount')),
      ).toHaveLength(1);
    }
  });

  test('two prices per hour for one local time are refused when the clock goes back', () => {
    const change = (at: string) =>
      exported(
        ['2026-10-25', '2026-10-26'],
        [
          snapshot('fee', 'MONTH', [
            ['2026-10-24T22:00:00Z', at, '10'],
            [at, '2026-10-25T23:00:00Z', '20'],
          ]),
        ],
        fixedEnergy,
      );
    for (const at of ['2026-10-25T00:30:00Z', '2026-10-25T01:00:00Z', '2026-10-25T01:30:00Z'])
      expect(change(at).classifiedWarnings?.map((w) => w.code)).toEqual(['REPEATED_LOCAL_TIME']);
    expect(hourly(change('2026-10-25T11:00:00Z'))).toEqual([
      ['00:00', '12:00', 1],
      ['12:00', '00:00', 2],
    ]);
  });
});
