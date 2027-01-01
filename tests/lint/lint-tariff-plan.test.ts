import { describe, expect, test } from 'vite-plus/test';
import {
  type CalendarReference,
  type Composition,
  DAYS_OF_WEEK,
  type LintFinding,
  lintTariffPlan,
  type PriceComponent,
  resolvePlan,
  SPEC_VERSION,
  type TariffConditions,
  type TariffElement,
  type TariffPlan,
  type TariffPlanVersion,
  validatePivotSemantics,
} from '../../src/index.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const TEMPO: CalendarReference = {
  calendarId: 'FR_TEMPO',
  dayStartsAt: '06:00',
  values: ['BLUE', 'WHITE', 'RED'],
};
const NIGHT = [
  { start: '00:00', end: '06:00' },
  { start: '22:00', end: '24:00' },
];
const DAY = [{ start: '06:00', end: '22:00' }];
const WEEKEND = ['SATURDAY', 'SUNDAY'] as const;
const WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'] as const;

const element = (
  id: string,
  conditions?: TariffConditions,
  price: string | null = '0.2',
): TariffElement => ({
  id,
  ...(conditions === undefined ? {} : { conditions }),
  priceComponents: [{ dimension: 'ENERGY', price }],
});

const subscription: PriceComponent = { dimension: 'SUBSCRIPTION', price: '10', period: 'MONTH' };

const group = (composition: Composition, ...elements: TariffElement[]) => ({
  id: 'energy',
  composition,
  elements,
});

const version = (
  from: string,
  to: string | undefined,
  ...componentGroups: TariffPlanVersion['componentGroups'][number][]
): TariffPlanVersion => ({
  id: `v-${from}`,
  effective: { from, ...(to === undefined ? {} : { to }) },
  componentGroups,
});

/** A valid plan: the linter has something to add only where validation is silent. */
function plan(versions: readonly TariffPlanVersion[], extra: Partial<TariffPlan> = {}): TariffPlan {
  const document: TariffPlan = {
    specVersion: SPEC_VERSION,
    id: 'synthetic',
    name: 'Synthetic',
    currency: 'EUR',
    timeZone: 'Europe/Paris',
    priceBasis: 'TAX_INCLUDED',
    calendarReferences: [],
    provenance: { format: 'synthetic', sourceId: 'synthetic', licence: 'CC0-1.0' },
    ...extra,
    versions,
  };
  schemaValid('tariff-plan', document);
  expect(validatePivotSemantics({ plan: document }, consumer)).toEqual([]);
  return document;
}

const planOf = (
  composition: Composition,
  elements: readonly TariffElement[],
  extra: Partial<TariffPlan> = {},
) => plan([version('2026-01-01', undefined, group(composition, ...elements))], extra);

/** Code and path of each finding. */
const located = (findings: readonly LintFinding[]) =>
  findings.map(({ code, path }) => [code, path]);

const GROUP = '/versions/0/componentGroups/0';

