import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  assessFreshness,
  confirmedCalendarObservations,
  mergeObservationSnapshots,
  resolvePlan,
  validatePivotDocument,
} from '../../src/index.ts';
import type {
  CalendarDayObservation,
  CalendarObservationSnapshot,
  ObservationSource,
  ObservationStatus,
  TariffPlan,
} from '../../src/index.ts';
import { exampleDir, readJson } from '../support/fixtures.ts';
import { valuesOf } from '../support/snapshot-values.ts';

const tempo = readJson(
  join(exampleDir, 'tariff-plan.gladys-synthetic-tempo-6kva.json'),
) as TariffPlan;

const rte: ObservationSource = {
  id: 'rte-tempo-like-day-pricing/v1',
  authority: 'AUTHORITATIVE',
  uri: 'https://example.test/rte',
  licence: 'CC0-1.0',
  attribution: 'Synthetic authoritative source',
};
const mirror: ObservationSource = {
  id: 'jour-tempo/v1',
  authority: 'MIRROR',
  licence: 'CC0-1.0',
  attribution: 'Synthetic mirror source',
};

const RETRIEVED_AT = '2026-03-25T12:00:00+01:00';

const REPLAY = { freshness: { mode: 'historical-replay' } } as const;
const REPLAY_ACCEPTING_MIRROR = { ...REPLAY, acceptMirror: true } as const;

function day(
  tariffDay: string,
  status: ObservationStatus,
  value?: string,
  source: ObservationSource = rte,
): CalendarDayObservation {
  return {
    calendar: 'FR_TEMPO',
    tariffDay,
    status,
    ...(value === undefined ? {} : { value }),
    source,
    retrievedAt: RETRIEVED_AT,
  };
}

function snapshot(
  days: readonly CalendarDayObservation[],
  extra: Partial<CalendarObservationSnapshot> = {},
): CalendarObservationSnapshot {
  return {
    calendar: 'FR_TEMPO',
    timeZone: 'Europe/Paris',
    source: days[0]?.source ?? rte,
    retrievedAt: RETRIEVED_AT,
    days,
    findings: [],
    ...extra,
  };
}

function resolveWith(
  projection: ReturnType<typeof confirmedCalendarObservations>,
  from: string,
  to: string,
) {
  const result = resolvePlan({
    plan: tempo,
    observations: [projection.snapshot],
    period: { fromTariffDay: from, toTariffDay: to },
  });
  return { ...result, gaps: result.data?.gaps ?? [] };
}

const validateSnapshot = (s: CalendarObservationSnapshot) =>
  validatePivotDocument('calendar-observation-snapshot', { specVersion: '0.1', ...s });

