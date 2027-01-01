import { describe, expect, test } from 'vite-plus/test';
import { toConversionReport } from '../../src/domain/conversion-report.ts';
import type { ResolvedInterval, ResolvedSchedule } from '../../src/domain/schedule.ts';
import {
  exportOcpiTariff221,
  exportedOcpiEnergyPrice,
  type SubscriptionSpread,
} from '../../src/exporters/ocpi/export-tariff.ts';
import {
  energyElementAt,
  validateOcpiTariff221,
} from '../../src/validation/ocpi/validate-tariff.ts';

const timeZone = 'Europe/Paris';

const options = {
  countryCode: 'FR',
  partyId: 'OVA',
  tariffId: 'SYNTHETIC-TEMPO-2026-03',
  lastUpdated: '2026-11-30T00:00:00Z',
  vatRatePercent: '20',
};

type Slot = readonly [startTime: string, endTime: string, price: string, colour?: string];

function zoned(date: string, time: string): string {
  const day = Temporal.PlainDate.from(date);
  const [plainDate, plainTime] = time === '24:00' ? [day.add({ days: 1 }), '00:00'] : [day, time];
  return plainDate.toPlainDateTime(plainTime).toZonedDateTime(timeZone).toString();
}

function day(date: string, ...slots: Slot[]): ResolvedInterval[] {
  return slots.map(([startTime, endTime, price, colour]) => ({
    date,
    startTime,
    endTime,
    start: zoned(date, startTime),
    end: zoned(date, endTime),
    pricePerKwh: price,
    versionId: 'v2026-02',
    contributions: [
      {
        groupId: 'energy',
        elementId: colour === undefined ? `energy-${startTime}` : `energy-${colour}-${startTime}`,
        price,
      },
    ],
    ...(colour === undefined
      ? {}
      : { calendarValue: { calendar: 'FR_TEMPO', calendarDay: date, value: colour } }),
  }));
}

function schedule(
  intervals: ResolvedInterval[],
  overrides: Partial<ResolvedSchedule> = {},
): ResolvedSchedule {
  const first = intervals[0];
  const last = intervals.at(-1);
  return {
    tariffId: 'synthetic-tempo/6kVA',
    currency: 'EUR',
    timeZone,
    priceBasis: 'TAX_EXCLUDED',
    period: { start: first?.start ?? '', end: last?.end ?? '' },
    intervals,
    versionIds: ['v2026-02'],
    subscriptions: [],
    ...overrides,
  };
}

function energy(price: number) {
  return [{ type: 'ENERGY', price, vat: 20, step_size: 1 }];
}

test('a price of power is reported at its path, and adds no element', () => {
  const charged = schedule(day('2026-03-02', ['00:00', '24:00', '0.2000']));
  const charge = {
    dimension: 'CAPACITY',
    powerUnit: 'KVA',
    versionId: 'v2026-02',
    groupId: 'power',
    elementId: 'subscribed',
    price: '1.20',
    period: 'MONTH',
    ...charged.period,
  } as const;
  const result = exportOcpiTariff221(
    {
      ...charged,
      powerCharges: [
        charge,
        { ...charge, dimension: 'DEMAND', powerUnit: 'KW', elementId: 'peak', price: null },
      ],
    },
    options,
  );
  expect(result.status).toBe('PARTIAL');
  expect(result.data?.elements).toEqual(exportOcpiTariff221(charged, options).data?.elements);
  expect(result.unmappedFeatures.filter((f) => f.code === 'POWER_BASED_CHARGE')).toEqual([
    expect.objectContaining({
      source: 'subscribed',
      path: '/powerCharges/0',
      detail: expect.stringContaining('1.20 EUR per KVA of subscribed power per MONTH'),
    }),
    expect.objectContaining({
      source: 'peak',
      path: '/powerCharges/1',
      detail: expect.stringContaining('an unknown amount per KW of peak power per MONTH'),
    }),
  ]);
});