describe('OVERLAPPING_ELEMENTS', () => {
  const peakOffPeakWeekend = [
    element('peak', { timeWindows: DAY }),
    element('off-peak', { timeWindows: NIGHT }),
    element('weekend', { daysOfWeek: WEEKEND }),
  ];

  test('a weekend price beside all-week peak and off-peak prices', () => {
    expect(lintTariffPlan(planOf('EXCLUSIVE', peakOffPeakWeekend))).toEqual([
      {
        code: 'OVERLAPPING_ELEMENTS',
        severity: 'WARNING',
        path: `${GROUP}/elements/2`,
        detail:
          'element "weekend" applies together with "peak", "off-peak" in EXCLUSIVE group ' +
          '"energy", at 00:00-24:00; first example on SATURDAY 2026-01-03',
        example: { date: '2026-01-03', startTime: '00:00', endTime: '06:00' },
      },
    ]);
  });

  test('is allowed by order in FIRST_MATCH and by addition in SUM', () => {
    const [peak, offPeak, weekend] = peakOffPeakWeekend as [
      TariffElement,
      TariffElement,
      TariffElement,
    ];
    expect(lintTariffPlan(planOf('FIRST_MATCH', [weekend, peak, offPeak]))).toEqual([]);
    expect(lintTariffPlan(planOf('SUM', peakOffPeakWeekend))).toEqual([]);
  });

  test('elements that share no moment, and separate groups, are fine', () => {
    const elements = [
      element('peak', { timeWindows: DAY, daysOfWeek: WEEKDAYS }),
      element('off-peak', { timeWindows: NIGHT, daysOfWeek: WEEKDAYS }),
      element('weekend', { daysOfWeek: WEEKEND }),
    ];
    expect(lintTariffPlan(planOf('EXCLUSIVE', elements))).toEqual([]);
    const network = { ...group('EXCLUSIVE', element('network')), id: 'network' };
    const two = version('2026-01-01', undefined, group('EXCLUSIVE', ...elements), network);
    expect(lintTariffPlan(plan([two]))).toEqual([]);
  });

  test('a calendar value found without any observation', () => {
    const blue = { calendarId: 'FR_TEMPO', value: 'BLUE' };
    const other = (value: string) => ({ calendarValue: { calendarId: 'FR_TEMPO', value } });
    const findings = lintTariffPlan(
      planOf(
        'EXCLUSIVE',
        [
          element('blue', { calendarValue: blue }),
          element('white', other('WHITE')),
          element('red', other('RED')),
          element('blue-day', { calendarValue: blue, timeWindows: DAY }),
        ],
        { calendarReferences: [TEMPO] },
      ),
    );
    expect(located(findings)).toEqual([['OVERLAPPING_ELEMENTS', `${GROUP}/elements/3`]]);
    expect(findings[0]!.example).toEqual({
      date: '2026-01-01',
      startTime: '06:00',
      endTime: '22:00',
      calendarValues: { FR_TEMPO: { tariffDay: '2026-01-01', value: 'BLUE' } },
    });
  });

  test('an example before the calendar day starts replays with the tariff day it names', () => {
    const on = (value: string) => ({ calendarValue: { calendarId: 'FR_TEMPO', value } });
    const document = planOf(
      'EXCLUSIVE',
      [
        element('blue', on('BLUE')),
        element('white', on('WHITE')),
        element('red', on('RED')),
        element('red-night', { ...on('RED'), timeWindows: NIGHT }),
      ],
      { calendarReferences: [TEMPO] },
    );
    const [finding, ...others] = lintTariffPlan(document);
    expect(others).toEqual([]);
    expect(finding!.detail).toContain('with FR_TEMPO RED for tariff day 2025-12-31');
    const example = finding!.example!;
    expect(example).toEqual({
      date: '2026-01-01',
      startTime: '00:00',
      endTime: '06:00',
      calendarValues: { FR_TEMPO: { tariffDay: '2025-12-31', value: 'RED' } },
    });

    // Red on the tariff day of the example only: 1 January, a blue day, starts at 06:00.
    const source = {
      id: 'synthetic',
      authority: 'AUTHORITATIVE',
      licence: 'CC0-1.0',
      attribution: 'Synthetic',
    } as const;
    const retrievedAt = '2026-01-02T00:00:00Z';
    const observed = (tariffDay: string, value: string) => ({
      source,
      retrievedAt,
      calendar: 'FR_TEMPO',
      tariffDay,
      value,
      status: 'CONFIRMED' as const,
    });
    const { gaps } = resolvePlan({
      plan: document,
      observations: [
        {
          calendar: 'FR_TEMPO',
          timeZone: 'Europe/Paris',
          source,
          retrievedAt,
          findings: [],
          days: [observed('2025-12-31', 'RED'), observed('2026-01-01', 'BLUE')],
        },
      ],
      period: { fromTariffDay: '2025-12-31', toTariffDay: '2026-01-02' },
    }).data!;
    const ambiguous = gaps.filter(({ reason }) => reason === 'AMBIGUOUS_COMPONENTS');
    expect(ambiguous.map(({ start, end }) => [start.slice(0, 16), end.slice(0, 16)])).toEqual([
      ['2026-01-01T00:00', '2026-01-01T06:00'],
    ]);
  });

  test('a public holiday that falls on a weekend', () => {
    const calendar = { publicHolidayCalendarId: 'FR' };
    const weekday = element('weekday', { daysOfWeek: WEEKDAYS, publicHoliday: 'NOT_HOLIDAY' });
    const weekend = element('weekend', { daysOfWeek: WEEKEND });
    const naive = lintTariffPlan(
      planOf(
        'EXCLUSIVE',
        [weekday, weekend, element('holiday', { publicHoliday: 'HOLIDAY' })],
        calendar,
      ),
    );
    expect(located(naive)).toEqual([['OVERLAPPING_ELEMENTS', `${GROUP}/elements/2`]]);
    expect(naive[0]!.example).toMatchObject({ date: '2026-01-03', publicHoliday: 'HOLIDAY' });
    // The three elements RFC §4.6 recommends.
    const recommended = element('holiday', { daysOfWeek: WEEKDAYS, publicHoliday: 'HOLIDAY' });
    expect(lintTariffPlan(planOf('EXCLUSIVE', [weekday, weekend, recommended], calendar))).toEqual(
      [],
    );
  });

  test('a contract band beside an all-day price', () => {
    const findings = lintTariffPlan(
      planOf('EXCLUSIVE', [element('all'), element('off-peak', { contractTimeBand: 'OFF_PEAK' })]),
    );
    expect(located(findings)).toEqual([['OVERLAPPING_ELEMENTS', `${GROUP}/elements/1`]]);
    expect(findings[0]!.detail).toContain('in contract band OFF_PEAK');
  });

  test('seasons that share the days around the end of the year', () => {
    const seasons = (summerTo: string) => [
      element('winter', { yearlyPeriods: [{ from: '11-01', to: '04-01' }] }),
      element('summer', { yearlyPeriods: [{ from: '04-01', to: summerTo }] }),
    ];
    expect(lintTariffPlan(planOf('EXCLUSIVE', seasons('11-01')))).toEqual([]);
    const findings = lintTariffPlan(planOf('EXCLUSIVE', seasons('11-02')));
    expect(located(findings)).toEqual([['OVERLAPPING_ELEMENTS', `${GROUP}/elements/1`]]);
    expect(findings[0]!.example?.date).toBe('2026-11-01');
  });
});

