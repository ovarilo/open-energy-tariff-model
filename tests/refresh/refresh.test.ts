import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vite-plus/test';
import {
  contentHash,
  createObservationCache,
  JsonFileObservationStore,
  JsonFileRefreshStateStore,
  MemoryObservationStore,
  MemoryRefreshStateStore,
  refreshTempoProjections,
  trustPolicyHash,
} from '../../src/index.ts';
import type {
  CalendarObservationProvider,
  ObservationCache,
  ObservationSource,
  ProjectionSubscription,
  RefreshEvent,
  RefreshState,
  RefreshStateStore,
  RefreshTempoProjectionsInput,
  TariffDayRange,
} from '../../src/index.ts';
import { mirror } from '../support/observation-sources.ts';
import {
  type DaySpec,
  gladysFile,
  observationCacheOf as cacheOf,
  syntheticTempoProvider as provider,
} from '../support/tempo-observations.ts';

const authoritative: ObservationSource = {
  id: 'authoritative-test',
  authority: 'AUTHORITATIVE',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};

const range: TariffDayRange = { fromTariffDay: '2026-03-30', toTariffDay: '2026-04-03' };

function subscription(
  projectionId: string,
  period: TariffDayRange,
  overrides: Partial<ProjectionSubscription> = {},
): ProjectionSubscription {
  return {
    projectionId,
    tariffIdBase: `syn-tempo-${projectionId}`,
    definitionVersion: '2026-08',
    period,
    input: { gladysFile, key: 'synthetic-tempo', kva: '6' },
    ocpi: { countryCode: 'FR', partyId: 'EXA', vatRatePercent: '20' },
    ...overrides,
  };
}

/** RED, RED, WHITE. */
const early = subscription('early', { fromTariffDay: '2026-03-30', toTariffDay: '2026-04-02' });
/** BLUE. */
const late = subscription('late', { fromTariffDay: '2026-04-02', toTariffDay: '2026-04-03' });

/** A refresh whose events the caller handles at once: it commits the state. */
async function run(
  cache: ObservationCache,
  state: RefreshStateStore,
  overrides: Partial<RefreshTempoProjectionsInput> = {},
) {
  const result = await refreshUncommitted(cache, state, overrides);
  await result.commit();
  return result;
}

function refreshUncommitted(
  cache: ObservationCache,
  state: RefreshStateStore,
  overrides: Partial<RefreshTempoProjectionsInput> = {},
) {
  return refreshTempoProjections({
    cache,
    range,
    subscriptions: [early],
    acceptMirror: false,
    freshness: { mode: 'historical-replay' },
    state,
    ...overrides,
  });
}

const types = (events: readonly { type: string }[]) => events.map((e) => e.type);

describe('refreshTempoProjections: first run', () => {
  test('publishes the initial projection with projection.updated and no previous', async () => {
    const result = await run(
      cacheOf(provider(authoritative), new MemoryObservationStore()),
      new MemoryRefreshStateStore(),
    );

    const [projection] = result.projections;
    expect(projection?.status).toBe('PUBLISHED');
    expect(projection?.tariffId).toMatch(/^syn-tempo-early-[0-9a-f]{12}$/);
    expect(projection?.tariff?.id).toBe(projection?.tariffId);
    // The schedule the tariff was exported from, for estimateProjected.
    expect(projection?.schedule?.intervals[0]?.start).toBe(
      '2026-03-30T06:00:00+02:00[Europe/Paris]',
    );
    expect(projection?.previousTariffId).toBeUndefined();
    // max publishedAt of the days used, never the clock or retrievedAt.
    expect(projection?.tariff?.last_updated).toBe('2026-03-31T09:40:00Z');
    const { id: _id, ...content } = projection!.tariff!;
    expect(projection?.tariffId).toBe(`syn-tempo-early-${contentHash(content).slice(0, 12)}`);

    expect(types(result.events)).toEqual([
      'calendar.updated',
      'calendar.updated',
      'calendar.updated',
      'calendar.updated',
      'projection.updated',
    ]);
    const updated = result.events.at(-1)!;
    expect(updated).toMatchObject({
      subject: 'early',
      current: { tariffId: projection?.tariffId },
      occurredAt: '2026-03-31T09:40:00Z',
    });
    expect('previous' in updated).toBe(false);
  });

  test('calendar.updated events carry the source and status explicitly', async () => {
    const result = await run(
      cacheOf(
        provider(mirror, { '2026-04-02': { status: 'PROVISIONAL' } }),
        new MemoryObservationStore(),
      ),
      new MemoryRefreshStateStore(),
      { acceptMirror: true },
    );

    const calendarEvents = result.events.filter((e) => e.type === 'calendar.updated');
    expect(calendarEvents[0]).toMatchObject({
      source: { id: 'mirror-test', authority: 'MIRROR' },
      current: { sourceId: 'mirror-test', authority: 'MIRROR', status: 'CONFIRMED', value: 'RED' },
    });
    expect(calendarEvents.at(-1)).toMatchObject({
      tariffDay: '2026-04-02',
      current: { status: 'PROVISIONAL' },
    });
  });
});

