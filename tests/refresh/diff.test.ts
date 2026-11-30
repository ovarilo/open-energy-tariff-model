import { describe, expect, test } from 'vite-plus/test';
import { dayRevision, diffCalendarStates } from '../../src/index.ts';
import type {
  CalendarDayObservation,
  CalendarObservationSnapshot,
  ObservationSource,
  ObservationStatus,
} from '../../src/index.ts';

const mirror: ObservationSource = {
  id: 'mirror-test',
  authority: 'MIRROR',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};
const authority: ObservationSource = {
  id: 'authority-test',
  authority: 'AUTHORITATIVE',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};

type DaySpec =
  | string
  | undefined
  | {
      readonly value?: string;
      readonly status?: ObservationStatus;
      readonly source?: ObservationSource;
    };

/**
 * A snapshot whose days are given as `value` (CONFIRMED), `undefined`
 * (UNKNOWN) or a spec; `stamp` moves publishedAt/retrievedAt only.
 */
function snapshot(
  days: Readonly<Record<string, DaySpec | readonly DaySpec[]>>,
  stamp = '2026-11-30T11:00:00+01:00',
): CalendarObservationSnapshot {
  const observations: CalendarDayObservation[] = Object.entries(days).flatMap(([tariffDay, spec]) =>
    (Array.isArray(spec) ? spec : [spec]).map((one: DaySpec) => {
      const { value, status, source } =
        typeof one === 'object' ? one : { value: one, status: undefined, source: undefined };
      return {
        calendar: 'FR_TEMPO',
        tariffDay,
        status: status ?? (value === undefined ? 'UNKNOWN' : 'CONFIRMED'),
        ...(value === undefined ? {} : { value, publishedAt: stamp }),
        source: source ?? mirror,
        retrievedAt: stamp,
      };
    }),
  );
  return {
    calendar: 'FR_TEMPO',
    timeZone: 'Europe/Paris',
    source: mirror,
    retrievedAt: stamp,
    days: observations,
    findings: [],
  };
}