describe('UNPRICED_TIME', () => {
  test('hours no element prices', () => {
    const findings = lintTariffPlan(planOf('EXCLUSIVE', [element('peak', { timeWindows: DAY })]));
    expect(findings).toEqual([
      {
        code: 'UNPRICED_TIME',
        severity: 'WARNING',
        path: GROUP,
        detail:
          'no element of EXCLUSIVE group "energy" gives an ENERGY price, at 00:00-06:00, ' +
          '22:00-24:00; first example on THURSDAY 2026-01-01',
        example: { date: '2026-01-01', startTime: '00:00', endTime: '06:00' },
      },
    ]);
  });

  test('windows written with inclusive ends leave one minute, and the detail says so', () => {
    const windows = [
      element('day', { timeWindows: [{ start: '06:30', end: '20:29' }] }),
      element('night', {
        timeWindows: [
          { start: '00:00', end: '06:29' },
          { start: '20:30', end: '24:00' },
        ],
      }),
    ];
    const [finding, ...others] = lintTariffPlan(planOf('EXCLUSIVE', windows));
    expect(others).toEqual([]);
    expect(finding).toMatchObject({ code: 'UNPRICED_TIME', path: GROUP });
    expect(finding!.detail).toContain('at 06:29-06:30, 20:29-20:30;');
    expect(finding!.detail).toContain('inclusive ends');
  });

  test('a gap of two minutes cut at the calendar day start gives no such hint', () => {
    const tempo = TEMPO.values.map((value) =>
      element(value, {
        timeWindows: [
          { start: '00:00', end: '05:59' },
          { start: '06:01', end: '24:00' },
        ],
        calendarValue: { calendarId: 'FR_TEMPO', value },
      }),
    );
    const [finding, ...others] = lintTariffPlan(
      planOf('EXCLUSIVE', tempo, { calendarReferences: [TEMPO] }),
    );
    expect(others).toEqual([]);
    expect(finding!.code).toBe('UNPRICED_TIME');
    expect(finding!.detail).not.toContain('inclusive ends');
  });

  test('a day of the week, in FIRST_MATCH too', () => {
    const findings = lintTariffPlan(
      planOf('FIRST_MATCH', [element('weekdays', { daysOfWeek: WEEKDAYS })]),
    );
    expect(located(findings)).toEqual([['UNPRICED_TIME', GROUP]]);
    expect(findings[0]!.example?.date).toBe('2026-01-03');
  });

  test('a null price is unknown, not missing', () => {
    expect(lintTariffPlan(planOf('EXCLUSIVE', [element('unknown', undefined, null)]))).toEqual([]);
  });

  test('SUM groups alone must price every moment between them', () => {
    const surcharge = group('SUM', element('peak', { timeWindows: DAY }));
    const base = { ...group('SUM', element('base')), id: 'base' };
    expect(located(lintTariffPlan(plan([version('2026-01-01', undefined, surcharge)])))).toEqual([
      ['UNPRICED_TIME', '/versions/0/componentGroups'],
    ]);
    expect(lintTariffPlan(plan([version('2026-01-01', undefined, base, surcharge)]))).toEqual([]);
  });

  test('an EXCLUSIVE surcharge beside a base price leaves a gap, a SUM one does not', () => {
    const base = { ...group('SUM', element('base')), id: 'base' };
    const withSurcharge = (composition: Composition) =>
      plan([
        version(
          '2026-01-01',
          undefined,
          base,
          group(composition, element('weekend', { daysOfWeek: WEEKEND })),
        ),
      ]);
    const gapsOf = (document: TariffPlan) =>
      resolvePlan({
        plan: document,
        observations: [],
        period: { fromTariffDay: '2026-01-05', toTariffDay: '2026-01-12' },
      }).data!.gaps.map(({ reason }) => reason);
    expect(located(lintTariffPlan(withSurcharge('EXCLUSIVE')))).toEqual([
      ['UNPRICED_TIME', '/versions/0/componentGroups/1'],
    ]);
    expect(new Set(gapsOf(withSurcharge('EXCLUSIVE')))).toEqual(
      new Set(['NO_APPLICABLE_COMPONENT']),
    );
    expect(lintTariffPlan(withSurcharge('SUM'))).toEqual([]);
    expect(gapsOf(withSurcharge('SUM'))).toEqual([]);
  });

  test('a version that prices no energy at all', () => {
    const fixed = group('SUM', { id: 'fixed', priceComponents: [subscription] });
    expect(located(lintTariffPlan(plan([version('2026-01-01', undefined, fixed)])))).toEqual([
      ['UNPRICED_TIME', '/versions/0/componentGroups'],
    ]);
  });

  test('only the dates of the version count', () => {
    const winter = group(
      'EXCLUSIVE',
      element('winter', { yearlyPeriods: [{ from: '11-01', to: '04-01' }] }),
    );
    expect(lintTariffPlan(plan([version('2026-11-01', '2027-04-01', winter)]))).toEqual([]);
    expect(located(lintTariffPlan(plan([version('2026-11-01', '2027-04-02', winter)])))).toEqual([
      ['UNPRICED_TIME', GROUP],
    ]);
    // Monday 5 January to Friday 9 January 2026.
    const weekdays = group('EXCLUSIVE', element('weekdays', { daysOfWeek: WEEKDAYS }));
    expect(lintTariffPlan(plan([version('2026-01-05', '2026-01-10', weekdays)]))).toEqual([]);
  });

  test('29 February, on any day of the week', () => {
    const leapDay = { yearlyPeriods: [{ from: '02-29', to: '03-01' }] };
    const findings = lintTariffPlan(
      planOf('EXCLUSIVE', [
        element('year', { yearlyPeriods: [{ from: '03-01', to: '02-29' }] }),
        element('leap-day', { ...leapDay, daysOfWeek: WEEKDAYS }),
      ]),
    );
    expect(located(findings)).toEqual([['UNPRICED_TIME', GROUP]]);
    expect(findings[0]!.example?.date).toBe('2032-02-29');
  });

  // 2100 is not a leap year: after 2096 the next 29 February is in 2104.
  test.each(DAYS_OF_WEEK)('29 February on a %s, met across 2100', (weekday) => {
    const others = DAYS_OF_WEEK.filter((day) => day !== weekday);
    const [finding, ...rest] = lintTariffPlan(
      plan([
        version(
          '2072-03-01',
          undefined,
          group(
            'EXCLUSIVE',
            element('year', { yearlyPeriods: [{ from: '03-01', to: '02-29' }] }),
            element('leap-day', {
              yearlyPeriods: [{ from: '02-29', to: '03-01' }],
              daysOfWeek: others,
            }),
          ),
        ),
      ]),
    );
    expect(rest).toEqual([]);
    const date = Temporal.PlainDate.from(finding!.example!.date);
    expect([date.monthCode, date.day, DAYS_OF_WEEK[date.dayOfWeek - 1]]).toEqual([
      'M02',
      29,
      weekday,
    ]);
  });

  test('a large seasonal plan stays within the time limit of a test', () => {
    const quarters = ['01-01', '04-01', '07-01', '10-01'];
    const hours = Array.from({ length: 25 }, (_, h) => `${String(h).padStart(2, '0')}:00`);
    const elements = quarters.flatMap((from, q) =>
      [WEEKDAYS, WEEKEND].flatMap((daysOfWeek, d) =>
        hours.slice(1).map((end, h) =>
          element(`q${q}-d${d}-h${h}`, {
            yearlyPeriods: [{ from, to: quarters[(q + 1) % 4]! }],
            daysOfWeek,
            timeWindows: [{ start: hours[h]!, end }],
          }),
        ),
      ),
    );
    const versions = Array.from({ length: 20 }, (_, y) =>
      version(`${2020 + y}-01-01`, `${2021 + y}-01-01`, group('EXCLUSIVE', ...elements)),
    );
    expect(lintTariffPlan(plan(versions))).toEqual([]);
    // The same plan without its last hour of a weekend, in every version.
    const holed = versions.map((v) => ({
      ...v,
      componentGroups: [group('EXCLUSIVE', ...elements.slice(0, -1))],
    }));
    expect(lintTariffPlan(plan(holed)).map(({ code }) => code)).toEqual(
      versions.map(() => 'UNPRICED_TIME'),
    );
  });
});

