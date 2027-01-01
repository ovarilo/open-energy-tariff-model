import { describe, expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import { exportOcpiTariff221, type ResolvedScheduleDocument } from '../../src/index.ts';
import { conformanceDir, readJson } from '../support/fixtures.ts';

const read = (name: string) =>
  readJson(
    join(conformanceDir, 'resolution', `resolved-schedule-${name}.json`),
  ) as ResolvedScheduleDocument;
const france = read('composed-fr-supply-network-levies');
const supplyOnly = read('single-plan-price-scope');

const options = {
  countryCode: 'FR',
  partyId: 'EXA',
  tariffId: 'composed',
  lastUpdated: '2026-07-01T00:00:00Z',
};
const spread = { subscriptionSpread: { basis: 'CHARGING_TIME', hoursPerMonth: '10' } } as const;
const codes = (result: ReturnType<typeof exportOcpiTariff221>) =>
  result.unmappedFeatures.map(({ code }) => code);
const refusals = (result: ReturnType<typeof exportOcpiTariff221>) =>
  result.classifiedWarnings?.map(({ code }) => code);
/** The price per hour of the elements that start on each date. */
const hourly = (result: ReturnType<typeof exportOcpiTariff221>) =>
  Object.fromEntries(
    (result.data?.elements ?? []).map(({ restrictions, price_components: components }) => [
      restrictions?.start_date,
      components.find(({ type }) => type === 'TIME')?.price,
    ]),
  );

describe('exportOcpiTariff221 with stated VAT rates', () => {
  test('takes the rate of the prices, and accepts an option that says the same', () => {
    const result = exportOcpiTariff221(france, options);
    expect(result.data?.elements[0]?.price_components[0]).toMatchObject({ price: 0.12, vat: 20 });
    expect(exportOcpiTariff221(france, { ...options, vatRatePercent: '20.0' }).data).toBeDefined();
  });

  test('refuses an option that contradicts the stated rate', () => {
    const result = exportOcpiTariff221(france, { ...options, vatRatePercent: '10' });
    expect(result.status).toBe('UNSUPPORTED');
    expect(refusals(result)).toEqual(['VAT_RATE_CONFLICT']);
  });

  test.each(['5.12345', '20.0000000000000001'])('refuses %s %%, which OCPI cannot hold', (rate) => {
    const [interval] = supplyOnly.intervals;
    const stated = {
      ...supplyOnly,
      intervals: [
        {
          ...interval!,
          contributions: interval!.contributions.map((c) => ({ ...c, vatRatePercent: rate })),
        },
      ],
    };
    const { vatRatePercent: _, ...unstated } = interval!.contributions[0]!;
    const fromOption = { ...stated, intervals: [{ ...interval!, contributions: [unstated] }] };
    for (const result of [
      exportOcpiTariff221(stated, options),
      exportOcpiTariff221(fromOption, { ...options, vatRatePercent: rate }),
    ]) {
      expect(result.data).toBeUndefined();
      expect(refusals(result)).toEqual(['VAT_RATE_PRECISION']);
    }
  });

  test('needs the option when one price of the sum states no rate', () => {
    const [interval] = supplyOnly.intervals;
    const partly = {
      ...supplyOnly,
      intervals: [
        {
          ...interval!,
          contributions: [
            ...interval!.contributions,
            { groupId: 'levy', elementId: 'levy', price: '0' },
          ],
        },
      ],
    };
    expect(refusals(exportOcpiTariff221(partly, options))).toEqual(['VAT_RATE_NOT_STATED']);
    expect(exportOcpiTariff221(partly, { ...options, vatRatePercent: '25' }).data).toBeDefined();
  });

  test('counts the rate of a subscription only when it is spread', () => {
    // The fixed charges change from 5.5 to 20 % inside the period.
    expect(exportOcpiTariff221(france, options).status).toBe('PARTIAL');
    expect(refusals(exportOcpiTariff221(france, { ...options, ...spread }))).toEqual([
      'VAT_RATE_MIXED',
    ]);
  });

  test('spreads the charges of every plan over their own dates', () => {
    const sameRate = {
      ...france,
      subscriptions: france.subscriptions.map((s) => ({ ...s, vatRatePercent: '20' })),
    };
    // (4 × 12 + 15 + 20 + 60) / 120 hours, then (4 × 12 + 16 + 21 + 63) / 120.
    expect(hourly(exportOcpiTariff221(sameRate, { ...options, ...spread }))).toEqual({
      '2025-07-31': 1.1917,
      '2025-08-01': 1.2333,
    });
  });
});

describe('exportOcpiTariff221 with a price scope', () => {
  const missing = (schedule: ResolvedScheduleDocument) =>
    exportOcpiTariff221(schedule, options).unmappedFeatures.find(
      ({ code }) => code === 'PRICE_SCOPE',
    )?.detail;

  test('names the parts of the bill the price leaves out', () => {
    expect(missing(supplyOnly)).toContain('TRANSMISSION, DISTRIBUTION, METERING, LEVIES');
    expect(missing(france)).toBeUndefined();
  });

  test('says nothing of a schedule that states no scope', () => {
    const { priceScope: _, ...unknown } = supplyOnly;
    expect(missing(unknown)).toBeUndefined();
  });

  test('reports other taxes in a tax-included price only when it may hold some', () => {
    const included = { ...supplyOnly, priceBasis: 'TAX_INCLUDED' } as const;
    expect(codes(exportOcpiTariff221(included, options))).not.toContain('TAXES');
    const allIn = { ...included, priceScope: ['SUPPLY', 'LEVIES'] } as const;
    expect(codes(exportOcpiTariff221(allIn, options))).toContain('TAXES');
  });
});