describe('confirmedCalendarObservations', () => {
  test('keeps CONFIRMED days only, in a snapshot of the same source', () => {
    const days = [day('2026-03-23', 'CONFIRMED', 'RED'), day('2026-03-24', 'CONFIRMED', 'WHITE')];
    const result = confirmedCalendarObservations(snapshot(days), REPLAY);
    expect(result.excluded).toEqual([]);
    expect(result.snapshot).toEqual({
      calendar: 'FR_TEMPO',
      timeZone: 'Europe/Paris',
      source: {
        id: 'rte-tempo-like-day-pricing/v1',
        authority: 'AUTHORITATIVE',
        uri: 'https://example.test/rte',
        licence: 'CC0-1.0',
        attribution: 'Synthetic authoritative source',
      },
      retrievedAt: RETRIEVED_AT,
      days,
      findings: [],
    });
    expect(validateSnapshot(result.snapshot)).toEqual(expect.objectContaining({ ok: true }));
  });

  test('omits uri from the source when it has none', () => {
    const result = confirmedCalendarObservations(
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED', mirror)]),
      REPLAY_ACCEPTING_MIRROR,
    );
    expect(result.snapshot.source).not.toHaveProperty('uri');
    expect(validateSnapshot(result.snapshot)).toEqual(expect.objectContaining({ ok: true }));
  });

  test('keeps each kept day as observed and leaves every excluded day out', () => {
    const kept = {
      ...day('2026-03-23', 'CONFIRMED', 'RED'),
      publishedAt: '2026-03-22T10:40:00+01:00',
      expiresAt: '2026-03-26T00:00:00+01:00',
      sourceRevision: 'r1',
    };
    const result = confirmedCalendarObservations(
      snapshot([
        kept,
        day('2026-03-24', 'PROVISIONAL', 'BLUE'),
        day('2026-03-25', 'UNKNOWN'),
        day('2026-03-26', 'CONFIRMED', 'WHITE', mirror),
      ]),
      REPLAY,
    );
    expect(result.snapshot.days).toEqual([kept]);
    expect(result.excluded.map((e) => e.tariffDay)).toEqual([
      '2026-03-24',
      '2026-03-25',
      '2026-03-26',
    ]);
  });

  test('PROVISIONAL and UNKNOWN days are excluded and resolve to MISSING_CALENDAR_VALUE, never BLUE', () => {
    const result = confirmedCalendarObservations(
      snapshot([
        day('2026-03-23', 'CONFIRMED', 'RED'),
        day('2026-03-24', 'PROVISIONAL', 'BLUE'),
        day('2026-03-25', 'UNKNOWN'),
      ]),
      REPLAY,
    );
    expect(valuesOf(result.snapshot)).toEqual({ '2026-03-23': 'RED' });
    expect(result.excluded).toEqual([
      { tariffDay: '2026-03-24', reason: 'PROVISIONAL' },
      { tariffDay: '2026-03-25', reason: 'UNKNOWN' },
    ]);
    for (const [from, to, missing] of [
      ['2026-03-24', '2026-03-25', '2026-03-24'],
      ['2026-03-25', '2026-03-26', '2026-03-25'],
    ] as const) {
      const resolution = resolveWith(result, from, to);
      expect(resolution.status).toBe('UNSUPPORTED');
      expect(resolution.data?.intervals).toEqual([]);
      expect(resolution.gaps.length).toBeGreaterThan(0);
      expect(resolution.gaps.every((g) => g.reason === 'MISSING_CALENDAR_VALUE')).toBe(true);
      expect(resolution.gaps.every((g) => g.detail.includes(missing))).toBe(true);
      expect(JSON.stringify(resolution)).not.toMatch(/BLUE/);
    }
  });

  test('a CONFIRMED day without a value is excluded as UNKNOWN', () => {
    const result = confirmedCalendarObservations(
      snapshot([day('2026-03-23', 'CONFIRMED')]),
      REPLAY,
    );
    expect(valuesOf(result.snapshot)).toEqual({});
    expect(result.excluded).toEqual([{ tariffDay: '2026-03-23', reason: 'UNKNOWN' }]);
  });

  test('MIRROR days are excluded unless acceptMirror is true', () => {
    const mirrored = snapshot([day('2026-03-23', 'CONFIRMED', 'RED', mirror)]);
    const refused = confirmedCalendarObservations(mirrored, REPLAY);
    expect(valuesOf(refused.snapshot)).toEqual({});
    expect(refused.excluded).toEqual([{ tariffDay: '2026-03-23', reason: 'MIRROR_NOT_ACCEPTED' }]);
    expect(resolveWith(refused, '2026-03-23', '2026-03-24').gaps[0]?.reason).toBe(
      'MISSING_CALENDAR_VALUE',
    );
    expect(
      valuesOf(
        confirmedCalendarObservations(mirrored, { ...REPLAY, acceptMirror: false }).snapshot,
      ),
    ).toEqual({});

    const accepted = confirmedCalendarObservations(mirrored, REPLAY_ACCEPTING_MIRROR);
    expect(valuesOf(accepted.snapshot)).toEqual({ '2026-03-23': 'RED' });
    expect(accepted.excluded).toEqual([]);
  });

  test('accepted mirror days from another source keep their own source', () => {
    const merged = mergeObservationSnapshots([
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED')]),
      snapshot([day('2026-03-24', 'CONFIRMED', 'WHITE', mirror)]),
    ]);
    const result = confirmedCalendarObservations(merged, REPLAY_ACCEPTING_MIRROR);
    expect(valuesOf(result.snapshot)).toEqual({ '2026-03-23': 'RED', '2026-03-24': 'WHITE' });
    expect(result.snapshot.source.id).toBe(rte.id);
    expect(result.snapshot.days.map((d) => [d.tariffDay, d.source])).toEqual([
      ['2026-03-23', rte],
      ['2026-03-24', mirror],
    ]);
    expect(
      confirmedCalendarObservations(merged, REPLAY).snapshot.days.map((d) => d.source.id),
    ).toEqual([rte.id]);
  });

  test('a day carrying a conflict finding is excluded as SOURCE_CONFLICT', () => {
    const merged = mergeObservationSnapshots([
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED')]),
      snapshot([day('2026-03-23', 'CONFIRMED', 'WHITE', mirror)]),
    ]);
    const result = confirmedCalendarObservations(merged, REPLAY_ACCEPTING_MIRROR);
    expect(valuesOf(result.snapshot)).toEqual({});
    expect(result.excluded).toEqual([{ tariffDay: '2026-03-23', reason: 'SOURCE_CONFLICT' }]);
    expect(resolveWith(result, '2026-03-23', '2026-03-24').gaps[0]?.reason).toBe(
      'MISSING_CALENDAR_VALUE',
    );
  });

  test('contradictory duplicates inside one snapshot are never picked silently', () => {
    const result = confirmedCalendarObservations(
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED'), day('2026-03-23', 'CONFIRMED', 'BLUE')]),
      REPLAY,
    );
    expect(valuesOf(result.snapshot)).toEqual({});
    expect(result.excluded).toEqual([{ tariffDay: '2026-03-23', reason: 'SOURCE_CONFLICT' }]);
  });

  test('DST tariff days are keyed by their local date and resolve to their own colour', () => {
    const result = confirmedCalendarObservations(
      snapshot([
        day('2026-03-28', 'CONFIRMED', 'WHITE'),
        day('2026-03-29', 'CONFIRMED', 'RED'),
        day('2026-03-30', 'CONFIRMED', 'BLUE'),
        day('2026-10-24', 'CONFIRMED', 'WHITE'),
        day('2026-10-25', 'CONFIRMED', 'BLUE'),
        day('2026-10-26', 'CONFIRMED', 'WHITE'),
      ]),
      REPLAY,
    );
    expect(Object.keys(valuesOf(result.snapshot))).toEqual([
      '2026-03-28',
      '2026-03-29',
      '2026-03-30',
      '2026-10-24',
      '2026-10-25',
      '2026-10-26',
    ]);
    const spring = resolveWith(result, '2026-03-29', '2026-03-30');
    expect(spring.gaps).toEqual([]);
    const springValues = new Set(spring.data?.intervals.map((i) => i.calendarValue?.value));
    expect([...springValues]).toEqual(['RED']);
    const autumn = resolveWith(result, '2026-10-25', '2026-10-26');
    expect(autumn.gaps).toEqual([]);
    expect([...new Set(autumn.data?.intervals.map((i) => i.calendarValue?.value))]).toEqual([
      'BLUE',
    ]);
  });
});