describe('UNREACHABLE_ELEMENT', () => {
  test('an element always masked in a FIRST_MATCH group', () => {
    const elements = [
      element('peak', { timeWindows: DAY }),
      element('off-peak', { timeWindows: NIGHT }),
      element('weekend', { daysOfWeek: WEEKEND }),
    ];
    const findings = lintTariffPlan(planOf('FIRST_MATCH', elements));
    expect(located(findings)).toEqual([['UNREACHABLE_ELEMENT', `${GROUP}/elements/2`]]);
    expect(findings[0]!.detail).toContain('earlier elements of FIRST_MATCH group "energy"');
  });

  test('a season outside the dates of the version', () => {
    const season = version(
      '2026-05-01',
      '2026-10-01',
      group(
        'SUM',
        element('base'),
        element('winter', { yearlyPeriods: [{ from: '11-01', to: '04-01' }] }),
      ),
    );
    const findings = lintTariffPlan(plan([season]));
    expect(located(findings)).toEqual([['UNREACHABLE_ELEMENT', `${GROUP}/elements/1`]]);
    expect(findings[0]!.detail).toContain('at no moment of the version');
  });

  test('not a subscription that follows another one at an anniversary', () => {
    const at = (id: string, contractAge: NonNullable<TariffConditions['contractAge']>) => ({
      ...element(id, { contractAge }),
      priceComponents: [subscription],
    });
    const elements = [at('first-year', { to: 'P1Y' }), at('then', { from: 'P12M' })];
    const withEnergy = [element('all'), ...elements];
    expect(lintTariffPlan(planOf('FIRST_MATCH', withEnergy))).toEqual([]);
    const masked = [...withEnergy, at('second-year', { from: 'P1Y', to: 'P2Y' })];
    expect(located(lintTariffPlan(planOf('FIRST_MATCH', masked)))).toEqual([
      ['UNREACHABLE_ELEMENT', '/versions/0/componentGroups/0/elements/3'],
    ]);
  });

  test('a second subscription of a FIRST_MATCH group, but not of a SUM group', () => {
    const elements = [
      element('energy'),
      { id: 'first', priceComponents: [subscription] },
      { id: 'second', priceComponents: [subscription] },
    ];
    expect(located(lintTariffPlan(planOf('FIRST_MATCH', elements)))).toEqual([
      ['UNREACHABLE_ELEMENT', `${GROUP}/elements/2`],
    ]);
    expect(lintTariffPlan(planOf('SUM', elements))).toEqual([]);
  });

  test('one price of an element that has two, as the resolver selects per dimension', () => {
    const energy: PriceComponent = { dimension: 'ENERGY', price: '0.3' };
    const both = (id: string): TariffElement => ({ id, priceComponents: [subscription, energy] });
    const fixed = { id: 'fixed', priceComponents: [subscription] };
    const contributes = (elements: readonly TariffElement[]) => {
      const document = planOf('FIRST_MATCH', elements);
      const { intervals, subscriptions } = resolvePlan({
        plan: document,
        observations: [],
        period: { fromTariffDay: '2026-01-05', toTariffDay: '2026-01-06' },
      }).data!;
      return {
        findings: located(lintTariffPlan(document)),
        energy: intervals.flatMap((i) => i.contributions.map((c) => c.elementId)),
        subscriptions: subscriptions.map((s) => s.elementId),
      };
    };
    expect(contributes([element('flat'), both('both')])).toEqual({
      findings: [['UNREACHABLE_ELEMENT', `${GROUP}/elements/1/priceComponents/1`]],
      energy: ['flat'],
      subscriptions: ['both'],
    });
    expect(contributes([fixed, both('both')])).toEqual({
      findings: [['UNREACHABLE_ELEMENT', `${GROUP}/elements/1/priceComponents/0`]],
      energy: ['both'],
      subscriptions: ['fixed'],
    });
    expect(contributes([both('first'), both('second')])).toEqual({
      findings: [['UNREACHABLE_ELEMENT', `${GROUP}/elements/1`]],
      energy: ['first'],
      subscriptions: ['first'],
    });
  });
});

