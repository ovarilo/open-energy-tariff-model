// A resolved schedule covers its period (ETP-SEM-025): the resolver builds
// intervals and gaps that meet end to start, from period.start to period.end,
// on DST days, with a non-midnight dayStartsAt, and when the boundary itself
// is a nonexistent or repeated local time. Each expectation is written by
// hand; `uncoveredSpans` and the semantic rules are an extra oracle only.
import { describe, expect, test } from 'vite-plus/test';
import { resolvePlan, SPEC_VERSION } from '../../src/index.ts';
import type { ResolvedScheduleDocument, TariffPlan, TariffPlanVersion } from '../../src/index.ts';
import { uncoveredSpans } from '../../src/domain/schedule-coverage.ts';
import { validatePivotSemantics } from '../../src/validation/pivot/semantic.ts';

const version = (id: string, from: string, price: string, to?: string): TariffPlanVersion => ({
  id,
  effective: to === undefined ? { from } : { from, to },
  componentGroups: [
    {
      id: 'energy-group',
      composition: 'EXCLUSIVE',
      elements: [{ id: 'energy', priceComponents: [{ dimension: 'ENERGY', price }] }],
    },
  ],
});

/** A plan whose tariff days start at `dayStartsAt` (no calendar reference for `undefined`). */
function plan(dayStartsAt: string | undefined, ...versions: TariffPlanVersion[]): TariffPlan {
  return {
    specVersion: SPEC_VERSION,
    id: 'synthetic-plan',
    name: 'synthetic',
    currency: 'EUR',
    timeZone: 'Europe/Paris',
    priceBasis: 'TAX_INCLUDED',
    calendarReferences:
      dayStartsAt === undefined
        ? []
        : [{ calendarId: 'FR_TEMPO', dayStartsAt, values: ['BLUE', 'RED'] }],
    versions: versions.length === 0 ? [version('v1', '2026-01-01', '0.2000')] : versions,
    provenance: { format: 'synthetic', sourceId: 'synthetic-plan', licence: 'CC0-1.0' },
  };
}

function resolve(p: TariffPlan, fromTariffDay: string, toTariffDay: string) {
  const result = resolvePlan({ plan: p, observations: [], period: { fromTariffDay, toTariffDay } });
  if (result.data === undefined) throw new Error(`no schedule: ${result.warnings.join('; ')}`);
  return result.data;
}

/** Every entry as `start → end what`, in document order: intervals, then gaps. */
const entries = (s: ResolvedScheduleDocument) => [
  ...s.intervals.map((i) => `${i.start} → ${i.end} ${i.versionId} ${i.pricePerKwh}`),
  ...s.gaps.map((g) => `${g.start} → ${g.end} ${g.reason}`),
];

const hours = (s: ResolvedScheduleDocument) =>
  Temporal.Instant.from(s.period.start).until(Temporal.Instant.from(s.period.end)).total('hours');

/** The oracle: no hole (025) and no overlap or disorder (024). */
function expectCovered(s: ResolvedScheduleDocument) {
  expect(uncoveredSpans(s.period, [...s.intervals, ...s.gaps])).toEqual([]);
  expect(
    validatePivotSemantics(
      { schedule: s },
      { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] },
    ).map((f) => f.code),
  ).toEqual([]);
}

const P = '[Europe/Paris]';

describe('a dayStartsAt that is not a single instant (§8.7)', () => {
  // 2026-03-29: Europe/Paris skips 02:00-03:00, so 02:30 does not exist.
  test('nonexistent on the from date: the period and its gap start at the same instant', () => {
    const s = resolve(plan('02:30'), '2026-03-29', '2026-03-30');
    expect(s.period).toEqual({
      start: `2026-03-29T03:30:00+02:00${P}`,
      end: `2026-03-30T02:30:00+02:00${P}`,
    });
    expect(entries(s)).toEqual([
      `2026-03-30T00:00:00+02:00${P} → 2026-03-30T02:30:00+02:00${P} v1 0.2000`,
      `2026-03-29T03:30:00+02:00${P} → 2026-03-30T00:00:00+02:00${P} AMBIGUOUS_LOCAL_TIME`,
    ]);
    expectCovered(s);
  });

  test('nonexistent on the to date: the gap ends where the period ends', () => {
    const s = resolve(plan('02:30'), '2026-03-28', '2026-03-29');
    expect(s.period).toEqual({
      start: `2026-03-28T02:30:00+01:00${P}`,
      end: `2026-03-29T03:30:00+02:00${P}`,
    });
    expect(entries(s)).toEqual([
      `2026-03-28T02:30:00+01:00${P} → 2026-03-29T00:00:00+01:00${P} v1 0.2000`,
      `2026-03-29T00:00:00+01:00${P} → 2026-03-29T03:30:00+02:00${P} AMBIGUOUS_LOCAL_TIME`,
    ]);
    expectCovered(s);
  });

  // 2026-10-25: Europe/Paris repeats 02:00-03:00, so 02:30 occurs twice.
  test('repeated on the from date: the earlier instant bounds both the period and its gap', () => {
    const s = resolve(plan('02:30'), '2026-10-25', '2026-10-26');
    expect(s.period).toEqual({
      start: `2026-10-25T02:30:00+02:00${P}`,
      end: `2026-10-26T02:30:00+01:00${P}`,
    });
    expect(entries(s)).toEqual([
      `2026-10-26T00:00:00+01:00${P} → 2026-10-26T02:30:00+01:00${P} v1 0.2000`,
      `2026-10-25T02:30:00+02:00${P} → 2026-10-26T00:00:00+01:00${P} AMBIGUOUS_LOCAL_TIME`,
    ]);
    expectCovered(s);
  });

  test('repeated on the to date: the gap ends where the period ends', () => {
    const s = resolve(plan('02:30'), '2026-10-24', '2026-10-25');
    expect(s.period).toEqual({
      start: `2026-10-24T02:30:00+02:00${P}`,
      end: `2026-10-25T02:30:00+02:00${P}`,
    });
    expect(entries(s)).toEqual([
      `2026-10-24T02:30:00+02:00${P} → 2026-10-25T00:00:00+02:00${P} v1 0.2000`,
      `2026-10-25T00:00:00+02:00${P} → 2026-10-25T02:30:00+02:00${P} AMBIGUOUS_LOCAL_TIME`,
    ]);
    expectCovered(s);
  });
});

