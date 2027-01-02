import { describe, expect, test } from 'vite-plus/test';
import {
  type CalendarObservationSnapshot,
  type ConversionResult,
  importMyElectricalDataOffer,
  MYELECTRICALDATA_EXTENSION,
  type MyElectricalDataImport,
  type MyElectricalDataImportOptions,
  type MyElectricalDataOfferKey,
  myElectricalDataReportSource,
  type PublicHolidayCalendar,
  resolvePlan,
  toConversionReport,
  validatePivotSemantics,
} from '../../src/index.ts';
import { validatePivotDocument } from '../../src/validation/pivot/validate-document.ts';
import { readFixture } from '../support/fixtures.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const SOURCE = {
  id: 'synthetic-source',
  authority: 'AUTHORITATIVE' as const,
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};
const RETRIEVED_AT = '2026-08-31T12:00:00+02:00';

type Row = Record<string, unknown>;
type Answer = { success: unknown; data: Row[] };

const answer = () => readFixture('sources', 'myelectricaldata', 'offers.synthetic.json') as Answer;
const key = (name: string, offerType: string, powerKva = 6): MyElectricalDataOfferKey => ({
  providerId: 'synthetic-provider',
  name,
  offerType,
  powerKva,
});
const BASE = key('Synthetic Base', 'BASE');
const PEAK = key('Synthetic Peak', 'HC_HP');
const TEMPO = key('Synthetic Tempo', 'TEMPO');

/** Imports, and checks that the report, plan and contract are valid. */
function imported(
  document: unknown,
  offer: MyElectricalDataOfferKey,
  options: MyElectricalDataImportOptions = {},
): ConversionResult<MyElectricalDataImport> {
  const result = importMyElectricalDataOffer(document, offer, options);
  const report = toConversionReport(result, myElectricalDataReportSource(offer, options));
  schemaValid('conversion-report', report);
  if (result.data !== undefined) {
    const { plan, contract } = result.data;
    schemaValid('tariff-plan', plan);
    schemaValid('contract', contract);
    expect(validatePivotSemantics({ plan, contract, report }, consumer)).toEqual([]);
  }
  return result;
}

const codes = (result: ConversionResult<unknown>) => [
  ...(result.classifiedWarnings ?? []).map((f) => f.code),
  ...result.unmappedFeatures.map((f) => f.code),
];

/** The import of the first row of `offer`, alone, after `edit`. */
function withRow(offer: MyElectricalDataOfferKey, edit: Row) {
  const row = answer().data.find((r) => r.name === offer.name)!;
  return imported({ success: true, data: [{ ...row, ...edit }] }, offer);
}

/** The prices of a plan over tariff days, `[start, price]` with the local start. */
function prices(
  { plan, contract }: MyElectricalDataImport,
  fromTariffDay: string,
  toTariffDay: string,
  dayValues: Readonly<Record<string, string>> = {},
  offPeakWindows?: readonly { start: string; end: string }[],
  publicHolidayCalendars: readonly PublicHolidayCalendar[] = [],
) {
  const calendar = plan.calendarReferences[0]?.calendarId;
  const resolved = resolvePlan({
    plan,
    contract: {
      ...contract,
      parameters: { ...contract.parameters, ...(offPeakWindows ? { offPeakWindows } : {}) },
    },
    observations:
      calendar === undefined
        ? []
        : [
            {
              calendar,
              timeZone: 'Europe/Paris',
              source: SOURCE,
              retrievedAt: RETRIEVED_AT,
              days: Object.entries(dayValues).map(([tariffDay, value]) => ({
                calendar,
                tariffDay,
                status: 'CONFIRMED' as const,
                value,
                source: SOURCE,
                retrievedAt: RETRIEVED_AT,
              })),
              findings: [],
            },
          ],
    publicHolidayCalendars,
    period: { fromTariffDay, toTariffDay },
  });
  expect(resolved.data?.gaps).toEqual([]);
  return resolved.data!.intervals.map((i) => [i.start.slice(5, 16), i.pricePerKwh]);
}

const effective = (result: ConversionResult<MyElectricalDataImport>) =>
  result.data?.plan.versions.map((v) => v.effective);

