import { describe, expect, test } from 'vite-plus/test';
import {
  exportOcpiTariff221,
  lintTariffPlan,
  resolvePlan,
  SPEC_VERSION,
  type Contract,
  type EffectiveRange,
  type TariffPlan,
  type TariffPlanVersion,
} from '../../src/index.ts';
import { gaplessSchedule } from '../../src/resolution/gapless-schedule.ts';
import { validatePivotSemantics } from '../../src/validation/pivot/semantic.ts';

const version = (
  id: string,
  effective: EffectiveRange,
  price: string,
  power?: string,
): TariffPlanVersion => ({
  id,
  effective,
  ...(power === undefined ? {} : { parameters: { subscribedPowerKva: power } }),
  componentGroups: [
    {
      id: 'prices',
      composition: 'EXCLUSIVE',
      elements: [
        {
          id: 'all-hours',
          priceComponents: [
            { dimension: 'ENERGY', price },
            {
              dimension: 'SUBSCRIPTION',
              price,
              period: 'MONTH',
            },
          ],
        },
      ],
    },
  ],
});
const plan = (...versions: TariffPlan['versions'][number][]): TariffPlan => ({
  specVersion: SPEC_VERSION,
  id: 'synthetic',
  name: 'synthetic',
  currency: 'EUR',
  timeZone: 'Europe/Paris',
  priceBasis: 'TAX_INCLUDED',
  calendarReferences: [],
  versions,
  provenance: { format: 'synthetic', sourceId: 'synthetic', licence: 'CC0-1.0' },
});
const DAY = { fromTariffDay: '2026-08-01', toTariffDay: '2026-08-02' };
const resolve = (p: TariffPlan, period = DAY, contract?: Contract) =>
  resolvePlan({
    plan: p,
    observations: [],
    period,
    ...(contract === undefined ? {} : { contract }),
  });
const slots = (p: TariffPlan, period = DAY) =>
  resolve(p, period).data?.intervals.map((i) => [i.startTime, i.endTime, i.pricePerKwh]);
const codes = (p: TariffPlan) =>
  validatePivotSemantics(
    { plan: p },
    { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] },
  ).map(({ code }) => code);

describe('a version that starts at an instant', () => {
  const at10 = plan(
    version('old', { from: '2026-01-01', to: '2026-08-01T10:00:00+02:00' }, '0.10'),
    version('new', { from: '2026-08-01T08:00:00Z' }, '0.20'),
  );

  test('changes the energy price and the subscription inside the local date', () => {
    const { data, status } = resolve(at10);
    expect(status).toBe('LOSSLESS');
    expect(slots(at10)).toEqual([
      ['00:00', '10:00', '0.10'],
      ['10:00', '24:00', '0.20'],
    ]);
    expect(data?.subscriptions.map(({ versionId, start, end }) => [versionId, start, end])).toEqual(
      [
        [
          'old',
          '2026-08-01T00:00:00+02:00[Europe/Paris]',
          '2026-08-01T10:00:00+02:00[Europe/Paris]',
        ],
        [
          'new',
          '2026-08-01T10:00:00+02:00[Europe/Paris]',
          '2026-08-02T00:00:00+02:00[Europe/Paris]',
        ],
      ],
    );
    expect(codes(at10)).toEqual([]);
    expect(lintTariffPlan(at10)).toEqual([]);
  });

  test('leaves the hours before it without a version', () => {
    const { data } = resolve(plan(version('new', { from: '2026-08-01T10:00:00+02:00' }, '0.20')));
    expect(data?.gaps).toMatchObject([
      { reason: 'NO_EFFECTIVE_VERSION', end: '2026-08-01T10:00:00+02:00[Europe/Paris]' },
    ]);
  });

  test('can start in the second of two repeated hours', () => {
    const repeated = plan(
      version('old', { to: '2026-10-25T02:30:00+01:00' }, '0.10'),
      version('new', { from: '2026-10-25T02:30:00+01:00' }, '0.20'),
    );
    const period = { fromTariffDay: '2026-10-25', toTariffDay: '2026-10-26' };
    const schedule = resolve(repeated, period).data!;
    expect(slots(repeated, period)).toEqual([
      ['00:00', '02:30', '0.10'],
      ['02:30', '24:00', '0.20'],
    ]);
    // The old price holds until the second 02:30: three and a half hours.
    expect(schedule.intervals[0]!.end).toBe('2026-10-25T02:30:00+01:00[Europe/Paris]');
    expect(
      validatePivotSemantics(
        { schedule },
        { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] },
      ),
    ).toEqual([]);
  });

  test('is exported to OCPI at that time of the day', () => {
    const exported = exportOcpiTariff221(gaplessSchedule(resolve(at10)).data!, {
      countryCode: 'FR',
      partyId: 'ETP',
      tariffId: 'synthetic',
      lastUpdated: '2026-07-31T12:00:00Z',
      vatRatePercent: '20',
    });
    const restrictions = exported.data?.elements.map(({ restrictions: r }) => r);
    expect(restrictions).toMatchObject([{ end_time: '10:00' }, { start_time: '10:00' }]);
  });

  test('is not checked against a contract before it starts', () => {
    const powers = plan(
      version('six', { from: '2026-01-01', to: '2026-08-02T10:00:00+02:00' }, '0.10', '6'),
      version('nine', { from: '2026-08-02T10:00:00+02:00' }, '0.20', '9'),
    );
    const contract: Contract = {
      specVersion: SPEC_VERSION,
      tariffPlanId: 'synthetic',
      parameters: { subscribedPowerKva: '6' },
    };
    expect(resolve(powers, DAY, contract).status).toBe('LOSSLESS');
    const nextDay = { fromTariffDay: '2026-08-02', toTariffDay: '2026-08-03' };
    expect(resolve(powers, nextDay, contract).warnings[0]).toMatch(/ETP-SEM-016/);
  });
});