describe('refreshTempoProjections: at-least-once delivery (#53)', () => {
  test('saves nothing before commit()', async () => {
    const state = new MemoryRefreshStateStore();
    await refreshUncommitted(cacheOf(provider(authoritative), new MemoryObservationStore()), state);
    expect(await state.load()).toBeUndefined();
  });

  test('a crash before commit() re-emits the same event ids on the next run', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const lost = await refreshUncommitted(cacheOf(provider(authoritative), observations), state);
    // The caller crashes here: the events were never handled, commit() never ran.
    const replay = await refreshUncommitted(
      cacheOf(provider(authoritative), observations, '2026-04-01T09:00:00Z'),
      state,
    );

    expect(lost.events).not.toEqual([]);
    expect(replay.events.map((e) => e.id)).toEqual(lost.events.map((e) => e.id));
    expect(replay.projections[0]?.tariffId).toBe(lost.projections[0]?.tariffId);
  });

  test('a run after commit() emits nothing', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const handled = await refreshUncommitted(cacheOf(provider(authoritative), observations), state);
    await handled.commit();
    const next = await refreshUncommitted(
      cacheOf(provider(authoritative), observations, '2026-04-01T09:00:00Z'),
      state,
    );
    expect(next.events).toEqual([]);
  });

  test('refuses to commit over a state another refresh committed since', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const stale = await refreshUncommitted(cacheOf(provider(authoritative), observations), state);
    const newer = await refreshUncommitted(
      cacheOf(
        provider(authoritative, { '2026-04-01': { value: 'BLUE' } }),
        new MemoryObservationStore(),
      ),
      state,
    );
    await newer.commit();
    const saved = await state.load();
    await expect(stale.commit()).rejects.toThrow(/changed since this refresh/);
    expect(await state.load()).toEqual(saved);
  });

  test('commit() is idempotent', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await refreshUncommitted(cacheOf(provider(authoritative), observations), state);
    await first.commit();
    const saved = await state.load();
    await first.commit();
    expect(await state.load()).toEqual(saved);
  });

  test('a refresh with no observation has nothing to commit', async () => {
    const state = new MemoryRefreshStateStore();
    const result = await refreshUncommitted(
      cacheOf(
        {
          source: authoritative,
          fetchObservations: () =>
            Promise.resolve({
              ok: false,
              failure: { code: 'network_error', status: 0, message: 'down', attempts: 1 },
            }),
        },
        new MemoryObservationStore(),
      ),
      state,
    );
    await result.commit();
    expect(await state.load()).toBeUndefined();
  });
});

describe('refreshTempoProjections: idempotency', () => {
  test('an unchanged poll emits nothing and keeps the tariff id', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(authoritative), observations), state);
    const second = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T09:00:00Z'),
      state,
    );

    expect(second.events).toEqual([]);
    expect(second.projections).toEqual([
      expect.objectContaining({
        projectionId: 'early',
        status: 'UNCHANGED',
        tariffId: first.projections[0]?.tariffId,
      }),
    ]);
    expect(second.projections[0]?.tariff).toBeUndefined();
  });

  describe('through JSON files', () => {
    let directory: string;
    beforeEach(() => {
      directory = mkdtempSync(join(tmpdir(), 'eto-refresh-'));
    });
    afterEach(() => {
      rmSync(directory, { recursive: true, force: true });
    });

    test('a restart replaying the same data emits nothing new', async () => {
      const observationsPath = join(directory, 'observations.json');
      const statePath = join(directory, 'refresh-state.json');
      const first = await run(
        cacheOf(provider(authoritative), new JsonFileObservationStore(observationsPath)),
        new JsonFileRefreshStateStore(statePath),
      );
      expect(first.events.length).toBeGreaterThan(0);

      // New instances on the same files; the source restamps every
      // publishedAt and retrievedAt without changing any value.
      const reloaded = new JsonFileRefreshStateStore(statePath);
      const recorded = await reloaded.load();
      expect(recorded?.projections['early']?.current.tariffId).toBe(first.projections[0]?.tariffId);
      const second = await run(
        cacheOf(
          provider(authoritative, {}, { retrievedAt: '2026-04-02T08:00:00Z', restamp: true }),
          new JsonFileObservationStore(observationsPath),
          '2026-04-02T08:00:00Z',
        ),
        reloaded,
      );

      expect(second.events).toEqual([]);
      expect(second.projections[0]).toMatchObject({
        status: 'UNCHANGED',
        tariffId: first.projections[0]?.tariffId,
      });
    });

    test('repeat transitions get new event ids, and a replay after restart emits nothing', async () => {
      const observationsPath = join(directory, 'observations.json');
      const statePath = join(directory, 'refresh-state.json');
      const poll = (days: Record<string, DaySpec | null>, now: string) =>
        run(
          cacheOf(
            provider(authoritative, days),
            new JsonFileObservationStore(observationsPath),
            now,
          ),
          new JsonFileRefreshStateStore(statePath),
        );
      const subjectEvents = (runs: readonly { events: readonly RefreshEvent[] }[], s: string) =>
        runs.flatMap((r) => r.events.filter((e) => e.subject === s));

      // 2026-03-30 alternates RED/BLUE under the same publishedAt, so the
      // projection alternates A/B under the same last_updated.
      const blue: Record<string, DaySpec> = { '2026-03-30': { value: 'BLUE' } };
      const colourRuns = [];
      for (const [i, days] of [{}, blue, {}, blue].entries()) {
        colourRuns.push(await poll(days, `2026-04-01T1${i}:00:00Z`));
      }
      const colour = subjectEvents(colourRuns, 'FR_TEMPO/2026-03-30');
      expect(colour).toHaveLength(4);
      expect(new Set(colour.map((e) => e.id)).size).toBe(4);
      const projection = subjectEvents(colourRuns, 'early');
      expect(types(projection)).toEqual(Array(4).fill('projection.updated'));
      expect(projection[3]).toMatchObject({
        previous: projection[1]!.previous,
        current: projection[1]!.current,
        previousEventId: projection[2]!.id,
      });
      expect(new Set(projection.map((e) => e.id)).size).toBe(4);

      // 2026-03-31 alternates CONFIRMED/UNKNOWN.
      const unknown: Record<string, DaySpec> = { '2026-03-31': { status: 'UNKNOWN' } };
      const statusRuns = [];
      for (const [i, days] of [unknown, {}, unknown].entries()) {
        statusRuns.push(await poll(days, `2026-04-01T1${4 + i}:00:00Z`));
      }
      const day = subjectEvents([...colourRuns, ...statusRuns], 'FR_TEMPO/2026-03-31');
      expect(day.map((e) => e.type === 'calendar.updated' && e.change)).toEqual([
        'PUBLISHED',
        'WITHDRAWN',
        'PUBLISHED',
        'WITHDRAWN',
      ]);
      expect(new Set(day.map((e) => e.id)).size).toBe(4);

      // New store instances on the same files, same data.
      const replay = await poll(unknown, '2026-04-01T20:00:00Z');
      expect(replay.events).toEqual([]);
    });

    test('rejects a state file of another version instead of resetting it', async () => {
      const statePath = join(directory, 'refresh-state.json');
      const store = new JsonFileRefreshStateStore(statePath);
      await store.save({ version: 2 } as never);
      await expect(store.load()).rejects.toThrow(/version 2/);
    });

    test.each([
      ['a calendar that is not an object', { calendar: 'FR_TEMPO' }, /calendar/],
      ['a calendar without days', { calendar: { calendar: 'FR_TEMPO', findings: [] } }, /calendar/],
      [
        'a calendar day without a tariff day',
        {
          calendar: {
            calendar: 'FR_TEMPO',
            timeZone: 'Europe/Paris',
            days: [{ status: 'CONFIRMED' }],
            findings: [],
          },
        },
        /calendar/,
      ],
      ['lastEventIds that is not an object', { lastEventIds: [] }, /lastEventIds/],
      [
        'priceIndexSnapshotIds that are not lists',
        { priceIndexSnapshotIds: { 'day-ahead': 'id' } },
        /priceIndexSnapshotIds/,
      ],
      [
        'a last event id that is not a string',
        { lastEventIds: { 'projection.updated': { early: 3 } } },
        /lastEventIds/,
      ],
    ])('rejects a state file with %s instead of resetting it', async (_name, corrupt, error) => {
      const statePath = join(directory, 'refresh-state.json');
      const store = new JsonFileRefreshStateStore(statePath);
      await store.save({ version: 1, projections: {}, ...corrupt } as never);
      await expect(store.load()).rejects.toThrow(error);
    });

    test('loads a saved state with its calendar and last event ids', async () => {
      const store = new JsonFileRefreshStateStore(join(directory, 'refresh-state.json'));
      await run(cacheOf(provider(authoritative), new MemoryObservationStore()), store);
      const loaded = await store.load();
      expect(loaded?.calendar?.days).toHaveLength(4);
      expect(loaded?.lastEventIds?.['projection.updated']?.['early']).toMatch(/.+/);
    });
  });
});

