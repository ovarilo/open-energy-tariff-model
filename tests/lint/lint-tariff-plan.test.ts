import { describe, expect, test } from 'vite-plus/test';
import {
  type CalendarReference,
  type Composition,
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
      calendarValues: { FR_TEMPO: 'BLUE' },
    });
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
