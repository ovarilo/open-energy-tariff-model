import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  MemoryObservationStore,
  MemoryPriceIndexSnapshotStore,
  MemoryRefreshStateStore,
  importGladysContract,
  priceIndexSnapshotHash,
  projectPlanToOcpi221,
  refreshPlanProjections,
  tariffContentHash,
} from '../../src/index.ts';
import type {
  PlanProjectionSubscription,
  PriceIndexProvider,
  PriceIndexSnapshot,
  PriceIndexUpdatedEvent,
  RefreshPlanProjectionsInput,
  TariffPlan,
} from '../../src/index.ts';
import { conformanceDir, readJson } from '../support/fixtures.ts';
import { priceProvider, priceSnapshot, type PriceSpec } from '../support/price-indexes.ts';
import {
  gladysFile,
  observationCacheOf,
  syntheticTempoProvider,
} from '../support/tempo-observations.ts';

const plan = readJson(
  join(conformanceDir, 'resolution', 'tariff-plan-indexed-market.json'),
) as TariffPlan;
const subscription: PlanProjectionSubscription = {
  projectionId: 'market',
  tariffIdBase: 'market',
  definitionVersion: '1',
  period: { fromTariffDay: '2026-06-01', toTariffDay: '2026-06-02' },
  plan,
  exporter: { format: 'OCPI_2_2_1', countryCode: 'FR', partyId: 'EXA', vatRatePercent: '20' },
};
const { index } = priceSnapshot('2026-01-01T00:00:00Z', []);
const day = (value: string | null, status: PriceSpec[2] = 'CONFIRMED', publishedAt?: string) => [
  ['00:00', '24:00', status, value, ...(publishedAt === undefined ? [] : [publishedAt])] as never,
];

/** A projection kept over several refreshes, each at the instant of its snapshot unless told. */
function market(overrides: Partial<RefreshPlanProjectionsInput> = {}) {
  const state = new MemoryRefreshStateStore();
  const archive = new MemoryPriceIndexSnapshotStore();
  const refresh = async (
    answer: PriceIndexSnapshot | PriceIndexProvider | undefined,
    { now = '', commit = true } = {},
  ) => {
    const provider =
      answer === undefined || 'fetchSnapshot' in answer ? answer : priceProvider(answer);
    const result = await refreshPlanProjections({
      subscriptions: [subscription],
      acceptMirror: false,
      eventSource: { id: 'test' },
      state,
      priceIndexes: {
        sources: provider === undefined ? [] : [{ index, provider }],
        period: { start: '2026-05-31T22:00:00Z', end: '2026-06-01T22:00:00Z' },
        archive,
        now: () => now || (answer as PriceIndexSnapshot).retrievedAt,
      },
      ...overrides,
    });
    if (commit) await result.commit();
    return { ...result, projection: result.projections[0]! };
  };
  return { state, archive, refresh };
}
const summary = (events: readonly { type: string }[]) =>
  events.map((e) =>
    e.type === 'price-index.updated'
      ? (e as PriceIndexUpdatedEvent).changes.map((c) => c.change).join()
      : e.type,
  );

