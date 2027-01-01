import { describe, expect, test } from 'vite-plus/test';
import {
  importGladysContract,
  importOpenEnergyTariffsEntry,
  MemoryObservationStore,
  MemoryRefreshStateStore,
  refreshPlanProjections,
  refreshProjections,
  refreshTempoProjections,
} from '../../src/index.ts';
import type {
  ObservationSource,
  PlanProjectionSubscription,
  Projector,
  RefreshPlanProjectionsInput,
  RefreshStateStore,
  RefreshSubscription,
  TariffPlan,
} from '../../src/index.ts';
import { readFixture } from '../support/fixtures.ts';
import {
  type DaySpec,
  gladysFile,
  observationCacheOf,
  syntheticTempoProvider,
} from '../support/tempo-observations.ts';

const source: ObservationSource = {
  id: 'authoritative-test',
  authority: 'AUTHORITATIVE',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};
const period = { fromTariffDay: '2026-03-30', toTariffDay: '2026-04-02' };
const bounds: RefreshSubscription = {
  projectionId: 'tempo',
  tariffIdBase: 'syn-tempo',
  definitionVersion: '2026-08',
  period,
};
const party = { countryCode: 'FR', partyId: 'EXA', vatRatePercent: '20' };

const gladysPlan = importGladysContract(gladysFile, 'synthetic-tempo', '6').data!.plan;
const oetPlan = importOpenEnergyTariffsEntry(
  readFixture('sources', 'open-energy-tariffs', 'synthetic', 'fr-tempo-6-kva.synthetic.json'),
  { priceBasis: 'TAX_INCLUDED' },
).data!;

const planSubscription = (
  plan: TariffPlan,
  overrides: Partial<PlanProjectionSubscription> = {},
): PlanProjectionSubscription => ({
  ...bounds,
  plan,
  exporter: { format: 'OCPI_2_2_1', ...party, planIsElectricityOffer: true },
  ...overrides,
});

/** What every refresh of these tests shares: one observed calendar, `days` overriding the sample. */
const common = (state: RefreshStateStore, days: Record<string, DaySpec | null> = {}) => ({
  calendar: {
    cache: observationCacheOf(syntheticTempoProvider(source, days), new MemoryObservationStore()),
    range: period,
    freshness: { mode: 'historical-replay' as const },
  },
  acceptMirror: false,
  eventSource: { id: 'test' },
  state,
});

async function run(
  subscription: PlanProjectionSubscription,
  state: RefreshStateStore = new MemoryRefreshStateStore(),
  days?: Record<string, DaySpec | null>,
) {
  const input: RefreshPlanProjectionsInput = {
    ...common(state, days),
    subscriptions: [subscription],
  };
  const result = await refreshPlanProjections(input);
  await result.commit();
  return result;
}

const types = (events: readonly { type: string }[]) => events.map((e) => e.type);