describe('diffCalendarStates', () => {
  test('emits nothing for an unchanged poll, even when publishedAt and retrievedAt move', () => {
    const previous = snapshot({ '2026-11-30': 'BLUE', '2026-12-01': undefined });
    const next = snapshot(
      { '2026-11-30': 'BLUE', '2026-12-01': undefined },
      '2026-12-01T11:00:00+01:00',
    );
    expect(diffCalendarStates(previous, next)).toEqual([]);
  });

  test('publishes the confirmed days of a first state and ignores its unknown days', () => {
    const events = diffCalendarStates(
      undefined,
      snapshot({ '2026-11-30': 'BLUE', '2026-12-01': undefined }),
    );
    expect(events.map((e) => [e.tariffDay, e.change])).toEqual([['2026-11-30', 'PUBLISHED']]);
    expect(events[0]).not.toHaveProperty('previous');
  });

  test('publication of tomorrow: UNKNOWN to CONFIRMED is PUBLISHED with both revisions', () => {
    const previous = snapshot({ '2026-11-30': 'BLUE', '2026-12-01': undefined });
    const next = snapshot(
      { '2026-11-30': 'BLUE', '2026-12-01': 'RED' },
      '2026-11-30T10:40:00+01:00',
    );
    const [event, ...rest] = diffCalendarStates(previous, next);
    expect(rest).toEqual([]);
    expect(event).toMatchObject({
      type: 'calendar.updated',
      subject: 'FR_TEMPO/2026-12-01',
      change: 'PUBLISHED',
      previous: { status: 'UNKNOWN', sourceId: 'mirror-test' },
      current: { status: 'CONFIRMED', value: 'RED', authority: 'MIRROR' },
      source: mirror,
      occurredAt: '2026-11-30T10:40:00+01:00',
    });
    expect(event!.previous!.revision).toBe(dayRevision(previous.days[1]!));
    expect(event!.current.revision).toBe(dayRevision(next.days[1]!));
  });

  test('a changed confirmed value is CORRECTED', () => {
    const events = diffCalendarStates(
      snapshot({ '2026-12-01': 'WHITE' }),
      snapshot({ '2026-12-01': 'RED' }),
    );
    expect(events).toMatchObject([
      {
        change: 'CORRECTED',
        previous: { value: 'WHITE' },
        current: { value: 'RED' },
      },
    ]);
  });

  test('a confirmed value taken over by another source is CORRECTED', () => {
    const events = diffCalendarStates(
      snapshot({ '2026-12-01': 'RED' }),
      snapshot({ '2026-12-01': { value: 'RED', source: authority } }),
    );
    expect(events).toMatchObject([
      {
        change: 'CORRECTED',
        previous: { sourceId: 'mirror-test', authority: 'MIRROR' },
        current: { sourceId: 'authority-test', authority: 'AUTHORITATIVE' },
        source: authority,
      },
    ]);
  });

  test('PROVISIONAL to CONFIRMED is STATUS_CHANGED', () => {
    const events = diffCalendarStates(
      snapshot({ '2026-12-01': { value: 'WHITE', status: 'PROVISIONAL' } }),
      snapshot({ '2026-12-01': 'WHITE' }),
    );
    expect(events).toMatchObject([
      {
        change: 'STATUS_CHANGED',
        previous: { status: 'PROVISIONAL' },
        current: { status: 'CONFIRMED' },
      },
    ]);
  });

  test('UNKNOWN to PROVISIONAL is STATUS_CHANGED, never PUBLISHED', () => {
    const events = diffCalendarStates(
      snapshot({ '2026-12-01': undefined }),
      snapshot({ '2026-12-01': { value: 'WHITE', status: 'PROVISIONAL' } }),
    );
    expect(events.map((e) => e.change)).toEqual(['STATUS_CHANGED']);
  });

  test('CONFIRMED to UNKNOWN is WITHDRAWN, with occurredAt from retrievedAt', () => {
    const events = diffCalendarStates(
      snapshot({ '2026-12-01': 'RED' }),
      snapshot({ '2026-12-01': undefined }, '2026-12-01T09:00:00+01:00'),
    );
    expect(events).toMatchObject([
      {
        change: 'WITHDRAWN',
        previous: { status: 'CONFIRMED', value: 'RED' },
        current: { status: 'UNKNOWN' },
        occurredAt: '2026-12-01T09:00:00+01:00',
      },
    ]);
    expect(events[0]!.current).not.toHaveProperty('conflict');
  });

  test('a confirmed day whose sources now disagree is WITHDRAWN with the conflict', () => {
    const events = diffCalendarStates(
      snapshot({ '2026-12-01': 'RED' }),
      snapshot({ '2026-12-01': ['RED', { value: 'WHITE', source: authority }] }),
    );
    expect(events).toMatchObject([
      {
        change: 'WITHDRAWN',
        current: { status: 'UNKNOWN', conflict: 'SOURCE_CONFLICT' },
      },
    ]);
  });

  test('a conflict that resolves is PUBLISHED, its previous revision marked in conflict', () => {
    const events = diffCalendarStates(
      snapshot({ '2026-12-01': ['RED', { value: 'WHITE', source: authority }] }),
      snapshot({ '2026-12-01': { value: 'WHITE', source: authority } }),
    );
    expect(events).toMatchObject([
      {
        change: 'PUBLISHED',
        previous: { status: 'UNKNOWN', conflict: 'SOURCE_CONFLICT' },
        current: { status: 'CONFIRMED', value: 'WHITE' },
      },
    ]);
  });

  test('emits nothing between two UNKNOWN revisions of different sources', () => {
    expect(
      diffCalendarStates(
        snapshot({ '2026-12-01': undefined }),
        snapshot({ '2026-12-01': { source: authority } }),
      ),
    ).toEqual([]);
  });

  test('ignores days the next state does not cover', () => {
    expect(
      diffCalendarStates(
        snapshot({ '2026-11-29': 'RED', '2026-11-30': 'BLUE' }),
        snapshot({ '2026-11-30': 'BLUE' }),
      ),
    ).toEqual([]);
  });

  test('DST days are single tariff days, each with one event', () => {
    const events = diffCalendarStates(
      snapshot({ '2026-03-29': undefined, '2026-10-25': undefined }),
      snapshot({ '2026-03-29': 'BLUE', '2026-10-25': 'WHITE' }),
    );
    expect(events.map((e) => [e.subject, e.change])).toEqual([
      ['FR_TEMPO/2026-03-29', 'PUBLISHED'],
      ['FR_TEMPO/2026-10-25', 'PUBLISHED'],
    ]);
  });

  test('event ids are stable across runs and independent of collection times', () => {
    const run = (stamp: string) =>
      diffCalendarStates(
        snapshot({ '2026-12-01': undefined, '2026-12-02': 'WHITE' }, stamp),
        snapshot({ '2026-12-01': 'RED', '2026-12-02': 'BLUE' }, stamp),
      ).map((e) => e.id);
    const first = run('2026-11-30T11:00:00+01:00');
    expect(first).toHaveLength(2);
    expect(new Set(first).size).toBe(2);
    expect(run('2026-12-03T08:00:00+01:00')).toEqual(first);
  });

  test('a repeat transition gets a new id, chained to the previous event of the day', () => {
    const confirmed = snapshot({ '2026-12-01': 'RED' });
    const unknown = snapshot({ '2026-12-01': undefined });
    const subject = 'FR_TEMPO/2026-12-01';
    const [first] = diffCalendarStates(confirmed, unknown);
    expect(first).not.toHaveProperty('previousEventId');
    const [back] = diffCalendarStates(unknown, confirmed, { [subject]: first!.id });
    const [again] = diffCalendarStates(confirmed, unknown, { [subject]: back!.id });
    expect(back).toMatchObject({ change: 'PUBLISHED', previousEventId: first!.id });
    expect(again).toMatchObject({ change: 'WITHDRAWN', previousEventId: back!.id });
    expect(new Set([first!.id, back!.id, again!.id]).size).toBe(3);
  });

  test('sorts events by tariff day', () => {
    const events = diffCalendarStates(
      undefined,
      snapshot({ '2026-12-02': 'RED', '2026-11-30': 'BLUE', '2026-12-01': 'WHITE' }),
    );
    expect(events.map((e) => e.tariffDay)).toEqual(['2026-11-30', '2026-12-01', '2026-12-02']);
  });

  test('rejects states of different calendars', () => {
    const other = { ...snapshot({}), calendar: 'OTHER' };
    expect(() => diffCalendarStates(other, snapshot({}))).toThrow(RangeError);
  });
});
