// Coverage of price observations by exact spans of instants (§6.6): never a
// count of points, so 20 quarter-hours do not pass for a day.
import { describe, expect, test } from 'vite-plus/test';
import {
  assessPriceCoverage,
  localDatesPeriod,
  priceSeriesFaults,
  slotsOf,
  spanFaults,
  type PriceSpan,
} from '../../src/domain/price-coverage.ts';
import type { ScheduleSpan } from '../../src/domain/schedule-coverage.ts';

const priced = (span: ScheduleSpan, value: string | null = '50'): PriceSpan => ({
  ...span,
  value,
  status: value === null ? 'UNKNOWN' : 'CONFIRMED',
});
const at = (time: string) => `2026-06-01T${time}:00Z`;
const obs = (start: string, end: string, value?: string | null) =>
  priced({ start: at(start), end: at(end) }, value);
const parisDay = (from: string, to: string) =>
  localDatesPeriod({ from, to, timeZone: 'Europe/Paris' });
const codes = (spans: readonly ScheduleSpan[]) =>
  spanFaults(spans).map(({ rule, code, index }) => [rule, code, index]);

describe('local days as instants', () => {
  test.each([
    ['23-hour day', '2026-03-29', '2026-03-30', 92],
    ['24-hour day', '2026-06-01', '2026-06-02', 96],
    ['25-hour day', '2026-10-25', '2026-10-26', 100],
  ])('a Paris %s holds its quarter-hours, all needed', (_, from, to, count) => {
    const day = parisDay(from, to);
    const quarters = slotsOf(day, 15);
    expect(quarters).toHaveLength(count);
    const observations = quarters.map((slot) => priced(slot));
    expect(assessPriceCoverage(day, observations)).toEqual({
      status: 'COMPLETE',
      gaps: [],
      faults: [],
    });
    expect(assessPriceCoverage(day, observations.toSpliced(10, 1)).gaps).toEqual([
      { ...quarters[10], reason: 'ABSENT' },
    ]);
  });

  test('both passes of a repeated local hour are needed', () => {
    const day = parisDay('2026-10-25', '2026-10-26');
    // 02:00-03:00 +02:00, then 02:00-03:00 +01:00.
    const hours = slotsOf(day, 60).map((slot) => priced(slot));
    expect(hours[2]!.start).toBe('2026-10-25T00:00:00Z');
    expect(assessPriceCoverage(day, hours.toSpliced(3, 1)).gaps).toEqual([
      { start: '2026-10-25T01:00:00Z', end: '2026-10-25T02:00:00Z', reason: 'ABSENT' },
    ]);
  });

  test('refuses an impossible date, an empty range and a period of broken slots', () => {
    expect(() => parisDay('2026-02-30', '2026-03-01')).toThrow(RangeError);
    expect(() => parisDay('2026-03-01', '2026-03-01')).toThrow(RangeError);
    const day = parisDay('2026-03-29', '2026-03-30');
    expect(() => slotsOf(day, 120)).toThrow('not a whole number');
    expect(() => slotsOf(day, 0)).toThrow('not a positive');
    expect(() => slotsOf(day, 7.5)).toThrow('not a positive');
  });
});