describe('mergeObservationSnapshots', () => {
  test('AUTHORITATIVE wins when the mirror agrees', () => {
    const merged = mergeObservationSnapshots([
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED', mirror)]),
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED')]),
    ]);
    expect(merged.days).toEqual([day('2026-03-23', 'CONFIRMED', 'RED')]);
    expect(merged.findings).toEqual([]);
    expect(merged.source).toEqual(rte);
  });

  test('AUTHORITATIVE wins when the mirror is absent or UNKNOWN', () => {
    const merged = mergeObservationSnapshots([
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED'), day('2026-03-24', 'CONFIRMED', 'WHITE')]),
      snapshot([day('2026-03-24', 'UNKNOWN', undefined, mirror)]),
    ]);
    expect(merged.days).toEqual([
      day('2026-03-23', 'CONFIRMED', 'RED'),
      day('2026-03-24', 'CONFIRMED', 'WHITE'),
    ]);
  });

  test('the mirror fills a day the authoritative source does not know, as a MIRROR day', () => {
    const merged = mergeObservationSnapshots([
      snapshot([day('2026-03-23', 'UNKNOWN')]),
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED', mirror)]),
    ]);
    expect(merged.days).toEqual([day('2026-03-23', 'CONFIRMED', 'RED', mirror)]);
    expect(confirmedCalendarObservations(merged, REPLAY).excluded).toEqual([
      { tariffDay: '2026-03-23', reason: 'MIRROR_NOT_ACCEPTED' },
    ]);
  });

  test('disagreeing CONFIRMED values between sources make the day UNKNOWN with SOURCE_CONFLICT', () => {
    const merged = mergeObservationSnapshots([
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED')]),
      snapshot([day('2026-03-23', 'CONFIRMED', 'WHITE', mirror)]),
    ]);
    expect(merged.days).toHaveLength(1);
    expect(merged.days[0]?.status).toBe('UNKNOWN');
    expect(merged.days[0]).not.toHaveProperty('value');
    expect(merged.findings).toHaveLength(1);
    expect(merged.findings[0]?.code).toBe('SOURCE_CONFLICT');
    expect(merged.findings[0]?.tariffDay).toBe('2026-03-23');
    expect(merged.findings[0]?.detail).toMatch(/RED/);
    expect(merged.findings[0]?.detail).toMatch(/WHITE/);
  });

  test('an authoritative PROVISIONAL value disagreeing with a confirmed mirror is a conflict too', () => {
    const merged = mergeObservationSnapshots([
      snapshot([day('2026-03-23', 'PROVISIONAL', 'BLUE')]),
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED', mirror)]),
    ]);
    expect(merged.days[0]?.status).toBe('UNKNOWN');
    expect(merged.findings.map((f) => f.code)).toEqual(['SOURCE_CONFLICT']);
  });

  test('identical duplicates inside one source collapse without a finding', () => {
    const merged = mergeObservationSnapshots([
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED'), day('2026-03-23', 'CONFIRMED', 'RED')]),
    ]);
    expect(merged.days).toEqual([day('2026-03-23', 'CONFIRMED', 'RED')]);
    expect(merged.findings).toEqual([]);
  });

  test('differing duplicates inside one source are rejected with DUPLICATE_OBSERVATION', () => {
    const merged = mergeObservationSnapshots([
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED'), day('2026-03-23', 'CONFIRMED', 'BLUE')]),
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED', mirror)]),
    ]);
    expect(merged.days.map((d) => [d.tariffDay, d.status])).toEqual([['2026-03-23', 'UNKNOWN']]);
    expect(merged.findings.map((f) => [f.code, f.tariffDay])).toEqual([
      ['DUPLICATE_OBSERVATION', '2026-03-23'],
    ]);
    expect(confirmedCalendarObservations(merged, REPLAY_ACCEPTING_MIRROR).excluded).toEqual([
      { tariffDay: '2026-03-23', reason: 'SOURCE_CONFLICT' },
    ]);
  });

  test('days are sorted, input findings kept, and freshness bounds are the most conservative', () => {
    const stale = { code: 'STALE' as const, detail: 'mirror past perime_apres' };
    const merged = mergeObservationSnapshots([
      snapshot([day('2026-03-24', 'CONFIRMED', 'WHITE')], {
        retrievedAt: '2026-03-25T12:00:00+01:00',
        expiresAt: '2026-03-26T00:00:00+01:00',
      }),
      snapshot([day('2026-03-23', 'CONFIRMED', 'RED', mirror)], {
        retrievedAt: '2026-03-25T10:00:00+01:00',
        expiresAt: '2026-03-25T18:00:00+01:00',
        findings: [stale],
      }),
    ]);
    expect(merged.days.map((d) => d.tariffDay)).toEqual(['2026-03-23', '2026-03-24']);
    expect(merged.findings).toEqual([stale]);
    expect(merged.retrievedAt).toBe('2026-03-25T10:00:00+01:00');
    expect(merged.expiresAt).toBe('2026-03-25T18:00:00+01:00');
  });

  test('refuses snapshots of different calendars or time zones, and an empty list', () => {
    expect(() => mergeObservationSnapshots([])).toThrow(RangeError);
    expect(() =>
      mergeObservationSnapshots([snapshot([]), snapshot([], { calendar: 'FR_EJP' })]),
    ).toThrow(/FR_EJP/);
    expect(() =>
      mergeObservationSnapshots([snapshot([]), snapshot([], { timeZone: 'UTC' })]),
    ).toThrow(/UTC/);
    expect(() =>
      mergeObservationSnapshots([
        snapshot([{ ...day('2026-03-23', 'UNKNOWN'), calendar: 'FR_EJP' }]),
      ]),
    ).toThrow(/FR_EJP/);
  });
});

