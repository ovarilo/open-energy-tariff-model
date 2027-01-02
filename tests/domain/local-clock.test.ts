import { describe, expect, test } from 'vite-plus/test';
import { clockRunsOf, firstInstantAt } from '../../src/domain/local-clock.ts';
import { tariffDayAt } from '../../src/domain/tariff-day-range.ts';

const date = (text: string) => Temporal.PlainDate.from(text);
const runs = (day: string, zone: string) =>
  clockRunsOf(date(day), zone).map(({ start, end, startMinute }) => [
    startMinute / 60,
    (end - start) / 3_600_000,
  ]);

describe('clockRunsOf', () => {
  test.each([
    ['a date without a change', '2026-08-01', 'Europe/Paris', [[0, 24]]],
    ['an hour skipped', '2026-03-29', 'Europe/Paris', [[0, 2], [3, 21]]], // prettier-ignore
    ['an hour repeated', '2026-10-25', 'Europe/Paris', [[0, 3], [2, 22]]], // prettier-ignore
    ['midnight skipped', '2026-09-06', 'America/Santiago', [[1, 23]]],
    ['the last hour repeated', '2026-04-04', 'America/Santiago', [[0, 24], [23, 1]]], // prettier-ignore
    ['midnight repeated', '2026-11-01', 'America/Havana', [[0, 1], [0, 24]]], // prettier-ignore
    ['half an hour repeated', '2026-04-05', 'Australia/Lord_Howe', [[0, 2], [1.5, 22.5]]], // prettier-ignore
    ['a date the zone skipped', '2011-12-30', 'Pacific/Apia', []],
    ['a zone without changes', '2026-03-29', 'UTC', [[0, 24]]],
  ])('%s', (_, day, zone, expected) => {
    expect(runs(day, zone)).toEqual(expected);
  });
});

test.each([
  ['2026-03-29', '2026-03-29T03:00:00+02:00'],
  ['2026-10-25', '2026-10-25T02:30:00+02:00'],
  ['2026-08-01', '2026-08-01T02:30:00+02:00'],
])('02:30 is first reached on %s at %s', (day, expected) => {
  const instant = firstInstantAt(date(day), 150, 'Europe/Paris');
  expect(instant.equals(Temporal.Instant.from(expected))).toBe(true);
});

test('a tariff day does not go back to the day before at a repeated time', () => {
  const dayAt = (instant: string) => tariffDayAt(instant, 'Europe/Paris', '02:30');
  expect(dayAt('2026-10-25T02:29:00+02:00')).toBe('2026-10-24');
  expect(dayAt('2026-10-25T02:30:00+02:00')).toBe('2026-10-25');
  expect(dayAt('2026-10-25T02:10:00+01:00')).toBe('2026-10-25');
});
