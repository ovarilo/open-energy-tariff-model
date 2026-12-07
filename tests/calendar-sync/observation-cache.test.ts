import { describe, expect, test } from 'vite-plus/test';
import {
  confirmedCalendarObservations,
  createObservationCache,
  MemoryObservationStore,
} from '../../src/index.ts';
import type {
  CalendarDayObservation,
  CalendarObservationProvider,
  CalendarObservationSnapshot,
  ObservationCachePolicy,
  ObservationFinding,
  ObservationSource,
  ObservationStore,
  ProviderFailure,
  ProviderResult,
  TariffDayRange,
} from '../../src/index.ts';
import { authority, mirror } from '../support/observation-sources.ts';

const range: TariffDayRange = { fromTariffDay: '2026-11-28', toTariffDay: '2026-11-30' };
const policy = { minRefreshIntervalSeconds: 600, maxAgeSeconds: 3600 };

const clock = { value: '2026-11-30T08:00:00Z' };
const now = () => clock.value;

function makeCache(
  providers: readonly CalendarObservationProvider[],
  options: { readonly store?: ObservationStore; readonly policy?: ObservationCachePolicy } = {},
) {
  return createObservationCache({
    providers,
    store: options.store ?? new MemoryObservationStore(),
    now,
    policy: options.policy ?? policy,
  });
}

interface Answer {
  readonly values: Readonly<Record<string, string | undefined>>;
  readonly publishedAt?: string;
  readonly sourceRevision?: string;
  readonly expiresAt?: string;
  /** Stamped on each day, as the Jour Tempo provider does with its expiry. */
  readonly dayExpiresAt?: string;
}

/** Fake provider answering from a script of answers or failures, counting calls. */
function scriptedProvider(source: ObservationSource, script: (Answer | ProviderFailure)[]) {
  let calls = 0;
  const provider: CalendarObservationProvider & { readonly calls: () => number } = {
    source,
    calls: () => calls,
    fetchObservations(requested: TariffDayRange): Promise<ProviderResult> {
      const step = script[Math.min(calls, script.length - 1)]!;
      calls += 1;
      if ('code' in step) return Promise.resolve({ ok: false, failure: step });
      const retrievedAt = clock.value;
      const days: CalendarDayObservation[] = Object.entries(step.values)
        .filter(([day]) => day >= requested.fromTariffDay && day < requested.toTariffDay)
        .map(([tariffDay, value]) => ({
          calendar: 'FR_TEMPO',
          tariffDay,
          ...(value === undefined ? { status: 'UNKNOWN' } : { status: 'CONFIRMED', value }),
          source,
          retrievedAt,
          ...(step.publishedAt === undefined ? {} : { publishedAt: step.publishedAt }),
          ...(step.sourceRevision === undefined ? {} : { sourceRevision: step.sourceRevision }),
          ...(step.dayExpiresAt === undefined ? {} : { expiresAt: step.dayExpiresAt }),
        }));
      return Promise.resolve({
        ok: true,
        notModified: false,
        snapshot: {
          calendar: 'FR_TEMPO',
          timeZone: 'Europe/Paris',
          source,
          retrievedAt,
          ...(step.expiresAt === undefined ? {} : { expiresAt: step.expiresAt }),
          days,
          findings: [],
        },
      });
    },
  };
  return provider;
}

const failure: ProviderFailure = {
  code: 'server_error',
  status: 503,
  message: 'down',
  attempts: 3,
};

function valuesOf(days: readonly CalendarDayObservation[] | undefined) {
  return Object.fromEntries((days ?? []).map((d) => [d.tariffDay, d.value ?? d.status]));
}