describe('assessPriceCoverage', () => {
  const day = parisDay('2026-06-01', '2026-06-02');

  test('20 quarter-hour observations cover five hours, not a day', () => {
    const observations = slotsOf(day, 15)
      .slice(0, 20)
      .map((slot) => priced(slot));
    expect(assessPriceCoverage(day, observations)).toEqual({
      status: 'INCOMPLETE',
      gaps: [{ start: '2026-06-01T03:00:00Z', end: '2026-06-01T22:00:00Z', reason: 'ABSENT' }],
      faults: [],
    });
  });

  const period = { start: at('00:00'), end: at('03:00') };

  test('mixed 60, 30 and 15-minute observations, complete then with a hole', () => {
    const mixed = [
      obs('00:00', '01:00'),
      obs('01:00', '01:30'),
      obs('01:30', '01:45'),
      obs('01:45', '02:00'),
      obs('02:00', '03:00'),
    ];
    expect(assessPriceCoverage(period, mixed).status).toBe('COMPLETE');
    expect(assessPriceCoverage(period, mixed.toSpliced(2, 1)).gaps).toEqual([
      { start: at('01:30'), end: at('01:45'), reason: 'ABSENT' },
    ]);
  });

  test('an explicit zero is a price, an unknown one a gap apart from an absent one', () => {
    expect(
      assessPriceCoverage(period, [
        obs('00:00', '01:00', '0'),
        obs('01:00', '01:30', null),
        obs('01:30', '02:00', null),
      ]),
    ).toEqual({
      status: 'INCOMPLETE',
      gaps: [
        { start: at('01:00'), end: at('02:00'), reason: 'UNKNOWN' },
        { start: at('02:00'), end: at('03:00'), reason: 'ABSENT' },
      ],
      faults: [],
    });
  });

  test('the first and last observations count for their part inside the period', () => {
    const inner = { start: at('00:30'), end: at('02:30') };
    expect(
      assessPriceCoverage(inner, [
        obs('00:00', '01:00'),
        obs('01:00', '02:00'),
        obs('02:00', '03:00'),
      ]).status,
    ).toBe('COMPLETE');
    expect(
      assessPriceCoverage(inner, [
        obs('00:00', '01:00', null),
        obs('01:00', '02:00'),
        obs('02:30', '03:00'),
      ]).gaps,
    ).toEqual([
      { start: at('00:30'), end: at('01:00'), reason: 'UNKNOWN' },
      { start: at('02:00'), end: at('02:30'), reason: 'ABSENT' },
    ]);
  });

  test('the report does not depend on the offset the bounds are written with', () => {
    const utc = assessPriceCoverage(period, [obs('01:00', '02:00')]);
    const paris = assessPriceCoverage(
      { start: '2026-06-01T02:00:00+02:00', end: '2026-06-01T05:00:00+02:00' },
      [priced({ start: '2026-06-01T03:00:00+02:00', end: '2026-06-01T04:00:00+02:00' })],
    );
    expect(paris).toEqual(utc);
  });

  test('a faulty series is INVALID even when it leaves no hole', () => {
    const coverage = assessPriceCoverage(period, [obs('00:00', '02:00'), obs('01:00', '03:00')]);
    expect(coverage).toMatchObject({ status: 'INVALID', gaps: [] });
    expect(coverage.faults).toMatchObject([{ code: 'OVERLAP', index: 1 }]);
    expect(assessPriceCoverage(period, [obs('01:00', '00:00')])).toMatchObject({
      status: 'INVALID',
      gaps: [{ ...period, reason: 'ABSENT' }],
    });
  });

  test.each([
    ['UNKNOWN', '0'],
    ['CONFIRMED', null],
    ['CONFIRMED', '1e3'],
  ] as const)('%s with the value %s is a fault and never a known price', (status, value) => {
    const observations = [{ ...period, status, value }];
    expect(priceSeriesFaults(observations)).toMatchObject([{ code: 'INVALID_VALUE', index: 0 }]);
    expect(priceSeriesFaults(observations)[0]).not.toHaveProperty('rule');
    expect(assessPriceCoverage(period, observations)).toMatchObject({
      status: 'INVALID',
      gaps: [{ ...period, reason: 'UNKNOWN' }],
    });
  });

  test('refuses an empty period', () => {
    expect(() => assessPriceCoverage({ start: at('01:00'), end: at('01:00') }, [])).toThrow(
      RangeError,
    );
  });
});

describe('spanFaults', () => {
  test('an ordered series without overlap has none, holes included', () => {
    expect(codes([obs('00:00', '00:15'), obs('00:15', '01:15'), obs('02:00', '03:00')])).toEqual(
      [],
    );
  });

  test('names each fault once, at the observation that has it', () => {
    expect(codes([obs('01:00', '01:00'), obs('02:00', '01:00')])).toEqual([
      ['ETP-SEM-070', 'INVALID_DURATION', 0],
      ['ETP-SEM-070', 'INVALID_DURATION', 1],
    ]);
    expect(codes([{ start: '2026-06-01T00:00:00', end: at('01:00') }])).toEqual([
      ['ETP-SEM-070', 'INVALID_DURATION', 0],
    ]);
    expect(
      codes([
        obs('00:00', '01:00'),
        obs('00:00', '01:00'),
        obs('02:00', '03:00'),
        obs('01:00', '02:00'),
      ]),
    ).toEqual([
      ['ETP-SEM-071', 'DUPLICATE', 1],
      ['ETP-SEM-071', 'OUT_OF_ORDER', 3],
    ]);
  });

  test('an overlap is found past a shorter observation nested in a longer one', () => {
    expect(codes([obs('00:00', '03:00'), obs('00:30', '01:00'), obs('02:00', '04:00')])).toEqual([
      ['ETP-SEM-071', 'OVERLAP', 1],
      ['ETP-SEM-071', 'OVERLAP', 2],
    ]);
  });
});