describe('refreshTempoProjections: corrections', () => {
  test('a correction publishes a new tariff id and leaves the previous tariff unchanged', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(authoritative), observations), state);
    const previous = first.projections[0]!.tariff!;
    const snapshot = structuredClone(previous);

    const second = await run(
      cacheOf(
        provider(authoritative, {
          '2026-03-31': { value: 'BLUE', publishedAt: '2026-03-31T12:00:00Z' },
        }),
        observations,
        '2026-04-01T09:00:00Z',
      ),
      state,
    );

    const [projection] = second.projections;
    expect(projection?.status).toBe('PUBLISHED');
    expect(projection?.tariffId).not.toBe(previous.id);
    expect(projection?.previousTariffId).toBe(previous.id);
    expect(projection?.tariff?.last_updated).toBe('2026-03-31T12:00:00Z');
    expect(previous).toEqual(snapshot);
    const { id: _id, ...content } = previous;
    expect((await state.load())?.projections['early']?.history).toEqual([
      expect.objectContaining({ tariffId: previous.id, contentHash: contentHash(content) }),
    ]);

    expect(second.events).toEqual([
      expect.objectContaining({
        type: 'calendar.updated',
        change: 'CORRECTED',
        tariffDay: '2026-03-31',
      }),
      expect.objectContaining({
        type: 'projection.updated',
        previous: expect.objectContaining({ tariffId: previous.id }),
        current: expect.objectContaining({ tariffId: projection?.tariffId }),
      }),
    ]);
  });

  test('a revert A -> B -> A re-emits the A tariff id with identical content', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    // 2026-03-30 flips RED -> BLUE -> RED under the same publishedAt.
    const poll = (days: Record<string, DaySpec>, now: string) =>
      run(cacheOf(provider(authoritative, days), observations, now), state);
    const a = (await poll({}, '2026-04-01T08:00:00Z')).projections[0]!;
    const b = (await poll({ '2026-03-30': { value: 'BLUE' } }, '2026-04-01T09:00:00Z'))
      .projections[0]!;
    const back = await poll({}, '2026-04-01T10:00:00Z');
    const reverted = back.projections[0]!;

    expect(b.tariffId).not.toBe(a.tariffId);
    expect(reverted).toMatchObject({
      status: 'PUBLISHED',
      tariffId: a.tariffId,
      previousTariffId: b.tariffId,
    });
    expect(reverted.tariff).toEqual(a.tariff);
    expect(back.events.at(-1)).toMatchObject({
      type: 'projection.updated',
      previous: { tariffId: b.tariffId },
      current: { tariffId: a.tariffId },
    });
    const saved = (await state.load())?.projections['early'];
    expect(saved?.current.tariffId).toBe(a.tariffId);
    expect(saved?.history.map((r) => r.tariffId)).toEqual([a.tariffId, b.tariffId]);
    expect(saved?.history[0]?.contentHash).toBe(saved?.current.contentHash);
  });

  test('a correction outside a period leaves that projection untouched', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(authoritative), observations), state, {
      subscriptions: [early, late],
    });
    const second = await run(
      cacheOf(
        provider(authoritative, { '2026-04-02': { value: 'RED' } }),
        observations,
        '2026-04-01T09:00:00Z',
      ),
      state,
      { subscriptions: [early, late] },
    );

    expect(second.projections[0]).toMatchObject({
      projectionId: 'early',
      status: 'UNCHANGED',
      tariffId: first.projections[0]?.tariffId,
    });
    expect(second.projections[1]).toMatchObject({ projectionId: 'late', status: 'PUBLISHED' });
    expect(types(second.events)).toEqual(['calendar.updated', 'projection.updated']);
  });

  test('a withdrawn then republished day with the same value makes no new revision', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(authoritative), observations), state);
    const withdrawn = await run(
      cacheOf(
        provider(authoritative, { '2026-03-31': { status: 'UNKNOWN' } }),
        observations,
        '2026-04-01T09:00:00Z',
      ),
      state,
    );
    expect(withdrawn.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      firstUnresolvedDay: '2026-03-31',
      tariffId: first.projections[0]?.tariffId,
    });

    const back = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T10:00:00Z'),
      state,
    );
    expect(back.projections[0]).toMatchObject({
      status: 'UNCHANGED',
      tariffId: first.projections[0]?.tariffId,
    });
    expect(types(back.events)).toEqual(['calendar.updated']);
  });
});