describe('subscriptions (#174)', () => {
  const charged = schedule(day('2026-03-02', ['00:00', '24:00', '0.2000']));
  const entry = {
    versionId: 'v2026-02',
    groupId: 'fixed',
    elementId: 'supply',
    price: '12.00',
    period: 'QUARTER',
    ...charged.period,
  } as const;

  test('each one is reported at its path, none becomes a session fee', () => {
    const result = exportOcpiTariff221(
      { ...charged, subscriptions: [entry, { ...entry, elementId: 'metering', price: null }] },
      options,
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures.map((f) => [f.code, f.source, f.path, f.detail])).toEqual([
      [
        'FIXED_SUBSCRIPTION_CHARGE',
        'supply',
        '/subscriptions/0',
        'Version v2026-02 charges 12.00 EUR per QUARTER; an OCPI tariff has no recurring charge.',
      ],
      [
        'FIXED_SUBSCRIPTION_CHARGE',
        'metering',
        '/subscriptions/1',
        'Version v2026-02 charges an unknown amount per QUARTER; an OCPI tariff has no recurring charge.',
      ],
    ]);
    expect(result.data).toEqual(exportOcpiTariff221(charged, options).data);
  });

  describe('spread over hours', () => {
    const spread = (
      subscriptions: ResolvedSchedule['subscriptions'],
      hoursPerMonth: string,
      overrides: Partial<ResolvedSchedule> = {},
      basis: SubscriptionSpread['basis'] = 'CHARGING_TIME',
    ) =>
      exportOcpiTariff221(
        { ...charged, ...overrides, subscriptions },
        { ...options, subscriptionSpread: { basis, hoursPerMonth } },
      );
    const time = (price: number) => ({ type: 'TIME', price, vat: 20, step_size: 1 });

    test.each([
      ['DAY', '1.20', 0.9125],
      ['MONTH', '15.00', 0.375],
      ['QUARTER', '45.00', 0.375],
      ['HALF_YEAR', '90.00', 0.375],
      ['YEAR', '180.00', 0.375],
    ] as const)('converts a price per %s', (period, price, hourly) => {
      const result = spread([{ ...entry, period, price }], '40');
      expect(result.data!.elements).toEqual([
        {
          ...exportOcpiTariff221(charged, options).data!.elements[0],
          price_components: [...energy(0.2), time(hourly)],
        },
      ]);
      expect(result.status).toBe('PARTIAL');
      expect(result.unmappedFeatures.map((f) => [f.code, f.path])).toEqual([
        ['FIXED_SUBSCRIPTION_CHARGE', '/subscriptions/0'],
      ]);
      expect(result.unmappedFeatures[0]!.detail).toContain(
        'annualized allocation estimate, over 40 hours of charging',
      );
    });

    test('adds up the known subscriptions, extracts VAT once and reports the rounding', () => {
      const monthly = { ...entry, period: 'MONTH' } as const;
      const result = spread(
        [
          { ...monthly, price: '10.00' },
          { ...monthly, price: '8.00' },
          { ...monthly, price: null },
        ],
        '730',
        { priceBasis: 'TAX_INCLUDED' },
      );
      // 18 / 1.2 / 730 = 0.020547…
      expect(result.data!.elements[0]!.price_components[1]).toEqual(time(0.0205));
      expect(
        result.unmappedFeatures.filter((f) => f.path === undefined).map((f) => f.code),
      ).toEqual(expect.arrayContaining(['PRICE_PRECISION', 'TAXES']));
      expect(result.unmappedFeatures.filter((f) => f.path !== undefined)).toHaveLength(3);
    });

    test('changes the hourly price with the version, at the same energy price', () => {
      const [first, second] = [
        day('2026-03-02', ['00:00', '24:00', '0.2000']),
        day('2026-03-03', ['00:00', '24:00', '0.2000']).map((i) => ({ ...i, versionId: 'v2' })),
      ];
      const intervals = [...first!, ...second!];
      const result = spread(
        [
          { ...entry, period: 'MONTH', price: '15.00' },
          { ...entry, period: 'MONTH', price: '16.00', versionId: 'v2' },
        ],
        '40',
        { intervals, period: schedule(intervals).period },
      );
      expect(
        result.data!.elements.map((e) => [e.restrictions?.start_date, e.price_components[1]]),
      ).toEqual([
        ['2026-03-02', time(0.375)],
        ['2026-03-03', time(0.4)],
      ]);
    });

    test('bills the time without charging at the same price when the basis is the connection', () => {
      const result = spread(
        [{ ...entry, period: 'MONTH', price: '15.00' }],
        '40',
        {},
        'CONNECTED_TIME',
      );
      expect(result.data!.elements[0]!.price_components).toEqual([
        ...energy(0.2),
        time(0.375),
        { ...time(0.375), type: 'PARKING_TIME' },
      ]);
      expect(result.data!.tariff_alt_text![0]!.text).toContain('40 hours of connection per month');
      expect(result.unmappedFeatures[0]!.detail).toContain('40 hours of connection per month');
    });

    test.each([undefined, 'PARKING', 'toString'])('refuses the basis %s', (basis) => {
      const refusal = [{ code: 'SUBSCRIPTION_SPREAD_INVALID', category: 'MISSING_DATA' }];
      const result = exportOcpiTariff221(charged, {
        ...options,
        subscriptionSpread: { basis, hoursPerMonth: '40' } as unknown as SubscriptionSpread,
      });
      expect(result.classifiedWarnings).toMatchObject(refusal);
    });

    test('adds no hourly price without a known subscription', () => {
      const result = spread([{ ...entry, price: null }], '40');
      expect(result.data).toEqual(exportOcpiTariff221(charged, options).data);
    });

    test.each(['0', '-1', '745', 'many', 'NaN', ''])('refuses %j hours', (hours) => {
      const result = spread([entry], hours);
      expect(result.data).toBeUndefined();
      expect(result.classifiedWarnings).toMatchObject([
        { code: 'SUBSCRIPTION_SPREAD_INVALID', category: 'MISSING_DATA' },
      ]);
    });

    test('refuses a price that is not a number, and a VAT rate without a price before VAT', () => {
      expect(spread([{ ...entry, price: 'free' }], '40').classifiedWarnings).toMatchObject([
        { code: 'PRICE_INVALID' },
      ]);
      const result = exportOcpiTariff221(
        { ...charged, priceBasis: 'TAX_INCLUDED', subscriptions: [entry] },
        {
          ...options,
          vatRatePercent: '-100',
          subscriptionSpread: { basis: 'CHARGING_TIME', hoursPerMonth: '40' },
        },
      );
      expect(result.classifiedWarnings).toMatchObject([{ code: 'VAT_RATE_INVALID' }]);
    });
  });
});

