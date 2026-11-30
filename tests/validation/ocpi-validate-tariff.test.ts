import { describe, expect, test } from 'vite-plus/test';
import type { Tariff, TariffElement, TariffRestrictions } from '../../src/ocpi/v221/types.ts';
import { validateOcpiTariff221 } from '../../src/validation/ocpi/validate-tariff.ts';

const paris = { timeZone: 'Europe/Paris' };

function energy(restrictions?: TariffRestrictions, price = 0.2): TariffElement {
  return {
    price_components: [{ type: 'ENERGY', price, vat: 20, step_size: 1 }],
    ...(restrictions === undefined ? {} : { restrictions }),
  };
}

function tariff(elements: TariffElement[], start: string, end?: string): Tariff {
  return {
    country_code: 'FR',
    party_id: 'OVA',
    id: 'TEST',
    currency: 'EUR',
    elements,
    start_date_time: start,
    ...(end === undefined ? {} : { end_date_time: end }),
    last_updated: '2026-11-30T00:00:00Z',
  };
}

const peakOffPeak = [
  energy({ start_time: '22:00', end_time: '06:00' }, 0.16),
  energy({ start_time: '06:00', end_time: '22:00' }, 0.2),
];

describe('validateOcpiTariff221', () => {
  test('accepts a tariff whose ENERGY elements cover the period exactly once', () => {
    const result = validateOcpiTariff221(
      tariff(peakOffPeak, '2026-06-09T22:00:00Z', '2026-06-12T22:00:00Z'),
      paris,
    );
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  test('accepts an unrestricted ENERGY element', () => {
    const result = validateOcpiTariff221(
      tariff([energy()], '2026-06-09T22:00:00Z', '2026-06-12T22:00:00Z'),
      paris,
    );
    expect(result.errors).toEqual([]);
  });

  test('reports schema errors', () => {
    const result = validateOcpiTariff221(
      {
        ...tariff([energy()], '2026-06-09T22:00:00Z', '2026-06-10T22:00:00Z'),
        party_id: 'TOOLONG',
      },
      paris,
    );
    expect(result.valid).toBe(false);
    expect(result.errors.join('\n')).toContain('party_id');
  });

  test('reports a gap with its local date and times', () => {
    const result = validateOcpiTariff221(
      tariff(
        [energy({ start_time: '00:00', end_time: '06:00' }), energy({ start_time: '07:00' })],
        '2026-06-09T22:00:00Z',
        '2026-06-10T22:00:00Z',
      ),
      paris,
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      'Coverage gap on 2026-06-10 from 06:00 to 07:00: no ENERGY element applies, so the energy would be priced 0',
    ]);
  });

  test('reports an overlap of ENERGY elements', () => {
    const result = validateOcpiTariff221(
      tariff(
        [energy({ end_time: '12:00' }), energy({ start_time: '11:00', end_time: '00:00' })],
        '2026-06-09T22:00:00Z',
        '2026-06-10T22:00:00Z',
      ),
      paris,
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      'Coverage overlap on 2026-06-10 from 11:00 to 12:00: ENERGY elements 0, 1 all apply, so the price would depend on element order',
    ]);
  });

  test('treats end_time 00:00 as the end of the day, not as a wrap', () => {
    const result = validateOcpiTariff221(
      tariff(
        [
          energy({ start_time: '22:00', end_time: '00:00' }),
          energy({ start_time: '06:00', end_time: '22:00' }),
        ],
        '2026-06-09T22:00:00Z',
        '2026-06-10T22:00:00Z',
      ),
      paris,
    );
    expect(result.errors).toEqual([
      'Coverage gap on 2026-06-10 from 00:00 to 06:00: no ENERGY element applies, so the energy would be priced 0',
    ]);
  });

  test('evaluates the date and time restrictions of a wrapping element independently', () => {
    const day = energy({ start_time: '06:00', end_time: '22:00' });
    const nightOfTenth = energy({
      start_time: '22:00',
      end_time: '06:00',
      start_date: '2026-06-10',
      end_date: '2026-06-11',
    });
    const nightOfEleventh = energy({
      start_time: '22:00',
      end_time: '06:00',
      start_date: '2026-06-11',
      end_date: '2026-06-12',
    });
    const start = '2026-06-09T22:00:00Z';
    const end = '2026-06-11T22:00:00Z';
    expect(
      validateOcpiTariff221(tariff([day, nightOfTenth, nightOfEleventh], start, end), paris),
    ).toEqual({ valid: true, errors: [] });
    // The element dated 2026-06-10 covers 00:00-06:00 of the 10th, never of its end_date.
    expect(validateOcpiTariff221(tariff([day, nightOfTenth], start, end), paris).errors).toEqual([
      'Coverage gap on 2026-06-11 from 00:00 to 06:00: no ENERGY element applies, so the energy would be priced 0',
      'Coverage gap on 2026-06-11 from 22:00 to 24:00: no ENERGY element applies, so the energy would be priced 0',
    ]);
  });

  test('checks only the minutes inside the validity window on partial days', () => {
    const result = validateOcpiTariff221(
      tariff(
        [
          energy({ start_time: '06:00', start_date: '2026-06-10', end_date: '2026-06-11' }),
          energy({ end_time: '06:00', start_date: '2026-06-11', end_date: '2026-06-12' }),
        ],
        '2026-06-10T04:00:00Z',
        '2026-06-11T04:00:00Z',
      ),
      paris,
    );
    expect(result.errors).toEqual([]);
  });

  test('does not check the date on which the window ends at local midnight', () => {
    const result = validateOcpiTariff221(
      tariff(
        [energy({ start_date: '2026-06-10', end_date: '2026-06-11' })],
        '2026-06-09T22:00:00Z',
        '2026-06-10T22:00:00Z',
      ),
      paris,
    );
    expect(result.errors).toEqual([]);
  });

  test('honours day_of_week', () => {
    const result = validateOcpiTariff221(
      tariff(
        [energy({ day_of_week: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'] })],
        '2026-06-11T22:00:00Z',
        '2026-06-13T22:00:00Z',
      ),
      paris,
    );
    expect(result.errors).toEqual([
      'Coverage gap on 2026-06-13 from 00:00 to 24:00: no ENERGY element applies, so the energy would be priced 0',
    ]);
  });

  test('ignores non-ENERGY elements for coverage', () => {
    const flat: TariffElement = { price_components: [{ type: 'FLAT', price: 0.5, step_size: 1 }] };
    const result = validateOcpiTariff221(
      tariff([flat, energy({ end_time: '12:00' })], '2026-06-09T22:00:00Z', '2026-06-10T22:00:00Z'),
      paris,
    );
    expect(result.errors).toEqual([
      'Coverage gap on 2026-06-10 from 12:00 to 24:00: no ENERGY element applies, so the energy would be priced 0',
    ]);
  });

  test('handles the 23-hour spring DST day without a false gap', () => {
    const result = validateOcpiTariff221(
      tariff(peakOffPeak, '2026-03-27T23:00:00Z', '2026-03-30T22:00:00Z'),
      paris,
    );
    expect(result.errors).toEqual([]);
  });

  test('does not require coverage of the wall-clock hour skipped on the spring DST day', () => {
    const result = validateOcpiTariff221(
      tariff(
        [energy({ end_time: '02:00' }), energy({ start_time: '03:00' })],
        '2026-03-28T23:00:00Z',
        '2026-03-29T22:00:00Z',
      ),
      paris,
    );
    expect(result.errors).toEqual([]);
  });

  test('treats an end_time of 00:00 without start_time as the whole day', () => {
    const result = validateOcpiTariff221(
      tariff([energy({ end_time: '00:00' })], '2026-06-09T22:00:00Z', '2026-06-10T22:00:00Z'),
      paris,
    );
    expect(result.errors).toEqual([]);
  });

  test('handles the 25-hour autumn DST day without a false overlap', () => {
    const result = validateOcpiTariff221(
      tariff(peakOffPeak, '2026-10-23T22:00:00Z', '2026-10-26T23:00:00Z'),
      paris,
    );
    expect(result.errors).toEqual([]);
  });

  test('reports a gap in the hour that exists twice on the autumn DST day', () => {
    const result = validateOcpiTariff221(
      tariff(
        [energy({ end_time: '02:00' }), energy({ start_time: '03:00' })],
        '2026-10-24T22:00:00Z',
        '2026-10-25T23:00:00Z',
      ),
      paris,
    );
    expect(result.errors).toEqual([
      'Coverage gap on 2026-10-25 from 02:00 to 03:00: no ENERGY element applies, so the energy would be priced 0',
    ]);
  });

  test('rejects a price or VAT with more than 4 decimals', () => {
    const element: TariffElement = {
      price_components: [{ type: 'ENERGY', price: 0.12345, vat: 5.55555, step_size: 1 }],
    };
    const result = validateOcpiTariff221(
      tariff([element], '2026-06-09T22:00:00Z', '2026-06-10T22:00:00Z'),
      paris,
    );
    expect(result.errors).toEqual([
      'elements[0].price_components[0].price has more than 4 decimals: 0.12345',
      'elements[0].price_components[0].vat has more than 4 decimals: 5.55555',
    ]);
  });

  test('requires start_date_time and end_date_time', () => {
    const result = validateOcpiTariff221(tariff([energy()], '2026-06-09T22:00:00Z'), paris);
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      'end_date_time is required: coverage is only verifiable on a bounded tariff',
    ]);
  });

  test('rejects an empty validity window', () => {
    const result = validateOcpiTariff221(
      tariff([energy()], '2026-06-10T22:00:00Z', '2026-06-10T22:00:00Z'),
      paris,
    );
    expect(result.errors).toEqual(['end_date_time must be after start_date_time']);
  });

  test('reports restrictions that make coverage unverifiable', () => {
    const result = validateOcpiTariff221(
      tariff(
        [energy({ min_kwh: 20 }), energy({ max_duration: 3600, reservation: 'RESERVATION' })],
        '2026-06-09T22:00:00Z',
        '2026-06-10T22:00:00Z',
      ),
      paris,
    );
    expect(result.valid).toBe(false);
    expect(result.errors).toEqual([
      'elements[0].restrictions.min_kwh makes ENERGY coverage unverifiable',
      'elements[1].restrictions.max_duration makes ENERGY coverage unverifiable',
      'elements[1].restrictions.reservation makes ENERGY coverage unverifiable',
    ]);
  });
});
