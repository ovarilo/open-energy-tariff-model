import { expect, test } from 'vite-plus/test';
import {
  type EffectiveRange,
  exportOcpiTariff221,
  resolvePlan,
  SPEC_VERSION,
  type TariffPlan,
  type TariffPlanVersion,
} from '../../src/index.ts';

/** A night price until 02:30, a time that 2026-10-25 shows twice and 2026-03-29 skips. */
const version = (id: string, effective: EffectiveRange, night: string): TariffPlanVersion => ({
  id,
  effective,
  componentGroups: [
    {
      id: 'energy',
      composition: 'FIRST_MATCH',
      elements: [
        {
          id: 'night',
          conditions: { timeWindows: [{ start: '00:00', end: '02:30' }] },
          priceComponents: [{ dimension: 'ENERGY', price: night }],
        },
        { id: 'day', priceComponents: [{ dimension: 'ENERGY', price: '0.2' }] },
      ],
    },
  ],
});

function exported(fromTariffDay: string, toTariffDay: string, versions: TariffPlanVersion[]) {
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id: 'synthetic',
    name: 'Synthetic',
    currency: 'EUR',
    timeZone: 'Europe/Paris',
    priceBasis: 'TAX_EXCLUDED',
    calendarReferences: [],
    versions,
    provenance: { format: 'synthetic', sourceId: 'synthetic', licence: 'CC0-1.0' },
  };
  const { data } = resolvePlan({ plan, observations: [], period: { fromTariffDay, toTariffDay } });
  return exportOcpiTariff221(data!, {
    countryCode: 'FR',
    partyId: 'EXA',
    tariffId: 'T',
    lastUpdated: '2026-01-01T00:00:00Z',
    vatRatePercent: '20',
  });
}

const rows = (result: ReturnType<typeof exported>) =>
  result.data?.elements.map(({ restrictions: r, price_components: [component] }) =>
    [r?.start_date, r?.start_time, r?.end_time, component!.price].join(' '),
  );

test('a window read twice by the clock is one element, as on any other date', () => {
  const result = exported('2026-10-24', '2026-10-27', [version('v1', {}, '0.1')]);
  expect(rows(result)).toEqual(['2026-10-24 00:00 02:30 0.1', '2026-10-24 02:30 00:00 0.2']);
});

test('the hour that the clock skips belongs to no element of its date', () => {
  const result = exported('2026-03-29', '2026-03-30', [version('v1', {}, '0.1')]);
  expect(rows(result)).toEqual(['2026-03-29 00:00 02:00 0.1', '2026-03-29 03:00 00:00 0.2']);
});

test('two prices for one local time are refused, whatever makes them differ', () => {
  const change = '2026-10-25T02:00:00+01:00';
  const result = exported('2026-10-25', '2026-10-26', [
    version('v1', { to: change }, '0.1'),
    version('v2', { from: change }, '0.3'),
  ]);
  expect(result.data).toBeUndefined();
  expect(result.classifiedWarnings?.map((w) => w.code)).toEqual(['REPEATED_LOCAL_TIME']);
});
