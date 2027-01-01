import { describe, expect, test } from 'vite-plus/test';
import { join } from 'node:path';
import {
  type Contract,
  type PlanResolutionRequest,
  type PriceComponent,
  type ResolvedScheduleDocument,
  type SchedulePowerCharge,
  resolvePlan,
  type TariffPlan,
  validatePivotSemantics,
} from '../../src/index.ts';
import { conformanceDir, readJson } from '../support/fixtures.ts';

const read = <T>(name: string) => readJson(join(conformanceDir, 'resolution', `${name}.json`)) as T;
const plan = (name: string) => read<TariffPlan>(`tariff-plan-composed-dk-${name}`);

const supply = plan('supply');
const distribution = plan('distribution');
const transmission = plan('transmission');
const levies = plan('levies');
const contract = read<Contract>('contract-composed-dk');

const resolve = (request: Partial<PlanResolutionRequest>) =>
  resolvePlan({
    plan: supply,
    observations: [],
    period: { fromTariffDay: '2026-04-01', toTariffDay: '2026-04-02' },
    ...request,
  });
const calendar = (calendarId: string, dayStartsAt: string) =>
  ({ calendarReferences: [{ calendarId, dayStartsAt, values: ['BLUE'] }] }) as const;

describe('resolvePlan with complementary plans', () => {
  test('adds the same schedule whatever the order the plans are given in', () => {
    const [one, other] = [
      [distribution, transmission, levies],
      [levies, transmission, distribution],
    ].map((complementaryPlans) => resolve({ contract, complementaryPlans }));
    expect(one?.status).toBe('LOSSLESS');
    expect(other).toEqual(one);
  });

  test('treats an empty list like no complementary plan', () => {
    expect(resolve({ complementaryPlans: [] })).toEqual(resolve({}));
  });

  test('checks the subscribed power of the contract against every plan', () => {
    const [version] = distribution.versions.slice(-1);
    const result = resolve({
      contract: {
        ...contract,
        complementaryPlanIds: [distribution.id],
        parameters: { subscribedPowerKva: '6' },
      },
      complementaryPlans: [
        {
          ...distribution,
          versions: [{ ...version!, parameters: { subscribedPowerKva: '9' } }],
        },
      ],
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.warnings[0]).toContain('ETP-SEM-016');
  });

  test.each([
    ['two complementary plans', { ...levies, id: distribution.id }, [distribution.id]],
    ['the main plan and another', { ...distribution, id: supply.id }, [supply.id]],
  ])('refuses one id for %s that price different parts', (_case, other, ids) => {
    const complementaryPlans = other.id === supply.id ? [other] : [distribution, other];
    for (const named of [{}, { contract: { ...contract, complementaryPlanIds: ids } }]) {
      const result = resolve({ ...named, complementaryPlans });
      expect(result.data).toBeUndefined();
      expect(result.warnings).toEqual([expect.stringContaining('ETP-SEM-037')]);
    }
  });

  test.each([
    ['currency', { currency: 'EUR' }],
    ['time zone', { timeZone: 'Europe/Paris' }],
  ])('refuses plans that differ by their %s', (_field, member) => {
    const result = resolve({ complementaryPlans: [{ ...distribution, ...member }] });
    expect(result.data).toBeUndefined();
    expect(result.warnings[0]).toContain('ETP-SEM-034');
  });

  test('resolves plans that read one calendar with one day start, and refuses two', () => {
    const tempo = { ...supply, ...calendar('FR_TEMPO', '06:00') };
    const withNetwork = (reference: object) =>
      resolve({ plan: tempo, complementaryPlans: [{ ...distribution, ...reference }] });

    for (const reference of [{}, calendar('FR_TEMPO', '06:00')]) {
      expect(withNetwork(reference).data?.period.start).toContain('2026-04-01T06:00');
    }
    for (const reference of [calendar('FR_EJP', '06:00'), calendar('FR_TEMPO', '00:00')]) {
      expect(withNetwork(reference).warnings[0]).toContain('ETP-SEM-026');
    }
  });

  test('keeps the plan of a conditional credit, even when two plans use the same ids', () => {
    const withCredit = (source: TariffPlan): TariffPlan => ({
      ...source,
      versions: source.versions.map((version) => ({
        ...version,
        id: `v-${version.effective.from}`,
        conditionalCredits: [{ id: 'welcome', amount: '50', priceBasis: 'TAX_EXCLUDED' }],
      })),
    });
    const { status, data } = resolve({
      plan: withCredit(supply),
      complementaryPlans: [withCredit(distribution)],
      period: { fromTariffDay: '2026-03-31', toTariffDay: '2026-04-02' },
    });
    expect(status).toBe('LOSSLESS');
    const credits = data?.conditionalCredits ?? [];
    expect(new Set(credits.map(({ tariffId }) => tariffId))).toEqual(
      new Set([undefined, distribution.id]),
    );
    const findings = (schedule: ResolvedScheduleDocument) =>
      validatePivotSemantics(
        { schedule },
        { implementedSpecVersion: '0.1', implementedExtensions: [] },
      ).map(({ code, path }) => [code, path]);
    expect(findings(data!)).toEqual([]);
    const unlisted = [{ ...credits[0]!, tariffId: 'unlisted' }];
    expect(findings({ ...data!, conditionalCredits: unlisted })).toEqual([
      ['ETP-SEM-036', '/conditionalCredits/0/tariffId'],
    ]);
  });

  describe('with power, tiers and injected energy', () => {
    const combined = (name: string) => read<TariffPlan>(`tariff-plan-combined-${name}`);
    const network = combined('network');
    const run = (request: Partial<PlanResolutionRequest>) =>
      resolve({
        plan: combined('supply'),
        contract: read<Contract>('contract-combined'),
        complementaryPlans: [network, combined('levies')],
        period: { fromTariffDay: '2026-03-30', toTariffDay: '2026-04-02' },
        ...request,
      });
    const onEnergy = (source: TariffPlan, component: PriceComponent): TariffPlan => ({
      ...source,
      versions: source.versions.map((version) => ({
        ...version,
        componentGroups: [
          {
            id: 'energy',
            composition: 'SUM',
            elements: [{ id: 'energy', priceComponents: [component] }],
          },
        ],
      })),
    });

    test('names the plan whose tiers need a meter, even when two plans share their ids', () => {
      const levies = onEnergy(combined('levies'), {
        dimension: 'ENERGY',
        consumptionTiers: {
          selection: 'PROGRESSIVE',
          period: 'MONTH',
          counts: 'ELEMENT_ENERGY',
          steps: [{ upToKwh: '100', price: '0.01' }, { price: '0.02' }],
        },
      });
      const { data } = run({ complementaryPlans: [network, levies] });
      expect(data?.intervals).toEqual([]);
      expect(new Set(data?.gaps.map(({ reason }) => reason))).toEqual(
        new Set(['PRICE_DEPENDS_ON_CONSUMPTION']),
      );
      expect(data?.gaps[0]?.detail).toContain(`element energy of v1 of ${levies.id}`);
    });

    test('leaves a gap where a later version of a plan drops its feed-in price', () => {
      const [v1, v2] = network.versions;
      const dropped = {
        ...network,
        versions: [
          v1!,
          { ...v2!, componentGroups: v2!.componentGroups.filter(({ id }) => id !== 'injection') },
        ],
      };
      const complementaryPlans = [dropped, combined('levies')];
      const feedIn = run({ complementaryPlans, dimension: 'FEED_IN_ENERGY' }).data;
      expect(feedIn?.gaps.map(({ reason, start }) => [reason, start.slice(0, 10)])).toEqual([
        ['NO_APPLICABLE_COMPONENT', '2026-04-01'],
      ]);
      expect(run({ complementaryPlans }).status).toBe('LOSSLESS');
    });

    test('leaves out the scope of a plan that prices only the other direction', () => {
      const injectionOnly = onEnergy(combined('levies'), {
        dimension: 'FEED_IN_ENERGY',
        price: '0.01',
      });
      const complementaryPlans = [network, injectionOnly];
      expect(run({ complementaryPlans }).data?.priceScope).not.toContain('LEVIES');
      expect(run({ complementaryPlans, dimension: 'FEED_IN_ENERGY' }).data?.priceScope).toContain(
        'LEVIES',
      );
    });

    test('checks the plan of a power charge, and tells apart those of two plans', () => {
      const schedule = run({}).data!;
      const [capacity] = schedule.powerCharges!;
      const findings = (powerCharges: readonly SchedulePowerCharge[]) =>
        validatePivotSemantics(
          { schedule: { ...schedule, powerCharges } },
          { implementedSpecVersion: '0.1', implementedExtensions: [] },
        ).map(({ code, path }) => [code, path]);
      const { tariffId: _plan, ...own } = capacity!;
      expect(findings([own, capacity!])).toEqual([]);
      expect(findings([capacity!, capacity!])).toEqual([['ETP-SEM-028', '/powerCharges/1']]);
      expect(findings([{ ...own, tariffId: 'unlisted' }])).toEqual([
        ['ETP-SEM-036', '/powerCharges/0/tariffId'],
      ]);
    });
  });

  test('reads the public holiday calendar of each plan', () => {
    const onHolidays = (publicHolidayCalendarId: string): TariffPlan => ({
      ...transmission,
      publicHolidayCalendarId,
      versions: transmission.versions.map((version) => ({
        ...version,
        componentGroups: [
          {
            id: 'transmission',
            composition: 'SUM',
            elements: [
              {
                id: 'ordinary',
                conditions: { publicHoliday: 'NOT_HOLIDAY' },
                priceComponents: [{ dimension: 'ENERGY', price: '0.12' }],
              },
            ],
          },
        ],
      })),
    });
    const day = (id: string, date: string) => ({
      specVersion: '0.1' as const,
      id,
      name: id,
      coverage: { from: '2026-01-01', to: '2027-01-01' },
      holidays: [{ date, name: 'Synthetic' }],
      provenance: { format: 'synthetic', sourceId: id, licence: 'CC0-1.0' },
    });
    const calendars = [day('DK', '2026-04-01'), day('OTHER', '2026-05-01')];
    const priced = (id: string) =>
      resolve({
        complementaryPlans: [onHolidays(id)],
        publicHolidayCalendars: calendars,
      }).data?.intervals.map(({ pricePerKwh }) => pricePerKwh);

    expect(priced('DK')).toEqual(['0.50']);
    expect(priced('OTHER')).toEqual(['0.62']);
  });

  test('refuses a VAT rate that is not a percentage', () => {
    const [version] = supply.versions;
    const result = resolve({
      plan: {
        ...supply,
        versions: [
          {
            ...version!,
            componentGroups: [
              {
                id: 'supply',
                composition: 'EXCLUSIVE',
                elements: [
                  {
                    id: 'energy',
                    priceComponents: [{ dimension: 'ENERGY', price: '0.5', vatRatePercent: '120' }],
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.warnings[0]).toContain('§9.3');
  });
});

describe('validatePivotSemantics with complementary plans', () => {
  const codes = (input: Parameters<typeof validatePivotSemantics>[0]) =>
    validatePivotSemantics(input, { implementedSpecVersion: '0.1', implementedExtensions: [] }).map(
      ({ code, document, path }) => [code, document, path],
    );

  test('accepts the plans the contract names', () => {
    const complementaryPlans = [distribution, transmission, levies];
    expect(codes({ plan: supply, contract, complementaryPlans })).toEqual([]);
  });

  test('locates the second plan of one id', () => {
    const complementaryPlans = [distribution, { ...levies, id: distribution.id }];
    expect(codes({ plan: supply, complementaryPlans })).toEqual([
      ['ETP-SEM-037', 'tariff-plan', '/id'],
    ]);
  });

  test('locates a missing plan, a different basis, a repeated part and an absent scope', () => {
    const { priceScope: _, ...unscoped } = transmission;
    expect(
      codes({
        plan: supply,
        contract,
        complementaryPlans: [
          { ...distribution, priceBasis: 'TAX_INCLUDED', priceScope: ['SUPPLY'] },
          unscoped,
        ],
      }),
    ).toEqual([
      ['ETP-SEM-033', 'contract', '/complementaryPlanIds'],
      ['ETP-SEM-034', 'tariff-plan', '/priceBasis'],
      ['ETP-SEM-035', 'tariff-plan', '/priceScope'],
      ['ETP-SEM-035', 'tariff-plan', ''],
    ]);
  });
});
