import { describe, expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import { calendarFixtureSnapshot, type CalendarFixture } from '../../scripts/calendar-fixture.ts';
import { resolvePlan } from '../../src/index.ts';
import type {
  ContractTerms,
  PlanResolutionRequest,
  PlanResolutionResult,
  ResolvedInterval,
  ResolvedScheduleDocument,
  ScheduleGap,
  TariffConditions,
  TariffElement,
  TariffPlan,
} from '../../src/index.ts';
import { exampleDir, readFixture, readJson } from '../support/fixtures.ts';

// The plans the Gladys importer emits for the synthetic offers (spec examples).
const example = (name: string) =>
  readJson(join(exampleDir, `tariff-plan.gladys-synthetic-${name}-6kva.json`)) as TariffPlan;
const base = example('base');
const hphc = example('peak-off-peak');
const tempo = example('tempo');

const calendar = (...segments: string[]) =>
  readFixture('calendars', ...segments) as CalendarFixture;
/** The fixture's days as CONFIRMED observations; synthetic fixtures carry no retrieval date. */
const observed = (fixture: CalendarFixture) =>
  calendarFixtureSnapshot(fixture, { retrievedAt: '2026-01-01T00:00:00+01:00' });
const realSample = calendar('fr-tempo-2026-03-22_2026-04-05.json');
const springDst = calendar('synthetic', 'fr-tempo-spring-dst-2026.json');
const autumnDst = calendar('synthetic', 'fr-tempo-autumn-dst-2026.json');
const missingDay = calendar('synthetic', 'fr-tempo-missing-day-2026-03-25.json');
const versionChange = calendar('synthetic', 'fr-tempo-version-change-2026-08.json');

/** Off-peak 22:00-06:00, written as 0.1 requires: split at midnight (ETP-SEM-012). */
const wrappingContract: ContractTerms = {
  subscribedPowerKva: '6',
  offPeakWindows: [
    { start: '22:00', end: '24:00' },
    { start: '00:00', end: '06:00' },
  ],
};
const twoWindowContract: ContractTerms = {
  offPeakWindows: [
    { start: '01:00', end: '07:00' },
    { start: '12:30', end: '14:00' },
  ],
};

function resolve(
  plan: TariffPlan,
  fromTariffDay: string,
  toTariffDay: string,
  extra: {
    readonly contract?: ContractTerms;
    readonly calendars?: readonly CalendarFixture[];
  } = {},
): PlanResolutionResult {
  const request: PlanResolutionRequest = {
    plan,
    ...(extra.contract === undefined
      ? {}
      : { contract: { specVersion: '0.1', tariffPlanId: plan.id, parameters: extra.contract } }),
    observations: (extra.calendars ?? []).map(observed),
    period: { fromTariffDay, toTariffDay },
  };
  return resolvePlan(request);
}

/** The gaps of a resolution; a refused request has none. */
const gaps = (result: PlanResolutionResult): readonly ScheduleGap[] => result.data?.gaps ?? [];

function schedule(result: PlanResolutionResult): ResolvedScheduleDocument {
  expect(gaps(result)).toEqual([]);
  if (result.data === undefined) throw new Error(`no data: ${result.warnings.join('; ')}`);
  return result.data;
}

/** Nothing is priced inside a gap: no interval overlaps one. */
function expectNothingPricedInGaps(result: PlanResolutionResult): void {
  const instant = (zoned: string) => Temporal.ZonedDateTime.from(zoned).toInstant();
  const before = (a: string, b: string) => Temporal.Instant.compare(instant(a), instant(b)) < 0;
  for (const gap of gaps(result)) {
    const overlapping = (result.data?.intervals ?? []).filter(
      (i) => before(i.start, gap.end) && before(gap.start, i.end),
    );
    expect(overlapping).toEqual([]);
  }
}

/** Compact view: `date startTime-endTime elementIds price [value@day]`. */
const row = (i: ResolvedInterval) =>
  `${i.date} ${i.startTime}-${i.endTime} ${i.contributions.map((c) => c.elementId).join('+')} ${i.pricePerKwh}` +
  (i.calendarValue ? ` ${i.calendarValue.value}@${i.calendarValue.calendarDay}` : '');

function at(s: ResolvedScheduleDocument, date: string, startTime: string): ResolvedInterval {
  const found = s.intervals.find((i) => i.date === date && i.startTime === startTime);
  if (found === undefined) throw new Error(`no interval at ${date} ${startTime}`);
  return found;
}

const hours = (i: { start: string; end: string }) =>
  Temporal.ZonedDateTime.from(i.start)
    .until(Temporal.ZonedDateTime.from(i.end), { largestUnit: 'hours' })
    .total('hours');
const utc = (zoned: string) => Temporal.ZonedDateTime.from(zoned).toInstant().toString();

describe('BASE', () => {
  test('one interval per local date, priced by the 2026-08-01 version', () => {
    const s = schedule(resolve(base, '2026-08-01', '2026-08-03'));
    expect(s.intervals.map(row)).toEqual([
      '2026-08-01 00:00-24:00 energy 0.2000',
      '2026-08-02 00:00-24:00 energy 0.2000',
    ]);
    expect(s.intervals[0]?.start).toBe('2026-08-01T00:00:00+02:00[Europe/Paris]');
    expect(s.intervals[0]?.end).toBe('2026-08-02T00:00:00+02:00[Europe/Paris]');
    expect(utc(s.intervals[0]!.start)).toBe('2026-07-31T22:00:00Z');
    expect(s.period).toEqual({
      start: '2026-08-01T00:00:00+02:00[Europe/Paris]',
      end: '2026-08-03T00:00:00+02:00[Europe/Paris]',
    });
    expect(s.versionIds).toEqual(['synthetic-base/6kVA@2026-08-01']);
    expect(s.tariffId).toBe('synthetic-base/6kVA');
    expect(s.currency).toBe('EUR');
    expect(s.priceBasis).toBe('TAX_INCLUDED');
  });

  test('the subscription is in the schedule with its version, power and dates', () => {
    const result = resolve(base, '2026-08-01', '2026-08-03');
    expect(result.status).toBe('LOSSLESS');
    expect(result.data!.subscriptions).toEqual([
      {
        versionId: 'synthetic-base/6kVA@2026-08-01',
        groupId: 'subscription-group',
        elementId: 'subscription',
        price: '15.5000',
        period: 'MONTH',
        subscribedPowerKva: '6',
        start: '2026-08-01T00:00:00+02:00[Europe/Paris]',
        end: '2026-08-03T00:00:00+02:00[Europe/Paris]',
      },
    ]);
  });
});

describe('HP/HC', () => {
  test('off-peak hours across midnight (22:00-24:00 and 00:00-06:00)', () => {
    const s = schedule(resolve(hphc, '2026-08-01', '2026-08-03', { contract: wrappingContract }));
    expect(s.intervals.map(row)).toEqual([
      '2026-08-01 00:00-06:00 energy-off-peak 0.1620',
      '2026-08-01 06:00-22:00 energy-peak 0.2600',
      '2026-08-01 22:00-24:00 energy-off-peak 0.1620',
      '2026-08-02 00:00-06:00 energy-off-peak 0.1620',
      '2026-08-02 06:00-22:00 energy-peak 0.2600',
      '2026-08-02 22:00-24:00 energy-off-peak 0.1620',
    ]);
    expect(utc(at(s, '2026-08-01', '22:00').start)).toBe('2026-08-01T20:00:00Z');
  });

  test('two contract off-peak windows', () => {
    const s = schedule(resolve(hphc, '2026-03-02', '2026-03-03', { contract: twoWindowContract }));
    expect(s.intervals.map(row)).toEqual([
      '2026-03-02 00:00-01:00 energy-peak 0.2400',
      '2026-03-02 01:00-07:00 energy-off-peak 0.1500',
      '2026-03-02 07:00-12:30 energy-peak 0.2400',
      '2026-03-02 12:30-14:00 energy-off-peak 0.1500',
      '2026-03-02 14:00-24:00 energy-peak 0.2400',
    ]);
    expect(utc(at(s, '2026-03-02', '12:30').start)).toBe('2026-03-02T11:30:00Z');
    expect(hours(at(s, '2026-03-02', '12:30'))).toBe(1.5);
  });

  test('missing contract is UNSUPPORTED with MISSING_CONTRACT_PARAMETER', () => {
    const result = resolve(hphc, '2026-08-01', '2026-08-02');
    expect(result.status).toBe('UNSUPPORTED');
    expectNothingPricedInGaps(result);
    expect(gaps(result)[0]?.reason).toBe('MISSING_CONTRACT_PARAMETER');
    expect(result.warnings[0]).toMatch(/2026-08-01.*MISSING_CONTRACT_PARAMETER/);
  });

  test('contract without off-peak windows is UNSUPPORTED with MISSING_CONTRACT_PARAMETER', () => {
    const result = resolve(hphc, '2026-08-01', '2026-08-02', { contract: {} });
    expect(result.status).toBe('UNSUPPORTED');
    expect(gaps(result).map((g) => g.reason)).toContain('MISSING_CONTRACT_PARAMETER');
  });

  test('contract subscribed power different from the version is UNSUPPORTED', () => {
    const result = resolve(hphc, '2026-08-01', '2026-08-02', {
      contract: { ...wrappingContract, subscribedPowerKva: '9' },
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings.join(' ')).toMatch(/9.*6|6.*9/);
  });
});

describe('DST boundaries (M0 refuses nonexistent or repeated local times)', () => {
  const contract = (start: string, end: string): ContractTerms => ({
    offPeakWindows: [{ start, end }],
  });

  test('spring: a boundary at 02:30 on 2026-03-29 does not exist and is refused', () => {
    const result = resolve(hphc, '2026-03-28', '2026-03-31', {
      contract: contract('02:30', '07:30'),
    });
    expect(result.status).toBe('UNSUPPORTED');
    expectNothingPricedInGaps(result);
    expect(gaps(result).map((g) => g.reason)).toEqual(['AMBIGUOUS_LOCAL_TIME']);
    expect(gaps(result)[0]?.detail).toMatch(/Tariff day 2026-03-29/);
    expect(gaps(result)[0]?.detail).toMatch(/2026-03-29 02:30.*nonexistent/);
    expect(result.warnings[0]).toMatch(/AMBIGUOUS_LOCAL_TIME.*DST transition/);
  });

  test('autumn: a boundary at 02:30 on 2026-10-25 is repeated and is refused', () => {
    const result = resolve(hphc, '2026-10-24', '2026-10-27', {
      contract: contract('01:30', '02:30'),
    });
    expect(result.status).toBe('UNSUPPORTED');
    expectNothingPricedInGaps(result);
    expect(gaps(result).map((g) => g.reason)).toEqual(['AMBIGUOUS_LOCAL_TIME']);
    expect(gaps(result)[0]?.detail).toMatch(/Tariff day 2026-10-25/);
    expect(gaps(result)[0]?.detail).toMatch(/2026-10-25 02:30.*repeated/);
  });

  test('the same windows resolve over a period without a DST change', () => {
    for (const [start, end] of [
      ['02:30', '07:30'],
      ['01:30', '02:30'],
    ] as const) {
      const result = resolve(hphc, '2026-08-01', '2026-08-03', { contract: contract(start, end) });
      expect(result.status).not.toBe('UNSUPPORTED');
      expect(gaps(result)).toEqual([]);
    }
  });

  test('a window ending on the DST date before the change is not refused', () => {
    // 2026-03-29 is outside [2026-03-27, 2026-03-29): its 02:30 boundary is not used.
    const result = resolve(hphc, '2026-03-27', '2026-03-29', {
      contract: contract('02:30', '07:30'),
    });
    expect(gaps(result)).toEqual([]);
  });

  test('22:00-06:00 still resolves across both DST nights (5 h and 7 h)', () => {
    const spring = schedule(
      resolve(hphc, '2026-03-28', '2026-03-30', { contract: wrappingContract }),
    );
    expect(hours(at(spring, '2026-03-29', '00:00'))).toBe(5);
    const autumn = schedule(
      resolve(hphc, '2026-10-24', '2026-10-26', { contract: wrappingContract }),
    );
    expect(hours(at(autumn, '2026-10-25', '00:00'))).toBe(7);
  });
});

describe('Tempo', () => {
  test('every colour x band is priced with its plan price', () => {
    const s = schedule(resolve(tempo, '2026-03-22', '2026-04-05', { calendars: [realSample] }));
    // Tariff day 2026-03-22 BLUE, 2026-03-23 RED, 2026-04-01 WHITE (2026-02-01 version).
    expect(row(at(s, '2026-03-22', '06:00'))).toBe(
      '2026-03-22 06:00-22:00 energy-blue-peak 0.1500 BLUE@2026-03-22',
    );
    expect(row(at(s, '2026-03-22', '22:00'))).toBe(
      '2026-03-22 22:00-24:00 energy-blue-off-peak 0.1200 BLUE@2026-03-22',
    );
    expect(row(at(s, '2026-04-01', '06:00'))).toBe(
      '2026-04-01 06:00-22:00 energy-white-peak 0.1850 WHITE@2026-04-01',
    );
    expect(row(at(s, '2026-04-02', '00:00'))).toBe(
      '2026-04-02 00:00-06:00 energy-white-off-peak 0.1440 WHITE@2026-04-01',
    );
    expect(row(at(s, '2026-03-23', '06:00'))).toBe(
      '2026-03-23 06:00-22:00 energy-red-peak 0.6000 RED@2026-03-23',
    );
    expect(row(at(s, '2026-03-23', '22:00'))).toBe(
      '2026-03-23 22:00-24:00 energy-red-off-peak 0.1560 RED@2026-03-23',
    );
    expect(new Set(s.intervals.map((i) => i.pricePerKwh))).toEqual(
      new Set(['0.1500', '0.1200', '0.1850', '0.1440', '0.6000', '0.1560']),
    );
  });

  test('every colour x band of the 2026-08-01 version', () => {
    const calendars: CalendarFixture[] = [
      {
        ...versionChange,
        days: { '2026-08-03': 'BLUE', '2026-08-04': 'WHITE', '2026-08-05': 'RED' },
      },
    ];
    const s = schedule(resolve(tempo, '2026-08-03', '2026-08-06', { calendars }));
    expect(s.intervals.map(row)).toEqual([
      '2026-08-03 06:00-22:00 energy-blue-peak 0.1590 BLUE@2026-08-03',
      '2026-08-03 22:00-24:00 energy-blue-off-peak 0.1260 BLUE@2026-08-03',
      '2026-08-04 00:00-06:00 energy-blue-off-peak 0.1260 BLUE@2026-08-03',
      '2026-08-04 06:00-22:00 energy-white-peak 0.1900 WHITE@2026-08-04',
      '2026-08-04 22:00-24:00 energy-white-off-peak 0.1500 WHITE@2026-08-04',
      '2026-08-05 00:00-06:00 energy-white-off-peak 0.1500 WHITE@2026-08-04',
      '2026-08-05 06:00-22:00 energy-red-peak 0.6300 RED@2026-08-05',
      '2026-08-05 22:00-24:00 energy-red-off-peak 0.1650 RED@2026-08-05',
      '2026-08-06 00:00-06:00 energy-red-off-peak 0.1650 RED@2026-08-05',
    ]);
  });

  test('00:00-06:00 on D carries the colour of D-1', () => {
    const s = schedule(resolve(tempo, '2026-03-27', '2026-03-29', { calendars: [realSample] }));
    expect(row(at(s, '2026-03-28', '00:00'))).toBe(
      '2026-03-28 00:00-06:00 energy-red-off-peak 0.1560 RED@2026-03-27',
    );
    expect(row(at(s, '2026-03-28', '06:00'))).toBe(
      '2026-03-28 06:00-22:00 energy-blue-peak 0.1500 BLUE@2026-03-28',
    );
  });

  test('transitions at exactly 06:00 and 22:00, periods bounded by tariff days', () => {
    const s = schedule(resolve(tempo, '2026-03-23', '2026-03-24', { calendars: [realSample] }));
    expect(s.intervals.map(row)).toEqual([
      '2026-03-23 06:00-22:00 energy-red-peak 0.6000 RED@2026-03-23',
      '2026-03-23 22:00-24:00 energy-red-off-peak 0.1560 RED@2026-03-23',
      '2026-03-24 00:00-06:00 energy-red-off-peak 0.1560 RED@2026-03-23',
    ]);
    expect(s.intervals.map((i) => [utc(i.start), utc(i.end)])).toEqual([
      ['2026-03-23T05:00:00Z', '2026-03-23T21:00:00Z'],
      ['2026-03-23T21:00:00Z', '2026-03-23T23:00:00Z'],
      ['2026-03-23T23:00:00Z', '2026-03-24T05:00:00Z'],
    ]);
    expect(s.period).toEqual({
      start: '2026-03-23T06:00:00+01:00[Europe/Paris]',
      end: '2026-03-24T06:00:00+01:00[Europe/Paris]',
    });
  });

  test('a period edge does not require the colour of the tariff day before it', () => {
    // realSample has no 2026-03-21: the 2026-03-22 00:00-06:00 slice is outside the period.
    expect(resolve(tempo, '2026-03-22', '2026-03-23', { calendars: [realSample] }).status).toBe(
      'LOSSLESS',
    );
  });

  test('spring DST: 00:00-06:00 lasts 5 h and the 2026-03-28 tariff day lasts 23 h', () => {
    const s = schedule(resolve(tempo, '2026-03-28', '2026-03-31', { calendars: [springDst] }));
    const night = at(s, '2026-03-29', '00:00');
    expect(row(night)).toBe('2026-03-29 00:00-06:00 energy-white-off-peak 0.1440 WHITE@2026-03-28');
    expect(night.start).toBe('2026-03-29T00:00:00+01:00[Europe/Paris]');
    expect(night.end).toBe('2026-03-29T06:00:00+02:00[Europe/Paris]');
    expect(hours(night)).toBe(5);
    expect(row(at(s, '2026-03-29', '22:00'))).toBe(
      '2026-03-29 22:00-24:00 energy-red-off-peak 0.1560 RED@2026-03-29',
    );
    expect(tariffDayHours(s, '2026-03-28')).toBe(23);
    expect(tariffDayHours(s, '2026-03-29')).toBe(24);
  });

  test('autumn DST: 00:00-06:00 lasts 7 h and the 2026-10-24 tariff day lasts 25 h', () => {
    const s = schedule(resolve(tempo, '2026-10-24', '2026-10-27', { calendars: [autumnDst] }));
    const night = at(s, '2026-10-25', '00:00');
    expect(row(night)).toBe('2026-10-25 00:00-06:00 energy-white-off-peak 0.1500 WHITE@2026-10-24');
    expect(hours(night)).toBe(7);
    expect(utc(night.start)).toBe('2026-10-24T22:00:00Z');
    expect(utc(night.end)).toBe('2026-10-25T05:00:00Z');
    expect(tariffDayHours(s, '2026-10-24')).toBe(25);
    expect(tariffDayHours(s, '2026-10-25')).toBe(24);
  });

  test('missing calendar value: UNSUPPORTED, every affected slice listed, nothing defaulted', () => {
    const result = resolve(tempo, '2026-03-24', '2026-03-27', { calendars: [missingDay] });
    expect(result.status).toBe('UNSUPPORTED');
    expectNothingPricedInGaps(result);
    expect(gaps(result).map((g) => [g.reason, g.start])).toEqual([
      ['MISSING_CALENDAR_VALUE', '2026-03-25T06:00:00+01:00[Europe/Paris]'],
      ['MISSING_CALENDAR_VALUE', '2026-03-26T00:00:00+01:00[Europe/Paris]'],
    ]);
    expect(gaps(result).every((g) => g.detail.includes('2026-03-25'))).toBe(true);
    expect(result.warnings[0]).toMatch(/2026-03-25.*MISSING_CALENDAR_VALUE/);
    // Nothing is defaulted: no interval carries the missing tariff day.
    expect(
      result.data?.intervals.filter((i) => i.calendarValue?.calendarDay === '2026-03-25'),
    ).toEqual([]);
    expect(JSON.stringify([result.data?.gaps, result.warnings])).not.toMatch(/BLUE|0\.13|0\.16/);
  });

  test('assumption: a version takes effect at local midnight, even inside a Tempo tariff day', () => {
    const s = schedule(resolve(tempo, '2026-07-30', '2026-08-02', { calendars: [versionChange] }));
    expect(row(at(s, '2026-07-31', '22:00'))).toBe(
      '2026-07-31 22:00-24:00 energy-red-off-peak 0.1560 RED@2026-07-31',
    );
    expect(at(s, '2026-07-31', '22:00').versionId).toBe('synthetic-tempo/6kVA@2026-02-01');
    const night = at(s, '2026-08-01', '00:00');
    expect(row(night)).toBe('2026-08-01 00:00-06:00 energy-red-off-peak 0.1650 RED@2026-07-31');
    expect(night.versionId).toBe('synthetic-tempo/6kVA@2026-08-01');
    expect(s.versionIds).toEqual([
      'synthetic-tempo/6kVA@2026-02-01',
      'synthetic-tempo/6kVA@2026-08-01',
    ]);
  });

  test('a new observation changes intervals but no version id', () => {
    const a = schedule(resolve(tempo, '2026-08-01', '2026-08-02', { calendars: [versionChange] }));
    const b = schedule(
      resolve(tempo, '2026-08-01', '2026-08-02', {
        calendars: [{ ...versionChange, days: { ...versionChange.days, '2026-08-01': 'WHITE' } }],
      }),
    );
    expect(a.versionIds).toEqual(b.versionIds);
    expect(a.intervals.map((i) => i.versionId)).toEqual(b.intervals.map((i) => i.versionId));
    expect(a.intervals.map((i) => i.pricePerKwh)).toEqual(['0.6300', '0.1650', '0.1650']);
    expect(b.intervals.map((i) => i.pricePerKwh)).toEqual(['0.1900', '0.1500', '0.1500']);
  });
});

describe('gaps and rejections', () => {
  test('date before the first version is NO_EFFECTIVE_VERSION', () => {
    const result = resolve(base, '2026-01-31', '2026-02-02');
    expect(result.status).toBe('UNSUPPORTED');
    expect(gaps(result)).toEqual([
      {
        reason: 'NO_EFFECTIVE_VERSION',
        start: '2026-01-31T00:00:00+01:00[Europe/Paris]',
        end: '2026-02-01T00:00:00+01:00[Europe/Paris]',
        detail: expect.stringContaining('2026-01-31'),
      },
    ]);
  });

  test('no applicable component is NO_APPLICABLE_COMPONENT', () => {
    const plan = withEnergy(base, [
      energy('day', '0.2', { timeWindows: [{ start: '06:00', end: '22:00' }] }),
    ]);
    const result = resolve(plan, '2026-08-01', '2026-08-02');
    expect(gaps(result).map((g) => [g.reason, g.start])).toEqual([
      ['NO_APPLICABLE_COMPONENT', '2026-08-01T00:00:00+02:00[Europe/Paris]'],
      ['NO_APPLICABLE_COMPONENT', '2026-08-01T22:00:00+02:00[Europe/Paris]'],
    ]);
  });

  test.each([
    ['24:30', '06:00'],
    ['22:75', '06:00'],
    ['06:00', '24:30'],
  ])(
    'a component window %s-%s that is not HH:MM refuses the request (§3.3, §7.1)',
    (start, end) => {
      const plan = withEnergy(base, [
        energy('all', '0.2'),
        energy('night', '0.1', { timeWindows: [{ start, end }] }),
      ]);
      const result = resolve(plan, '2026-08-01', '2026-08-02');
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings).toEqual([
        expect.stringMatching(new RegExp(`^Time window ${start}–${end} of element night .*§3\\.3`)),
      ]);
    },
  );

  test('a component window starting at 24:00 is empty and refuses the request (ETP-SEM-012)', () => {
    const plan = withEnergy(base, [
      energy('all', '0.2'),
      energy('night', '0.1', { timeWindows: [{ start: '24:00', end: '06:00' }] }),
    ]);
    const result = resolve(plan, '2026-08-01', '2026-08-02');
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([expect.stringMatching(/^ETP-SEM-012 .*24:00–06:00/)]);
  });

  test('a contract off-peak window that is not HH:MM refuses the request (§3.3)', () => {
    const result = resolve(hphc, '2026-08-01', '2026-08-02', {
      contract: { offPeakWindows: [{ start: '22:75', end: '24:00' }] },
    });
    expect(result.data).toBeUndefined();
    expect(result.warnings).toEqual([
      expect.stringMatching(/^Contract off-peak window 22:75–24:00 .*§3\.3/),
    ]);
  });

  test('several applicable components are AMBIGUOUS_COMPONENTS', () => {
    const plan = withEnergy(base, [energy('a', '0.2'), energy('b', '0.3')]);
    const result = resolve(plan, '2026-08-01', '2026-08-02');
    expect(result.status).toBe('UNSUPPORTED');
    expect(gaps(result)[0]?.reason).toBe('AMBIGUOUS_COMPONENTS');
    expect(gaps(result)[0]?.detail).toMatch(/a.*b/);
  });

  test.each([
    ['empty', '2026-08-01', '2026-08-01'],
    ['inverted', '2026-08-02', '2026-08-01'],
    ['invalid date', '2026-02-30', '2026-03-01'],
  ])('%s period is UNSUPPORTED', (_, from, to) => {
    const result = resolve(base, from, to);
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
  });

  test('unknown time zone is UNSUPPORTED', () => {
    expect(resolve({ ...base, timeZone: 'Mars/Olympus' }, '2026-08-01', '2026-08-02').status).toBe(
      'UNSUPPORTED',
    );
  });

  test('more than one calendar reference is refused under ETP-SEM-026', () => {
    const plan: TariffPlan = {
      ...tempo,
      calendarReferences: [
        ...tempo.calendarReferences,
        { calendarId: 'FR_EJP', dayStartsAt: '07:00', values: ['NORMAL', 'PEAK'] },
      ],
    };
    const result = resolve(plan, '2026-08-01', '2026-08-02', { calendars: [versionChange] });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings[0]).toMatch(/^ETP-SEM-026 SEVERAL_CALENDAR_REFERENCES: /);
    expect(result.warnings[0]).not.toMatch(/M0/);
  });
});