describe('createObservationCache', () => {
  test('refresh stores the provider snapshot and current() answers it without a call', async () => {
    clock.value = '2026-11-30T08:00:00Z';
    const provider = scriptedProvider(mirror, [
      { values: { '2026-11-28': 'BLUE', '2026-11-29': 'RED' } },
    ]);
    const store = new MemoryObservationStore();
    const cache = makeCache([provider], { store });

    const result = await cache.refresh(range);

    expect(result.failures).toEqual([]);
    expect(valuesOf(result.snapshot?.days)).toEqual({ '2026-11-28': 'BLUE', '2026-11-29': 'RED' });
    expect(valuesOf((await cache.current(range))?.days)).toEqual({
      '2026-11-28': 'BLUE',
      '2026-11-29': 'RED',
    });
    expect(provider.calls()).toBe(1);
    expect((await store.load())?.version).toBe(1);
  });

  test('current() is undefined while nothing is stored', async () => {
    const cache = makeCache([scriptedProvider(mirror, [{ values: {} }])]);
    expect(await cache.current(range)).toBeUndefined();
  });

  test('skips the network while fresh and within the refresh interval, unless forced', async () => {
    clock.value = '2026-11-30T08:00:00Z';
    const provider = scriptedProvider(mirror, [
      { values: { '2026-11-28': 'BLUE', '2026-11-29': 'RED' } },
    ]);
    const cache = makeCache([provider]);
    await cache.refresh(range);

    clock.value = '2026-11-30T08:05:00Z';
    const skipped = await cache.refresh(range);
    expect(provider.calls()).toBe(1);
    expect(skipped.skipped).toEqual(['mirror-test']);
    expect(valuesOf(skipped.snapshot?.days)).toEqual({ '2026-11-28': 'BLUE', '2026-11-29': 'RED' });

    await cache.refresh(range, { force: true });
    expect(provider.calls()).toBe(2);
  });

  test('fetches again once the refresh interval has elapsed', async () => {
    clock.value = '2026-11-30T08:00:00Z';
    const provider = scriptedProvider(mirror, [{ values: { '2026-11-28': 'BLUE' } }]);
    const cache = makeCache([provider]);
    await cache.refresh(range);
    clock.value = '2026-11-30T08:11:00Z';
    await cache.refresh(range);
    expect(provider.calls()).toBe(2);
  });

  test('fetches again within the interval when the stored snapshot is stale', async () => {
    clock.value = '2026-11-30T08:00:00Z';
    const provider = scriptedProvider(mirror, [
      { values: { '2026-11-28': 'BLUE' }, expiresAt: '2026-11-30T08:01:00Z' },
    ]);
    const cache = makeCache([provider]);
    await cache.refresh(range);
    clock.value = '2026-11-30T08:02:00Z';
    await cache.refresh(range);
    expect(provider.calls()).toBe(2);
  });

  test('fetches again within the interval when the range is not covered by the store', async () => {
    clock.value = '2026-11-30T08:00:00Z';
    const provider = scriptedProvider(mirror, [
      { values: { '2026-11-27': 'WHITE', '2026-11-28': 'BLUE', '2026-11-29': 'RED' } },
    ]);
    const cache = makeCache([provider]);
    await cache.refresh(range);
    clock.value = '2026-11-30T08:01:00Z';
    const wider = await cache.refresh({ fromTariffDay: '2026-11-27', toTariffDay: '2026-11-30' });
    expect(provider.calls()).toBe(2);
    expect(valuesOf(wider.snapshot?.days)).toEqual({
      '2026-11-27': 'WHITE',
      '2026-11-28': 'BLUE',
      '2026-11-29': 'RED',
    });
  });

  test('a provider failure returns the last good snapshot with the failure and keeps it stored', async () => {
    clock.value = '2026-11-30T08:00:00Z';
    const provider = scriptedProvider(mirror, [
      { values: { '2026-11-28': 'BLUE', '2026-11-29': 'RED' } },
      failure,
    ]);
    const store = new MemoryObservationStore();
    const cache = makeCache([provider], { store });
    await cache.refresh(range);

    clock.value = '2026-11-30T09:00:00Z';
    const failed = await cache.refresh(range, { force: true });

    expect(failed.failures).toEqual([{ sourceId: 'mirror-test', failure }]);
    expect(valuesOf(failed.snapshot?.days)).toEqual({ '2026-11-28': 'BLUE', '2026-11-29': 'RED' });
    expect(valuesOf((await cache.current(range))?.days)).toEqual({
      '2026-11-28': 'BLUE',
      '2026-11-29': 'RED',
    });
    const stored = await store.load();
    expect(stored?.sources['mirror-test']?.lastAttemptAt).toBe('2026-11-30T09:00:00Z');
    expect(stored?.sources['mirror-test']?.lastFailure).toEqual(failure);
  });

  test('a failure with nothing stored returns no snapshot, never invented days', async () => {
    const cache = makeCache([scriptedProvider(mirror, [failure])]);
    const result = await cache.refresh(range);
    expect(result.snapshot).toBeUndefined();
    expect(result.failures).toHaveLength(1);
  });

  test('one failing provider keeps its last good days while another updates', async () => {
    clock.value = '2026-11-30T08:00:00Z';
    const failing = scriptedProvider(authority, [{ values: { '2026-11-28': 'BLUE' } }, failure]);
    const working = scriptedProvider(mirror, [
      { values: { '2026-11-29': 'RED' } },
      { values: { '2026-11-29': 'RED', '2026-11-28': 'BLUE' } },
    ]);
    const cache = makeCache([failing, working]);
    await cache.refresh(range);
    clock.value = '2026-11-30T09:00:00Z';
    const result = await cache.refresh(range, { force: true });

    expect(result.failures.map((f) => f.sourceId)).toEqual(['authority-test']);
    const day28 = result.snapshot?.days.find((d) => d.tariffDay === '2026-11-28');
    expect(day28?.source.id).toBe('authority-test');
    expect(valuesOf(result.snapshot?.days)).toEqual({ '2026-11-28': 'BLUE', '2026-11-29': 'RED' });
  });

  describe('after a failure', () => {
    async function staleThenFailing(failed: ProviderFailure) {
      clock.value = '2026-11-30T08:00:00Z';
      const provider = scriptedProvider(mirror, [
        { values: { '2026-11-28': 'BLUE', '2026-11-29': 'RED' } },
        failed,
      ]);
      const cache = makeCache([provider]);
      await cache.refresh(range);
      // 2 h later the stored snapshot is stale (maxAgeSeconds 3600).
      clock.value = '2026-11-30T10:00:00Z';
      await cache.refresh(range);
      expect(provider.calls()).toBe(2);
      return { provider, cache };
    }

    test('a stale cache does not call a failing source again within the refresh interval', async () => {
      const { provider, cache } = await staleThenFailing(failure);

      clock.value = '2026-11-30T10:05:00Z';
      const result = await cache.refresh(range);

      expect(provider.calls()).toBe(2);
      expect(result.skipped).toEqual(['mirror-test']);
      expect(result.failures).toEqual([{ sourceId: 'mirror-test', failure }]);
      expect(valuesOf(result.snapshot?.days)).toEqual({
        '2026-11-28': 'BLUE',
        '2026-11-29': 'RED',
      });

      clock.value = '2026-11-30T10:10:00Z';
      await cache.refresh(range);
      expect(provider.calls()).toBe(3);
    });

    test('a rate_limited failure is not retried before its retryAfterSeconds elapses', async () => {
      const rateLimited: ProviderFailure = {
        code: 'rate_limited',
        status: 429,
        message: 'slow down',
        attempts: 1,
        retryAfterSeconds: 1800,
      };
      const { provider, cache } = await staleThenFailing(rateLimited);

      clock.value = '2026-11-30T10:20:00Z';
      const result = await cache.refresh(range);
      expect(provider.calls()).toBe(2);
      expect(result.failures).toEqual([{ sourceId: 'mirror-test', failure: rateLimited }]);

      clock.value = '2026-11-30T10:30:00Z';
      await cache.refresh(range);
      expect(provider.calls()).toBe(3);
    });

    test('a huge retryAfterSeconds is clamped to maxRetryAfterSeconds (6 h by default)', async () => {
      const rateLimited: ProviderFailure = {
        code: 'rate_limited',
        status: 429,
        message: 'slow down',
        attempts: 1,
        retryAfterSeconds: 1e15,
      };
      const { provider, cache } = await staleThenFailing(rateLimited);

      clock.value = '2026-11-30T15:59:00Z';
      const held = await cache.refresh(range);
      expect(provider.calls()).toBe(2);
      expect(held.skipped).toEqual(['mirror-test']);

      clock.value = '2026-11-30T16:00:00Z';
      await cache.refresh(range);
      expect(provider.calls()).toBe(3);
    });

    test('maxRetryAfterSeconds in the policy sets the clamp', async () => {
      clock.value = '2026-11-30T08:00:00Z';
      const provider = scriptedProvider(mirror, [
        { ...failure, code: 'rate_limited', status: 429, retryAfterSeconds: 7200 },
      ]);
      const cache = makeCache([provider], { policy: { ...policy, maxRetryAfterSeconds: 1200 } });
      await cache.refresh(range);
      clock.value = '2026-11-30T08:19:00Z';
      await cache.refresh(range);
      expect(provider.calls()).toBe(1);
      clock.value = '2026-11-30T08:20:00Z';
      await cache.refresh(range);
      expect(provider.calls()).toBe(2);
    });

    test.each([
      ['NaN', Number.NaN],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['negative', -3600],
      ['a string', '3600'],
    ])(
      'an invalid retryAfterSeconds (%s) is ignored: the refresh interval applies',
      async (_name, value) => {
        const odd = { ...failure, retryAfterSeconds: value } as unknown as ProviderFailure;
        const { provider, cache } = await staleThenFailing(odd);

        clock.value = '2026-11-30T10:09:00Z';
        await cache.refresh(range);
        expect(provider.calls()).toBe(2);
        clock.value = '2026-11-30T10:10:00Z';
        await cache.refresh(range);
        expect(provider.calls()).toBe(3);
      },
    );

    test('force still calls a source that failed within the refresh interval', async () => {
      const { provider, cache } = await staleThenFailing(failure);
      clock.value = '2026-11-30T10:01:00Z';
      await cache.refresh(range, { force: true });
      expect(provider.calls()).toBe(3);
    });
  });

  describe('corrupted stored state', () => {
    /** Stores one good answer, then rewrites the stored source state. */
    async function storedThenCorrupted(
      corrupt: (source: Record<string, unknown>) => Record<string, unknown>,
    ) {
      clock.value = '2026-11-30T08:00:00Z';
      const provider = scriptedProvider(mirror, [
        { values: { '2026-11-28': 'BLUE', '2026-11-29': 'RED' } },
      ]);
      const store = new MemoryObservationStore();
      const cache = makeCache([provider], { store });
      await cache.refresh(range);
      const state = (await store.load())!;
      const source = state.sources['mirror-test'] as unknown as Record<string, unknown>;
      await store.save({
        ...state,
        sources: { 'mirror-test': corrupt(source) as never },
      });
      return { provider, cache };
    }

    test('an invalid lastAttemptAt does not throw and lets the source be called', async () => {
      const { provider, cache } = await storedThenCorrupted((s) => ({
        ...s,
        lastAttemptAt: 'not-an-instant',
        lastFailure: failure,
      }));
      clock.value = '2026-11-30T08:01:00Z';

      const result = await cache.refresh(range);

      expect(provider.calls()).toBe(2);
      expect(result.failures).toEqual([]);
      expect(valuesOf(result.snapshot?.days)).toEqual({
        '2026-11-28': 'BLUE',
        '2026-11-29': 'RED',
      });
      expect(valuesOf((await cache.current(range))?.days)).toEqual({
        '2026-11-28': 'BLUE',
        '2026-11-29': 'RED',
      });
    });

    test('an invalid lastAttemptAt without a failure does not throw on fresh data', async () => {
      const { provider, cache } = await storedThenCorrupted((s) => ({
        ...s,
        lastAttemptAt: 42,
      }));
      clock.value = '2026-11-30T08:01:00Z';
      await expect(cache.refresh(range)).resolves.toMatchObject({ failures: [] });
      expect(provider.calls()).toBe(2);
    });

    test('a stored retryAfterSeconds out of Temporal range does not throw', async () => {
      const { provider, cache } = await storedThenCorrupted((s) => ({
        ...s,
        lastFailure: { ...failure, retryAfterSeconds: 1e300 },
      }));
      clock.value = '2026-11-30T08:05:00Z';
      const held = await cache.refresh(range);
      expect(held.skipped).toEqual(['mirror-test']);
      expect(provider.calls()).toBe(1);

      clock.value = '2026-11-30T14:00:00Z';
      await cache.refresh(range);
      expect(provider.calls()).toBe(2);
    });
  });

  describe('inconsistent provider answers', () => {
    /** Wraps a scripted provider and rewrites the snapshot of its n-th call (0-based). */
    function rewriting(
      inner: ReturnType<typeof scriptedProvider>,
      callIndex: number,
      rewrite: (s: CalendarObservationSnapshot) => CalendarObservationSnapshot,
    ): CalendarObservationProvider {
      return {
        source: inner.source,
        async fetchObservations(requested) {
          const index = inner.calls();
          const result = await inner.fetchObservations(requested);
          return result.ok && index === callIndex
            ? { ...result, snapshot: rewrite(result.snapshot) }
            : result;
        },
      };
    }

    const cases: [string, (s: CalendarObservationSnapshot) => CalendarObservationSnapshot][] = [
      ['another calendar', (s) => ({ ...s, calendar: 'OTHER' })],
      ['another time zone', (s) => ({ ...s, timeZone: 'UTC' })],
      ['another source id', (s) => ({ ...s, source: authority })],
      [
        'a day outside the requested range',
        (s) => ({ ...s, days: s.days.map((d) => ({ ...d, tariffDay: '2026-12-25' })) }),
      ],
    ];

    for (const [name, rewrite] of cases) {
      test(`an answer with ${name} is an invalid_response failure and is not stored`, async () => {
        clock.value = '2026-11-30T08:00:00Z';
        const inner = scriptedProvider(mirror, [
          { values: { '2026-11-28': 'BLUE', '2026-11-29': 'RED' } },
          { values: { '2026-11-28': 'WHITE', '2026-11-29': 'WHITE' } },
        ]);
        const store = new MemoryObservationStore();
        const cache = makeCache([rewriting(inner, 1, rewrite)], { store });
        await cache.refresh(range);
        const before = (await store.load())?.sources['mirror-test']?.lastGood;

        clock.value = '2026-11-30T09:00:00Z';
        const result = await cache.refresh(range, { force: true });

        expect(result.failures.map((f) => [f.sourceId, f.failure.code])).toEqual([
          ['mirror-test', 'invalid_response'],
        ]);
        expect(valuesOf(result.snapshot?.days)).toEqual({
          '2026-11-28': 'BLUE',
          '2026-11-29': 'RED',
        });
        const stored = (await store.load())?.sources['mirror-test'];
        expect(stored?.lastGood).toEqual(before);
        expect(stored?.lastFailure?.code).toBe('invalid_response');
        expect(valuesOf((await cache.current(range))?.days)).toEqual({
          '2026-11-28': 'BLUE',
          '2026-11-29': 'RED',
        });
      });
    }

    test('a first answer whose calendar differs from another source is not stored', async () => {
      clock.value = '2026-11-30T08:00:00Z';
      const first = scriptedProvider(mirror, [{ values: { '2026-11-28': 'BLUE' } }]);
      const other = rewriting(
        scriptedProvider(authority, [{ values: { '2026-11-29': 'RED' } }]),
        0,
        (s) => ({
          ...s,
          timeZone: 'UTC',
        }),
      );
      const cache = makeCache([first, other]);
      const result = await cache.refresh(range);
      expect(result.failures.map((f) => [f.sourceId, f.failure.code])).toEqual([
        ['authority-test', 'invalid_response'],
      ]);
      expect(valuesOf((await cache.current(range))?.days)).toEqual({ '2026-11-28': 'BLUE' });
    });
  });

  test('findings of days the new answer does not cover are kept', async () => {
    clock.value = '2026-11-30T08:00:00Z';
    const inner = scriptedProvider(mirror, [
      { values: { '2026-11-28': 'BLUE', '2026-11-29': 'RED' } },
      { values: { '2026-11-29': 'RED' } },
    ]);
    const findingsByCall: ObservationFinding[][] = [
      [
        { code: 'UNEXPECTED_VALUE', tariffDay: '2026-11-28', detail: 'old 28' },
        { code: 'UNEXPECTED_VALUE', tariffDay: '2026-11-29', detail: 'old 29' },
        { code: 'UNEXPECTED_VALUE', detail: 'old global' },
      ],
      [
        { code: 'UNEXPECTED_VALUE', tariffDay: '2026-11-29', detail: 'new 29' },
        { code: 'UNEXPECTED_VALUE', detail: 'new global' },
      ],
    ];
    const provider: CalendarObservationProvider = {
      source: mirror,
      async fetchObservations(requested) {
        const index = inner.calls();
        const result = await inner.fetchObservations(requested);
        return result.ok
          ? { ...result, snapshot: { ...result.snapshot, findings: findingsByCall[index]! } }
          : result;
      },
    };
    const cache = makeCache([provider]);
    await cache.refresh(range);
    clock.value = '2026-11-30T09:00:00Z';
    const result = await cache.refresh(
      { fromTariffDay: '2026-11-29', toTariffDay: '2026-11-30' },
      {
        force: true,
      },
    );
    expect(result.snapshot?.findings.map((f) => f.detail)).toEqual(['new 29', 'new global']);

    const all = await cache.current(range);
    expect(all?.findings.map((f) => f.detail).sort()).toEqual(['new 29', 'new global', 'old 28']);
  });

  describe('corrections', () => {
    async function twoRefreshes(first: Answer, second: Answer) {
      clock.value = '2026-11-30T08:00:00Z';
      const provider = scriptedProvider(mirror, [first, second]);
      const store = new MemoryObservationStore();
      const cache = makeCache([provider], { store });
      await cache.refresh(range);
      clock.value = '2026-11-30T09:00:00Z';
      const result = await cache.refresh(range, { force: true });
      const day = (await store.load())?.sources['mirror-test']?.lastGood?.days['2026-11-28'];
      return { result, day };
    }

    test('an identical value and publishedAt add no revision, whatever retrievedAt', async () => {
      const answer = { values: { '2026-11-28': 'BLUE' }, publishedAt: '2026-11-27T11:00:00+01:00' };
      const { day } = await twoRefreshes(answer, answer);
      expect(day?.history).toEqual([]);
      expect(day?.current.retrievedAt).toBe('2026-11-30T09:00:00Z');
    });

    test('a changed value becomes a new revision and keeps the previous one in history', async () => {
      const { result, day } = await twoRefreshes(
        { values: { '2026-11-28': 'BLUE' }, publishedAt: '2026-11-27T11:00:00+01:00' },
        { values: { '2026-11-28': 'WHITE' }, publishedAt: '2026-11-27T11:00:00+01:00' },
      );
      expect(day?.current.value).toBe('WHITE');
      expect(day?.history.map((h) => [h.value, h.retrievedAt])).toEqual([
        ['BLUE', '2026-11-30T08:00:00Z'],
      ]);
      expect(valuesOf(result.snapshot?.days)['2026-11-28']).toBe('WHITE');
    });

    test('a changed publishedAt or sourceRevision alone adds no revision and keeps the first ones', async () => {
      // Jour Tempo's publishedAt is its daily collection time, its revision the ETag.
      const { result, day } = await twoRefreshes(
        {
          values: { '2026-11-28': 'BLUE' },
          publishedAt: '2026-11-27T11:00:00+01:00',
          sourceRevision: '"etag-1"',
        },
        {
          values: { '2026-11-28': 'BLUE' },
          publishedAt: '2026-11-28T11:00:00+01:00',
          sourceRevision: '"etag-2"',
        },
      );
      expect(day?.history).toEqual([]);
      expect(day?.current.publishedAt).toBe('2026-11-27T11:00:00+01:00');
      expect(day?.current.sourceRevision).toBe('"etag-1"');
      // The retrieval time still follows the latest answer, so freshness holds.
      expect(day?.current.retrievedAt).toBe('2026-11-30T09:00:00Z');
      const served = result.snapshot?.days.find((d) => d.tariffDay === '2026-11-28');
      expect(served?.publishedAt).toBe('2026-11-27T11:00:00+01:00');
    });

    test('a corrected value with a later publishedAt becomes a new revision', async () => {
      const { day } = await twoRefreshes(
        { values: { '2026-11-28': 'BLUE' }, publishedAt: '2026-11-27T11:00:00+01:00' },
        { values: { '2026-11-28': 'WHITE' }, publishedAt: '2026-11-28T11:00:00+01:00' },
      );
      expect(day?.current.value).toBe('WHITE');
      expect(day?.current.publishedAt).toBe('2026-11-28T11:00:00+01:00');
      expect(day?.history.map((h) => [h.value, h.publishedAt])).toEqual([
        ['BLUE', '2026-11-27T11:00:00+01:00'],
      ]);
    });

    test('a status change from UNKNOWN to CONFIRMED becomes a new revision', async () => {
      const { day } = await twoRefreshes(
        { values: { '2026-11-28': undefined }, publishedAt: '2026-11-27T11:00:00+01:00' },
        { values: { '2026-11-28': 'RED' }, publishedAt: '2026-11-27T11:00:00+01:00' },
      );
      expect(day?.current.status).toBe('CONFIRMED');
      expect(day?.current.value).toBe('RED');
      expect(day?.history.map((h) => h.status)).toEqual(['UNKNOWN']);
    });

    test('history is append-only across successive corrections', async () => {
      clock.value = '2026-11-30T08:00:00Z';
      const provider = scriptedProvider(mirror, [
        { values: { '2026-11-28': undefined } },
        { values: { '2026-11-28': 'BLUE' } },
        { values: { '2026-11-28': 'RED' } },
      ]);
      const store = new MemoryObservationStore();
      const cache = makeCache([provider], { store });
      for (const at of ['08:00', '09:00', '10:00']) {
        clock.value = `2026-11-30T${at}:00Z`;
        await cache.refresh(range, { force: true });
      }
      const day = (await store.load())?.sources['mirror-test']?.lastGood?.days['2026-11-28'];
      expect(day?.current.value).toBe('RED');
      expect(day?.history.map((h) => h.value ?? h.status)).toEqual(['UNKNOWN', 'BLUE']);
    });
  });

  describe('duplicate observations of one day in one answer', () => {
    /** Fake provider answering the given days as they are, duplicates included. */
    function providerOf(
      days: readonly [string, string | undefined][],
    ): CalendarObservationProvider {
      return {
        source: mirror,
        fetchObservations: () =>
          Promise.resolve({
            ok: true,
            notModified: false,
            snapshot: {
              calendar: 'FR_TEMPO',
              timeZone: 'Europe/Paris',
              source: mirror,
              retrievedAt: clock.value,
              days: days.map(([tariffDay, value]) => ({
                calendar: 'FR_TEMPO',
                tariffDay,
                ...(value === undefined ? { status: 'UNKNOWN' } : { status: 'CONFIRMED', value }),
                source: mirror,
                retrievedAt: clock.value,
              })),
              findings: [],
            },
          }),
      };
    }

    test('contradictory ones make the day UNKNOWN with a DUPLICATE_OBSERVATION finding', async () => {
      clock.value = '2026-11-30T08:00:00Z';
      const store = new MemoryObservationStore();
      const cache = makeCache(
        [
          providerOf([
            ['2026-11-28', 'BLUE'],
            ['2026-11-29', 'WHITE'],
            ['2026-11-28', 'RED'],
          ]),
        ],
        { store },
      );

      const result = await cache.refresh(range);

      expect(valuesOf(result.snapshot?.days)).toEqual({
        '2026-11-28': 'UNKNOWN',
        '2026-11-29': 'WHITE',
      });
      expect(result.snapshot?.findings).toEqual([
        expect.objectContaining({ code: 'DUPLICATE_OBSERVATION', tariffDay: '2026-11-28' }),
      ]);
      const day = (await store.load())?.sources['mirror-test']?.lastGood?.days['2026-11-28'];
      expect(day?.current.status).toBe('UNKNOWN');
      expect(day?.current.value).toBeUndefined();
    });

    test('a status that differs is contradictory too', async () => {
      clock.value = '2026-11-30T08:00:00Z';
      const result = await makeCache([
        providerOf([
          ['2026-11-28', undefined],
          ['2026-11-28', 'BLUE'],
        ]),
      ]).refresh(range);

      expect(valuesOf(result.snapshot?.days)).toEqual({ '2026-11-28': 'UNKNOWN' });
      expect(result.snapshot?.findings.map((f) => f.code)).toEqual(['DUPLICATE_OBSERVATION']);
    });

    test('identical ones collapse to one observation', async () => {
      clock.value = '2026-11-30T08:00:00Z';
      const result = await makeCache([
        providerOf([
          ['2026-11-28', 'BLUE'],
          ['2026-11-28', 'BLUE'],
        ]),
      ]).refresh(range);

      expect(result.snapshot?.days.map((d) => d.value)).toEqual(['BLUE']);
      expect(result.snapshot?.findings).toEqual([]);
    });
  });

  describe('sources no longer configured', () => {
    test('take no part in the merge, and their stored history is kept', async () => {
      clock.value = '2026-11-30T08:00:00Z';
      const store = new MemoryObservationStore();
      await makeCache(
        [
          scriptedProvider(authority, [{ values: { '2026-11-28': 'BLUE' } }]),
          scriptedProvider(mirror, [{ values: { '2026-11-28': 'RED', '2026-11-29': 'WHITE' } }]),
        ],
        { store },
      ).refresh(range);
      const stored = (await store.load())?.sources['mirror-test'];
      expect(stored?.lastGood).toBeDefined();

      clock.value = '2026-11-30T09:00:00Z';
      const cache = makeCache(
        [scriptedProvider(authority, [{ values: { '2026-11-28': 'BLUE' } }])],
        { store },
      );
      expect(valuesOf((await cache.current(range))?.days)).toEqual({ '2026-11-28': 'BLUE' });
      const result = await cache.refresh(range, { force: true });

      expect(valuesOf(result.snapshot?.days)).toEqual({ '2026-11-28': 'BLUE' });
      expect(result.snapshot?.findings).toEqual([]);
      expect((await store.load())?.sources['mirror-test']).toEqual(stored);
    });
  });

  describe('per-day freshness of a projection', () => {
    // At 2026-11-29T10:00Z (11:00 Paris) the current tariff day is 2026-11-29.
    const project = (snapshot: CalendarObservationSnapshot | undefined) =>
      confirmedCalendarObservations(snapshot!, {
        freshness: {
          mode: 'projection',
          now: clock.value,
          policy: { maxAgeSeconds: policy.maxAgeSeconds },
          dayStartsAt: '06:00',
        },
      });

    test.each([
      ['with its own expiry', '2026-11-29T12:00:00Z'],
      ['without any expiry', undefined],
    ])(
      'a failing mirror does not make the refreshed authoritative days stale (%s)',
      async (_label, authorityExpiresAt) => {
        const values = { '2026-11-28': 'BLUE', '2026-11-29': 'RED' };
        const rte = scriptedProvider(authority, [
          {
            values,
            ...(authorityExpiresAt === undefined ? {} : { expiresAt: authorityExpiresAt }),
          },
        ]);
        const jourtempo = scriptedProvider(mirror, [
          { values, expiresAt: '2026-11-29T09:00:00Z' },
          failure,
        ]);
        const cache = makeCache([rte, jourtempo]);
        clock.value = '2026-11-29T08:00:00Z';
        await cache.refresh(range);

        // Two hours later, RTE answers again, Jour Tempo fails: its last good
        // answer is past both its expiry and the maximum age.
        clock.value = '2026-11-29T10:00:00Z';
        const result = await cache.refresh(range, { force: true });
        expect(result.failures.map((f) => f.sourceId)).toEqual(['mirror-test']);

        const projection = project(result.snapshot);
        expect(projection.freshness).toBe('STALE');
        expect(projection.excluded).toEqual([]);
        expect(valuesOf(projection.snapshot.days)).toEqual(values);
      },
    );

    test('an accepted mirror day kept for an authority gap is stale past its own expiry', async () => {
      const wider: TariffDayRange = { fromTariffDay: '2026-11-29', toTariffDay: '2026-12-01' };
      const rte = scriptedProvider(authority, [
        { values: { '2026-11-29': 'RED', '2026-11-30': undefined } },
      ]);
      const jourtempo = scriptedProvider(mirror, [
        {
          values: { '2026-11-29': 'RED', '2026-11-30': 'WHITE' },
          expiresAt: '2026-11-29T09:00:00Z',
        },
        failure,
      ]);
      const cache = makeCache([rte, jourtempo]);
      clock.value = '2026-11-29T08:00:00Z';
      await cache.refresh(wider);

      // RTE answers again but still has no value for 2026-11-30; Jour Tempo
      // fails, so its last good answer, past its expiry, fills that day.
      clock.value = '2026-11-29T10:00:00Z';
      const result = await cache.refresh(wider, { force: true });
      expect(result.failures.map((f) => f.sourceId)).toEqual(['mirror-test']);

      const projection = confirmedCalendarObservations(result.snapshot!, {
        acceptMirror: true,
        freshness: {
          mode: 'projection',
          now: clock.value,
          policy: { maxAgeSeconds: policy.maxAgeSeconds },
          dayStartsAt: '06:00',
        },
      });
      expect(projection.excluded).toEqual([{ tariffDay: '2026-11-30', reason: 'STALE' }]);
      expect(valuesOf(projection.snapshot.days)).toEqual({ '2026-11-29': 'RED' });
    });

    test('an authoritative day is still stale past its own expiry', async () => {
      const cache = makeCache([
        scriptedProvider(authority, [
          { values: { '2026-11-29': 'RED' }, expiresAt: '2026-11-29T09:30:00Z' },
        ]),
      ]);
      clock.value = '2026-11-29T09:00:00Z';
      await cache.refresh(range);
      clock.value = '2026-11-29T09:31:00Z';
      expect(project(await cache.current(range)).excluded).toEqual([
        { tariffDay: '2026-11-29', reason: 'STALE' },
      ]);
    });

    test('a stored day the source no longer returns is stale alone', async () => {
      const wider: TariffDayRange = { fromTariffDay: '2026-11-28', toTariffDay: '2026-12-01' };
      const cache = makeCache([
        scriptedProvider(authority, [
          { values: { '2026-11-28': 'BLUE', '2026-11-29': 'RED', '2026-11-30': 'WHITE' } },
          { values: { '2026-11-28': 'BLUE', '2026-11-29': 'RED' } },
        ]),
      ]);
      clock.value = '2026-11-29T08:00:00Z';
      await cache.refresh(wider);
      clock.value = '2026-11-29T10:00:00Z';
      const result = await cache.refresh(wider, { force: true });

      const projection = project(result.snapshot);
      expect(valuesOf(projection.snapshot.days)).toEqual({
        '2026-11-28': 'BLUE',
        '2026-11-29': 'RED',
      });
      expect(projection.excluded).toEqual([{ tariffDay: '2026-11-30', reason: 'STALE' }]);
    });

    test('the per-day expiry is never stored and never makes a revision', async () => {
      const store = new MemoryObservationStore();
      const cache = makeCache(
        [
          scriptedProvider(mirror, [
            {
              values: { '2026-11-28': 'BLUE' },
              expiresAt: '2026-11-30T09:00:00Z',
              dayExpiresAt: '2026-11-30T09:00:00Z',
            },
            {
              values: { '2026-11-28': 'BLUE' },
              expiresAt: '2026-11-30T10:00:00Z',
              dayExpiresAt: '2026-11-30T10:00:00Z',
            },
          ]),
        ],
        { store },
      );
      clock.value = '2026-11-30T08:00:00Z';
      await cache.refresh(range);
      clock.value = '2026-11-30T08:30:00Z';
      const result = await cache.refresh(range, { force: true });

      const stored = (await store.load())?.sources['mirror-test']?.lastGood;
      expect(stored?.expiresAt).toBe('2026-11-30T10:00:00Z');
      expect(stored?.days['2026-11-28']?.current).not.toHaveProperty('expiresAt');
      expect(stored?.days['2026-11-28']?.history).toEqual([]);
      // The returned snapshot carries the source's current expiry on each day.
      expect(result.snapshot?.days[0]?.expiresAt).toBe('2026-11-30T10:00:00Z');
    });
  });
});
