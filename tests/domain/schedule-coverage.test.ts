// The spans of a resolved schedule's period that no interval or gap covers
// (ETP-SEM-025): compared as instants, entries clipped to the period,
// inverted entries ignored, adjacent coverage merged.
import { describe, expect, test } from 'vite-plus/test';
import { uncoveredSpans } from '../../src/domain/schedule-coverage.ts';

const at = (time: string, date = '2026-08-01') => `${date}T${time}:00+02:00[Europe/Paris]`;
const span = (start: string, end: string) => ({ start, end });
const day = span(at('00:00'), at('00:00', '2026-08-02'));

describe('uncoveredSpans', () => {
  test('a period covered by adjacent entries has no hole', () => {
    expect(
      uncoveredSpans(day, [span(at('00:00'), at('12:00')), span(at('12:00'), day.end)]),
    ).toEqual([]);
  });

  test('a period without entries is one hole', () => {
    expect(uncoveredSpans(day, [])).toEqual([day]);
  });

  test('leading, internal and trailing holes, in order, with their bounds', () => {
    expect(
      uncoveredSpans(day, [span(at('18:00'), at('20:00')), span(at('06:00'), at('12:00'))]),
    ).toEqual([
      span(at('00:00'), at('06:00')),
      span(at('12:00'), at('18:00')),
      span(at('20:00'), day.end),
    ]);
  });

  test('overlapping and nested entries merge into one covered span', () => {
    expect(
      uncoveredSpans(day, [
        span(at('00:00'), at('12:00')),
        span(at('01:00'), at('02:00')),
        span(at('11:00'), at('14:00')),
      ]),
    ).toEqual([span(at('14:00'), day.end)]);
  });

  test('entries are clipped to the period', () => {
    const late = span(at('06:00'), at('18:00'));
    expect(
      uncoveredSpans(late, [span(at('00:00'), at('08:00')), span(at('10:00'), at('20:00'))]),
    ).toEqual([span(at('08:00'), at('10:00'))]);
    expect(uncoveredSpans(late, [span(at('00:00'), at('06:00'))])).toEqual([late]);
    expect(uncoveredSpans(late, [span(at('18:00'), at('20:00'))])).toEqual([late]);
    // An entry after the period does not stretch the hole before it past the period's end.
    expect(
      uncoveredSpans(late, [span(at('06:00'), at('10:00')), span(at('20:00'), at('22:00'))]),
    ).toEqual([span(at('10:00'), late.end)]);
  });

  test('an entry whose start is not earlier than its end covers nothing', () => {
    expect(uncoveredSpans(day, [span(day.end, day.start)])).toEqual([day]);
    expect(uncoveredSpans(day, [span(at('06:00'), at('06:00'))])).toEqual([day]);
  });

  test('an end is exclusive: the smallest hole between two entries is found', () => {
    expect(uncoveredSpans(day, [span(day.start, at('11:59')), span(at('12:00'), day.end)])).toEqual(
      [span(at('11:59'), at('12:00'))],
    );
    const next = '2026-08-01T12:00:00.000000001+02:00[Europe/Paris]';
    expect(uncoveredSpans(day, [span(day.start, at('12:00')), span(next, day.end)])).toEqual([
      span(at('12:00'), next),
    ]);
  });

  test('bounds are compared as instants, whatever their offset', () => {
    expect(
      uncoveredSpans(day, [
        span(day.start, '2026-08-01T10:00:00Z[Europe/Paris]'),
        span(at('12:00'), day.end),
      ]),
    ).toEqual([]);
  });

  test('a 25-hour day starting at 06:00 is covered across the DST change', () => {
    const period = span(
      '2026-10-24T06:00:00+02:00[Europe/Paris]',
      '2026-10-25T06:00:00+01:00[Europe/Paris]',
    );
    const midnight = '2026-10-25T00:00:00+02:00[Europe/Paris]';
    expect(
      uncoveredSpans(period, [span(period.start, midnight), span(midnight, period.end)]),
    ).toEqual([]);
    // 02:30 happens twice: the hour between its two occurrences is a hole.
    const first = '2026-10-25T02:30:00+02:00[Europe/Paris]';
    const second = '2026-10-25T02:30:00+01:00[Europe/Paris]';
    expect(uncoveredSpans(period, [span(period.start, first), span(second, period.end)])).toEqual([
      span(first, second),
    ]);
  });

  test('an empty or inverted period has nothing to cover', () => {
    expect(uncoveredSpans(span(day.start, day.start), [])).toEqual([]);
    expect(uncoveredSpans(span(day.end, day.start), [])).toEqual([]);
  });
});
