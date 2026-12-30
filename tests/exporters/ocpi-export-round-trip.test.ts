import { describe, expect, test } from 'vite-plus/test';
import {
  type CalendarObservationSnapshot,
  exportOcpiTariff221,
  type PublicHolidayCalendar,
  type ResolvedInterval,
  type ResolvedSchedule,
  resolvePlan,
  type Tariff221,
  type TariffPlan,
  type TariffPlanVersion,
} from '../../src/index.ts';
import { elementsAt } from '../support/ocpi-tariff-oracle.ts';

/**
 * Exports resolved schedules and reads the price of every quarter of an hour
 * back from the OCPI tariff, with an evaluator of its own. An element too
 * many, too few or at the wrong price fails, whatever the number of elements.
 */

const timeZone = 'Europe/Paris';
const provenance = { format: 'synthetic', sourceId: 'synthetic', licence: 'CC0-1.0' };
const EXPORT = {
  countryCode: 'FR',
  partyId: 'OVA',
  tariffId: 'SYNTHETIC',
  lastUpdated: '2026-11-30T00:00:00Z',
  vatRatePercent: '0',
};
const WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'] as const;
const WEEKEND = ['SATURDAY', 'SUNDAY'] as const;
const NIGHT = [
  { start: '00:00', end: '06:00' },
  { start: '23:00', end: '24:00' },
];
const DAY = [{ start: '06:00', end: '23:00' }];

function exported(schedule: ResolvedSchedule): Tariff221 {
  const { data } = exportOcpiTariff221(schedule, EXPORT);
  expect(data).toBeDefined();
  return data!;
}

/** Compares the tariff with its source at every actual `minutes` of the period. */
function expectRoundTrip(
  schedule: ResolvedSchedule,
  tariff = exported(schedule),
  minutes = 15,
): void {
  const differences: unknown[] = [];
  let count = 0;
  for (const { start, end, pricePerKwh } of schedule.intervals) {
    const last = Temporal.ZonedDateTime.from(end);
    let at = Temporal.ZonedDateTime.from(start);
    // Steps of elapsed time: a 23-hour day has 92 of them, a 25-hour day 100.
    for (; Temporal.ZonedDateTime.compare(at, last) < 0; at = at.add({ minutes })) {
      const prices = elementsAt(tariff, at).map((e) => e.price_components[0]!.price);
      // Exactly one element applies, so the order of the elements cannot matter.
      if (prices.length !== 1 || prices[0] !== Number(pricePerKwh)) {
        differences.push({ at: at.toString(), pricePerKwh, prices });
      }
      count += 1;
    }
  }
  const { start, end } = schedule.period;
  const hours = Temporal.ZonedDateTime.from(start).until(end, { largestUnit: 'hours' }).hours;
  expect(count).toBe((hours * 60) / minutes);
  expect(differences).toEqual([]);
}

function element(id: string, price: string, conditions: object) {
  return { id, conditions, priceComponents: [{ dimension: 'ENERGY' as const, price }] };
}

/** Weekday hours, a weekend price, and hours of their own on the holidays of a weekday. */
function version(from: string, to: string | undefined, cents: number): TariffPlanVersion {
  const price = (extra: number) => `0.${String(cents + extra).padStart(4, '0')}`;
  const weekday = { daysOfWeek: WEEKDAYS, publicHoliday: 'NOT_HOLIDAY' };
  const holiday = { daysOfWeek: WEEKDAYS, publicHoliday: 'HOLIDAY' };
  return {
    id: `v@${from}`,
    effective: { from, ...(to === undefined ? {} : { to }) },
    componentGroups: [
      {
        id: 'energy',
        composition: 'EXCLUSIVE',
        elements: [
          element('weekday-off-peak', price(100), { ...weekday, timeWindows: NIGHT }),
          element('weekday-peak', price(500), { ...weekday, timeWindows: DAY }),
          element('weekend', price(50), { daysOfWeek: WEEKEND }),
          element('holiday-morning', price(60), {
            ...holiday,
            timeWindows: [{ start: '00:00', end: '12:00' }],
          }),
          // Ends at midnight, which OCPI writes 00:00.
          element('holiday-afternoon', price(70), {
            ...holiday,
            timeWindows: [{ start: '12:00', end: '24:00' }],
          }),
        ],
      },
    ],
  } as TariffPlanVersion;
}

const HOLIDAYS: PublicHolidayCalendar = {
  specVersion: '0.1',
  id: 'SYNTHETIC',
  name: 'Synthetic holidays',
  coverage: { from: '2026-01-01', to: '2028-01-01' },
  holidays: ['2026-10-14', '2026-10-15', '2026-11-01', '2026-11-11', '2027-03-29'].map((date) => ({
    date,
    name: date,
  })),
  provenance,
} as PublicHolidayCalendar;

function plan(overrides: Partial<TariffPlan>): TariffPlan {
  return {
    specVersion: '0.1',
    id: 'synthetic',
    name: 'Synthetic',
    currency: 'EUR',
    timeZone,
    priceBasis: 'TAX_INCLUDED',
    calendarReferences: [],
    versions: [],
    provenance,
    ...overrides,
  } as TariffPlan;
}

function resolved(
  tariffPlan: TariffPlan,
  fromTariffDay: string,
  toTariffDay: string,
  observations: readonly CalendarObservationSnapshot[] = [],
): ResolvedSchedule {
  const { data } = resolvePlan({
    plan: tariffPlan,
    contract: { specVersion: '0.1', tariffPlanId: tariffPlan.id, parameters: {} },
    observations,
    publicHolidayCalendars: [HOLIDAYS],
    period: { fromTariffDay, toTariffDay },
  } as Parameters<typeof resolvePlan>[0]);
  expect(data?.gaps).toEqual([]);
  return data as unknown as ResolvedSchedule;
}