describe('exportOcpiTariff221', () => {
  test('exports a BASE schedule as one element without time restriction', () => {
    const result = exportOcpiTariff221(
      schedule([
        ...day('2026-06-10', ['00:00', '24:00', '0.1952']),
        ...day('2026-06-11', ['00:00', '24:00', '0.1952']),
        ...day('2026-06-12', ['00:00', '24:00', '0.1952']),
      ]),
      options,
    );
    expect(result.status).toBe('LOSSLESS');
    expect(result.warnings).toEqual([]);
    expect(result.unmappedFeatures).toEqual([]);
    expect(result.data).toEqual({
      country_code: 'FR',
      party_id: 'OVA',
      id: 'SYNTHETIC-TEMPO-2026-03',
      currency: 'EUR',
      tariff_alt_text: [
        {
          language: 'en',
          text: 'Projection of tariff synthetic-tempo/6kVA (versions v2026-02) from 2026-06-10T00:00:00+02:00[Europe/Paris] to 2026-06-13T00:00:00+02:00[Europe/Paris]: energy prices only, subscription excluded.',
        },
      ],
      elements: [
        {
          price_components: energy(0.1952),
          restrictions: { start_date: '2026-06-10', end_date: '2026-06-13' },
        },
      ],
      start_date_time: '2026-06-09T22:00:00Z',
      end_date_time: '2026-06-12T22:00:00Z',
      last_updated: '2026-11-30T00:00:00Z',
    });
    expect(Object.keys(result.data ?? {})).toEqual([
      'country_code',
      'party_id',
      'id',
      'currency',
      'tariff_alt_text',
      'elements',
      'start_date_time',
      'end_date_time',
      'last_updated',
    ]);
  });

  test('exports peak and off-peak hours split at midnight, ending the day with 00:00', () => {
    const hphc: Slot[] = [
      ['00:00', '06:00', '0.1500'],
      ['06:00', '22:00', '0.2400'],
      ['22:00', '24:00', '0.1500'],
    ];
    const result = exportOcpiTariff221(
      schedule([...day('2026-06-10', ...hphc), ...day('2026-06-11', ...hphc)]),
      options,
    );
    expect(result.status).toBe('LOSSLESS');
    const dates = { start_date: '2026-06-10', end_date: '2026-06-12' };
    expect(result.data?.elements).toEqual([
      {
        price_components: energy(0.15),
        restrictions: { start_time: '00:00', end_time: '06:00', ...dates },
      },
      {
        price_components: energy(0.24),
        restrictions: { start_time: '06:00', end_time: '22:00', ...dates },
      },
      {
        price_components: energy(0.15),
        restrictions: { start_time: '22:00', end_time: '00:00', ...dates },
      },
    ]);
  });

  test('exports Tempo colour changes as per-date elements and reports the calendar dependency', () => {
    const tempo = schedule([
      ...day(
        '2026-03-23',
        ['06:00', '22:00', '0.1500', 'BLUE'],
        ['22:00', '24:00', '0.1200', 'BLUE'],
      ),
      ...day(
        '2026-03-24',
        ['00:00', '06:00', '0.1200', 'BLUE'],
        ['06:00', '22:00', '0.1850', 'WHITE'],
        ['22:00', '24:00', '0.1440', 'WHITE'],
      ),
      ...day(
        '2026-03-25',
        ['00:00', '06:00', '0.1440', 'WHITE'],
        ['06:00', '22:00', '0.6000', 'RED'],
        ['22:00', '24:00', '0.1560', 'RED'],
      ),
      ...day('2026-03-26', ['00:00', '06:00', '0.1560', 'RED']),
    ]);
    const result = exportOcpiTariff221(tempo, options);
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures).toEqual([
      expect.objectContaining({ code: 'EXTERNAL_CALENDAR_DEPENDENCY', source: 'FR_TEMPO' }),
    ]);
    const rows = result.data?.elements.map((element) => [
      element.restrictions?.start_date,
      element.restrictions?.end_date,
      element.restrictions?.start_time,
      element.restrictions?.end_time,
      element.price_components[0]?.price,
    ]);
    expect(rows).toEqual([
      ['2026-03-23', '2026-03-24', '06:00', '22:00', 0.15],
      ['2026-03-23', '2026-03-24', '22:00', '00:00', 0.12],
      ['2026-03-24', '2026-03-25', '00:00', '06:00', 0.12],
      ['2026-03-24', '2026-03-25', '06:00', '22:00', 0.185],
      ['2026-03-24', '2026-03-25', '22:00', '00:00', 0.144],
      ['2026-03-25', '2026-03-26', '00:00', '06:00', 0.144],
      ['2026-03-25', '2026-03-26', '06:00', '22:00', 0.6],
      ['2026-03-25', '2026-03-26', '22:00', '00:00', 0.156],
      ['2026-03-26', '2026-03-27', '00:00', '06:00', 0.156],
    ]);
    expect(result.data?.start_date_time).toBe('2026-03-23T05:00:00Z');
    expect(result.data?.end_date_time).toBe('2026-03-26T05:00:00Z');
    const components = result.data?.elements.flatMap((element) => element.price_components) ?? [];
    expect(components.every((component) => component.type === 'ENERGY')).toBe(true);
    expect(validateOcpiTariff221(result.data, { timeZone })).toEqual({ valid: true, errors: [] });

    const again = exportOcpiTariff221(tempo, options);
    expect(JSON.stringify(again)).toBe(JSON.stringify(result));
  });

  describe('weekday restrictions', () => {
    const DAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
    const WEEKDAYS = DAYS.slice(0, 5);
    /** Whole days from `from` over `count` days, priced by `price`. */
    const days = (from: string, count: number, price: (day: Temporal.PlainDate) => string) =>
      Array.from({ length: count }, (_, i) =>
        Temporal.PlainDate.from(from).add({ days: i }),
      ).flatMap((date) => day(date.toString(), ['00:00', '24:00', price(date)]));
    const weekend = (date: Temporal.PlainDate) => (date.dayOfWeek > 5 ? '0.1000' : '0.2000');
    const exported = (intervals: ResolvedInterval[]) =>
      exportOcpiTariff221(schedule(intervals), options).data!.elements.map((e) => [
        e.price_components[0]!.price,
        e.restrictions,
      ]);

    test('states a weekend price once for the whole period', () => {
      // Thursday 1 October 2026 to Wednesday 30 December.
      expect(exported(days('2026-10-01', 91, weekend))).toEqual([
        [0.2, { start_date: '2026-10-01', end_date: '2026-12-31', day_of_week: WEEKDAYS }],
        [
          0.1,
          { start_date: '2026-10-03', end_date: '2026-12-28', day_of_week: ['SATURDAY', 'SUNDAY'] },
        ],
      ]);
    });

    test('splits the weekdays at a holiday priced as a weekend', () => {
      // Wednesday 11 November 2026.
      const price = (d: Temporal.PlainDate) =>
        d.toString() === '2026-11-11' ? '0.1000' : weekend(d);
      const intervals = days('2026-11-02', 21, price);
      const tariff = exportOcpiTariff221(schedule(intervals), options).data!;
      // The holiday joins one of the weekend ranges: that Wednesday is the only one in it.
      expect(tariff.elements).toHaveLength(4);
      // Every day has one price, whatever the order of the elements.
      const reversed = { ...tariff, elements: tariff.elements.toReversed() };
      for (const { elements } of [tariff, reversed]) {
        const at = energyElementAt({ ...tariff, elements });
        for (const { date, pricePerKwh } of intervals) {
          const index = at(Temporal.PlainDate.from(date), 0)!;
          expect(elements[index]!.price_components[0]!.price).toBe(Number(pricePerKwh));
        }
      }
    });

    test('keeps plain dates when they do not skip a day', () => {
      expect(exported(days('2026-10-05', 5, weekend))).toEqual([
        [0.2, { start_date: '2026-10-05', end_date: '2026-10-10' }],
      ]);
    });

    test('keeps plain dates for announced days, even when they repeat every week', () => {
      const intervals = Array.from({ length: 14 }, (_, i) => {
        const date = Temporal.PlainDate.from('2026-10-05').add({ days: i });
        const red = date.dayOfWeek === 1;
        const slot = ['00:00', '24:00', red ? '0.7000' : '0.1000', red ? 'RED' : 'BLUE'] as const;
        return day(date.toString(), slot);
      }).flat();
      const elements = exported(intervals);
      expect(elements).toHaveLength(4);
      for (const [, restrictions] of elements)
        expect(restrictions).not.toHaveProperty('day_of_week');
    });
  });

  test('converts the period across the spring DST change to UTC', () => {
    const result = exportOcpiTariff221(
      schedule([
        ...day('2026-03-28', ['06:00', '24:00', '0.1952']),
        ...day('2026-03-29', ['00:00', '24:00', '0.1952']),
        ...day('2026-03-30', ['00:00', '06:00', '0.1952']),
      ]),
      options,
    );
    expect(result.status).toBe('LOSSLESS');
    expect(result.data?.start_date_time).toBe('2026-03-28T05:00:00Z');
    expect(result.data?.end_date_time).toBe('2026-03-30T04:00:00Z');
  });

  test('converts the period across the autumn DST change to UTC', () => {
    const result = exportOcpiTariff221(
      schedule([
        ...day('2026-10-24', ['06:00', '24:00', '0.1952']),
        ...day('2026-10-25', ['00:00', '24:00', '0.1952']),
        ...day('2026-10-26', ['00:00', '06:00', '0.1952']),
      ]),
      options,
    );
    expect(result.status).toBe('LOSSLESS');
    expect(result.data?.start_date_time).toBe('2026-10-24T04:00:00Z');
    expect(result.data?.end_date_time).toBe('2026-10-26T05:00:00Z');
  });

  test('accepts a period given as offset date-times without a time zone annotation', () => {
    const result = exportOcpiTariff221(
      schedule(day('2026-03-28', ['06:00', '24:00', '0.1952']), {
        period: { start: '2026-03-28T06:00+01:00', end: '2026-03-29T00:00+01:00' },
      }),
      options,
    );
    expect(result.data?.start_date_time).toBe('2026-03-28T05:00:00Z');
    expect(result.data?.end_date_time).toBe('2026-03-28T23:00:00Z');
  });

  test('extracts VAT exactly from a tax-included price and reports the remaining taxes', () => {
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', '0.1800']), { priceBasis: 'TAX_INCLUDED' }),
      options,
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.data?.elements[0]?.price_components).toEqual(energy(0.15));
    expect(result.unmappedFeatures.map((feature) => feature.code)).toEqual(['TAXES']);
    expect(result.unmappedFeatures[0]?.detail).toContain('excise');
  });

  test('reports the rounding of an extracted price with its exact delta on the source price', () => {
    const result = exportOcpiTariff221(
      schedule(
        [
          ...day('2026-06-10', ['00:00', '12:00', '0.1900'], ['12:00', '24:00', '0.1800']),
          ...day('2026-06-11', ['00:00', '12:00', '0.1900'], ['12:00', '24:00', '0.1800']),
        ],
        { priceBasis: 'TAX_INCLUDED' },
      ),
      options,
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.data?.elements.map((element) => element.price_components[0]?.price)).toEqual([
      0.1583, 0.15,
    ]);
    const precision = result.unmappedFeatures.filter((f) => f.code === 'PRICE_PRECISION');
    expect(precision).toEqual([
      {
        code: 'PRICE_PRECISION',
        category: 'PRECISION_LOSS',
        source: 'v2026-02/energy-00:00',
        detail:
          'Source price 0.1900 / 1.2 is exported as 0.1583 (0.1583 × 1.2 = 0.18996, delta -0.00004 on the source price)',
      },
    ]);
  });

  test('reports PRECISION_LOSS when the VAT quotient needs more than 20 significant digits', () => {
    // 1.2 × (0.1234 + 1e-25): the quotient rounds to 0.1234 at 20 significant digits.
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', '0.14808000000000000000000012']), {
        priceBasis: 'TAX_INCLUDED',
      }),
      options,
    );
    expect(result.data?.elements[0]?.price_components[0]?.price).toBe(0.1234);
    const precision = result.unmappedFeatures.filter((f) => f.code === 'PRICE_PRECISION');
    expect(precision).toEqual([
      {
        code: 'PRICE_PRECISION',
        category: 'PRECISION_LOSS',
        source: 'v2026-02/energy-00:00',
        detail:
          'Source price 0.14808000000000000000000012 / 1.2 is exported as 0.1234 ' +
          '(0.1234 × 1.2 = 0.14808, delta -1.2e-25 on the source price)',
      },
    ]);
  });

  test('reports PRECISION_LOSS when the VAT rate itself needs more than 20 significant digits', () => {
    // 0.14808 / 1.200000000000000000001 is not 0.1234; a divisor rounded to
    // 20 significant digits (1.2) would hide the loss.
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', '0.14808']), { priceBasis: 'TAX_INCLUDED' }),
      { ...options, vatRatePercent: '20.0000000000000000001' },
    );
    expect(result.data?.elements[0]?.price_components[0]?.price).toBe(0.1234);
    const precision = result.unmappedFeatures.filter((f) => f.code === 'PRICE_PRECISION');
    expect(precision).toEqual([
      expect.objectContaining({
        category: 'PRECISION_LOSS',
        source: 'v2026-02/energy-00:00',
        detail: expect.stringMatching(
          /^Source price 0\.14808 \/ 1\.200000000000000000001 is exported as 0\.1234 .*delta 1\.234e-22 /,
        ),
      }),
    ]);
  });

  test('reports no PRECISION_LOSS for a long tax-included price whose quotient has 4 decimals', () => {
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', '0.14808000000000000000000000']), {
        priceBasis: 'TAX_INCLUDED',
      }),
      options,
    );
    expect(result.data?.elements[0]?.price_components[0]?.price).toBe(0.1234);
    expect(result.unmappedFeatures.map((f) => f.code)).toEqual(['TAXES']);
  });

  test('passes 4-decimal tax-excluded prices through unchanged', () => {
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', '0.1952'])),
      options,
    );
    expect(result.status).toBe('LOSSLESS');
    expect(JSON.stringify(result.data?.elements[0]?.price_components)).toBe(
      '[{"type":"ENERGY","price":0.1952,"vat":20,"step_size":1}]',
    );
  });

  test('rounds a tax-excluded price with more than 4 decimals and reports it', () => {
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', '0.19525'])),
      options,
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.data?.elements[0]?.price_components[0]?.price).toBe(0.1952);
    expect(result.unmappedFeatures).toEqual([
      {
        code: 'PRICE_PRECISION',
        category: 'PRECISION_LOSS',
        source: 'v2026-02/energy-00:00',
        detail: 'Source price 0.19525 is exported as 0.1952 (delta -0.00005)',
      },
    ]);
  });

  test('reports a 4-decimal price that does not survive as a JSON number', () => {
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', '9007199254740993'])),
      options,
    );
    expect(result.status).toBe('PARTIAL');
    expect(result.data?.elements[0]?.price_components[0]?.price).toBe(9007199254740992);
    expect(result.unmappedFeatures).toEqual([
      {
        code: 'PRICE_PRECISION',
        category: 'PRECISION_LOSS',
        source: 'v2026-02/energy-00:00',
        detail:
          'Source price 9007199254740993 is exported as the JSON number 9007199254740992: 9007199254740993.0000 does not survive as a number (delta -1)',
      },
    ]);
  });

  test('refuses an empty schedule', () => {
    const result = exportOcpiTariff221(
      schedule([], { period: { start: '2026-06-10T00:00+02:00', end: '2026-06-11T00:00+02:00' } }),
      options,
    );
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
  });

  test('refuses a VAT rate that is not a decimal number', () => {
    const result = exportOcpiTariff221(schedule(day('2026-06-10', ['00:00', '24:00', '0.1952'])), {
      ...options,
      vatRatePercent: 'twenty',
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.warnings.join('\n')).toContain('twenty');
  });

  test('refuses an output that the validator rejects', () => {
    // The period claims the whole of 2026-06-11, the intervals stop at 12:00.
    const gapped = exportOcpiTariff221(
      schedule(
        [
          ...day('2026-06-10', ['00:00', '24:00', '0.1952']),
          ...day('2026-06-11', ['00:00', '12:00', '0.1952']),
        ],
        { period: { start: zoned('2026-06-10', '00:00'), end: zoned('2026-06-12', '00:00') } },
      ),
      options,
    );
    expect(gapped.status).toBe('UNSUPPORTED');
    expect(gapped.data).toBeUndefined();
    expect(gapped.warnings).toContain(
      'Coverage gap on 2026-06-11 from 12:00 to 24:00: no ENERGY element applies, so the energy would be priced 0',
    );
  });
});

