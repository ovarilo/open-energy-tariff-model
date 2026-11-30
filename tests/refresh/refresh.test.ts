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
} from '../../src/index.ts';
import type {
  CalendarDayObservation,
  CalendarObservations,
  CalendarObservationProvider,
  ObservationCache,
  ObservationSource,
  ObservationStatus,
  ObservationStore,
  ProjectionSubscription,
  RefreshStateStore,
  RefreshTempoProjectionsInput,
  TariffDayRange,
} from '../../src/index.ts';
import { readFixture } from '../support/fixtures.ts';

const calendar = readFixture(
  'calendars',
  'fr-tempo-2026-03-22_2026-04-05.json',
) as CalendarObservations;
const gladysFile = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');

const authoritative: ObservationSource = {
  id: 'authoritative-test',
  authority: 'AUTHORITATIVE',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};
const mirror: ObservationSource = { ...authoritative, id: 'mirror-test', authority: 'MIRROR' };

const range: TariffDayRange = { fromTariffDay: '2026-03-30', toTariffDay: '2026-04-03' };

interface DaySpec {
  status?: ObservationStatus;
  value?: string;
  publishedAt?: string;
}

/**
 * A source answering the fixture colours of `range`, published the day
 * before at 09:40Z. `days` overrides or (with `null`) removes a day;
 * `restamp` moves every `publishedAt` by one day, like Jour Tempo's
 * collection date, without changing any value.
 */
function provider(
  source: ObservationSource,
  days: Record<string, DaySpec | null> = {},
  { retrievedAt = '2026-04-01T08:00:00Z', restamp = false } = {},
): CalendarObservationProvider {
  return {
    source,
    fetchObservations(r) {
      const observations: CalendarDayObservation[] = [];
      for (const [tariffDay, colour] of Object.entries(calendar.days)) {
        if (tariffDay < r.fromTariffDay || tariffDay >= r.toTariffDay) continue;
        const spec = days[tariffDay];
        if (spec === null) continue;
        const status = spec?.status ?? 'CONFIRMED';
        const dayBefore = Temporal.PlainDate.from(tariffDay)
          .subtract({ days: restamp ? 0 : 1 })
          .toString();
        observations.push({
          calendar: 'FR_TEMPO',
          tariffDay,
          status,
          ...(status === 'UNKNOWN' ? {} : { value: spec?.value ?? colour }),
          source,
          publishedAt: spec?.publishedAt ?? `${dayBefore}T09:40:00Z`,
          retrievedAt,
        });
      }
      return Promise.resolve({
        ok: true,
        notModified: false,
        snapshot: {
          calendar: 'FR_TEMPO',
          timeZone: 'Europe/Paris',
          source,
          retrievedAt,
          days: observations,
          findings: [],
        },
      });
    },
  };
}

function cacheOf(
  p: CalendarObservationProvider,
  store: ObservationStore,
  now = '2026-04-01T08:00:00Z',
): ObservationCache {
  return createObservationCache({
    providers: [p],
    store,
    now: () => now,
    policy: { minRefreshIntervalSeconds: 300, maxAgeSeconds: 6 * 3600 },
  });
}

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

function run(
  cache: ObservationCache,
  state: RefreshStateStore,
  overrides: Partial<RefreshTempoProjectionsInput> = {},
) {
  return refreshTempoProjections({
    cache,
    range,
    subscriptions: [early],
    acceptMirror: false,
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

    test('rejects a state file of another version instead of resetting it', async () => {
      const statePath = join(directory, 'refresh-state.json');
      const store = new JsonFileRefreshStateStore(statePath);
      await store.save({ version: 2 } as never);
      await expect(store.load()).rejects.toThrow(/version 2/);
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