describe('refreshPlanProjections with price indexes', () => {
  test('publishes, corrects and withdraws without a calendar', async () => {
    const { refresh, state } = market();
    const first = await refresh(priceSnapshot('2026-05-31T12:00:00Z', day('80')));
    expect(summary(first.events)).toEqual(['PUBLISHED', 'projection.updated']);
    expect(first.events[0]).toMatchObject({
      subject: 'day-ahead',
      source: { id: 'test-market' },
      occurredAt: '2026-05-31T12:00:00Z',
    });
    expect(first.events[0]).not.toHaveProperty('previous');
    expect(first.projection).toMatchObject({
      status: 'PUBLISHED',
      tariff: { last_updated: '2026-05-31T12:00:00Z' },
    });

    const published = '2026-05-31T12:30:00Z';
    const second = await refresh(
      priceSnapshot('2026-05-31T13:00:00Z', day('90', 'CONFIRMED', published)),
    );
    expect(summary(second.events)).toEqual(['CORRECTED', 'projection.updated']);
    expect(second.events[0]).toMatchObject({
      previousEventId: first.events[0]!.id,
      previous: first.events[0]!.current,
      occurredAt: published,
    });
    expect(second.projection).toMatchObject({
      status: 'PUBLISHED',
      previousTariffId: first.projection.tariffId,
      tariff: { last_updated: published },
    });

    const third = await refresh(priceSnapshot('2026-05-31T14:00:00Z', day(null, 'UNKNOWN')));
    expect(summary(third.events)).toEqual(['WITHDRAWN']);
    expect(third.projection).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'CONVERSION',
      tariffId: second.projection.tariffId,
    });
    expect((await state.load())?.projections['market']?.history).toHaveLength(1);
  });

  test('a forecast replaced by another is no correction, and publishes nothing', async () => {
    const { refresh } = market();
    const issued = '2026-05-31T06:00:00Z';
    const first = await refresh(
      priceSnapshot('2026-05-31T08:00:00Z', day('70', 'FORECAST', issued)),
    );
    const second = await refresh(
      priceSnapshot('2026-05-31T09:00:00Z', day('75', 'FORECAST', issued)),
    );
    expect(summary([...first.events, ...second.events])).toEqual([
      'ESTIMATE_CHANGED',
      'ESTIMATE_CHANGED',
    ]);
    expect(second.projection.status).toBe('UNSUPPORTED');
    expect(second.projection.tariffId).toBeUndefined();

    const settled = await refresh(priceSnapshot('2026-05-31T12:00:00Z', day('75')));
    expect(summary(settled.events)).toEqual(['PUBLISHED', 'projection.updated']);
  });

  test('the same prices retrieved again are no new revision', async () => {
    const { refresh, state, archive } = market();
    const first = await refresh(priceSnapshot('2026-05-31T12:00:00Z', day('80')));
    const recorded = await state.load();

    const same = await refresh(priceSnapshot('2026-05-31T13:00:00Z', day('80')));
    expect(same.events).toEqual([]);
    expect(same.projection).toMatchObject({
      status: 'UNCHANGED',
      tariffId: first.projection.tariffId,
    });
    // Both retrievals are kept: the latest one prevails.
    expect(await archive.list('day-ahead')).toHaveLength(2);

    // Cut otherwise, the snapshot is another one, and its retrieval dates the prices.
    const cut = await refresh(
      priceSnapshot('2026-05-31T14:00:00Z', [
        ['00:00', '12:00', 'CONFIRMED', '80'],
        ['12:00', '24:00', 'CONFIRMED', '80'],
      ]),
    );
    expect(cut.events).toEqual([]);
    expect(cut.projection).toMatchObject({
      status: 'UNCHANGED',
      tariff: { last_updated: '2026-05-31T12:00:00Z' },
    });
    expect(await archive.list('day-ahead')).toHaveLength(3);
    expect((await state.load())?.projections).toEqual(recorded?.projections);
  });

  test('an unhandled refresh emits the same events again', async () => {
    const { refresh } = market();
    const snapshot = priceSnapshot('2026-05-31T12:00:00Z', day('80'));
    const lost = await refresh(snapshot, { commit: false });
    const again = await refresh(snapshot, { now: '2026-05-31T12:05:00Z' });
    expect(again.events).toEqual(lost.events);
    expect((await refresh(snapshot)).events).toEqual([]);
  });

  test.each([[undefined], ['2026-05-31T11:30:00Z']])(
    'a lost commit, then the same prices retrieved again, gives the same events and tariff (%s)',
    async (publishedAt) => {
      const { refresh, state } = market();
      const at = (retrievedAt: string, value: string, published = publishedAt) =>
        priceSnapshot(retrievedAt, day(value, 'CONFIRMED', published));
      for (const [lostAt, againAt, value] of [
        ['2026-05-31T12:00:00Z', '2026-05-31T12:10:00Z', '80'],
        ['2026-05-31T13:00:00Z', '2026-05-31T13:10:00Z', '90'],
      ] as const) {
        const lost = await refresh(at(lostAt, value), { commit: false });
        expect(lost.projection.status).toBe('PUBLISHED');
        // A source may also date again what it repeats.
        const again = await refresh(at(againAt, value, publishedAt && '2026-05-31T11:59:00Z'));
        expect(again.events).toEqual(lost.events);
        expect(again.projection.tariff).toEqual(lost.projection.tariff);
      }
      expect((await state.load())?.projections['market']?.history).toHaveLength(1);
    },
  );

  test('the order of the archive does not change what a lost commit gives again', async () => {
    const t1 = '2026-05-31T12:00:00Z';
    const together = ['10', '11'].map((hour) =>
      priceSnapshot(t1, day('80', 'CONFIRMED', `2026-05-31T${hour}:00:00Z`)),
    );
    const again = priceSnapshot('2026-05-31T12:10:00Z', day('80'));
    const outcomes = [];
    for (const snapshots of [together, together.toReversed()]) {
      const archive = new MemoryPriceIndexSnapshotStore(snapshots);
      const prices = (answer: PriceIndexSnapshot | undefined, now: string) => ({
        priceIndexes: {
          sources: answer === undefined ? [] : [{ index, provider: priceProvider(answer) }],
          period: { start: '2026-05-31T22:00:00Z', end: '2026-06-01T22:00:00Z' },
          archive,
          now: () => now,
        },
      });
      const lost = await market(prices(undefined, t1)).refresh(undefined);
      const retry = await market(prices(again, again.retrievedAt)).refresh(undefined);
      for (const { events, projection } of [lost, retry]) {
        expect(projection.status).toBe('PUBLISHED');
        outcomes.push({ events, tariff: projection.tariff });
      }
    }
    for (const outcome of outcomes) expect(outcome).toEqual(outcomes[0]);
  });

  test('a late first retrieval dates the price earlier, unless its tariff is committed', async () => {
    const now = '2026-05-31T12:00:00Z';
    const late = priceSnapshot('2026-05-31T11:00:00Z', day('80'));
    for (const commit of [false, true]) {
      const { refresh, archive } = market();
      const first = await refresh(priceSnapshot(now, day('80')), { commit });
      const next = await refresh(late, { now });
      expect(await archive.list('day-ahead')).toHaveLength(2);
      if (commit) {
        expect(next.events).toEqual([]);
        expect(next.projection.tariffId).toBe(first.projection.tariffId);
      } else {
        expect(next.events[0]!.id).toBe(first.events[0]!.id);
        expect(next.projection.tariff?.last_updated).toBe(late.retrievedAt);
        expect(next.projection.tariffId).not.toBe(first.projection.tariffId);
      }
    }
  });

  test('a value changed after a lost commit starts from the committed state', async () => {
    const { refresh } = market();
    const lost = await refresh(priceSnapshot('2026-05-31T12:00:00Z', day('80')), { commit: false });
    const next = await refresh(priceSnapshot('2026-05-31T13:00:00Z', day('90')));
    expect(summary(next.events)).toEqual(['PUBLISHED', 'projection.updated']);
    expect(next.events[1]).not.toHaveProperty('previous');
    expect(next.projection.tariffId).not.toBe(lost.projection.tariffId);
  });

  test('an expired price publishes nothing, and its tariff returns with the source', async () => {
    const { refresh } = market();
    const until = (expiresAt: string) => ({ expiresAt });
    const first = await refresh(
      priceSnapshot('2026-05-31T12:00:00Z', day('80'), until('2026-05-31T13:00:00Z')),
    );
    const down = priceProvider({
      ok: false,
      failure: { code: 'NETWORK', message: 'down', attempts: 1 },
    } as never);
    const expired = await refresh(down, { now: '2026-05-31T14:00:00Z' });
    expect(expired.events).toEqual([]);
    expect(expired.projection).toMatchObject({
      status: 'UNSUPPORTED',
      tariffId: first.projection.tariffId,
    });
    expect(expired.report.priceIndexFailures).toMatchObject([
      { indexId: 'day-ahead', sourceId: 'test-market', reason: 'SOURCE_FAILURE', detail: 'down' },
    ]);

    const back = await refresh(
      priceSnapshot('2026-05-31T15:00:00Z', day('80'), until('2026-05-31T16:00:00Z')),
    );
    expect(back.events).toEqual([]);
    expect(back.projection).toMatchObject({
      status: 'UNCHANGED',
      tariffId: first.projection.tariffId,
    });
  });

  test('a published tariff is generated again from the snapshots its revision names', async () => {
    const { refresh, state, archive } = market();
    await refresh(priceSnapshot('2026-05-31T12:00:00Z', day('80')));
    await refresh(priceSnapshot('2026-05-31T13:00:00Z', day('90')));

    const { current, history } = (await state.load())!.projections['market']!;
    const all = await archive.list('day-ahead');
    for (const revision of [history[0]!, current]) {
      const { tariffIdBase, period, exporter } = subscription;
      const { format: _format, ...options } = exporter;
      const again = projectPlanToOcpi221(
        {
          plan,
          period,
          observations: [],
          priceIndexSnapshots: all.filter((s) =>
            revision.priceIndexSnapshotIds!.includes(priceIndexSnapshotHash(s)),
          ),
          pricesUsedAt: revision.pricesUsedAt!,
        },
        { ...options, tariffId: tariffIdBase, lastUpdated: revision.lastUpdated },
      );
      expect(tariffContentHash(again.data!)).toBe(revision.contentHash);
      expect(again.schedule?.priceIndexSnapshotIds).toEqual(revision.priceIndexSnapshotIds);
    }
  });

  test('a past refresh is replayed from the archive with a state of its own', async () => {
    const { refresh, archive } = market();
    const first = await refresh(priceSnapshot('2026-05-31T12:00:00Z', day('80')));
    await refresh(priceSnapshot('2026-05-31T13:00:00Z', day('90')));

    const now = '2026-05-31T12:00:00Z';
    await expect(refresh(undefined, { now })).rejects.toThrow(/replay with another refresh state/);
    const replay = market({
      priceIndexes: {
        sources: [],
        period: { start: '2026-05-31T22:00:00Z', end: '2026-06-01T22:00:00Z' },
        archive,
        now: () => now,
      },
    });
    expect((await replay.refresh(undefined)).events).toEqual(first.events);
  });

  test('refuses an archive that lost a snapshot already reported', async () => {
    const { refresh, state } = market();
    await refresh(priceSnapshot('2026-05-31T12:00:00Z', day('80')));
    await expect(
      market({ state }).refresh(undefined, { now: '2026-05-31T13:00:00Z' }),
    ).rejects.toThrow(/no longer holds the snapshot/);
  });

  test('a mirror is used only when accepted', async () => {
    const snapshot = priceSnapshot('2026-05-31T12:00:00Z', day('80'));
    const mirror = { ...snapshot, source: { ...snapshot.source, authority: 'MIRROR' as const } };
    expect((await market().refresh(mirror)).projection).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'MIRROR_NOT_ACCEPTED',
    });
    expect((await market({ acceptMirror: true }).refresh(mirror)).projection.status).toBe(
      'PUBLISHED',
    );
  });

  const good = priceSnapshot('2026-05-31T12:00:00Z', day('80'));
  test.each<[string, PriceIndexSnapshot, RegExp]>([
    ['breaks the schema', { ...good, retrievedAt: 'noon' }, /schema/],
    ['defines the index otherwise', { ...good, index: { ...index, unit: 'KWH' } }, /definition/],
    ['names another source', { ...good, source: { ...good.source, id: 'x' } }, /comes from x/],
    [
      'claims another authority than its provider',
      { ...good, source: { ...good.source, authority: 'MIRROR' } },
      /describe its source/,
    ],
    ['contradicts the archive', { ...good, ...priceSnapshot(good.retrievedAt, day('81')) }, /061/],
    [
      'overlaps itself',
      priceSnapshot('2026-05-31T13:00:00Z', [
        ['00:00', '12:00', 'CONFIRMED', '1'],
        ['11:00', '24:00', 'CONFIRMED', '2'],
      ]),
      /071/,
    ],
  ])('keeps out of the archive a snapshot that %s', async (_case, bad, detail) => {
    const { refresh, archive } = market();
    const first = await refresh(good);
    const result = await refresh(priceProvider(bad, good.source), { now: '2026-05-31T14:00:00Z' });
    expect(result.report.priceIndexFailures).toMatchObject([{ reason: 'INVALID_SNAPSHOT' }]);
    expect(result.report.priceIndexFailures![0]!.detail).toMatch(detail);
    expect(result.projection).toMatchObject({
      status: 'UNCHANGED',
      tariffId: first.projection.tariffId,
    });
    expect(await archive.list('day-ahead')).toHaveLength(1);
  });

  test('a mirror cannot pass for an authority in its answer', async () => {
    const source = { ...good.source, authority: 'MIRROR' as const };
    const { refresh, archive } = market();
    const result = await refresh(priceProvider(good, source), { now: good.retrievedAt });
    expect(result.projection.status).toBe('UNSUPPORTED');
    expect(result.report.priceIndexFailures).toMatchObject([{ reason: 'INVALID_SNAPSHOT' }]);
    expect(await archive.list('day-ahead')).toEqual([]);
  });

  test('a late answer cannot contradict what was known at a past instant', async () => {
    const { refresh, archive } = market();
    const first = await refresh(good);
    const now = '2026-05-31T13:00:00Z';
    await refresh(priceSnapshot(now, day('90')));
    const before = await archive.list('day-ahead');

    const late = await refresh(priceSnapshot(good.retrievedAt, day('81')), { now });
    expect(late.report.priceIndexFailures![0]!.detail).toContain('ETP-SEM-061');
    expect(await archive.list('day-ahead')).toEqual(before);

    const replay = market({
      priceIndexes: {
        sources: [],
        period: { start: '2026-05-31T22:00:00Z', end: '2026-06-01T22:00:00Z' },
        archive,
        now: () => good.retrievedAt,
      },
    });
    expect((await replay.refresh(undefined)).events).toEqual(first.events);
  });

  test('never publishes an estimate, even when asked for the planning view', async () => {
    const planning = {
      ...subscription,
      priceIndexView: { name: 'PLANNING' },
    } as PlanProjectionSubscription;
    const { refresh } = market({ subscriptions: [planning] });
    const issued = '2026-05-31T06:00:00Z';
    const morning: PriceSpec = ['00:00', '12:00', 'CONFIRMED', '80'];
    for (const [retrievedAt, estimate] of [
      ['2026-05-31T08:00:00Z', ['12:00', '24:00', 'FORECAST', '70', issued]],
      ['2026-05-31T09:00:00Z', ['12:00', '24:00', 'PROVISIONAL', '75']],
    ] as const) {
      const { projection, events } = await refresh(priceSnapshot(retrievedAt, [morning, estimate]));
      expect(projection).toMatchObject({ status: 'UNSUPPORTED', reason: 'CONVERSION' });
      expect(projection).not.toHaveProperty('tariff');
      expect(summary(events)).not.toContain('projection.updated');
    }

    const settled = await refresh(good);
    expect(settled.projection).toMatchObject({
      status: 'PUBLISHED',
      schedule: { priceIndexView: { name: 'CONFIRMED_ONLY' } },
    });
  });

  test('refuses a forecast retrieved with the same one issued at another time', async () => {
    const { refresh, archive } = market();
    const at = '2026-05-31T08:00:00Z';
    await refresh(priceSnapshot(at, day('70', 'FORECAST', '2026-05-31T06:00:00Z')));
    await refresh(good);
    const late = await refresh(priceSnapshot(at, day('70', 'FORECAST', '2026-05-31T07:00:00Z')), {
      now: good.retrievedAt,
    });
    expect(late.report.priceIndexFailures![0]!.detail).toContain('ETP-SEM-061');
    expect(await archive.list('day-ahead')).toHaveLength(2);
    expect(late.projection.status).toBe('UNCHANGED');
  });

  test('a forecast cannot contradict another behind a published price', async () => {
    const { refresh, archive } = market();
    const issued = '2026-05-31T06:00:00Z';
    await refresh(priceSnapshot('2026-05-31T08:00:00Z', day('70', 'FORECAST', issued)));
    await refresh(good);
    const late = await refresh(
      priceSnapshot('2026-05-31T08:00:00Z', day('71', 'FORECAST', issued)),
      { now: good.retrievedAt },
    );
    expect(late.report.priceIndexFailures![0]!.detail).toContain('ETP-SEM-061');
    expect(await archive.list('day-ahead')).toHaveLength(2);
  });

  test('a late answer takes its place by its retrieval, and the last one prevails', async () => {
    const { refresh, archive, state } = market();
    const first = await refresh(good);
    const now = '2026-05-31T15:00:00Z';
    await refresh(priceSnapshot(now, day('80')));
    const late = await refresh(priceSnapshot('2026-05-31T13:00:00Z', day('90')), { now });
    expect(late.events).toEqual([]);
    expect(late.projection).toMatchObject({
      status: 'UNCHANGED',
      tariffId: first.projection.tariffId,
      tariff: { last_updated: good.retrievedAt },
    });
    expect(await archive.list('day-ahead')).toHaveLength(3);
    expect((await state.load())?.projections['market']?.history).toEqual([]);

    // The last retrieval counts for a contradiction at the same instant too.
    const clash = await refresh(priceSnapshot(now, day('90')), { now });
    expect(clash.report.priceIndexFailures![0]!.detail).toContain('ETP-SEM-061');
  });

  test('an archive holds one source per index', async () => {
    const { refresh } = market();
    await refresh(good);
    const second = { ...good, source: { ...good.source, id: 'another' } };
    const { report } = await refresh(second, { now: '2026-05-31T14:00:00Z' });
    expect(report.priceIndexFailures![0]!.detail).toContain('another, test-market');
  });

  test('refuses before any call an input that lacks what is read', async () => {
    const { refresh } = market({ priceIndexes: undefined as never });
    await expect(refresh(good)).rejects.toThrow(/reads the price indexes day-ahead/);
    const flat = { ...plan, versions: [] };
    await expect(
      market({ subscriptions: [{ ...subscription, plan: flat }] }).refresh(good),
    ).rejects.toThrow(/reads a calendar/);
    const source = { index, provider: priceProvider(good) };
    await expect(
      market({
        priceIndexes: {
          sources: [source, source],
          period: { start: '', end: '' },
          archive: new MemoryPriceIndexSnapshotStore(),
          now: () => good.retrievedAt,
        },
      }).refresh(good),
    ).rejects.toThrow(/several sources/);
  });

  test('a plan may read a calendar and an index, and either changes its tariff', async () => {
    const tempo = importGladysContract(gladysFile, 'synthetic-tempo', '6').data!.plan;
    // Its energy prices follow the market, and its elements the colour of the day.
    const followed = JSON.parse(JSON.stringify(tempo), (_key, value) =>
      value?.dimension === 'ENERGY' && typeof value.price === 'string'
        ? {
            dimension: 'ENERGY',
            priceFormula: { constant: value.price, terms: [{ indexId: 'day-ahead', factor: '1' }] },
          }
        : value,
    ) as TariffPlan;
    const followedIndex = { ...index, priceBasis: followed.priceBasis };
    const marketOf = (retrievedAt: string, value: string) =>
      priceSnapshot(retrievedAt, [], {
        index: followedIndex,
        observations: [
          {
            start: '2026-03-31T00:00:00+02:00',
            end: '2026-04-02T00:00:00+02:00',
            status: 'CONFIRMED',
            value,
          },
        ],
      });
    const period = { fromTariffDay: '2026-03-31', toTariffDay: '2026-04-01' };
    const calendarSource = {
      id: 'tempo',
      authority: 'AUTHORITATIVE' as const,
      licence: 'CC0-1.0',
      attribution: 'synthetic',
    };
    const state = new MemoryRefreshStateStore();
    const archive = new MemoryPriceIndexSnapshotStore();
    const refresh = async (
      snapshot: PriceIndexSnapshot,
      colour: string,
      { refreshState = state, replay = false } = {},
    ) => {
      const result = await refreshPlanProjections({
        subscriptions: [{ ...subscription, plan: followed, period }],
        acceptMirror: false,
        eventSource: { id: 'test' },
        state: refreshState,
        calendar: {
          cache: observationCacheOf(
            syntheticTempoProvider(calendarSource, { '2026-03-31': { value: colour } }),
            new MemoryObservationStore(),
          ),
          range: period,
          freshness: { mode: 'historical-replay' },
        },
        priceIndexes: {
          sources: replay ? [] : [{ index: followedIndex, provider: priceProvider(snapshot) }],
          period: { start: '2026-03-31T04:00:00Z', end: '2026-04-01T04:00:00Z' },
          archive,
          now: () => snapshot.retrievedAt,
        },
      });
      await result.commit();
      return result;
    };

    const first = await refresh(marketOf('2026-03-30T08:00:00Z', '80'), 'RED');
    expect(summary(first.events)).toEqual(['calendar.updated', 'PUBLISHED', 'projection.updated']);
    // The latest of the publication of the colour and the retrieval of the price.
    expect(first.projections[0]?.tariff?.last_updated).toBe('2026-03-30T09:40:00Z');

    const colour = await refresh(marketOf('2026-03-30T10:00:00Z', '80'), 'WHITE');
    expect(summary(colour.events)).toEqual(['calendar.updated', 'projection.updated']);

    const price = await refresh(marketOf('2026-03-30T11:00:00Z', '90'), 'WHITE');
    expect(summary(price.events)).toEqual(['CORRECTED', 'projection.updated']);
    expect(price.projections[0]?.tariff?.last_updated).toBe('2026-03-30T11:00:00Z');

    // The archive gives the first prices back, but not the colour since corrected.
    const replayed = (observed: string) =>
      refresh(marketOf('2026-03-30T08:00:00Z', '80'), observed, {
        refreshState: new MemoryRefreshStateStore(),
        replay: true,
      });
    expect((await replayed('RED')).projections[0]?.tariff).toEqual(first.projections[0]?.tariff);
    expect((await replayed('WHITE')).projections[0]?.tariffId).not.toBe(
      first.projections[0]?.tariffId,
    );
  });
});