describe('refreshPlanProjections', () => {
  test('publishes the tariff the Gladys refresh publishes for the same plan', async () => {
    const { calendar, ...rest } = common(new MemoryRefreshStateStore());
    const gladys = await refreshTempoProjections({
      ...rest,
      ...calendar,
      subscriptions: [
        {
          ...bounds,
          input: { gladysFile, key: 'synthetic-tempo', kva: '6' },
          ocpi: party,
        },
      ],
    });
    const plan = await run(planSubscription(gladysPlan));

    expect(plan.projections[0]?.status).toBe('PUBLISHED');
    expect(plan.projections[0]?.tariff).toEqual(gladys.projections[0]?.tariff);
    expect(plan.events.map((e) => e.id)).toEqual(gladys.events.map((e) => e.id));
  });

  test('keeps a plan of another source current: new revision, then nothing to replay', async () => {
    const state = new MemoryRefreshStateStore();
    const first = await run(planSubscription(oetPlan), state);
    expect(first.projections[0]).toMatchObject({
      status: 'PUBLISHED',
      tariff: { country_code: 'FR', currency: 'EUR', last_updated: '2026-03-31T09:40:00Z' },
    });

    const corrected = { '2026-03-31': { value: 'BLUE' } };
    const second = await run(planSubscription(oetPlan), state, corrected);
    expect(types(second.events)).toEqual(['calendar.updated', 'projection.updated']);
    expect(second.projections[0]).toMatchObject({
      status: 'PUBLISHED',
      previousTariffId: first.projections[0]?.tariffId,
    });

    const replay = await run(planSubscription(oetPlan), state, corrected);
    expect(replay.events).toEqual([]);
    expect(replay.projections[0]?.status).toBe('UNCHANGED');
  });

  test('a corrected plan is projected again without a calendar change', async () => {
    const state = new MemoryRefreshStateStore();
    await run(planSubscription(oetPlan), state);
    const renamed = await run(
      planSubscription({ ...oetPlan, name: `${oetPlan.name} (corrected)` }),
      state,
    );
    expect(renamed.projections[0]?.tariff).toBeDefined();
  });

  test('passes the contract on: one that subscribes to another plan is refused', async () => {
    const result = await run(
      planSubscription(oetPlan, {
        contract: {
          specVersion: oetPlan.specVersion,
          tariffPlanId: 'another-plan',
          parameters: {},
        },
      }),
    );
    expect(result.projections[0]).toMatchObject({ status: 'UNSUPPORTED', reason: 'CONVERSION' });
    expect(result.projections[0]?.conversion?.warnings[0]).toContain('ETP-SEM-015');
  });

  test('a plan that needs a calendar the cache does not observe publishes nothing', async () => {
    const result = await run(
      planSubscription(JSON.parse(JSON.stringify(oetPlan).replaceAll('FR_TEMPO', 'OTHER'))),
    );
    expect(result.projections[0]).toMatchObject({ status: 'UNSUPPORTED', reason: 'CONVERSION' });
    expect(types(result.events)).not.toContain('projection.updated');
  });

  test('refuses an unknown exporter format before any call', async () => {
    const provider = syntheticTempoProvider(source);
    await expect(
      refreshPlanProjections({
        ...common(new MemoryRefreshStateStore()),
        calendar: {
          ...common(new MemoryRefreshStateStore()).calendar,
          cache: observationCacheOf(provider, new MemoryObservationStore()),
        },
        subscriptions: [
          planSubscription(oetPlan, { exporter: { format: 'CSV', ...party } as never }),
        ],
      }),
    ).rejects.toThrow(/unknown exporter format "CSV"/);
    expect(provider.calls).toBe(0);
  });

  test.each([
    { priceIndexSources: { ranking: ['a', 'b'], onConflict: 'PREFER_RANK' } },
    { exporter: { format: 'OCPI_2_2_1', ...party, acceptDisputedPrices: true } },
  ])('refuses %j before any call: a refresh reads one source per index', async (untyped) => {
    const provider = syntheticTempoProvider(source);
    await expect(
      refreshPlanProjections({
        ...common(new MemoryRefreshStateStore()),
        calendar: {
          ...common(new MemoryRefreshStateStore()).calendar,
          cache: observationCacheOf(provider, new MemoryObservationStore()),
        },
        subscriptions: [{ ...planSubscription(oetPlan), ...(untyped as object) }],
      }),
    ).rejects.toThrow(/one source per index/);
    expect(provider.calls).toBe(0);
  });
});

/** A projection that is not OCPI: the colours it was given. */
interface ColourList {
  readonly id: string;
  readonly colours: readonly (string | undefined)[];
}
const listColours: Projector<RefreshSubscription, ColourList> = (s, { observations }) => ({
  status: 'LOSSLESS',
  data: { id: s.tariffIdBase, colours: observations.flatMap((o) => o.days.map((d) => d.value)) },
  warnings: [],
  unmappedFeatures: [],
});

describe('refreshProjections', () => {
  test('publishes whatever its projector makes, not only OCPI', async () => {
    const result = await refreshProjections({
      ...common(new MemoryRefreshStateStore()),
      subscriptions: [bounds],
      project: listColours,
    });

    expect(result.projections[0]?.tariff?.colours).toEqual(['RED', 'RED', 'WHITE']);
    expect(result.projections[0]?.tariff?.id).toMatch(/^syn-tempo-[0-9a-f]{12}$/);
    expect(result.events.at(-1)).toMatchObject({
      type: 'projection.updated',
      source: { id: 'test' },
      occurredAt: '2026-03-31T09:40:00Z',
    });
  });

  test('a projector sees only the days whose correction generates its projection again', async () => {
    const state = new MemoryRefreshStateStore();
    const middle = {
      ...bounds,
      period: { fromTariffDay: '2026-03-31', toTariffDay: '2026-04-01' },
    };
    const refresh = async (definitionVersion: string, days?: Record<string, DaySpec>) => {
      const result = await refreshProjections({
        ...common(state, days),
        subscriptions: [{ ...middle, definitionVersion }],
        project: listColours,
      });
      await result.commit();
      return result;
    };

    const first = await refresh('1');
    expect(first.projections[0]?.tariff?.colours).toEqual(['RED']);

    // Days of the range on both sides of the period are corrected.
    const outside = { '2026-03-30': { value: 'BLUE' }, '2026-04-01': { value: 'BLUE' } };
    const second = await refresh('1', outside);
    expect(types(second.events)).toEqual(['calendar.updated', 'calendar.updated']);
    expect(second.projections[0]?.status).toBe('UNCHANGED');

    // Generated again for another reason, the content is still the recorded one.
    const third = await refresh('2', outside);
    expect(types(third.events)).toEqual(['tariff.version.published']);
    expect(third.projections[0]).toMatchObject({
      status: 'UNCHANGED',
      tariffId: first.projections[0]?.tariffId,
      tariff: { colours: ['RED'] },
    });
  });
});