describe('exportOcpiTariff221 findings', () => {
  const reportSource = { format: 'etp/0.1', sourceId: 'synthetic', licence: 'CC0-1.0' };
  const flat = day('2026-06-10', ['00:00', '24:00', '0.1952']);
  const findingsOf = (result: ReturnType<typeof exportOcpiTariff221>) =>
    toConversionReport(result, reportSource).findings.map(({ code, category }) => [code, category]);

  test('reports both the 4-decimal rounding and the JSON number loss of one price', () => {
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', '9007199254740993.00007'])),
      options,
    );
    const report = toConversionReport(result, reportSource);
    expect(report.status).toBe('PARTIAL');
    expect(
      report.findings.map(({ code, category, detail }) => ({ code, category, detail })),
    ).toEqual([
      {
        code: 'PRICE_PRECISION',
        category: 'PRECISION_LOSS',
        detail:
          'Source price 9007199254740993.00007 is exported as the JSON number 9007199254740994: 9007199254740993.0001 does not survive as a number (delta 0.9999)',
      },
      {
        code: 'PRICE_PRECISION',
        category: 'PRECISION_LOSS',
        detail:
          'Source price 9007199254740993.00007 is exported as 9007199254740993.0001 (delta 0.00003)',
      },
    ]);
  });

  test('classifies the tax-included price basis as a feature OCPI cannot express', () => {
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', '0.1800']), { priceBasis: 'TAX_INCLUDED' }),
      options,
    );
    expect(findingsOf(result)).toEqual([['TAXES', 'UNSUPPORTED_FEATURE']]);
  });

  test('classifies the frozen calendar dependency as a feature OCPI cannot express', () => {
    const result = exportOcpiTariff221(
      schedule(day('2026-03-24', ['00:00', '24:00', '0.1200', 'BLUE'])),
      options,
    );
    expect(result.status).toBe('PARTIAL');
    expect(findingsOf(result)).toEqual([['EXTERNAL_CALENDAR_DEPENDENCY', 'UNSUPPORTED_FEATURE']]);
  });

  test('builds a PARTIAL report from a rounded price', () => {
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', '0.19525'])),
      options,
    );
    expect(toConversionReport(result, reportSource).status).toBe('PARTIAL');
    expect(findingsOf(result)).toEqual([['PRICE_PRECISION', 'PRECISION_LOSS']]);
  });

  test.each([
    [
      'an empty schedule',
      schedule([], { period: { start: '2026-06-10T00:00+02:00', end: '2026-06-11T00:00+02:00' } }),
      options,
      [['EMPTY_SCHEDULE', 'MISSING_DATA']],
    ],
    [
      'a VAT rate that is not a decimal number',
      schedule(flat),
      { ...options, vatRatePercent: 'twenty' },
      [['VAT_RATE_INVALID', 'MISSING_DATA']],
    ],
    [
      'a period that cannot be converted to UTC',
      schedule(flat, { period: { start: 'not a date-time', end: '2026-06-11T00:00+02:00' } }),
      options,
      [['PERIOD_INVALID', 'MISSING_DATA']],
    ],
    [
      'a price that is not a decimal number',
      schedule(day('2026-06-10', ['00:00', '24:00', 'free'])),
      options,
      [['PRICE_INVALID', 'MISSING_DATA']],
    ],
    [
      'an output that the validator rejects',
      schedule(day('2026-06-10', ['00:00', '12:00', '0.19525']), {
        period: { start: zoned('2026-06-10', '00:00'), end: zoned('2026-06-11', '00:00') },
      }),
      options,
      [
        ['OCPI_OUTPUT_INVALID', 'UNSUPPORTED_FEATURE'],
        ['PRICE_PRECISION', 'PRECISION_LOSS'],
      ],
    ],
  ] as const)('classifies the refusal of %s', (_, input, exportOptions, findings) => {
    const result = exportOcpiTariff221(input, exportOptions);
    expect(result.status).toBe('UNSUPPORTED');
    expect(toConversionReport(result, reportSource).status).toBe('UNSUPPORTED');
    expect(findingsOf(result)).toEqual(findings);
  });
});