describe('importMyElectricalDataOffer', () => {
  test('orders the versions and reads valid_to as the last second of a Paris day', () => {
    const result = imported(answer(), BASE);
    expect(result.status).toBe('LOSSLESS');
    expect(effective(result)).toEqual([
      { from: '2026-02-01', to: '2026-08-01' },
      { from: '2026-08-01' },
    ]);
    expect(result.data?.contract.parameters).toEqual({ subscribedPowerKva: '6' });
  });

  test('keeps prices digit for digit', () => {
    const result = withRow(BASE, { base_price: '0.20010', subscription_price: '15.86000' });
    const [version] = result.data!.plan.versions;
    const prices = version!.componentGroups.map((g) => g.elements[0]!.priceComponents[0]!.price);
    expect(prices).toEqual(['0.20010', '15.86000']);
  });

  test('prices a Tempo day from 06:00 to 06:00 with its colour, and a missing colour as a gap', () => {
    const { plan, contract } = imported(answer(), TEMPO).data!;
    const day = (tariffDay: string, value: string) => ({
      calendar: 'FR_TEMPO',
      tariffDay,
      status: 'CONFIRMED' as const,
      value,
      source: SOURCE,
      retrievedAt: RETRIEVED_AT,
    });
    const resolve = (...days: ReturnType<typeof day>[]) => {
      const observations: CalendarObservationSnapshot[] = [
        {
          calendar: 'FR_TEMPO',
          timeZone: 'Europe/Paris',
          source: SOURCE,
          retrievedAt: RETRIEVED_AT,
          days,
          findings: [],
        },
      ];
      const period = { fromTariffDay: '2026-09-01', toTariffDay: '2026-09-03' };
      return resolvePlan({ plan, contract, observations, period }).data!;
    };

    const resolved = resolve(day('2026-09-01', 'RED'), day('2026-09-02', 'BLUE'));
    expect(resolved.gaps).toEqual([]);
    expect(resolved.intervals.map(({ start, pricePerKwh }) => [start, pricePerKwh])).toEqual([
      ['2026-09-01T06:00:00+02:00[Europe/Paris]', '0.70000'],
      ['2026-09-01T22:00:00+02:00[Europe/Paris]', '0.16600'],
      ['2026-09-02T00:00:00+02:00[Europe/Paris]', '0.16600'],
      ['2026-09-02T06:00:00+02:00[Europe/Paris]', '0.16000'],
      ['2026-09-02T22:00:00+02:00[Europe/Paris]', '0.13000'],
      ['2026-09-03T00:00:00+02:00[Europe/Paris]', '0.13000'],
    ]);

    // The second day has no colour: no price, never a default blue day.
    const { gaps } = resolve(day('2026-09-01', 'RED'));
    expect(gaps[0]).toMatchObject({ start: '2026-09-02T06:00:00+02:00[Europe/Paris]' });
  });

  test('applies the weekend price from Saturday 00:00 to Sunday 24:00', () => {
    const { data } = imported(answer(), key('Synthetic Weekend', 'BASE_WEEKEND'));
    expect(prices(data!, '2026-09-04', '2026-09-08')).toEqual([
      ['09-04T00:00', '0.21000'],
      ['09-05T00:00', '0.15000'],
      ['09-06T00:00', '0.15000'],
      ['09-07T00:00', '0.21000'],
    ]);
  });

  test.each(['HC_WEEKEND', 'HC_NUIT_WEEKEND'])('keeps weekend bands that differ (%s)', (type) => {
    const row = { ...answer().data[9]!, offer_type: type, hp_price_weekend: '0.19500' };
    const night = key('Synthetic Night Weekend', type);
    const options = type === 'HC_WEEKEND' ? {} : { offPeakHours: 'CONTRACT' as const };
    const { data } = imported({ success: true, data: [row] }, night, options);
    const offPeak = [{ start: '00:00', end: '07:00' }];
    expect(prices(data!, '2026-09-04', '2026-09-06', {}, offPeak)).toEqual([
      ['09-04T00:00', '0.15500'],
      ['09-04T07:00', '0.22500'],
      ['09-05T00:00', '0.15500'],
      ['09-05T07:00', '0.19500'],
    ]);
  });

  describe('conventions', () => {
    const stated = () =>
      readFixture(
        'sources',
        'myelectricaldata',
        'offers-with-conventions.synthetic.json',
      ) as Answer & { conventions: Record<string, unknown> };
    const withConventions = (offer: MyElectricalDataOfferKey, conventions: unknown) =>
      imported({ ...stated(), conventions }, offer, { provider: { name: 'Synthetic Supplier' } });

    test('assumes only what the answer leaves unsaid', () => {
      const { tempo: _, ...common } = stated().conventions;
      expect(codes(withConventions(TEMPO, stated().conventions))).toEqual([]);
      expect(codes(withConventions(TEMPO, common))).toEqual(['TEMPO_HOURS_FROM_FORMAT']);
      expect(
        codes(withConventions(TEMPO, { ...common, tempo: { day_starts_at: '06:00' } })),
      ).toEqual(['TEMPO_HOURS_FROM_FORMAT']);
      expect(codes(withConventions(BASE, { ...common, currency: null }))).toEqual([
        'CURRENCY_FROM_FORMAT',
      ]);
      expect(codes(withConventions(BASE, null))).toEqual([
        'TIME_ZONE_FROM_FORMAT',
        'CURRENCY_FROM_FORMAT',
        'PRICE_BASIS_FROM_FORMAT',
      ]);
    });

    test.each([
      [{ currency: 'CHF' }, '/conventions/currency'],
      [{ price_basis: 'TAX_EXCLUDED' }, '/conventions/price_basis'],
      [{ subscription_price_period: 'YEAR' }, '/conventions/subscription_price_period'],
      [{ energy_price_unit: 'MWh' }, '/conventions/energy_price_unit'],
      [{ time_zone: 'UTC' }, '/conventions/time_zone'],
      [{ public_holidays: 'FR' }, '/conventions/public_holidays'],
      [{ tempo: { off_peak_hours: '23:00-07:00' } }, '/conventions/tempo/off_peak_hours'],
    ])('refuses a convention it does not apply: %j', (edit, path) => {
      const result = withConventions(TEMPO, { ...stated().conventions, ...edit });
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.classifiedWarnings).toMatchObject([{ code: 'UNSUPPORTED_CONVENTION', path }]);
    });

    test.each([
      ['EUR', '/conventions'],
      [{ tempo: '22:00-06:00' }, '/conventions/tempo'],
    ])('refuses malformed conventions: %j', (conventions, path) => {
      const result = withConventions(TEMPO, conventions);
      expect(result.classifiedWarnings).toMatchObject([{ code: 'MALFORMED_FIELD', path }]);
    });

    test('leaves the Tempo hours out of other offers', () => {
      const conventions = { ...stated().conventions, tempo: { day_starts_at: '00:00' } };
      expect(withConventions(BASE, conventions).status).toBe('LOSSLESS');
    });
  });

  test('carries the source document of a row, and null as nothing', () => {
    const source = {
      source_url: 'https://supplier.example/list.pdf',
      source_read_on: '2026-12-30',
      source_sha256: 'ab'.repeat(32),
    };
    const extension = (edit: Row) =>
      withRow(BASE, edit).data!.plan.extensions![MYELECTRICALDATA_EXTENSION];
    expect(extension(source)).toMatchObject({ versions: [source] });
    const unknown = { source_url: null, source_read_on: null, source_sha256: null };
    expect(extension(unknown)).toEqual(extension({}));
  });

  test.each([
    ['source_url', 'list.pdf'],
    ['source_read_on', '2026-02-30'],
    ['source_read_on', '2026-12-30T10:00:00Z'],
    ['source_sha256', 'AB'.repeat(32)],
    ['source_sha256', 'ab'.repeat(20)],
  ])('refuses a malformed %s: %s', (field, value) => {
    const result = withRow(BASE, { [field]: value });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings).toMatchObject([
      { code: 'MALFORMED_FIELD', path: `/data/0/${field}` },
    ]);
  });

  describe('weekendScope', () => {
    const WEEKEND = key('Synthetic Weekend', 'BASE_WEEKEND');
    // Wednesday 11 November 2026.
    const holidays = [
      readFixture(
        '..',
        'spec',
        'examples',
        '0.1',
        'public-holiday-calendar.fr-national-2026-2027.json',
      ),
    ] as PublicHolidayCalendar[];

    test('applies the weekend price on the holidays of the calendar the caller names', () => {
      const result = imported(answer(), WEEKEND, {
        weekendScope: { days: 'SATURDAY_SUNDAY_HOLIDAYS', publicHolidayCalendarId: 'FR' },
      });
      expect(result.status).toBe('LOSSLESS');
      expect(codes(result)).toContain('WEEKEND_SCOPE_FROM_CALLER');
      expect(codes(result)).not.toContain('WEEKEND_SCOPE_NOT_STATED');
      expect(prices(result.data!, '2026-11-10', '2026-11-13', {}, undefined, holidays)).toEqual([
        ['11-10T00:00', '0.21000'],
        ['11-11T00:00', '0.15000'],
        ['11-12T00:00', '0.21000'],
      ]);
      const { plan, contract } = result.data!;
      const period = { fromTariffDay: '2026-11-11', toTariffDay: '2026-11-12' };
      expect(resolvePlan({ plan, contract, observations: [], period }).data?.gaps).toMatchObject([
        { reason: 'MISSING_PUBLIC_HOLIDAY_CALENDAR' },
      ]);
    });

    test('keeps peak and off-peak prices on a holiday', () => {
      const row = { ...answer().data[9]!, hp_price_weekend: '0.19500' };
      const night = key('Synthetic Night Weekend', 'HC_NUIT_WEEKEND');
      const { data } = imported({ success: true, data: [row] }, night, {
        offPeakHours: 'CONTRACT',
        weekendScope: { days: 'SATURDAY_SUNDAY_HOLIDAYS', publicHolidayCalendarId: 'FR' },
      });
      const offPeak = [{ start: '00:00', end: '07:00' }];
      expect(prices(data!, '2026-11-11', '2026-11-13', {}, offPeak, holidays)).toEqual([
        ['11-11T00:00', '0.15500'],
        ['11-11T07:00', '0.19500'],
        ['11-12T00:00', '0.15500'],
        ['11-12T07:00', '0.22500'],
      ]);
    });

    test('prices holidays like any day when the caller names no calendar', () => {
      const result = imported(answer(), WEEKEND, {
        weekendScope: { days: 'SATURDAY_SUNDAY' },
      });
      expect(result.status).toBe('LOSSLESS');
      expect(result.data!.plan).not.toHaveProperty('publicHolidayCalendarId');
      expect(result.data!.plan.versions).toEqual(imported(answer(), WEEKEND).data!.plan.versions);
    });

    test.each([
      ['no days', WEEKEND, {}],
      ['a calendar without days', WEEKEND, { publicHolidayCalendarId: 'FR' }],
      ['holidays without a calendar', WEEKEND, { days: 'SATURDAY_SUNDAY_HOLIDAYS' }],
      ['an empty id', WEEKEND, { days: 'SATURDAY_SUNDAY_HOLIDAYS', publicHolidayCalendarId: '' }],
      [
        'a calendar the days leave out',
        WEEKEND,
        { days: 'SATURDAY_SUNDAY', publicHolidayCalendarId: 'FR' },
      ],
      ['a misspelt member', WEEKEND, { days: 'SATURDAY_SUNDAY', publicHolidaysCalendarId: 'FR' }],
      ['another type', WEEKEND, 'FR'],
      ['an offer without weekend prices', BASE, { days: 'SATURDAY_SUNDAY' }],
    ])('refuses %s', (_, offer, weekendScope) => {
      const options = { weekendScope } as MyElectricalDataImportOptions;
      const result = importMyElectricalDataOffer(answer(), offer, options);
      expect(result.status).toBe('UNSUPPORTED');
      expect(codes(result)).toEqual(['INVALID_WEEKEND_SCOPE_OPTION']);
    });
  });

  describe('offPeakHours', () => {
    const NIGHT = key('Synthetic Night Weekend', 'HC_NUIT_WEEKEND');
    /** Meter hours that contradict those of the offer. */
    const METER = [{ start: '12:00', end: '15:00' }];

    test('prices the hours the supplier sets, whatever the meter hours', () => {
      const offPeakHours = [{ start: '23:00', end: '06:00' }];
      const result = imported(answer(), NIGHT, { offPeakHours });
      expect(codes(result)).toContain('OFF_PEAK_HOURS_FROM_CALLER');
      expect(codes(result)).not.toContain('CONTRACT_TIME_BANDS');
      const expected = [
        ['09-04T00:00', '0.15500'],
        ['09-04T06:00', '0.22500'],
        ['09-04T23:00', '0.15500'],
        ['09-05T00:00', '0.15500'],
      ];
      for (const meter of [METER, undefined]) {
        expect(prices(result.data!, '2026-09-04', '2026-09-06', {}, meter)).toEqual(expected);
      }
      const { data } = imported(answer(), NIGHT, { offPeakHours: 'CONTRACT' });
      expect(prices(data!, '2026-09-04', '2026-09-05', {}, METER)).toEqual([
        ['09-04T00:00', '0.22500'],
        ['09-04T12:00', '0.15500'],
        ['09-04T15:00', '0.22500'],
      ]);
    });

    test('refuses a night offer whose hours nobody states', () => {
      const result = imported(answer(), NIGHT);
      expect(result.status).toBe('UNSUPPORTED');
      expect(codes(result)).toEqual(['OFFER_HOURS_NOT_STATED']);
    });

    test.each([
      ['METER'],
      [[]],
      [[{ start: '23:00' }]],
      [[{ start: '6:00', end: '07:00' }]],
      [[{ start: '24:00', end: '06:00' }]],
      [[{ start: '06:00', end: '06:00' }]],
      [
        [
          { start: '22:00', end: '06:00' },
          { start: '05:00', end: '07:00' },
        ],
      ],
      [
        [
          { start: '00:00', end: '12:00' },
          { start: '12:00', end: '24:00' },
        ],
      ],
    ])('refuses the hours %j', (offPeakHours) => {
      const result = imported(answer(), NIGHT, { offPeakHours: offPeakHours as never });
      expect(codes(result)).toEqual(['INVALID_OFF_PEAK_HOURS_OPTION']);
    });

    test('refuses the option for a type whose hours it does not set', () => {
      const result = imported(answer(), PEAK, { offPeakHours: 'CONTRACT' });
      expect(codes(result)).toEqual(['INVALID_OFF_PEAK_HOURS_OPTION']);
    });
  });

  describe('offer_rules', () => {
    type RuledAnswer = Answer & { offer_rules: Row[] };
    const ruled = () =>
      readFixture('sources', 'myelectricaldata', 'offers-with-rules.synthetic.json') as RuledAnswer;
    /** The ruled answer after `edit` of the rule of `offer`. */
    const withRule = (offer: MyElectricalDataOfferKey, edit: Row): RuledAnswer => {
      const document = ruled();
      const rule = document.offer_rules.find(({ name }) => name === offer.name)!;
      return { ...document, offer_rules: [{ ...rule, ...edit }] };
    };
    const blockOf = (offer: MyElectricalDataOfferKey, block: string) =>
      ruled().offer_rules.find(({ name }) => name === offer.name)![block] as Row;
    const holidays = [
      readFixture(
        '..',
        'spec',
        'examples',
        '0.1',
        'public-holiday-calendar.fr-national-2026-2027.json',
      ),
    ] as PublicHolidayCalendar[];
    const WEEKEND = key('Synthetic Weekend', 'BASE_WEEKEND');
    const NIGHT = key('Synthetic Night Weekend', 'HC_NUIT_WEEKEND');
    const SEASONS = key('Synthetic Seasons', 'SEASONAL');
    const FLEX = key('Synthetic Weekend - Option Flex', 'SEASONAL');
    const EJP = key('Synthetic EJP', 'EJP', 9);
    const PEAK_DAYS = key('Synthetic Peak Days', 'SEASONAL');
    const METER = [{ start: '12:00', end: '15:00' }];

    test('gives the weekend price on holidays and on the weekday the customer chose', () => {
      const result = imported(ruled(), WEEKEND);
      expect(result.status).toBe('LOSSLESS');
      expect(codes(result)).toEqual(['PROVIDER_NAME_NOT_STATED', 'CONTRACT_OPTION']);
      const { plan, contract } = result.data!;
      expect(plan.publicHolidayCalendarId).toBe('FR');
      const on = (day: string) =>
        prices(
          {
            plan,
            contract: {
              ...contract,
              parameters: { ...contract.parameters, options: { REDUCED_WEEKDAY: day } },
            } as never,
          },
          '2026-11-07',
          '2026-11-14',
          {},
          undefined,
          holidays,
        );
      // Saturday 7 November to Friday 13; Wednesday 11 is a holiday.
      const reduced = (...days: string[]) =>
        ['07', '08', '09', '10', '11', '12', '13'].map((day) => [
          `11-${day}T00:00`,
          days.includes(day) ? '0.15000' : '0.21000',
        ]);
      expect(on('MONDAY')).toEqual(reduced('07', '08', '09', '11'));
      expect(on('WEDNESDAY')).toEqual(reduced('07', '08', '11'));
    });

    test('follows the meter by default and reports unknown holidays', () => {
      const result = imported(ruled(), NIGHT);
      expect(result.status).toBe('PARTIAL');
      expect(codes(result)).toContain('WEEKEND_SCOPE_NOT_STATED');
      expect(prices(result.data!, '2026-09-04', '2026-09-06', {}, METER)).toEqual([
        ['09-04T00:00', '0.22500'],
        ['09-04T12:00', '0.15500'],
        ['09-04T15:00', '0.22500'],
        ['09-05T00:00', '0.15500'],
      ]);
      const settled = imported(ruled(), NIGHT, {
        weekendScope: { days: 'SATURDAY_SUNDAY' },
        offPeakHours: [{ start: '23:00', end: '06:00' }],
      });
      expect(settled.status).toBe('LOSSLESS');
      expect(codes(settled)).toContain('OFF_PEAK_HOURS_FROM_CALLER');
    });

    test('lets the caller state the hours a seasonal rule leaves open', () => {
      const open = imported(ruled(), SEASONS);
      expect(open.status).toBe('PARTIAL');
      expect(codes(open)).toContain('OFF_PEAK_HOURS_NOT_STATED');
      const settled = imported(ruled(), SEASONS, { offPeakHours: 'CONTRACT' });
      expect(settled.status).toBe('LOSSLESS');
      expect(settled.data!.plan.versions).toEqual(open.data!.plan.versions);
    });

    test('applies the peak price to the peak hours of an announced day, never to a reduced one', () => {
      const result = imported(ruled(), PEAK_DAYS);
      expect(result.status).toBe('LOSSLESS');
      expect(codes(result)).toContain('PEAK_DAYS_NOT_PUBLISHED');
      // Friday 4 December, then a peak day on Saturday.
      const days = { '2026-12-03': 'NORMAL', '2026-12-04': 'PEAK', '2026-12-05': 'PEAK' };
      expect(prices(result.data!, '2026-12-03', '2026-12-06', days, undefined, holidays)).toEqual([
        ['12-03T00:00', '0.18500'],
        ['12-03T07:00', '0.24500'],
        ['12-03T13:00', '0.18500'],
        ['12-03T16:00', '0.24500'],
        ['12-04T00:00', '0.18500'],
        ['12-04T07:00', '0.85000'],
        ['12-04T13:00', '0.18500'],
        ['12-04T16:00', '0.85000'],
        ['12-05T00:00', '0.18500'],
      ]);
    });

    test('leaves only the peak hours of an unannounced day without a price', () => {
      const { plan, contract } = imported(ruled(), PEAK_DAYS).data!;
      const period = { fromTariffDay: '2026-12-04', toTariffDay: '2026-12-06' };
      const { data } = resolvePlan({
        plan,
        contract,
        observations: [],
        publicHolidayCalendars: holidays,
        period,
      });
      expect(data!.gaps.map(({ start, end }) => [start, end].map((t) => t.slice(5, 16)))).toEqual([
        ['12-04T07:00', '12-04T13:00'],
        ['12-04T16:00', '12-05T00:00'],
      ]);
      // The weekend is reduced all day, and needs no announcement.
      expect(data!.intervals.at(-1)!.start).toContain('2026-12-05T00:00');
    });

    test('ignores a corrected row of an offer with peak days', () => {
      const document = ruled();
      const row = document.data.find(({ name }) => name === PEAK_DAYS.name)!;
      document.data.push({ ...row, valid_to: row.valid_from });
      expect(codes(imported(document, PEAK_DAYS))).toContain('ROW_NEVER_EFFECTIVE');
    });

    test('reads the day types of Option Flex by name, not by their price', () => {
      const result = imported(ruled(), FLEX);
      expect(codes(result)).not.toContain('ZEN_FLEX_DAYS_FROM_FORMAT');
      expect(codes(result)).toContain('BONUS_DAY_REWARD_NOT_STATED');
      const day = { '2026-12-01': 'SOBRIETE' };
      expect(prices(result.data!, '2026-12-01', '2026-12-02', day)).toEqual(
        prices(imported(answer(), FLEX).data!, '2026-12-01', '2026-12-02', day),
      );
    });

    describe('EJP', () => {
      const EDF = 'fd926bfd-23f1-474b-ac97-4572d94a9e68';
      /** The ruled answer as if EDF sold the offers, which the calendar of its days needs. */
      const sold = (providerId: string) => {
        const document = ruled();
        for (const row of [...document.data, ...document.offer_rules]) row.provider_id = providerId;
        return imported(document, { ...EJP, providerId });
      };
      const calendarIds = (result: ConversionResult<MyElectricalDataImport>) =>
        result.data!.plan.calendarReferences.map(({ calendarId }) => calendarId);

      test('reads the days of EDF, and assumes nothing', () => {
        const result = sold(EDF);
        expect(result.status).toBe('LOSSLESS');
        expect(codes(result)).toEqual(['PROVIDER_NAME_NOT_STATED']);
        expect(calendarIds(result)).toEqual(['FR_EJP']);
      });

      test('gives another supplier a calendar of its own, even for the same list', () => {
        const result = imported(ruled(), EJP);
        expect(calendarIds(result)).toEqual(['synthetic-provider/Synthetic%20EJP/PEAK_DAYS']);
        expect(codes(result)).toContain('PEAK_DAYS_NOT_PUBLISHED');
      });

      test('gives an EDF rule that points to another list a calendar of its own', () => {
        const document = withRule(EJP, {
          provider_id: EDF,
          peak_days: { ...blockOf(EJP, 'peak_days'), calendar: '/api/other/days' },
        });
        for (const row of document.data) row.provider_id = EDF;
        const result = imported(document, { ...EJP, providerId: EDF });
        expect(calendarIds(result)).toEqual([`${EDF}/Synthetic%20EJP/PEAK_DAYS`]);
      });

      test('ends the peak of 31 March on 1 April at 01:00, then needs no observation', () => {
        const days = { '2027-03-31': 'PEAK' };
        expect(prices(sold(EDF).data!, '2027-03-31', '2027-04-02', days)).toEqual([
          ['03-31T07:00', '0.90000'],
          ['04-01T00:00', '0.90000'],
          ['04-01T01:00', '0.16500'],
          ['04-01T07:00', '0.16500'],
          ['04-02T00:00', '0.16500'],
          ['04-02T01:00', '0.16500'],
        ]);
      });

      test('never applies the peak price out of season, whatever the calendar says', () => {
        for (const days of [{}, { '2026-10-31': 'PEAK', '2026-08-03': 'PEAK' }]) {
          for (const day of ['2026-10-31', '2026-08-03']) {
            const next = Temporal.PlainDate.from(day).add({ days: 1 }).toString();
            const found = prices(sold(EDF).data!, day, next, days);
            expect(new Set(found.map(([, price]) => price))).toEqual(new Set(['0.16500']));
          }
        }
      });

      test('leaves a winter day without an observation as a gap, except at night', () => {
        const { plan, contract } = sold(EDF).data!;
        const period = { fromTariffDay: '2026-12-01', toTariffDay: '2026-12-02' };
        const { data } = resolvePlan({ plan, contract, observations: [], period });
        expect(data!.gaps.length).toBeGreaterThan(0);
        expect(data!.intervals.map((i) => i.start.slice(5, 16))).toEqual(['12-02T01:00']);
      });
    });

    test('carries the rule in the extension, and the offers without one as before', () => {
      const document = ruled();
      const { data } = imported(document, EJP);
      expect(data!.plan.extensions?.[MYELECTRICALDATA_EXTENSION]).toMatchObject({
        offerRules: [document.offer_rules.find(({ name }) => name === EJP.name)],
      });
      const others = { ...document, offer_rules: [] };
      expect(imported(others, EJP).data).toEqual(imported(answer(), EJP).data);
      expect(imported({ ...document, offer_rules: null }, EJP).status).toBe('LOSSLESS');
    });

    test('says that a rule was proved after the prices of a closed row', () => {
      const document = withRule(WEEKEND, {});
      const row = document.data.find(({ name }) => name === WEEKEND.name)!;
      document.data = [{ ...row, valid_to: '2026-08-31T21:59:59+00:00' }];
      expect(codes(imported(document, WEEKEND))).toContain('RULE_NOT_VERIFIED_FOR_PAST_ROWS');
    });

    test('takes the rule whose dates hold the row, both included', () => {
      const later = { ...withRule(WEEKEND, {}).offer_rules[0]!, valid_from: '2026-08-01' };
      const earlier = {
        ...later,
        valid_from: null,
        valid_to: '2026-07-31',
        reduced_days: { ...blockOf(WEEKEND, 'reduced_days'), public_holidays: false },
      };
      const document = { ...ruled(), offer_rules: [earlier, later] };
      expect(imported(document, WEEKEND).data!.plan.publicHolidayCalendarId).toBe('FR');
      const cut = { ...ruled(), offer_rules: [{ ...later, valid_from: '2026-08-02' }] };
      expect(codes(imported(cut, WEEKEND))).toEqual(['RULE_CHANGES_WITHIN_ROW']);
      const overlap = { ...ruled(), offer_rules: [later, later] };
      expect(codes(imported(overlap, WEEKEND))).toEqual(['RULE_CHANGES_WITHIN_ROW']);
    });

    test('refuses two rules whose customer choices differ, as one plan declares one list', () => {
      const [rule] = withRule(WEEKEND, {}).offer_rules;
      const document = ruled();
      const row = document.data.find(({ name }) => name === WEEKEND.name)!;
      document.data = [
        { ...row, valid_to: '2026-10-31T22:59:59+00:00' },
        { ...row, valid_from: '2026-10-31T23:00:00+00:00' },
      ];
      const choosing = (...chosen: string[]) => [
        { ...rule!, valid_to: '2026-10-31' },
        {
          ...rule!,
          valid_from: '2026-11-01',
          reduced_days: { ...blockOf(WEEKEND, 'reduced_days'), chosen_weekday_options: chosen },
        },
      ];
      const different = imported({ ...document, offer_rules: choosing('FRIDAY') }, WEEKEND);
      expect(different.status).toBe('UNSUPPORTED');
      expect(codes(different)).toEqual(['INCOMPATIBLE_RULES']);
      // The same list, or no choice at all in one version, is one plan.
      for (const chosen of [['MONDAY', 'WEDNESDAY'], []]) {
        const result = imported({ ...document, offer_rules: choosing(...chosen) }, WEEKEND);
        expect(result.status).toBe('LOSSLESS');
        expect(result.data!.plan.versions).toHaveLength(2);
        expect(result.data!.plan.contractOptions?.map(({ values }) => values)).toEqual([
          ['MONDAY', 'WEDNESDAY'],
        ]);
      }
    });

    test('reports a member it does not know as a loss, unless it states nothing', () => {
      const result = imported(withRule(EJP, { new_block: {}, other_block: null }), EJP);
      expect(result.status).toBe('PARTIAL');
      expect(codes(result)).toContain('UNKNOWN_RULE_MEMBER');
    });

    test.each<[string, MyElectricalDataOfferKey, MyElectricalDataImportOptions]>([
      ['holidays', WEEKEND, { weekendScope: { days: 'SATURDAY_SUNDAY' } }],
      ['the hours of the meter', PEAK_DAYS, { offPeakHours: 'CONTRACT' }],
    ])('refuses an option that contradicts the rule on %s', (_, offer, options) => {
      expect(codes(imported(ruled(), offer, options))).toEqual(['OPTION_CONTRADICTS_RULE']);
    });

    test.each<[string, MyElectricalDataOfferKey, Row, string]>([
      ['a date that does not exist', WEEKEND, { valid_to: '2026-02-30' }, 'MALFORMED_FIELD'],
      ['a block that is a list', WEEKEND, { reduced_days: [] }, 'MALFORMED_FIELD'],
      [
        'reduced days without a price',
        WEEKEND,
        { reduced_days: { ...blockOf(WEEKEND, 'reduced_days'), price_fields: {} } },
        'REDUCED_PRICE_NOT_STATED',
      ],
      [
        'an unknown weekday',
        WEEKEND,
        { reduced_days: { ...blockOf(WEEKEND, 'reduced_days'), weekdays: ['SAMEDI'] } },
        'MALFORMED_FIELD',
      ],
      ['a weekend price that no day has', WEEKEND, { reduced_days: null }, 'RULE_CONTRADICTS_ROW'],
      ['seasonal prices without seasons', SEASONS, { seasons: null }, 'UNSUPPORTED_OFFER_RULE'],
      [
        'seasons that leave out a day',
        SEASONS,
        {
          seasons: {
            winter: { from: '11-01', to: '03-30' },
            summer: { from: '04-01', to: '10-31' },
          },
        },
        'MALFORMED_FIELD',
      ],
      ['two prices without off-peak hours', SEASONS, { off_peak: null }, 'RULE_CONTRADICTS_ROW'],
      [
        'an unknown source of hours',
        SEASONS,
        { off_peak: { hours_source: 'NETWORK' } },
        'UNSUPPORTED_OFFER_RULE',
      ],
      [
        'hours of the offer that are not given',
        SEASONS,
        { off_peak: { hours_source: 'OFFER' } },
        'MALFORMED_FIELD',
      ],
      [
        'other EJP hours',
        EJP,
        {
          peak_days: {
            ...blockOf(EJP, 'peak_days'),
            hours: { start: '06:00', end: '01:00', ends_next_day: true },
          },
        },
        'UNSUPPORTED_OFFER_RULE',
      ],
      [
        'EJP without a season',
        EJP,
        { peak_days: { ...blockOf(EJP, 'peak_days'), period: null } },
        'UNSUPPORTED_OFFER_RULE',
      ],
      [
        'peak hours limited to a part of the year',
        PEAK_DAYS,
        {
          peak_days: {
            ...blockOf(PEAK_DAYS, 'peak_days'),
            period: { from: '11-01', to: '03-31' },
          },
        },
        'UNSUPPORTED_OFFER_RULE',
      ],
      [
        'peak hours of an unknown kind',
        PEAK_DAYS,
        { peak_days: { ...blockOf(PEAK_DAYS, 'peak_days'), applies_to: 'ALL_DAY' } },
        'UNSUPPORTED_OFFER_RULE',
      ],
      [
        'an unknown day type calendar',
        FLEX,
        { day_types: { ...blockOf(FLEX, 'day_types'), calendar: '/api/other/days' } },
        'UNSUPPORTED_OFFER_RULE',
      ],
      [
        'a peak price without a rule for it',
        PEAK_DAYS,
        { peak_days: null },
        'PEAK_DAYS_NOT_STATED',
      ],
    ])('refuses %s', (_, offer, edit, code) => {
      const result = imported(withRule(offer, edit), offer);
      expect(result.status).toBe('UNSUPPORTED');
      expect(codes(result)).toEqual([code]);
    });

    test('refuses offer_rules that are not a list', () => {
      expect(codes(imported({ ...ruled(), offer_rules: {} }, EJP))).toEqual(['MALFORMED_FIELD']);
    });
  });

  test('repeats the seasons every year without a new row', () => {
    const { data } = imported(answer(), key('Synthetic Flat Seasons', 'SEASONAL'));
    for (const year of [2026, 2029]) {
      expect(prices(data!, `${year}-10-31`, `${year}-11-02`)).toEqual([
        ['10-31T00:00', '0.16500'],
        ['11-01T00:00', '0.23500'],
      ]);
    }
  });

  test('ends an EJP peak at 01:00 the next day', () => {
    const { data } = imported(answer(), key('Synthetic EJP', 'EJP', 9));
    const days = { '2026-12-01': 'PEAK', '2026-12-02': 'NORMAL' };
    expect(prices(data!, '2026-12-01', '2026-12-03', days)).toEqual([
      ['12-01T07:00', '0.90000'],
      ['12-02T00:00', '0.90000'],
      ['12-02T01:00', '0.16500'],
      ['12-02T07:00', '0.16500'],
      ['12-03T00:00', '0.16500'],
    ]);
  });

  test('reads the dearer Option Flex prices as the Sobriété ones, whatever their season name', () => {
    const flex = key('Synthetic Weekend - Option Flex', 'SEASONAL');
    const day = { '2026-12-01': 'SOBRIETE' };
    const expected = [
      ['12-01T00:00', '0.25500'],
      ['12-01T08:00', '0.80000'],
      ['12-01T13:00', '0.25500'],
      ['12-01T18:00', '0.80000'],
      ['12-01T20:00', '0.25500'],
    ];
    const swapped = {
      hc_price_winter: '0.25500',
      hp_price_winter: '0.80000',
      hc_price_summer: '0.14500',
      hp_price_summer: '0.20500',
    };
    for (const edit of [{}, swapped]) {
      const result = withRow(flex, edit);
      expect(prices(result.data!, '2026-12-01', '2026-12-02', day)).toEqual(expected);
      // Announced days, not seasons, and a "Bonus" day whose reward is unknown.
      expect(result.status).toBe('PARTIAL');
      expect(codes(result)).toContain('BONUS_DAY_REWARD_NOT_STATED');
      const { calendarReferences, versions } = result.data!.plan;
      expect(calendarReferences.map(({ calendarId }) => calendarId)).toEqual(['FR_ZEN_FLEX']);
      for (const { conditions } of versions[0]!.componentGroups[0]!.elements) {
        expect(conditions?.calendarValue?.calendarId).toBe('FR_ZEN_FLEX');
        expect(conditions?.yearlyPeriods).toBeUndefined();
      }
    }
    const same = withRow(flex, { hp_price_winter: '0.8' });
    expect(codes(same)).toEqual(['AMBIGUOUS_DAY_TYPES']);
  });

  test('refuses a seasonal offer with a price for announced days', () => {
    const result = imported(answer(), key('Synthetic Peak Days', 'SEASONAL'));
    expect(codes(result)).toEqual(['PEAK_DAYS_NOT_STATED']);
  });

  test('leaves the supplier unset until the caller names it', () => {
    const unnamed = imported(answer(), BASE);
    expect(unnamed.data?.plan.provider).toBeUndefined();
    expect(codes(unnamed)).toContain('PROVIDER_NAME_NOT_STATED');
    const named = imported(answer(), BASE, { provider: { name: 'Synthetic Supplier' } });
    expect(named.data?.plan.provider).toEqual({
      id: 'synthetic-provider',
      name: 'Synthetic Supplier',
    });
    expect(codes(named)).not.toContain('PROVIDER_NAME_NOT_STATED');
  });

  test('carries the whole description of the supplier', () => {
    const provider = {
      name: 'Synthetic Supplier',
      legalName: 'SYNTHETIC ENERGY SA',
      country: 'FR',
      website: 'https://supplier.example/',
      logo: 'https://supplier.example/logo.svg',
      identifiers: [{ scheme: 'FR-SIREN', value: '000000000' }],
    };
    const plan = imported(answer(), BASE, { provider }).data!.plan;
    expect(plan.provider).toEqual({ id: 'synthetic-provider', ...provider });
    expect(validatePivotDocument('tariff-plan', plan).ok).toBe(true);
  });

  test('copies the caller licence and retrieval into the provenance', () => {
    const options = {
      licence: 'etalab-2.0',
      uri: 'https://catalogue.example/offers',
      retrievedAt: '2026-12-29T15:00:00Z',
    };
    const { provenance } = imported(answer(), PEAK, options).data!.plan;
    expect(provenance).toMatchObject(options);
    expect(provenance.notes).toHaveLength(1);
  });

  test('dates a version across the daylight saving change', () => {
    // 2026-03-29 has 23 hours in Paris: midnight moves from 23:00Z to 22:00Z.
    const result = withRow(PEAK, {
      valid_from: '2026-03-28T23:00:00+00:00',
      valid_to: '2026-03-29T21:59:59+00:00',
    });
    expect(result.status).toBe('LOSSLESS');
    expect(effective(result)).toEqual([{ from: '2026-03-29', to: '2026-03-30' }]);
  });

  test('keeps only whole days of a row that starts within a day', () => {
    const result = withRow(BASE, { valid_from: '2026-08-01T10:00:00+00:00' });
    expect(result.status).toBe('PARTIAL');
    expect(effective(result)).toEqual([{ from: '2026-08-02' }]);
  });

  test('refuses an offer whose rows never cover a whole day', () => {
    const start = '2026-08-01T08:00:00+00:00';
    const hours = withRow(BASE, { valid_from: start, valid_to: '2026-08-01T09:00:00+00:00' });
    expect(codes(hours)).toEqual(['NO_EFFECTIVE_VERSION']);
    const never = withRow(BASE, { valid_from: start, valid_to: start });
    expect(codes(never)).toEqual(['NO_EFFECTIVE_VERSION']);
  });

  test('refuses a row that ends before it starts, next to a valid one', () => {
    const document = answer();
    document.data[2]!.valid_to = '2026-07-30T22:00:00+00:00';
    const result = imported(document, BASE);
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.classifiedWarnings).toMatchObject([
      { code: 'MALFORMED_FIELD', path: '/data/2/valid_to' },
    ]);
  });

  describe('renamed offer', () => {
    /** The Tempo rows, the past one under another name. */
    const renamed = () => {
      const document = answer();
      document.data.find((r) => r.offer_type === 'TEMPO' && r.valid_to !== null)!.name =
        'Synthetic Blue';
      return document;
    };
    const RENAMED = { ...TEMPO, formerNames: ['Synthetic Blue'] };

    test('reads the history under the names the caller gives', () => {
      const result = imported(renamed(), RENAMED);
      expect(result.status).toBe('LOSSLESS');
      expect(codes(result)).toContain('FORMER_NAME_FROM_CALLER');
      expect(effective(result)).toEqual([
        { from: '2026-02-01', to: '2026-08-01' },
        { from: '2026-08-01' },
      ]);
      const { plan } = result.data!;
      expect(plan.id).toBe(imported(answer(), TEMPO).data!.plan.id);
      expect(plan.extensions![MYELECTRICALDATA_EXTENSION]).toMatchObject({
        versions: [{ name: 'Synthetic Blue' }, { name: 'Synthetic Tempo' }],
      });
    });

    test('says that rows under another name are left out', () => {
      const result = imported(renamed(), TEMPO);
      expect(effective(result)).toEqual([{ from: '2026-08-01' }]);
      expect(codes(result)).toContain('OTHER_TEMPO_NAMES');
      expect(codes(imported(answer(), TEMPO))).not.toContain('OTHER_TEMPO_NAMES');
    });

    test('never merges a name the caller did not give, nor another power', () => {
      const document = renamed();
      document.data.push({ ...document.data.find((r) => r.name === 'Synthetic Blue')! });
      document.data.at(-1)!.power_kva = 9;
      expect(imported(document, RENAMED).data!.plan.versions).toHaveLength(2);
      const absent = imported(answer(), { ...TEMPO, formerNames: ['Absent'] });
      expect(codes(absent)).toContain('FORMER_NAME_NOT_FOUND');
    });
  });

  test('gives two offers whose names hold separators different ids', () => {
    const row = answer().data[0]!;
    const id = (providerId: string, name: string) =>
      imported(
        { success: true, data: [{ ...row, provider_id: providerId, name }] },
        { ...BASE, providerId, name },
      ).data!.plan.id;
    expect(id('a/b', 'c')).not.toBe(id('a', 'b/c'));
  });

  test("marks Charge'Heures as missing its super off-peak price", () => {
    for (const name of ["Charge'Heures", 'Offre Charge’Heures HP/HC']) {
      const row = { ...answer().data.find((r) => r.name === 'Synthetic Peak')!, name };
      const result = imported({ success: true, data: [row] }, { ...PEAK, name });
      expect(result.status).toBe('PARTIAL');
      expect(codes(result)).toContain('KNOWN_MISSING_PRICE');
    }
  });

  test('reports the prices a row says are missing, whatever the offer is called', () => {
    for (const name of ['Synthetic Peak', "Charge'Heures"]) {
      const row = {
        ...answer().data.find((r) => r.name === 'Synthetic Peak')!,
        name,
        missing_prices: ['super_off_peak'],
      };
      const result = imported({ success: true, data: [row] }, { ...PEAK, name });
      expect(result.status).toBe('PARTIAL');
      expect(codes(result)).not.toContain('KNOWN_MISSING_PRICE');
      expect(result.classifiedWarnings).toContainEqual(
        expect.objectContaining({
          code: 'MISSING_PRICES_STATED',
          category: 'MISSING_DATA',
          path: '/data/0/missing_prices',
          detail: expect.stringContaining('super_off_peak'),
        }),
      );
    }
  });

  test('reads an empty or null missing_prices as no statement', () => {
    for (const missing_prices of [[], null]) {
      expect(codes(withRow(PEAK, { missing_prices }))).toEqual(codes(withRow(PEAK, {})));
    }
  });

  test('refuses two rows that apply on the same day', () => {
    const document = answer();
    document.data[1]!.valid_to = null;
    expect(codes(imported(document, BASE))).toEqual(['OVERLAPPING_VERSIONS']);
  });

  test.each([
    ['a missing price', { base_price: null }, 'MISSING_PRICE'],
    ['a price as a JSON number', { base_price: 0.2 }, 'MALFORMED_FIELD'],
    ['a negative price', { base_price: '-0.20000' }, 'MALFORMED_FIELD'],
    ['an exponent', { subscription_price: '1e3' }, 'MALFORMED_FIELD'],
    ['a price of another offer type', { hc_price: '0.10000' }, 'UNEXPECTED_FIELD'],
    ['a field unknown at the pinned revision', { night_price: '0.10000' }, 'UNEXPECTED_FIELD'],
    ['missing prices that are not a list', { missing_prices: 'super_off_peak' }, 'MALFORMED_FIELD'],
    ['a missing price without a name', { missing_prices: [''] }, 'MALFORMED_FIELD'],
    ['off-peak hours of the offer', { hc_schedules: { monday: '22:00-06:00' } }, 'OFFER_HOURS'],
    ['no start date', { valid_from: null }, 'VALID_FROM_NOT_STATED'],
    ['a start without an offset', { valid_from: '2026-08-01T00:00:00' }, 'MALFORMED_FIELD'],
  ])('refuses %s', (_label, edit, code) => {
    const result = withRow(BASE, edit);
    expect(result.status).toBe('UNSUPPORTED');
    expect(codes(result)).toEqual([code]);
  });

  test('ignores an unknown field that states nothing', () => {
    expect(withRow(BASE, { night_price: null }).status).toBe('LOSSLESS');
  });

  test.each(['constructor', '__proto__', 'NIGHT_ONLY'])(
    'refuses the offer type %s',
    (offerType) => {
      const row = { ...answer().data[0]!, offer_type: offerType };
      const result = imported({ success: true, data: [row] }, { ...BASE, offerType });
      expect(codes(result)).toEqual(['UNSUPPORTED_OFFER_TYPE']);
    },
  );

  test.each([
    ['null', null],
    ['an error answer', { success: false, data: [] }],
    ['a bare array', []],
  ])('refuses %s as an answer', (_label, document) => {
    expect(codes(imported(document, BASE))).toEqual(['NOT_AN_OFFERS_ANSWER']);
  });

  test('refuses an invalid key or option', () => {
    const invalid = importMyElectricalDataOffer(answer(), { ...BASE, powerKva: 6.5 });
    expect(codes(invalid)).toEqual(['INVALID_OFFER_KEY']);
    const names = importMyElectricalDataOffer(answer(), { ...BASE, formerNames: [''] });
    expect(codes(names)).toEqual(['INVALID_OFFER_KEY']);
    expect(codes(importMyElectricalDataOffer(answer(), null as never))).toEqual([
      'INVALID_OFFER_KEY',
    ]);
    for (const provider of [{ name: '' }, { id: 'other', name: 'Synthetic Supplier' }]) {
      expect(codes(imported(answer(), BASE, { provider }))).toEqual(['INVALID_PROVIDER_OPTION']);
    }
    expect(codes(imported(answer(), BASE, { licence: 'NONE' }))).toEqual([
      'INVALID_LICENCE_OPTION',
    ]);
  });
});