describe('refreshTempoProjections: nothing unresolved is published', () => {
  test.each([
    ['UNKNOWN', { status: 'UNKNOWN' } as DaySpec | null],
    ['PROVISIONAL', { status: 'PROVISIONAL' } as DaySpec | null],
  ])(
    'a %s day makes the projection UNSUPPORTED and keeps the previous revision',
    async (reason, spec) => {
      const observations = new MemoryObservationStore();
      const state = new MemoryRefreshStateStore();
      const first = await run(cacheOf(provider(authoritative), observations), state);
      const recorded = await state.load();

      const second = await run(
        cacheOf(
          provider(authoritative, { '2026-03-31': spec }),
          observations,
          '2026-04-01T09:00:00Z',
        ),
        state,
      );

      expect(second.projections[0]).toMatchObject({
        projectionId: 'early',
        status: 'UNSUPPORTED',
        reason,
        firstUnresolvedDay: '2026-03-31',
        tariffId: first.projections[0]?.tariffId,
      });
      expect(second.projections[0]?.tariff).toBeUndefined();
      expect(second.events.filter((e) => e.type !== 'calendar.updated')).toEqual([]);
      expect((await state.load())?.projections['early']?.current).toEqual(
        recorded?.projections['early']?.current,
      );
    },
  );

  test('a day never observed makes the projection UNSUPPORTED as MISSING', async () => {
    const result = await run(
      cacheOf(provider(authoritative, { '2026-03-31': null }), new MemoryObservationStore()),
      new MemoryRefreshStateStore(),
    );
    expect(result.projections).toEqual([
      expect.objectContaining({
        status: 'UNSUPPORTED',
        reason: 'MISSING',
        firstUnresolvedDay: '2026-03-31',
      }),
    ]);
    expect(types(result.events)).not.toContain('projection.updated');
  });

  test('a revision policy id that is not an OCPI CiString(36) is refused', async () => {
    const result = await run(
      cacheOf(provider(authoritative), new MemoryObservationStore()),
      new MemoryRefreshStateStore(),
      { revisionPolicy: () => 'x'.repeat(37) },
    );
    expect(result.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'INVALID_TARIFF_ID',
    });
    expect(types(result.events)).not.toContain('projection.updated');
  });

  test('a first run on an unknown day publishes nothing', async () => {
    const result = await run(
      cacheOf(
        provider(authoritative, { '2026-03-30': { status: 'UNKNOWN' } }),
        new MemoryObservationStore(),
      ),
      new MemoryRefreshStateStore(),
    );
    expect(result.projections).toEqual([
      expect.objectContaining({
        status: 'UNSUPPORTED',
        reason: 'UNKNOWN',
        firstUnresolvedDay: '2026-03-30',
      }),
    ]);
    expect(result.projections[0]?.tariffId).toBeUndefined();
    expect(result.events.filter((e) => e.type !== 'calendar.updated')).toEqual([]);
  });

  test('a mirror is not billing input unless accepted', async () => {
    const refused = await run(
      cacheOf(provider(mirror), new MemoryObservationStore()),
      new MemoryRefreshStateStore(),
    );
    expect(refused.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'MIRROR_NOT_ACCEPTED',
      firstUnresolvedDay: '2026-03-30',
    });
    expect(types(refused.events)).not.toContain('projection.updated');

    const accepted = await run(
      cacheOf(provider(mirror), new MemoryObservationStore()),
      new MemoryRefreshStateStore(),
      { acceptMirror: true },
    );
    expect(accepted.projections[0]?.status).toBe('PUBLISHED');
  });

  test('an unresolved day outside the period does not block it', async () => {
    const result = await run(
      cacheOf(
        provider(authoritative, { '2026-04-02': { status: 'UNKNOWN' } }),
        new MemoryObservationStore(),
      ),
      new MemoryRefreshStateStore(),
    );
    expect(result.projections[0]?.status).toBe('PUBLISHED');
    expect(result.report.excluded).toEqual([{ tariffDay: '2026-04-02', reason: 'UNKNOWN' }]);
  });

  test('a SOURCE_CONFLICT day in the period publishes nothing and keeps the revision', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(authoritative), observations), state);
    const recorded = await state.load();

    // A second authoritative source disagrees on 2026-03-31.
    const other: ObservationSource = { ...authoritative, id: 'authoritative-other' };
    const second = await run(
      createObservationCache({
        providers: [provider(authoritative), provider(other, { '2026-03-31': { value: 'BLUE' } })],
        store: observations,
        now: () => '2026-04-01T09:00:00Z',
        policy: { minRefreshIntervalSeconds: 300, maxAgeSeconds: 6 * 3600 },
      }),
      state,
    );

    expect(second.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'SOURCE_CONFLICT',
      firstUnresolvedDay: '2026-03-31',
      tariffId: first.projections[0]?.tariffId,
    });
    expect(second.projections[0]?.tariff).toBeUndefined();
    expect(types(second.events)).not.toContain('projection.updated');
    const saved = (await state.load())?.projections['early'];
    expect(saved?.current).toEqual(recorded?.projections['early']?.current);
    expect(saved?.history).toEqual([]);
  });

  test('a CONVERSION failure keeps the revision pending until a good refresh', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(authoritative), observations), state);
    const recorded = (await state.load())?.projections['early'];
    const tariffId = first.projections[0]?.tariffId;

    const broken = { ...early, input: { ...early.input, key: 'no-such-contract' } };
    const failed = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T09:00:00Z'),
      state,
      { subscriptions: [broken] },
    );
    expect(failed.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'CONVERSION',
      tariffId,
      conversion: { status: 'UNSUPPORTED' },
    });
    expect(failed.projections[0]?.tariff).toBeUndefined();
    expect(failed.events).toEqual([]);
    const pending = (await state.load())?.projections['early'];
    expect(pending).toMatchObject({ current: recorded?.current, pending: true });
    expect(pending?.history).toEqual([]);

    const repaired = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T10:00:00Z'),
      state,
    );
    expect(repaired.projections[0]).toMatchObject({ status: 'UNCHANGED', tariffId });
    expect(repaired.events).toEqual([]);
    const cleared = (await state.load())?.projections['early'];
    expect(cleared?.pending).toBeUndefined();
    expect(cleared?.current).toEqual(recorded?.current);
  });

  test('a tariff id already recorded with other content is refused', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const fixed = () => 'syn-tempo-fixed';
    const first = await run(cacheOf(provider(authoritative), observations), state, {
      revisionPolicy: fixed,
    });
    expect(first.projections[0]?.tariffId).toBe('syn-tempo-fixed');

    const second = await run(
      cacheOf(
        provider(authoritative, { '2026-03-31': { value: 'BLUE' } }),
        observations,
        '2026-04-01T09:00:00Z',
      ),
      state,
      { revisionPolicy: fixed },
    );
    expect(second.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'TARIFF_ID_CONFLICT',
      tariffId: 'syn-tempo-fixed',
    });
    expect(second.projections[0]?.tariff).toBeUndefined();
    expect(types(second.events)).toEqual(['calendar.updated']);
  });
});