describe('OCPI export read back at every quarter of an hour', () => {
  const weekly = plan({
    publicHolidayCalendarId: 'SYNTHETIC',
    // The price changes on a Wednesday.
    versions: [version('2026-01-01', '2026-10-21', 1000), version('2026-10-21', undefined, 2000)],
  });

  test.each([
    ['the autumn clock change, a price change and holidays', '2026-10-08', '2026-11-17'],
    ['the spring clock change', '2027-03-18', '2027-04-08'],
    ['one week cut at both ends', '2026-10-14', '2026-10-20'],
    ['a single day', '2026-10-17', '2026-10-18'],
  ])('keeps the prices over %s', (_, from, to) => {
    const schedule = resolved(weekly, from, to);
    const tariff = exported(schedule);
    expectRoundTrip(schedule, tariff);
    expectRoundTrip(schedule, { ...tariff, elements: tariff.elements.toReversed() });
  });

  test('repeats weekly prices with day_of_week in these periods', () => {
    // Otherwise the cases above would not exercise the weekday restrictions.
    const { elements } = exported(resolved(weekly, '2026-10-08', '2026-11-17'));
    expect(elements.some(({ restrictions }) => restrictions?.day_of_week)).toBe(true);
  });

  test('notices a wrong tariff', () => {
    const schedule = resolved(weekly, '2026-10-08', '2026-10-20');
    const tariff = exported(schedule);
    const twice = { ...tariff, elements: [...tariff.elements, tariff.elements[0]!] };
    const missing = { ...tariff, elements: tariff.elements.slice(1) };
    for (const wrong of [twice, missing]) {
      expect(() => expectRoundTrip(schedule, wrong)).toThrow();
    }
  });

  test('follows an announcement that changes a day already exported', () => {
    const calendarId = 'SYNTHETIC_DAYS';
    const values = ['BLUE', 'RED'];
    const announced = plan({
      calendarReferences: [{ calendarId, dayStartsAt: '06:00', values }],
      versions: [
        {
          id: 'v1',
          effective: { from: '2026-01-01' },
          componentGroups: [
            {
              id: 'energy',
              composition: 'EXCLUSIVE',
              elements: values.map((value, index) =>
                element(value, index === 0 ? '0.1000' : '0.7000', {
                  calendarValue: { calendarId, value },
                }),
              ),
            },
          ],
        } as unknown as TariffPlanVersion,
      ],
    });
    const source = {
      id: 's',
      authority: 'AUTHORITATIVE' as const,
      licence: 'CC0-1.0',
      attribution: 'synthetic',
    };
    const retrievedAt = '2026-10-01T12:00:00+02:00';
    const colours = (red: readonly string[]) =>
      resolved(announced, '2026-10-05', '2026-10-19', [
        {
          calendar: calendarId,
          timeZone,
          source,
          retrievedAt,
          days: Array.from({ length: 14 }, (_, i) => {
            const tariffDay = Temporal.PlainDate.from('2026-10-05').add({ days: i }).toString();
            return {
              calendar: calendarId,
              tariffDay,
              status: 'CONFIRMED' as const,
              value: red.includes(tariffDay) ? 'RED' : 'BLUE',
              source,
              retrievedAt,
            };
          }),
          findings: [],
        } as CalendarObservationSnapshot,
      ]);
    const before = colours(['2026-10-07']);
    const after = colours(['2026-10-07', '2026-10-14']);
    expectRoundTrip(before);
    expectRoundTrip(after);
    // The earlier export no longer holds: the comparison sees the new red day.
    expect(() => expectRoundTrip(after, exported(before))).toThrow();
  });

  test('keeps the prices of short random date sequences', () => {
    // A fixed seed: the same sequences on every run.
    let state = 20_261_230;
    const random = (below: number) => {
      state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
      return (state >>> 8) % below;
    };
    const SPLITS = [
      ['00:00', '24:00'],
      ['00:00', '07:00', '24:00'],
      ['00:00', '12:00', '14:00', '24:00'],
    ];
    for (let run = 0; run < 150; run++) {
      const first = Temporal.PlainDate.from('2026-10-01').add({ days: random(200) });
      // A price by weekday, that some dates depart from.
      const habit = Array.from({ length: 7 }, () => random(3));
      const intervals = Array.from({ length: 1 + random(28) }, (_, i) => {
        const date = first.add({ days: i });
        const kind = random(6) === 0 ? random(3) : habit[date.dayOfWeek - 1]!;
        const times = SPLITS[kind]!;
        return times.slice(1).map((endTime, slot): ResolvedInterval => {
          const startTime = times[slot]!;
          const price = `0.${1 + kind}${slot}00`;
          return {
            date: date.toString(),
            startTime,
            endTime,
            start: instant(date, startTime),
            end: instant(date, endTime),
            pricePerKwh: price,
            versionId: 'v1',
            contributions: [{ groupId: 'energy', elementId: `e${kind}${slot}`, price }],
          };
        });
      }).flat();
      const schedule: ResolvedSchedule = {
        tariffId: 'synthetic',
        currency: 'EUR',
        timeZone,
        priceBasis: 'TAX_INCLUDED',
        period: { start: intervals[0]!.start, end: intervals.at(-1)!.end },
        intervals,
        versionIds: ['v1'],
        subscriptions: [],
      };
      // The prices change on the hour here.
      expectRoundTrip(schedule, exported(schedule), 60);
    }
  });
});

function instant(date: Temporal.PlainDate, time: string): string {
  const day = time === '24:00' ? date.add({ days: 1 }) : date;
  return day
    .toPlainDateTime(time === '24:00' ? '00:00' : time)
    .toZonedDateTime(timeZone)
    .toString();
}