describe('feed-in prices', () => {
  const feedIn = (
    id: string,
    price: string | null,
    conditions?: TariffConditions,
  ): TariffElement => ({
    id,
    ...(conditions === undefined ? {} : { conditions }),
    priceComponents: [{ dimension: 'FEED_IN_ENERGY', price }],
  });
  const noon = { timeWindows: [{ start: '12:00', end: '14:00' }] };

  test('are checked apart from the consumption prices', () => {
    const consumption = element('base');
    // The same moments, two quantities: no overlap.
    const fine = planOf('EXCLUSIVE', [consumption, feedIn('paid', '-0.04')]);
    expect(lintTariffPlan(fine)).toEqual([]);
    expect(lintTariffPlan(planOf('EXCLUSIVE', [feedIn('only', '-0.04')]))).toEqual([]);

    const overlap = planOf('EXCLUSIVE', [
      consumption,
      feedIn('paid', '-0.04'),
      feedIn('noon', '-0.01', noon),
    ]);
    expect(located(lintTariffPlan(overlap))).toEqual([
      ['OVERLAPPING_ELEMENTS', `${GROUP}/elements/2`],
    ]);
    const hole = lintTariffPlan(planOf('EXCLUSIVE', [consumption, feedIn('noon', '-0.01', noon)]));
    expect(located(hole)).toEqual([['UNPRICED_TIME', GROUP]]);
    expect(hole[0]!.detail).toContain('a FEED_IN_ENERGY price');
    expect(
      located(
        lintTariffPlan(
          planOf('FIRST_MATCH', [consumption, feedIn('all', '-0.04'), feedIn('masked', '-0.01')]),
        ),
      ),
    ).toEqual([['UNREACHABLE_ELEMENT', `${GROUP}/elements/2`]]);
  });

  test('CHARGED_FEED_IN: a charge alone, not zero, unknown, paid or two-way', () => {
    const codes = (...prices: (string | null)[]) =>
      located(
        lintTariffPlan(
          planOf('SUM', [element('base'), ...prices.map((p, i) => feedIn(`f${i}`, p))]),
        ),
      );
    expect(codes('0', '0.04')).toEqual([
      ['CHARGED_FEED_IN', `${GROUP}/elements/2/priceComponents/0/price`],
    ]);
    for (const prices of [['0'], [null], ['-0.04'], ['0.012', '-0.04']])
      expect(codes(...prices)).toEqual([]);
  });
});