describe('refreshTempoProjections: definition versions (#46)', () => {
  test('a new definition version publishes tariff.version.published, only then', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(authoritative), observations), state);
    expect(types(first.events)).not.toContain('tariff.version.published');

    const bumped = { ...early, definitionVersion: '2026-09' };
    const second = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T09:00:00Z'),
      state,
      {
        subscriptions: [bumped],
      },
    );
    const tariffId = first.projections[0]?.tariffId;
    expect(second.events).toEqual([
      expect.objectContaining({
        type: 'tariff.version.published',
        subject: 'early',
        previous: { revision: '2026-08', tariffId },
        current: { revision: '2026-09', tariffId },
        occurredAt: '2026-03-31T09:40:00Z',
      }),
    ]);
    expect(second.projections[0]).toMatchObject({ status: 'UNCHANGED', tariffId });

    const third = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T10:00:00Z'),
      state,
      {
        subscriptions: [bumped],
      },
    );
    expect(third.events).toEqual([]);
  });
});

describe('refreshTempoProjections: subscription changes', () => {
  test('a changed period without a new definition version regenerates the projection', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(authoritative), observations), state);

    const moved = { ...early, period: { fromTariffDay: '2026-03-31', toTariffDay: '2026-04-02' } };
    const second = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T09:00:00Z'),
      state,
      { subscriptions: [moved] },
    );
    const previousTariffId = first.projections[0]?.tariffId;
    expect(second.projections[0]).toMatchObject({ status: 'PUBLISHED', previousTariffId });
    expect(second.projections[0]?.tariffId).not.toBe(previousTariffId);
    expect(second.events).toEqual([
      expect.objectContaining({
        type: 'projection.updated',
        previous: expect.objectContaining({ tariffId: previousTariffId }),
        current: expect.objectContaining({ tariffId: second.projections[0]?.tariffId }),
      }),
    ]);

    const third = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T10:00:00Z'),
      state,
      { subscriptions: [moved] },
    );
    expect(third.events).toEqual([]);
    expect(third.projections[0]).toMatchObject({ status: 'UNCHANGED' });
  });

  test('a changed tariff id base publishes the same content under a new tariff id', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(authoritative), observations), state);

    const renamed = { ...early, tariffIdBase: 'syn-tempo-renamed' };
    const second = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T09:00:00Z'),
      state,
      { subscriptions: [renamed] },
    );
    const previousTariffId = first.projections[0]?.tariffId;
    expect(second.projections[0]).toMatchObject({ status: 'PUBLISHED', previousTariffId });
    expect(second.projections[0]?.tariffId).toMatch(/^syn-tempo-renamed-[0-9a-f]{12}$/);
    expect(types(second.events)).toEqual(['projection.updated']);
  });
});