describe('assessFreshness', () => {
  const policy = { maxAgeSeconds: 3600 };
  const base = snapshot([day('2026-03-23', 'CONFIRMED', 'RED')], {
    retrievedAt: '2026-03-25T12:00:00+01:00',
  });

  test('FRESH up to and including maxAge, STALE one second after', () => {
    expect(assessFreshness(base, '2026-03-25T12:00:00+01:00', policy)).toBe('FRESH');
    expect(assessFreshness(base, '2026-03-25T13:00:00+01:00', policy)).toBe('FRESH');
    expect(assessFreshness(base, '2026-03-25T12:00:00Z', policy)).toBe('FRESH');
    expect(assessFreshness(base, '2026-03-25T13:00:01+01:00', policy)).toBe('STALE');
  });

  test('STALE strictly after expiresAt, even within maxAge', () => {
    const expiring = { ...base, expiresAt: '2026-03-25T12:30:00+01:00' };
    expect(assessFreshness(expiring, '2026-03-25T12:30:00+01:00', policy)).toBe('FRESH');
    expect(assessFreshness(expiring, '2026-03-25T12:30:01+01:00', policy)).toBe('STALE');
  });

  test('STALE never changes a CONFIRMED value nor fills a gap', () => {
    const s = snapshot([day('2026-03-23', 'CONFIRMED', 'RED'), day('2026-03-24', 'UNKNOWN')]);
    expect(assessFreshness(s, '2026-03-30T00:00:00+02:00', policy)).toBe('STALE');
    const result = confirmedCalendarObservations(s, REPLAY);
    expect(valuesOf(result.snapshot)).toEqual({ '2026-03-23': 'RED' });
    expect(result.excluded).toEqual([{ tariffDay: '2026-03-24', reason: 'UNKNOWN' }]);
  });
});