test('NEAR_ZERO_PRICE: a placeholder, not a free, negative, unknown or low price', () => {
  const windows = (price: string | null, hour: number) =>
    element(
      `h${hour}`,
      { timeWindows: [{ start: `0${hour}:00`, end: hour === 5 ? '24:00' : `0${hour + 1}:00` }] },
      price,
    );
  const elements = ['0.000001', '0', '-0.05', null, '0.0001', '-0.00000001'].map(windows);
  const findings = lintTariffPlan(planOf('EXCLUSIVE', elements));
  expect(located(findings)).toEqual(
    [0, 5].map((e) => ['NEAR_ZERO_PRICE', `${GROUP}/elements/${e}/priceComponents/0/price`]),
  );
  expect(findings[0]!.detail).toContain('0.000001');
});

test('VERSION_GAP: dates between two versions, whatever their order in the document', () => {
  const flat = group('EXCLUSIVE', element('flat'));
  const later = version('2026-03-01', undefined, flat);
  expect(lintTariffPlan(plan([version('2026-01-01', '2026-03-01', flat), later]))).toEqual([]);
  const findings = lintTariffPlan(plan([later, version('2026-01-01', '2026-02-01', flat)]));
  expect(located(findings)).toEqual([['VERSION_GAP', '/versions/0/effective/from']]);
  expect(findings[0]!.detail).toContain('[2026-02-01, 2026-03-01)');
});