describe('refreshTempoProjections: trust policy changes', () => {
  test('a mirror no longer accepted re-evaluates the projection and keeps its revision', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(mirror), observations), state, {
      acceptMirror: true,
    });
    const published = first.projections[0]?.tariffId;
    expect(first.projections[0]?.status).toBe('PUBLISHED');
    const recorded = (await state.load())?.projections['early'];

    // Restart without --accept-mirror; the calendar did not change.
    const second = await run(
      cacheOf(provider(mirror), observations, '2026-04-01T09:00:00Z'),
      state,
    );
    expect(second.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'MIRROR_NOT_ACCEPTED',
      firstUnresolvedDay: '2026-03-30',
      tariffId: published,
    });
    expect(second.projections[0]?.tariff).toBeUndefined();
    expect(second.events).toEqual([]);
    const kept = (await state.load())?.projections['early'];
    expect(kept?.current).toEqual(recorded?.current);
    expect(kept?.history).toEqual(recorded?.history);
    expect(kept?.pending).toBe(true);
  });

  test('a mirror newly accepted re-evaluates the projection and publishes it', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(cacheOf(provider(mirror), observations), state);
    expect(first.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'MIRROR_NOT_ACCEPTED',
    });

    const second = await run(
      cacheOf(provider(mirror), observations, '2026-04-01T09:00:00Z'),
      state,
      { acceptMirror: true },
    );
    expect(second.projections[0]?.status).toBe('PUBLISHED');
    expect(types(second.events)).toEqual(['projection.updated']);
  });

  test('a record without a stored trust policy is re-evaluated once', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    await run(cacheOf(provider(authoritative), observations), state);
    // A state file written before the trust policy was recorded.
    const saved = (await state.load())!;
    const { trustPolicyHash: _hash, ...legacy } = saved.projections['early']!;
    await state.save({ ...saved, projections: { early: legacy } });

    const second = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T09:00:00Z'),
      state,
    );
    // Regenerated (a tariff is returned) to the recorded content.
    expect(second.projections[0]?.status).toBe('UNCHANGED');
    expect(second.projections[0]?.tariff).toBeDefined();
    expect(second.events).toEqual([]);

    const third = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T10:00:00Z'),
      state,
    );
    expect(third.projections[0]?.status).toBe('UNCHANGED');
    expect(third.projections[0]?.tariff).toBeUndefined();
  });

  test('a changed freshness policy re-evaluates the projection', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const freshness = (maxAgeSeconds: number, now: string) => ({
      mode: 'projection' as const,
      now,
      policy: { maxAgeSeconds },
      dayStartsAt: '06:00',
    });
    await run(cacheOf(provider(authoritative), observations), state, {
      freshness: freshness(6 * 3600, '2026-04-01T08:00:00Z'),
    });

    const second = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T09:00:00Z'),
      state,
      { freshness: freshness(3600, '2026-04-01T09:00:00Z') },
    );
    expect(second.projections[0]?.status).toBe('UNCHANGED');
    expect(second.projections[0]?.tariff).toBeDefined();
  });

  test('the same freshness policy at a later now does not re-evaluate the projection', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const freshness = (now: string) => ({
      mode: 'projection' as const,
      now,
      policy: { maxAgeSeconds: 6 * 3600 },
      dayStartsAt: '06:00',
    });
    await run(cacheOf(provider(authoritative), observations), state, {
      freshness: freshness('2026-04-01T08:00:00Z'),
    });

    const second = await run(
      cacheOf(provider(authoritative), observations, '2026-04-01T09:00:00Z'),
      state,
      { freshness: freshness('2026-04-01T09:00:00Z') },
    );
    // Not regenerated: no tariff is returned.
    expect(second.projections[0]?.status).toBe('UNCHANGED');
    expect(second.projections[0]?.tariff).toBeUndefined();
  });

  test('the trust policy hash keeps the shapes recorded before the mode was explicit', () => {
    const policy = { maxAgeSeconds: 6 * 3600 };
    expect(trustPolicyHash(false, { mode: 'historical-replay' })).toBe(
      contentHash({ acceptMirror: false, freshness: null }),
    );
    expect(
      trustPolicyHash(true, {
        mode: 'projection',
        now: '2026-04-01T08:00:00Z',
        policy,
        dayStartsAt: '06:00',
      }),
    ).toBe(
      contentHash({
        acceptMirror: true,
        freshness: { maxAgeSeconds: 6 * 3600, dayStartsAt: '06:00' },
      }),
    );
  });
});