describe('confirmedCalendarObservations with a projection freshness', () => {
  // Snapshot retrieved 2026-03-25T12:00+01:00, stale one hour later.
  const policy = { maxAgeSeconds: 3600 };
  const s = snapshot([
    day('2026-03-24', 'CONFIRMED', 'RED'),
    day('2026-03-25', 'CONFIRMED', 'WHITE'),
    day('2026-03-26', 'CONFIRMED', 'BLUE'),
  ]);
  const project = (now: string) =>
    confirmedCalendarObservations(s, {
      freshness: { mode: 'projection', now, policy, dayStartsAt: '06:00' },
    });

  test('the freshness mode is required: no call compiles without choosing one', () => {
    const calls = [
      // @ts-expect-error -- options are required: replay or projection is never implied
      () => confirmedCalendarObservations(s),
      // @ts-expect-error -- options without freshness: the mode is never implied either
      () => confirmedCalendarObservations(s, { acceptMirror: true }),
    ];
    expect(calls).toHaveLength(2);
  });

  test('a historical replay keeps every day whatever the freshness', () => {
    expect(assessFreshness(s, '2026-03-30T12:00:00+02:00', policy)).toBe('STALE');
    const result = confirmedCalendarObservations(s, REPLAY);
    expect(Object.keys(valuesOf(result.snapshot))).toEqual([
      '2026-03-24',
      '2026-03-25',
      '2026-03-26',
    ]);
    expect(result.excluded).toEqual([]);
    expect(result).not.toHaveProperty('freshness');
  });

  test('a STALE snapshot keeps past tariff days and reports its freshness', () => {
    const result = project('2026-03-26T12:00:00+01:00');
    expect(result.freshness).toBe('STALE');
    expect(valuesOf(result.snapshot)).toEqual({ '2026-03-24': 'RED', '2026-03-25': 'WHITE' });
    expect(result.excluded).toEqual([{ tariffDay: '2026-03-26', reason: 'STALE' }]);
  });

  test('a STALE snapshot excludes operational days, which resolve to MISSING_CALENDAR_VALUE', () => {
    const result = project('2026-03-26T12:00:00+01:00');
    const resolution = resolveWith(result, '2026-03-26', '2026-03-27');
    expect(resolution.status).toBe('UNSUPPORTED');
    expect(resolution.gaps.every((g) => g.reason === 'MISSING_CALENDAR_VALUE')).toBe(true);
    // The snapshot itself is never changed.
    expect(s.days.map((d) => d.status)).toEqual(['CONFIRMED', 'CONFIRMED', 'CONFIRMED']);
  });

  test('a FRESH snapshot keeps operational days', () => {
    const result = project('2026-03-25T12:30:00+01:00');
    expect(result.freshness).toBe('FRESH');
    expect(result.excluded).toEqual([]);
    expect(Object.keys(valuesOf(result.snapshot))).toEqual([
      '2026-03-24',
      '2026-03-25',
      '2026-03-26',
    ]);
  });

  test('the current tariff day starts at 06:00 Europe/Paris', () => {
    // 05:59:59 on 03-26 still belongs to tariff day 03-25, which is operational.
    expect(project('2026-03-26T05:59:59+01:00').excluded).toEqual([
      { tariffDay: '2026-03-25', reason: 'STALE' },
      { tariffDay: '2026-03-26', reason: 'STALE' },
    ]);
    // From 06:00, 03-25 is past and kept; the instant's offset does not matter.
    expect(project('2026-03-26T05:00:00Z').excluded).toEqual([
      { tariffDay: '2026-03-26', reason: 'STALE' },
    ]);
  });

  test('a day already excluded for another reason keeps that reason', () => {
    const result = confirmedCalendarObservations(
      snapshot([day('2026-03-26', 'PROVISIONAL', 'RED')]),
      {
        freshness: {
          mode: 'projection',
          now: '2026-03-26T12:00:00+01:00',
          policy,
          dayStartsAt: '06:00',
        },
      },
    );
    expect(result.excluded).toEqual([{ tariffDay: '2026-03-26', reason: 'PROVISIONAL' }]);
  });
});