describe('UNUSED_DECLARATION', () => {
  test('a calendar and a public holiday calendar no element reads', () => {
    const findings = lintTariffPlan(
      planOf('EXCLUSIVE', [element('flat')], {
        calendarReferences: [TEMPO],
        publicHolidayCalendarId: 'FR',
      }),
    );
    expect(located(findings)).toEqual([
      ['UNUSED_DECLARATION', '/calendarReferences/0'],
      ['UNUSED_DECLARATION', '/publicHolidayCalendarId'],
    ]);
  });

  test('one value of a calendar, once per plan', () => {
    const red = element('red', { calendarValue: { calendarId: 'FR_TEMPO', value: 'RED' } });
    const white = element('white', { calendarValue: { calendarId: 'FR_TEMPO', value: 'WHITE' } });
    const versions = [
      version('2026-01-01', '2026-02-01', group('FIRST_MATCH', red, element('other'))),
      version('2026-02-01', undefined, group('FIRST_MATCH', white, element('other'))),
    ];
    expect(located(lintTariffPlan(plan(versions, { calendarReferences: [TEMPO] })))).toEqual([
      ['UNUSED_DECLARATION', '/calendarReferences/0/values/0'],
    ]);
  });
});

/** Small deterministic generator (mulberry32), so that a failure can be replayed. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Without calendar, holiday and contract conditions the resolver needs no
// other input: a year of it meets every defect the linter announces, and no other.
test('overlaps and unpriced time agree with a year of resolvePlan', () => {
  const random = randomFrom(217);
  const pick = <T>(values: readonly T[]) => values[Math.floor(random() * values.length)]!;
  const times = ['00:00', '06:00', '12:00', '22:00', '24:00'];
  const seasonBounds = ['01-01', '04-01', '11-01'];
  const conditions = (): TariffConditions => {
    const start = Math.floor(random() * 4);
    const from = pick(seasonBounds);
    return {
      ...(random() < 0.5
        ? {
            timeWindows: [{ start: times[start]!, end: pick(times.slice(start + 1)) }],
          }
        : {}),
      ...(random() < 0.4 ? { daysOfWeek: pick([WEEKDAYS, WEEKEND]) } : {}),
      ...(random() < 0.4
        ? { yearlyPeriods: [{ from, to: pick(seasonBounds.filter((b) => b !== from)) }] }
        : {}),
    };
  };
  const seen: Record<string, number> = {};
  for (let run = 0; run < 60; run++) {
    const elements = Array.from({ length: 1 + Math.floor(random() * 4) }, (_, i) =>
      element(`e${i}`, conditions()),
    );
    const composition = pick(['EXCLUSIVE', 'FIRST_MATCH', 'SUM'] as const);
    const document = plan([version('2026-01-01', '2027-01-01', group(composition, ...elements))]);
    const { gaps } = resolvePlan({
      plan: document,
      observations: [],
      period: { fromTariffDay: '2026-01-01', toTariffDay: '2027-01-01' },
    }).data!;
    const codes = new Set(lintTariffPlan(document).map(({ code }) => code));
    const reasons = new Set(gaps.map(({ reason }) => reason));
    const context = JSON.stringify({ composition, elements });
    expect(codes.has('OVERLAPPING_ELEMENTS'), context).toBe(reasons.has('AMBIGUOUS_COMPONENTS'));
    expect(codes.has('UNPRICED_TIME'), context).toBe(reasons.has('NO_APPLICABLE_COMPONENT'));
    for (const reason of reasons) seen[reason] = (seen[reason] ?? 0) + 1;
    if (reasons.size === 0) seen['NONE'] = (seen['NONE'] ?? 0) + 1;
  }
  // The sample holds every outcome, so the agreement is not empty.
  expect(Object.keys(seen).sort()).toEqual([
    'AMBIGUOUS_COMPONENTS',
    'NONE',
    'NO_APPLICABLE_COMPONENT',
  ]);
}, 60_000);

describe('tiers and prices of power', () => {
  test('the price of a step is checked like any other price per kWh', () => {
    const tiered: TariffElement = {
      id: 'tiered',
      priceComponents: [
        {
          dimension: 'ENERGY',
          consumptionTiers: {
            steps: [{ upToKwh: '100', price: '0' }, { price: '0.000001' }],
          },
        },
      ],
    };
    const findings = lintTariffPlan(
      plan([version('2026-01-01', undefined, group('EXCLUSIVE', tiered))]),
    );
    expect(findings).toEqual([
      expect.objectContaining({
        code: 'NEAR_ZERO_PRICE',
        path:
          '/versions/0/componentGroups/0/elements/0/priceComponents/0/consumptionTiers/steps/1' +
          '/price',
      }),
    ]);
  });

  test('a demand with conditions is not taken for an element that never applies', () => {
    const peak: TariffElement = {
      id: 'peak',
      conditions: { timeWindows: DAY },
      priceComponents: [{ dimension: 'DEMAND', price: '5', powerUnit: 'KW', period: 'MONTH' }],
    };
    const findings = lintTariffPlan(
      plan([
        version('2026-01-01', undefined, group('EXCLUSIVE', element('flat')), {
          ...group('SUM', peak),
          id: 'power',
        }),
      ]),
    );
    expect(findings).toEqual([]);
  });

  test('a second capacity of a FIRST_MATCH group never applies', () => {
    const capacity = (id: string): TariffElement => ({
      id,
      priceComponents: [{ dimension: 'CAPACITY', price: '1', powerUnit: 'KVA', period: 'MONTH' }],
    });
    const findings = lintTariffPlan(
      plan([
        version('2026-01-01', undefined, group('EXCLUSIVE', element('flat')), {
          ...group('FIRST_MATCH', capacity('a'), capacity('b')),
          id: 'power',
        }),
      ]),
    );
    expect(findings.map((f) => f.code)).toEqual(['UNREACHABLE_ELEMENT']);
  });
});

describe('the age of the contract', () => {
  const aged = (id: string, contractAge: NonNullable<TariffConditions['contractAge']>) =>
    element(id, { contractAge });

  test('tells consecutive terms apart', () => {
    const elements = [aged('first-year', { to: 'P1Y' }), aged('then', { from: 'P12M' })];
    expect(lintTariffPlan(planOf('EXCLUSIVE', elements))).toEqual([]);
  });

  test('is named in the example of an overlap and of a missing price', () => {
    const elements = [aged('a', { to: 'P18M' }), aged('b', { from: 'P1Y', to: 'P2Y' })];
    const [overlap, unpriced] = lintTariffPlan(planOf('EXCLUSIVE', elements));
    expect(overlap).toMatchObject({
      code: 'OVERLAPPING_ELEMENTS',
      example: { contractAge: { from: 'P1Y', to: 'P18M' } },
    });
    expect(overlap!.detail).toContain('with a contract aged P1Y or more, less than P18M');
    expect(unpriced).toMatchObject({
      code: 'UNPRICED_TIME',
      example: { contractAge: { from: 'P2Y' } },
    });
  });
});

describe('the named time bands', () => {
  const banded = (id: string, namedTimeBand: string) => element(id, { namedTimeBand });
  const declaring = (elements: TariffElement[], ...ids: string[]) =>
    planOf('EXCLUSIVE', elements, { contractTimeBands: ids.map((id) => ({ id })) });

  test('may hold together, or not at all', () => {
    const elements = [banded('a', 'a'), banded('b', 'b')];
    const [overlap, unpriced] = lintTariffPlan(declaring(elements, 'a', 'b'));
    expect(overlap).toMatchObject({
      code: 'OVERLAPPING_ELEMENTS',
      example: { namedTimeBands: { a: true, b: true } },
    });
    expect(unpriced).toMatchObject({
      code: 'UNPRICED_TIME',
      example: { namedTimeBands: { a: false, b: false } },
    });
    expect(unpriced!.detail).toContain('outside band');
  });

  test('are reported when no element reads them', () => {
    expect(located(lintTariffPlan(declaring([element('flat')], 'a')))).toEqual([
      ['UNUSED_DECLARATION', '/contractTimeBands/0'],
    ]);
  });
});

describe('the options of the customer', () => {
  const choosing = (id: string, value: string) =>
    element(id, { contractOption: { optionId: 'hours', value } });
  const offering = (elements: TariffElement[], ...values: string[]) =>
    planOf('EXCLUSIVE', elements, { contractOptions: [{ id: 'hours', values }] });

  test('tell the elements of two choices apart', () => {
    const elements = [choosing('a', 'SINGLE'), choosing('b', 'NIGHT')];
    expect(lintTariffPlan(offering(elements, 'SINGLE', 'NIGHT'))).toEqual([]);
  });

  test('give an unpriced time and an unused value when one of them has no price', () => {
    const findings = lintTariffPlan(offering([choosing('a', 'SINGLE')], 'SINGLE', 'NIGHT'));
    expect(located(findings)).toEqual([
      ['UNUSED_DECLARATION', '/contractOptions/0/values/1'],
      ['UNPRICED_TIME', GROUP],
    ]);
    expect(findings[1]).toMatchObject({ example: { contractOptions: { hours: 'NIGHT' } } });
    expect(findings[1]!.detail).toContain('with option hours NIGHT');
  });

  test('are reported when no element reads them', () => {
    expect(located(lintTariffPlan(offering([element('flat')], 'SINGLE')))).toEqual([
      ['UNUSED_DECLARATION', '/contractOptions/0'],
    ]);
  });
});
