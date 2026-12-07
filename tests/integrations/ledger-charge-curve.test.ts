import { describe, expect, test } from 'vite-plus/test';
import { ChargeCurveError, splitConstantPowerSession } from '../../src/index.ts';
import type { ResolvedInterval, ResolvedSchedule } from '../../src/index.ts';

const timeZone = 'Europe/Paris';

/** Builds a schedule whose intervals run between consecutive local boundaries. */
function schedule(...boundaries: string[]): ResolvedSchedule {
  const zoned = boundaries.map((b) =>
    Temporal.PlainDateTime.from(b).toZonedDateTime(timeZone).toString(),
  );
  const intervals: ResolvedInterval[] = zoned.slice(0, -1).map((start, i) => ({
    date: start.slice(0, 10),
    startTime: start.slice(11, 16),
    endTime: zoned[i + 1]!.slice(11, 16),
    start,
    end: zoned[i + 1]!,
    pricePerKwh: '0.2',
    versionId: 'v1',
    contributions: [{ groupId: 'energy', elementId: 'c1', price: '0.2' }],
  }));
  return {
    tariffId: 't',
    currency: 'EUR',
    timeZone,
    priceBasis: 'TAX_EXCLUDED',
    period: { start: zoned[0]!, end: zoned.at(-1)! },
    intervals,
    versionIds: ['v1'],
  } as ResolvedSchedule;
}

const at = (local: string) =>
  Temporal.PlainDateTime.from(local).toZonedDateTime(timeZone).toString();

describe('splitConstantPowerSession', () => {
  const night = schedule(
    '2026-03-27T06:00',
    '2026-03-27T22:00',
    '2026-03-28T00:00',
    '2026-03-28T06:00',
    '2026-03-28T22:00',
    '2026-03-29T00:00',
    '2026-03-29T06:00',
    '2026-03-29T22:00',
  );

  test('cuts at 22:00, local midnight and 06:00', () => {
    const result = splitConstantPowerSession(night, {
      start: at('2026-03-27T21:00'),
      end: at('2026-03-28T07:30'),
      powerKw: '7',
    });
    expect(result).toEqual({
      startDateTimeUtc: '2026-03-27T20:00:00Z',
      chargeCurve: [
        { duration_hours: 1, energy_kwh: 7, power_kw: 7 },
        { duration_hours: 2, energy_kwh: 14, power_kw: 7 },
        { duration_hours: 6, energy_kwh: 42, power_kw: 7 },
        { duration_hours: 1.5, energy_kwh: 10.5, power_kw: 7 },
      ],
    });
  });

  test('a spring DST night slice lasts 5 real hours', () => {
    const result = splitConstantPowerSession(night, {
      start: at('2026-03-29T00:00'),
      end: at('2026-03-29T06:00'),
      powerKw: '7',
    });
    expect(result.startDateTimeUtc).toBe('2026-03-28T23:00:00Z');
    expect(result.chargeCurve).toEqual([{ duration_hours: 5, energy_kwh: 35, power_kw: 7 }]);
  });

  test('an autumn DST night slice lasts 7 real hours', () => {
    const autumn = schedule('2026-10-24T22:00', '2026-10-25T00:00', '2026-10-25T06:00');
    const result = splitConstantPowerSession(autumn, {
      start: '2026-10-24T23:00:00+02:00[Europe/Paris]',
      end: '2026-10-25T06:00:00+01:00[Europe/Paris]',
      powerKw: '7',
    });
    expect(result.startDateTimeUtc).toBe('2026-10-24T21:00:00Z');
    expect(result.chargeCurve).toEqual([
      { duration_hours: 1, energy_kwh: 7, power_kw: 7 },
      { duration_hours: 7, energy_kwh: 49, power_kw: 7 },
    ]);
  });

  test('a session inside a single interval gives one segment', () => {
    const result = splitConstantPowerSession(night, {
      start: at('2026-03-28T08:00'),
      end: at('2026-03-28T08:20'),
      powerKw: '3.7',
    });
    expect(result.chargeCurve).toHaveLength(1);
    expect(result.chargeCurve[0]!.duration_hours).toBeCloseTo(1 / 3, 15);
    expect(result.chargeCurve[0]!.energy_kwh).toBe(1.2333333333333334);
  });

  test('computes energy exactly with decimal power', () => {
    const result = splitConstantPowerSession(night, {
      start: at('2026-03-28T10:00'),
      end: at('2026-03-28T13:00'),
      powerKw: '0.1',
    });
    expect(result.chargeCurve).toEqual([{ duration_hours: 3, energy_kwh: 0.3, power_kw: 0.1 }]);
  });

  test('also cuts at a version change inside a day', () => {
    const changed = schedule('2026-03-28T06:00', '2026-03-28T22:00', '2026-03-29T00:00');
    const split = {
      ...changed,
      intervals: [
        { ...changed.intervals[0]!, end: at('2026-03-28T12:00'), endTime: '12:00' },
        {
          ...changed.intervals[0]!,
          start: at('2026-03-28T12:00'),
          startTime: '12:00',
          versionId: 'v2',
        },
        changed.intervals[1]!,
      ],
    } as ResolvedSchedule;
    const result = splitConstantPowerSession(split, {
      start: at('2026-03-28T11:00'),
      end: at('2026-03-28T13:00'),
      powerKw: '2',
    });
    expect(result.chargeCurve).toEqual([
      { duration_hours: 1, energy_kwh: 2, power_kw: 2 },
      { duration_hours: 1, energy_kwh: 2, power_kw: 2 },
    ]);
  });

  test.each(['-1', 'seven'])('rejects power %s', (powerKw) => {
    expect(() =>
      splitConstantPowerSession(night, {
        start: at('2026-03-28T10:00'),
        end: at('2026-03-28T11:00'),
        powerKw,
      }),
    ).toThrow(expect.objectContaining({ code: 'INVALID_POWER' }));
  });

  test.each([
    ['ends before it starts', '2026-03-28T10:00', '2026-03-28T09:00', 'EMPTY_SESSION'],
    ['is empty', '2026-03-28T10:00', '2026-03-28T10:00', 'EMPTY_SESSION'],
    ['starts before the schedule', '2026-03-27T05:00', '2026-03-27T07:00', 'OUTSIDE_SCHEDULE'],
    ['ends after the schedule', '2026-03-29T21:00', '2026-03-29T23:00', 'OUTSIDE_SCHEDULE'],
  ])('rejects a session that %s', (_, start, end, code) => {
    const call = () =>
      splitConstantPowerSession(night, { start: at(start), end: at(end), powerKw: '7' });
    expect(call).toThrow(ChargeCurveError);
    try {
      call();
    } catch (error) {
      expect((error as ChargeCurveError).code).toBe(code);
    }
  });
});