describe('effective ranges', () => {
  test('an absent start prices any date before the end', () => {
    const open = plan(version('always', { to: '2026-09-01' }, '0.10'));
    expect(slots(open)).toEqual([['00:00', '24:00', '0.10']]);
    expect(slots(open, { fromTariffDay: '1925-01-01', toTariffDay: '1925-01-02' })).toEqual([
      ['00:00', '24:00', '0.10'],
    ]);
    expect(codes(open)).toEqual([]);
    expect(lintTariffPlan(open)).toEqual([]);
    expect(lintTariffPlan(plan(version('always', {}, '0.10')))).toEqual([]);
  });

  test.each([
    [{ from: '2026-08-01T10:00:00+02:00', to: '2026-08-01T08:00:00Z' }, ['ETP-SEM-005']],
    [{ from: '2026-08-01T00:00:00+02:00', to: '2026-08-01' }, ['ETP-SEM-005']],
    [{ from: '2026-08-01', to: '2026-08-01T00:01:00+02:00' }, []],
  ])('%j gives %j', (range, expected) => {
    expect(codes(plan(version('v', range, '0.10')))).toEqual(expected);
  });

  test('two versions may share a date, not an instant', () => {
    const until = (to: string) =>
      plan(
        version('old', { to }, '0.10'),
        version('new', { from: '2026-08-01T10:00:00+02:00' }, '0.20'),
      );
    expect(codes(until('2026-08-01T10:00:00+02:00'))).toEqual([]);
    expect(codes(until('2026-08-01T10:01:00+02:00'))).toEqual(['ETP-SEM-006']);
    expect(codes(until('2026-08-02'))).toEqual(['ETP-SEM-006']);
    expect(lintTariffPlan(until('2026-08-01')).map(({ code }) => code)).toEqual(['VERSION_GAP']);
  });

  test.each(['2026-08-01T10:00:30+02:00', '2026-08-01T10:00:00', '2026-02-30', '01/08/2026'])(
    'refuses the bound %s, in any version',
    (from) => {
      const result = resolve(
        plan(version('used', { to: '2026-09-01' }, '0.10'), version('bad', { from }, '0.20')),
      );
      expect(result.data).toBeUndefined();
      expect(result.warnings[0]).toMatch(/Effective bound/);
    },
  );
});