describe('determinism and exactness', () => {
  test('resolving twice gives deep-equal results', () => {
    const request: PlanResolutionRequest = {
      plan: tempo,
      observations: [observed(realSample)],
      period: { fromTariffDay: '2026-03-22', toTariffDay: '2026-04-05' },
    };
    expect(resolvePlan(request)).toEqual(resolvePlan(request));
  });

  test('prices are the exact plan strings', () => {
    const s = schedule(resolve(tempo, '2026-03-22', '2026-04-05', { calendars: [realSample] }));
    const planPrices = new Map(
      tempo.versions.flatMap((v) =>
        v.componentGroups.flatMap((g) =>
          g.elements.flatMap((e) =>
            e.priceComponents.flatMap((c) =>
              c.dimension === 'ENERGY' ? [[`${v.id}#${e.id}`, c.price] as const] : [],
            ),
          ),
        ),
      ),
    );
    for (const i of s.intervals) {
      expect(i.pricePerKwh).toBe(
        planPrices.get(`${i.versionId}#${i.contributions.map((c) => c.elementId).join('+')}`),
      );
    }
    expect(s.intervals.some((i) => i.pricePerKwh === '0.6000')).toBe(true);
  });
});

function tariffDayHours(s: ResolvedScheduleDocument, day: string): number {
  return s.intervals
    .filter((i) => i.calendarValue?.calendarDay === day)
    .reduce((sum, i) => sum + hours(i), 0);
}

function energy(id: string, price: string, conditions?: TariffConditions): TariffElement {
  return {
    id,
    ...(conditions === undefined ? {} : { conditions }),
    priceComponents: [{ dimension: 'ENERGY', price }],
  };
}

/** The plan with `elements` as the only group of every version (no subscription). */
function withEnergy(plan: TariffPlan, elements: readonly TariffElement[]): TariffPlan {
  return {
    ...plan,
    versions: plan.versions.map((v) => ({
      ...v,
      componentGroups: [{ id: 'energy', composition: 'EXCLUSIVE', elements }],
    })),
  };
}