describe('refreshTempoProjections: freshness', () => {
  test('operational days of a STALE snapshot are not billing input', async () => {
    // The cache cannot refresh: the snapshot stays the one retrieved at 08:00Z.
    const observations = new MemoryObservationStore();
    await run(cacheOf(provider(authoritative), observations), new MemoryRefreshStateStore());
    const failing: CalendarObservationProvider = {
      source: authoritative,
      fetchObservations: () =>
        Promise.resolve({
          ok: false,
          failure: { code: 'network_error', status: 0, message: 'down', attempts: 1 },
        }),
    };

    const result = await run(
      cacheOf(failing, observations, '2026-04-01T20:00:00Z'),
      new MemoryRefreshStateStore(),
      {
        freshness: {
          mode: 'projection',
          now: '2026-04-01T20:00:00Z',
          policy: { maxAgeSeconds: 6 * 3600 },
          dayStartsAt: '06:00',
        },
      },
    );
    expect(result.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'STALE',
      firstUnresolvedDay: '2026-04-01',
    });
    expect(result.report.excluded).toContainEqual({ tariffDay: '2026-04-01', reason: 'STALE' });
  });

  test('past days of a STALE snapshot stay billing input', async () => {
    const observations = new MemoryObservationStore();
    await run(cacheOf(provider(authoritative), observations), new MemoryRefreshStateStore());
    const failing: CalendarObservationProvider = {
      source: authoritative,
      fetchObservations: () =>
        Promise.resolve({
          ok: false,
          failure: { code: 'network_error', status: 0, message: 'down', attempts: 1 },
        }),
    };

    const result = await run(
      cacheOf(failing, observations, '2026-04-03T20:00:00Z'),
      new MemoryRefreshStateStore(),
      {
        freshness: {
          mode: 'projection',
          now: '2026-04-03T20:00:00Z',
          policy: { maxAgeSeconds: 6 * 3600 },
          dayStartsAt: '06:00',
        },
      },
    );
    expect(result.projections[0]?.status).toBe('PUBLISHED');
  });

  test('a published projection whose days go STALE is withheld, then recovers', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const freshness = (now: string) => ({
      freshness: {
        mode: 'projection' as const,
        now,
        policy: { maxAgeSeconds: 6 * 3600 },
        dayStartsAt: '06:00',
      },
    });
    const failing: CalendarObservationProvider = {
      source: authoritative,
      fetchObservations: () =>
        Promise.resolve({
          ok: false,
          failure: { code: 'network_error', status: 0, message: 'down', attempts: 1 },
        }),
    };

    const first = await run(
      cacheOf(provider(authoritative), observations),
      state,
      freshness('2026-04-01T08:00:00Z'),
    );
    expect(first.projections[0]?.status).toBe('PUBLISHED');
    const published = first.projections[0]!.tariffId;
    const recorded = (await state.load())!.projections['early']!;

    // Same state store, same trust policy, no calendar change: only `now` moved.
    const stale = await run(
      cacheOf(failing, observations, '2026-04-01T20:00:00Z'),
      state,
      freshness('2026-04-01T20:00:00Z'),
    );
    expect(stale.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'STALE',
      firstUnresolvedDay: '2026-04-01',
      tariffId: published,
    });
    expect(stale.projections[0]?.tariff).toBeUndefined();
    expect(stale.events).toEqual([]);
    const pending = (await state.load())!.projections['early']!;
    expect(pending.pending).toBe(true);
    expect(pending.current).toEqual(recorded.current);
    expect(pending.history).toEqual(recorded.history);

    // The source recovers with the same days: no new revision, no event.
    const recovered = await run(
      cacheOf(
        provider(authoritative, {}, { retrievedAt: '2026-04-01T21:00:00Z' }),
        observations,
        '2026-04-01T21:00:00Z',
      ),
      state,
      freshness('2026-04-01T21:00:00Z'),
    );
    expect(recovered.projections[0]).toMatchObject({ status: 'UNCHANGED', tariffId: published });
    expect(recovered.events).toEqual([]);
    const after = (await state.load())!.projections['early']!;
    expect(after.pending).toBeUndefined();
    expect(after.current).toEqual(recorded.current);
    expect(after.history).toEqual(recorded.history);
  });

  test('a STALE day outside its period does not re-evaluate a published projection', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const freshness = (now: string) => ({
      freshness: {
        mode: 'projection' as const,
        now,
        policy: { maxAgeSeconds: 6 * 3600 },
        dayStartsAt: '06:00',
      },
    });
    const failing: CalendarObservationProvider = {
      source: authoritative,
      fetchObservations: () =>
        Promise.resolve({
          ok: false,
          failure: { code: 'network_error', status: 0, message: 'down', attempts: 1 },
        }),
    };
    await run(
      cacheOf(provider(authoritative), observations),
      state,
      freshness('2026-04-01T08:00:00Z'),
    );

    // 2026-04-02 (the day of `late`) is excluded as STALE; `early` ends before it.
    const stale = await run(
      cacheOf(failing, observations, '2026-04-02T20:00:00Z'),
      state,
      freshness('2026-04-02T20:00:00Z'),
    );
    expect(stale.report.excluded).toEqual([{ tariffDay: '2026-04-02', reason: 'STALE' }]);
    expect(stale.projections[0]?.status).toBe('UNCHANGED');
    expect(stale.projections[0]?.tariff).toBeUndefined();
  });

  test('the refresh state never keeps a day expiresAt, and a moved one emits nothing', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const first = await run(
      cacheOf(withExpiry(provider(authoritative), '2026-04-01T14:00:00Z'), observations),
      state,
    );
    expect(first.events).not.toEqual([]);
    const saved = (await state.load())!.calendar!;
    expect(saved.days).not.toEqual([]);
    expect(saved.days.filter((day) => day.expiresAt !== undefined)).toEqual([]);

    const second = await run(
      cacheOf(
        withExpiry(
          provider(authoritative, {}, { retrievedAt: '2026-04-01T10:00:00Z' }),
          '2026-04-01T16:00:00Z',
        ),
        observations,
        '2026-04-01T10:00:00Z',
      ),
      state,
    );
    expect(second.events).toEqual([]);
    expect(second.projections[0]?.status).toBe('UNCHANGED');
    expect(
      (await state.load())!.calendar!.days.filter((day) => day.expiresAt !== undefined),
    ).toEqual([]);
  });

  test('a failing mirror does not make a published projection over fresh authoritative days STALE', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();
    const freshness = (now: string) => ({
      acceptMirror: true,
      freshness: {
        mode: 'projection' as const,
        now,
        policy: { maxAgeSeconds: 6 * 3600 },
        dayStartsAt: '06:00',
      },
    });
    let mirrorUp = true;
    const healthy = provider(mirror);
    const flaky: CalendarObservationProvider = {
      source: mirror,
      fetchObservations: (r) =>
        mirrorUp
          ? healthy.fetchObservations(r)
          : Promise.resolve({
              ok: false,
              failure: { code: 'network_error', status: 0, message: 'down', attempts: 1 },
            }),
    };
    const cacheAt = (now: string) =>
      createObservationCache({
        providers: [provider(authoritative, {}, { retrievedAt: now }), flaky],
        store: observations,
        now: () => now,
        policy: { minRefreshIntervalSeconds: 300, maxAgeSeconds: 6 * 3600 },
      });

    const first = await run(
      cacheAt('2026-04-01T08:00:00Z'),
      state,
      freshness('2026-04-01T08:00:00Z'),
    );
    expect(first.projections[0]?.status).toBe('PUBLISHED');

    // The mirror's last good answer is now past the maximum age; the
    // authority answered again.
    mirrorUp = false;
    const later = await run(
      cacheAt('2026-04-01T20:00:00Z'),
      state,
      freshness('2026-04-01T20:00:00Z'),
    );
    expect(later.report.excluded).toEqual([]);
    expect(later.projections[0]).toMatchObject({
      status: 'UNCHANGED',
      tariffId: first.projections[0]?.tariffId,
    });
    expect(later.events).toEqual([]);
  });
});