describe('DST days', () => {
  test('a 23-hour local date is one 23-hour interval', () => {
    const s = resolve(plan(undefined), '2026-03-29', '2026-03-30');
    expect(hours(s)).toBe(23);
    expect(entries(s)).toEqual([
      `2026-03-29T00:00:00+01:00${P} → 2026-03-30T00:00:00+02:00${P} v1 0.2000`,
    ]);
    expectCovered(s);
  });

  test('a 25-hour local date is one 25-hour interval', () => {
    const s = resolve(plan(undefined), '2026-10-25', '2026-10-26');
    expect(hours(s)).toBe(25);
    expect(entries(s)).toEqual([
      `2026-10-25T00:00:00+02:00${P} → 2026-10-26T00:00:00+01:00${P} v1 0.2000`,
    ]);
    expectCovered(s);
  });

  test('tariff days starting at 06:00 across a 23-hour date', () => {
    const s = resolve(plan('06:00'), '2026-03-28', '2026-03-30');
    expect(hours(s)).toBe(47);
    expect(s.period).toEqual({
      start: `2026-03-28T06:00:00+01:00${P}`,
      end: `2026-03-30T06:00:00+02:00${P}`,
    });
    expect(entries(s)).toEqual([
      `2026-03-28T06:00:00+01:00${P} → 2026-03-29T00:00:00+01:00${P} v1 0.2000`,
      `2026-03-29T00:00:00+01:00${P} → 2026-03-30T00:00:00+02:00${P} v1 0.2000`,
      `2026-03-30T00:00:00+02:00${P} → 2026-03-30T06:00:00+02:00${P} v1 0.2000`,
    ]);
    expectCovered(s);
  });

  test('tariff days starting at 06:00 across a 25-hour date', () => {
    const s = resolve(plan('06:00'), '2026-10-24', '2026-10-26');
    expect(hours(s)).toBe(49);
    expect(s.period).toEqual({
      start: `2026-10-24T06:00:00+02:00${P}`,
      end: `2026-10-26T06:00:00+01:00${P}`,
    });
    expect(entries(s)).toEqual([
      `2026-10-24T06:00:00+02:00${P} → 2026-10-25T00:00:00+02:00${P} v1 0.2000`,
      `2026-10-25T00:00:00+02:00${P} → 2026-10-26T00:00:00+01:00${P} v1 0.2000`,
      `2026-10-26T00:00:00+01:00${P} → 2026-10-26T06:00:00+01:00${P} v1 0.2000`,
    ]);
    expectCovered(s);
  });
});

describe('a version transition with tariff days starting at 06:00', () => {
  test('the new version takes over at local midnight, with no hole and no overlap (§8.1)', () => {
    // Versions follow local dates: 00:00-06:00 of 2026-08-02 belongs to tariff
    // day 2026-08-01 but is priced by v2, effective from that local date.
    const p = plan(
      '06:00',
      version('v1', '2026-01-01', '0.2000', '2026-08-02'),
      version('v2', '2026-08-02', '0.3000'),
    );
    const s = resolve(p, '2026-08-01', '2026-08-03');
    expect(s.period).toEqual({
      start: `2026-08-01T06:00:00+02:00${P}`,
      end: `2026-08-03T06:00:00+02:00${P}`,
    });
    expect(entries(s)).toEqual([
      `2026-08-01T06:00:00+02:00${P} → 2026-08-02T00:00:00+02:00${P} v1 0.2000`,
      `2026-08-02T00:00:00+02:00${P} → 2026-08-03T00:00:00+02:00${P} v2 0.3000`,
      `2026-08-03T00:00:00+02:00${P} → 2026-08-03T06:00:00+02:00${P} v2 0.3000`,
    ]);
    expect(s.versionIds).toEqual(['v1', 'v2']);
    expectCovered(s);
  });
});