/** A decimal string as an integer mantissa and a count of decimals. */
function scaled(value: string): { readonly mantissa: bigint; readonly decimals: number } {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (match === null) throw new Error(`not a plain decimal: ${value}`);
  const [, sign = '', integer = '', fraction = ''] = match;
  return { mantissa: BigInt(`${sign}${integer}${fraction}`), decimals: fraction.length };
}

function plain(mantissa: bigint, decimals: number): string {
  const negative = mantissa < 0n;
  const digits = (negative ? -mantissa : mantissa).toString().padStart(decimals + 1, '0');
  const body = decimals === 0 ? digits : `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
  return negative ? `-${body}` : body;
}

/**
 * Reference for the exported price: `price / (1 + rate / 100)` rounded half-even
 * to 4 decimals, from an integer quotient and remainder, with no finite precision.
 */
function referenceVatExtracted(price: string, ratePercent: string): string {
  const source = scaled(price);
  const rate = scaled(ratePercent);
  const rateScale = 10n ** BigInt(rate.decimals + 2);
  // price × 10^4 / ((rateScale + rate) / rateScale), as num / den with den > 0.
  const num = source.mantissa * 10n ** 4n * rateScale;
  const den = (rateScale + rate.mantissa) * 10n ** BigInt(source.decimals);
  if (den <= 0n) throw new Error('reference expects a positive divisor');
  const negative = num < 0n;
  const magnitude = negative ? -num : num;
  let quotient = magnitude / den;
  const twiceRemainder = 2n * (magnitude % den);
  if (twiceRemainder > den || (twiceRemainder === den && quotient % 2n === 1n)) quotient += 1n;
  return plain(negative && quotient !== 0n ? -quotient : quotient, 4);
}

/** The exported price as a 4-decimal string, a negative zero written as zero. */
function exported(price: string, ratePercent: string): string | undefined {
  const value = exportedOcpiEnergyPrice(price, 'TAX_INCLUDED', ratePercent);
  if (value === undefined) return undefined;
  return value.isZero() ? '0.0000' : value.toFixed(4);
}

/** `(k ± 0.00005) × (1 + rate / 100)`, the half unit away from zero: its quotient is a tie. */
function tiePrice(k: string, ratePercent: string, half: boolean): string {
  const base = scaled(k);
  const rate = scaled(ratePercent);
  const rateScale = 10n ** BigInt(rate.decimals + 2);
  const fourDecimals = base.mantissa * 10n ** BigInt(4 - base.decimals);
  // (2 × fourDecimals + half) / (2 × 10^4) × (rateScale + rate) / rateScale
  // = (2 × fourDecimals + half) × 5 × (rateScale + rate) / (10^5 × rateScale).
  const mantissa =
    (2n * fourDecimals + (half ? (k.startsWith('-') ? -1n : 1n) : 0n)) *
    5n *
    (rateScale + rate.mantissa);
  return plain(mantissa, 5 + rate.decimals + 2);
}

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('exportedOcpiEnergyPrice rounds the VAT-extracted price exactly', () => {
  test.each([
    ['a large price with one significant digit', '1000000000000000000000000000000', '20'],
    ['a large power of ten', '10000000000000000000', '20'],
    ['a large price and a long rate', '123456789012345678901234', '5.5'],
    ['a large negative price', '-1000000000000000000000000000000', '20'],
  ])('rounds %s correctly', (_, price, rate) => {
    expect(exported(price, rate)).toBe(referenceVatExtracted(price, rate));
  });

  test.each([
    ['0.1234', '20'],
    ['0.1235', '20'],
    ['123456789012345.1234', '20'],
    ['123456789012345.1235', '5.5'],
    ['98765432109876543210.9999', '19.6'],
    ['-0.1234', '20'],
    ['-0.1235', '20'],
    ['-123456789012345.1235', '5.5'],
  ])('rounds the exact tie next to %s at %s percent half-even', (k, rate) => {
    const price = tiePrice(k, rate, true);
    const reference = referenceVatExtracted(price, rate);
    // Half-even keeps an even 4th digit and moves an odd one away from zero.
    const lastDigit = Number(k.at(-1));
    const expected =
      lastDigit % 2 === 0 ? k : plain(scaled(k).mantissa + (k.startsWith('-') ? -1n : 1n), 4);
    expect(reference).toBe(expected);
    expect(exported(price, rate)).toBe(reference);
  });

  test.each([
    ['0.1234', '20'],
    ['10000000000000000000.1235', '20'],
    ['-10000000000000000000.1234', '7.25'],
  ])('rounds a price one unit above and below the tie above %s', (k, rate) => {
    const tie = scaled(tiePrice(k, rate, true));
    for (const offset of [1n, -1n]) {
      const price = plain(tie.mantissa + offset, tie.decimals);
      expect(exported(price, rate)).toBe(referenceVatExtracted(price, rate));
    }
  });

  test('leaves a tax-excluded price to the 4-decimal rounding of the price itself', () => {
    expect(exportedOcpiEnergyPrice('0.12345', 'TAX_EXCLUDED', '20')?.toFixed(4)).toBe('0.1234');
    expect(exportedOcpiEnergyPrice('-0.12355', 'TAX_EXCLUDED', '20')?.toFixed(4)).toBe('-0.1236');
    expect(
      exportedOcpiEnergyPrice('1000000000000000000000000000000', 'TAX_EXCLUDED', '20')?.toFixed(4),
    ).toBe('1000000000000000000000000000000.0000');
  });

  test('matches the exact reference on seeded random prices and rates', () => {
    const random = mulberry32(0x0c9158);
    const digits = (count: number) =>
      Array.from({ length: count }, () => Math.floor(random() * 10)).join('');
    const mismatches: string[] = [];
    for (let i = 0; i < 4000; i += 1) {
      const integerDigits = 1 + Math.floor(random() * 32);
      const decimals = Math.floor(random() * 12);
      const sign = random() < 0.3 ? '-' : '';
      const rate = `${Math.floor(random() * 100)}${random() < 0.5 ? `.${digits(1 + Math.floor(random() * 6))}` : ''}`;
      const price =
        i % 2 === 0
          ? `${sign}${digits(integerDigits)}${decimals === 0 ? '' : `.${digits(decimals)}`}`
          : tiePrice(`${sign}${digits(integerDigits)}.${digits(4)}`, rate, true);
      const actual = exported(price, rate);
      const reference = referenceVatExtracted(price, rate);
      if (actual !== reference) mismatches.push(`${price} @ ${rate}%: ${actual} != ${reference}`);
    }
    expect(mismatches.slice(0, 5)).toEqual([]);
  });
});

describe('exportOcpiTariff221 rounds the VAT-extracted price exactly', () => {
  test('writes the correctly rounded price of a large tax-included price', () => {
    const price = '1000000000000000000000000000000';
    const result = exportOcpiTariff221(
      schedule(day('2026-06-10', ['00:00', '24:00', price]), { priceBasis: 'TAX_INCLUDED' }),
      options,
    );
    const rounding = result.unmappedFeatures.find(
      (f) => f.code === 'PRICE_PRECISION' && !f.detail.includes('JSON number'),
    );
    expect(rounding?.detail).toContain(`is exported as ${referenceVatExtracted(price, '20')} `);
  });
});

describe('the plan a schedule was resolved from', () => {
  const plan = {
    id: '',
    name: 'Offer',
    provider: { name: 'Brand' },
    energyMixes: [{ shares: { NUCLEAR: '70' } }],
  };
  const charged = schedule(day('2026-03-02', ['00:00', '24:00', '0.2000']));

  test('adds an energy mix and changes nothing else', () => {
    const without = exportOcpiTariff221(charged, options);
    const described = exportOcpiTariff221(charged, {
      ...options,
      plan: { ...plan, id: charged.tariffId },
      planIsElectricityOffer: true,
    });
    const { energy_mix, ...rest } = described.data!;
    expect(rest).toEqual(without.data);
    expect(described.status).toBe(without.status);
    expect(energy_mix).toEqual({
      is_green_energy: false,
      supplier_name: 'Brand',
      energy_product_name: 'Offer',
    });
    expect(validateOcpiTariff221(described.data, { timeZone }).valid).toBe(true);
  });

  test('is refused when it is another plan', () => {
    const refused = exportOcpiTariff221(charged, { ...options, plan: { ...plan, id: 'other' } });
    expect(refused.status).toBe('UNSUPPORTED');
  });
});

test('refuses a schedule of feed-in prices (ETP-SEM-045), which are not purchase prices', () => {
  const feedIn = schedule(day('2026-12-01', ['00:00', '24:00', '0.0400']), {
    dimension: 'FEED_IN_ENERGY',
  });
  const result = exportOcpiTariff221(feedIn, options);
  expect(result.status).toBe('UNSUPPORTED');
  expect(result.data).toBeUndefined();
  expect(result.classifiedWarnings).toEqual([
    expect.objectContaining({ code: 'SCHEDULE_DIMENSION_MISMATCH', path: '/dimension' }),
  ]);
});