/** `inner` with every successful snapshot stamped with `expiresAt`. */
function withExpiry(
  inner: CalendarObservationProvider,
  expiresAt: string,
): CalendarObservationProvider {
  return {
    source: inner.source,
    fetchObservations: async (r) => {
      const result = await inner.fetchObservations(r);
      return result.ok && !result.notModified
        ? { ...result, snapshot: { ...result.snapshot, expiresAt } }
        : result;
    },
  };
}

describe('refreshTempoProjections: validation', () => {
  test('rejects a tariff id base longer than 23 characters before any call', async () => {
    const state = new MemoryRefreshStateStore();
    let calls = 0;
    const counting: CalendarObservationProvider = {
      ...provider(authoritative),
      fetchObservations(r) {
        calls += 1;
        return provider(authoritative).fetchObservations(r);
      },
    };
    const cache = cacheOf(counting, new MemoryObservationStore());

    await expect(
      run(cache, state, { subscriptions: [{ ...early, tariffIdBase: 'x'.repeat(24) }] }),
    ).rejects.toThrow(RangeError);
    expect(calls).toBe(0);
    expect(await state.load()).toBeUndefined();

    const ok = await run(cache, state, {
      subscriptions: [{ ...early, tariffIdBase: 'x'.repeat(23) }],
    });
    expect(ok.projections[0]?.tariffId).toHaveLength(36);
  });

  test('rejects a period not contained in the range before any call', async () => {
    const source = provider(authoritative);
    const state = new MemoryRefreshStateStore();
    const straddling = subscription('straddling', {
      fromTariffDay: '2026-04-01',
      toTariffDay: '2026-04-04',
    });
    await expect(
      run(cacheOf(source, new MemoryObservationStore()), state, {
        subscriptions: [straddling],
      }),
    ).rejects.toThrow(/not contained in the refresh range/);
    expect(source.calls).toBe(0);
    expect(await state.load()).toBeUndefined();
  });

  test('rejects a subscription holding a non-plain value before any call', async () => {
    const source = provider(authoritative);
    const state = new MemoryRefreshStateStore();
    let loads = 0;
    const counting: RefreshStateStore = {
      load() {
        loads += 1;
        return state.load();
      },
      save: (next) => state.save(next),
    };
    const dated = subscription('dated', early.period);
    const withDate = {
      ...dated,
      input: { ...dated.input, gladysFile: { at: new Date(0) } },
    };
    await expect(
      run(cacheOf(source, new MemoryObservationStore()), counting, {
        subscriptions: [withDate],
      }),
    ).rejects.toThrow(TypeError);
    expect(loads).toBe(0);
    expect(source.calls).toBe(0);
  });

  test('rejects duplicate projection ids', async () => {
    await expect(
      run(
        cacheOf(provider(authoritative), new MemoryObservationStore()),
        new MemoryRefreshStateStore(),
        {
          subscriptions: [early, early],
        },
      ),
    ).rejects.toThrow(RangeError);
  });

  test('a failing save rejects, and the next run emits the same event ids', async () => {
    const observations = new MemoryObservationStore();
    const memory = new MemoryRefreshStateStore();
    await run(cacheOf(provider(authoritative), observations), memory);
    const before = await memory.load();

    const attempted: RefreshState[] = [];
    const failingSave: RefreshStateStore = {
      load: () => memory.load(),
      save: (s) => {
        attempted.push(structuredClone(s));
        return Promise.reject(new Error('disk full'));
      },
    };
    const corrected = provider(authoritative, {
      '2026-03-31': { value: 'BLUE', publishedAt: '2026-03-31T12:00:00Z' },
    });
    await expect(
      run(cacheOf(corrected, observations, '2026-04-01T09:00:00Z'), failingSave),
    ).rejects.toThrow('disk full');
    expect(await memory.load()).toEqual(before);
    expect(attempted).toHaveLength(1);

    const retried = await run(cacheOf(corrected, observations, '2026-04-01T10:00:00Z'), memory);
    expect(types(retried.events)).toEqual(['calendar.updated', 'projection.updated']);
    const ids = (state: RefreshState | undefined) => state?.lastEventIds;
    expect(ids(await memory.load())).toEqual(ids(attempted[0]));
    for (const event of retried.events) {
      expect(attempted[0]?.lastEventIds?.[event.type]?.[event.subject]).toBe(event.id);
    }
  });

  test('without any observation, nothing is published and the state is kept', async () => {
    const failing: CalendarObservationProvider = {
      source: authoritative,
      fetchObservations: () =>
        Promise.resolve({
          ok: false,
          failure: { code: 'server_error', status: 503, message: 'down', attempts: 1 },
        }),
    };
    const state = new MemoryRefreshStateStore();
    const result = await run(cacheOf(failing, new MemoryObservationStore()), state);
    expect(result.events).toEqual([]);
    expect(result.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'NO_OBSERVATION',
    });
    expect(result.report.sourceFailures).toHaveLength(1);
    expect(await state.load()).toBeUndefined();
  });
});