describe('confirmedCalendarObservations judges freshness per tariff day', () => {
  const policy = { maxAgeSeconds: 3600 };
  const now = '2026-03-25T12:30:00+01:00';
  const project = (s: CalendarObservationSnapshot) =>
    confirmedCalendarObservations(s, {
      freshness: { mode: 'projection', now, policy, dayStartsAt: '06:00' },
    });
  const retrieved = (d: CalendarDayObservation, retrievedAt: string, expiresAt?: string) => ({
    ...d,
    retrievedAt,
    ...(expiresAt === undefined ? {} : { expiresAt }),
  });

  test('a merged snapshot of mixed-age days excludes only its stale operational days', () => {
    // Merged across sources: its retrievedAt and expiresAt are the oldest ones,
    // which makes the snapshot STALE, but each day is judged on its own.
    const merged = mergeObservationSnapshots([
      snapshot(
        [
          retrieved(day('2026-03-25', 'CONFIRMED', 'WHITE'), '2026-03-25T12:00:00+01:00'),
          retrieved(day('2026-03-26', 'CONFIRMED', 'BLUE'), '2026-03-25T10:00:00+01:00'),
        ],
        { retrievedAt: '2026-03-25T10:00:00+01:00' },
      ),
      snapshot(
        [
          retrieved(
            day('2026-03-27', 'CONFIRMED', 'RED', mirror),
            '2026-03-25T12:00:00+01:00',
            '2026-03-25T12:10:00+01:00',
          ),
        ],
        { expiresAt: '2026-03-25T12:10:00+01:00' },
      ),
    ]);

    const result = confirmedCalendarObservations(merged, {
      acceptMirror: true,
      freshness: { mode: 'projection', now, policy, dayStartsAt: '06:00' },
    });

    // Report only: the gate is the per-day STALE exclusion.
    expect(result.freshness).toBe('STALE');
    expect(valuesOf(result.snapshot)).toEqual({ '2026-03-25': 'WHITE' });
    expect(result.excluded).toEqual([
      // retrieved 2 h 30 before now, over the 1 h maximum age
      { tariffDay: '2026-03-26', reason: 'STALE' },
      // within the maximum age, but after its own source's expiry
      { tariffDay: '2026-03-27', reason: 'STALE' },
    ]);
  });

  test("a fresh day is kept when the snapshot's expiresAt belongs to another source", () => {
    const s = snapshot([retrieved(day('2026-03-25', 'CONFIRMED', 'WHITE'), RETRIEVED_AT)], {
      expiresAt: '2026-03-25T12:10:00+01:00',
    });
    const result = project(s);
    expect(result.freshness).toBe('STALE');
    expect(result.excluded).toEqual([]);
    expect(valuesOf(result.snapshot)).toEqual({ '2026-03-25': 'WHITE' });
  });
});
