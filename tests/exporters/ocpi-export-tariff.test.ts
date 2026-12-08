import { describe, expect, test } from 'vite-plus/test';
import { toConversionReport } from '../../src/domain/conversion-report.ts';
import type { ResolvedInterval, ResolvedSchedule } from '../../src/domain/schedule.ts';
import { exportOcpiTariff221 } from '../../src/exporters/ocpi/export-tariff.ts';
import { validateOcpiTariff221 } from '../../src/validation/ocpi/validate-tariff.ts';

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
    ...overrides,
  };
}

function energy(price: number) {
  return [{ type: 'ENERGY', price, vat: 20, step_size: 1 }];
}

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

  test('reports the rounding of an extracted price with the exact quotient and the delta', () => {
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
          'Source price 0.1900 / 1.2 = 0.15833333333333333333 is exported as 0.1583 (delta -0.00003333333333333333)',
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
          'Source price 0.14808000000000000000000012 / 1.2 = 0.1234000000000000000000001 ' +
          'is exported as 0.1234 (delta -1e-25)',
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
        detail: expect.stringMatching(/^Source price 0\.14808 \/ 1\.200000000000000000001 = /),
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
