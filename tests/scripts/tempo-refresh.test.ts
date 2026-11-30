import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  DEFAULT_SUBSCRIPTIONS,
  loadSubscriptions,
  MAX_INTERVAL_SECONDS,
  MIN_INTERVAL_SECONDS,
  parseTempoRefreshArgs,
  refreshStatePath,
  runTempoRefresh,
  sampleSession,
  TEMPO_REFRESH_USAGE,
  type TempoRefreshDeps,
  type TempoRefreshOptions,
} from '../../scripts/tempo-refresh-run.ts';
import { staticFixtureProvider } from '../../scripts/tempo-live-run.ts';
import {
  createLedgerClient,
  JsonFileObservationStore,
  JsonFileRefreshStateStore,
  MemoryObservationStore,
  MemoryRefreshStateStore,
} from '../../src/index.ts';
import type {
  CalendarObservationProvider,
  CalendarObservations,
  ProjectionSubscription,
} from '../../src/index.ts';
import { fixturePath, readFixture, readJson } from '../support/fixtures.ts';
import { mirror } from '../support/observation-sources.ts';
import { type DaySpec, gladysFile, syntheticTempoProvider } from '../support/tempo-observations.ts';

/** RED, RED, WHITE. */
const early: ProjectionSubscription = {
  projectionId: 'early',
  tariffIdBase: 'syn-tempo-early',
  definitionVersion: 'v1',
  period: { fromTariffDay: '2026-03-30', toTariffDay: '2026-04-02' },
  input: { gladysFile, key: 'synthetic-tempo', kva: '6' },
  ocpi: { countryCode: 'FR', partyId: 'EXA', vatRatePercent: '20' },
};

const once: TempoRefreshOptions = {
  provider: 'jourtempo',
  acceptMirror: true,
  subscriptions: DEFAULT_SUBSCRIPTIONS,
  watch: false,
  intervalSeconds: MIN_INTERVAL_SECONDS,
};

interface Document {
  events: { type: string; change?: string; tariffDay?: string }[];
  projections: {
    projectionId: string;
    status: string;
    tariffId?: string;
    previousTariffId?: string;
    reason?: string;
    firstUnresolvedDay?: string;
    tariff?: { id: string };
  }[];
  report: { excluded: { tariffDay: string; reason: string }[] };
  samples?: {
    projectionId: string;
    tariffId: string;
    session: { start: string; end: string; powerKw: string };
    total?: { exclVat: string; inclVat: string | null } | null;
    failure?: { code: string };
  }[];
}

/** A provider whose day overrides can change between refreshes. */
function mutableProvider(days: Record<string, DaySpec | null> = {}) {
  const current = { days };
  let calls = 0;
  const provider: CalendarObservationProvider = {
    source: mirror,
    fetchObservations(range) {
      calls += 1;
      return syntheticTempoProvider(mirror, current.days).fetchObservations(range);
    },
  };
  return {
    provider,
    current,
    get calls() {
      return calls;
    },
  };
}

function harness(overrides: Partial<TempoRefreshDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  let now = Temporal.Instant.from('2026-04-01T08:00:00Z');
  const sleeps: number[] = [];
  const deps: TempoRefreshDeps = {
    provider: syntheticTempoProvider(mirror),
    store: new MemoryObservationStore(),
    state: new MemoryRefreshStateStore(),
    now: () => now.toString(),
    subscriptions: [early],
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    sleep: (ms) => {
      sleeps.push(ms);
      now = now.add({ milliseconds: ms });
      return Promise.resolve();
    },
    ...overrides,
  };
  const documents = () => out.map((line) => JSON.parse(line) as Document);
  return { deps, out, err, sleeps, documents };
}

describe('parseTempoRefreshArgs', () => {
  test('defaults to Jour Tempo, no mirror, the example subscriptions, one refresh', () => {
    expect(parseTempoRefreshArgs([])).toEqual({
      kind: 'options',
      options: {
        provider: 'jourtempo',
        acceptMirror: false,
        subscriptions: DEFAULT_SUBSCRIPTIONS,
        watch: false,
        intervalSeconds: 300,
      },
    });
  });

  test('reads every flag', () => {
    expect(
      parseTempoRefreshArgs([
        '--provider',
        'static',
        '--accept-mirror',
        '--state',
        's.json',
        '--subscriptions',
        'subs.json',
        '--watch',
        '--interval',
        '900',
        '--ledger-url',
        'http://l',
      ]),
    ).toEqual({
      kind: 'options',
      options: {
        provider: 'static',
        acceptMirror: true,
        state: 's.json',
        subscriptions: 'subs.json',
        watch: true,
        intervalSeconds: 900,
        ledgerUrl: 'http://l',
      },
    });
  });

  test('--help asks for the usage, which documents the exit codes and the state files', () => {
    expect(parseTempoRefreshArgs(['--help'])).toEqual({ kind: 'help' });
    expect(parseTempoRefreshArgs(['-h'])).toEqual({ kind: 'help' });
  });

  test('accepts the largest interval, one day', () => {
    const parsed = parseTempoRefreshArgs(['--watch', '--interval', String(MAX_INTERVAL_SECONDS)]);
    expect(MAX_INTERVAL_SECONDS).toBe(86_400);
    expect(parsed.kind === 'options' && parsed.options.intervalSeconds).toBe(86_400);
  });

  test('the usage says an unexpected error exits 1 and ends a watch', () => {
    expect(TEMPO_REFRESH_USAGE).toContain(
      '1   a Ledger sample failed or priced nothing, or an unexpected error',
    );
    expect(TEMPO_REFRESH_USAGE).toContain('an unexpected error ends the watch');
    expect(TEMPO_REFRESH_USAGE).toContain(`<= ${MAX_INTERVAL_SECONDS}`);
  });

  test.each([
    [['--bogus'], 'unknown argument --bogus.'],
    [['--state'], '--state needs a value.'],
    [['--provider', 'rte'], '--provider must be jourtempo or static, not rte.'],
    [['--interval', '600'], '--interval needs --watch.'],
    [
      ['--watch', '--interval', '299'],
      '--interval must be a whole number of seconds, at least 300',
    ],
    [
      ['--watch', '--interval', '1.5e3'],
      '--interval must be a whole number of seconds, at least 300',
    ],
    // Above 2147483 s, setTimeout overflows and fires at once: a busy loop.
    [['--watch', '--interval', '86401'], 'at most 86400'],
    [['--watch', '--interval', '2147484'], 'at most 86400'],
  ])('refuses %j', (argv, message) => {
    const parsed = parseTempoRefreshArgs(argv);
    expect(parsed.kind).toBe('error');
    expect(parsed.kind === 'error' && parsed.message).toContain(message);
  });
});

test('the refresh state sits next to the observation state, in a second file', () => {
  expect(refreshStatePath('/tmp/tempo.json')).toBe('/tmp/tempo.json.refresh.json');
});

describe('loadSubscriptions', () => {
  test('loads the example file, resolving gladysFile next to it', () => {
    const read: string[] = [];
    const loaded = loadSubscriptions(DEFAULT_SUBSCRIPTIONS, (path) => {
      read.push(path);
      return readJson(path);
    });

    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.subscriptions.map((s) => s.projectionId)).toEqual([
      'synthetic-tempo-6kva-2026-w13',
      'synthetic-tempo-6kva-2026-w14',
    ]);
    expect(loaded.subscriptions[0]?.input.gladysFile).toEqual(gladysFile);
    expect(read).toContain(fixturePath('sources', 'gladys', 'contracts-v1.synthetic-6kva.json'));
  });

  test.each([
    [[], 'holds no "subscriptions" array'],
    [{ subscriptions: [] }, 'holds no subscription'],
    [{ subscriptions: [{ projectionId: 'p' }] }, 'subscriptions[0].tariffIdBase'],
    [
      {
        subscriptions: [
          {
            projectionId: 'p',
            tariffIdBase: 'b',
            definitionVersion: 'v1',
            period: { fromTariffDay: '2026-03-30', toTariffDay: '2026-04-02' },
            input: { gladysFile: 'g.json', key: 'k', kva: '6' },
            ocpi: { countryCode: 'FR', partyId: 'EXA', vatRatePercent: 20 },
          },
        ],
      },
      'subscriptions[0].ocpi.vatRatePercent',
    ],
  ])('refuses %j', (document, message) => {
    const loaded = loadSubscriptions('/x/subs.json', (path) =>
      path === '/x/subs.json' ? document : gladysFile,
    );
    expect(loaded.ok).toBe(false);
    expect(!loaded.ok && loaded.message).toContain(message);
  });

  test('reports an unreadable file instead of throwing', () => {
    const loaded = loadSubscriptions('/x/missing.json', () => {
      throw new Error('ENOENT');
    });
    expect(loaded).toEqual({ ok: false, message: 'cannot read /x/missing.json: ENOENT' });
  });
});

describe('runTempoRefresh: one refresh', () => {
  test('prints one JSON document { events, projections, report } and exits 0', async () => {
    const { deps, out, documents } = harness();

    expect(await runTempoRefresh(once, deps)).toBe(0);

    expect(out).toHaveLength(1);
    const [document] = documents();
    expect(Object.keys(document!)).toEqual(['events', 'projections', 'report']);
    expect(document!.events.map((e) => e.type)).toEqual([
      'calendar.updated',
      'calendar.updated',
      'calendar.updated',
      'projection.updated',
    ]);
    const [projection] = document!.projections;
    expect(projection).toMatchObject({ projectionId: 'early', status: 'PUBLISHED' });
    expect(projection?.tariff?.id).toBe(projection?.tariffId);
    // The schedule only serves Ledger pricing: it is not printed.
    expect('schedule' in projection!).toBe(false);
  });

  test('a restart on the same state files emits nothing new', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'eto-tempo-refresh-'));
    try {
      const statePath = join(directory, 'tempo.json');
      const stores = () => ({
        store: new JsonFileObservationStore(statePath),
        state: new JsonFileRefreshStateStore(refreshStatePath(statePath)),
      });
      const first = harness(stores());
      expect(await runTempoRefresh(once, first.deps)).toBe(0);
      const published = first.documents()[0]!.projections[0]!.tariffId;

      // Later than the cache's minimum interval: the source is called again.
      const second = harness({ ...stores(), now: () => '2026-04-01T09:00:00Z' });
      expect(await runTempoRefresh(once, second.deps)).toBe(0);

      const [document] = second.documents();
      expect(document!.events).toEqual([]);
      expect(document!.projections[0]).toMatchObject({ status: 'UNCHANGED', tariffId: published });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('a mirror without --accept-mirror publishes nothing, exits 2 and says why', async () => {
    const { deps, err, documents } = harness();

    expect(await runTempoRefresh({ ...once, acceptMirror: false }, deps)).toBe(2);

    const [projection] = documents()[0]!.projections;
    expect(projection).toMatchObject({ status: 'UNSUPPORTED', reason: 'MIRROR_NOT_ACCEPTED' });
    expect(projection?.tariff).toBeUndefined();
    expect(err.join('\n')).toContain('--accept-mirror');
  });

  test.each([
    ['UNKNOWN', { status: 'UNKNOWN' } as DaySpec],
    ['PROVISIONAL', { status: 'PROVISIONAL' } as DaySpec],
    ['missing', null],
  ])('a %s day publishes nothing and exits 2', async (_name, spec) => {
    const { deps, documents } = harness({
      provider: syntheticTempoProvider(mirror, { '2026-03-31': spec }),
    });

    expect(await runTempoRefresh(once, deps)).toBe(2);

    const [projection] = documents()[0]!.projections;
    expect(projection).toMatchObject({ status: 'UNSUPPORTED', firstUnresolvedDay: '2026-03-31' });
    expect(projection?.tariff).toBeUndefined();
    expect(documents()[0]!.events.some((e) => e.type === 'projection.updated')).toBe(false);
  });

  test('without any observation and no cache, publishes nothing and exits 2', async () => {
    const failing: CalendarObservationProvider = {
      source: mirror,
      fetchObservations: () =>
        Promise.resolve({
          ok: false,
          failure: { code: 'server_error', status: 503, message: 'down', attempts: 1 },
        }),
    };
    const { deps, documents } = harness({ provider: failing });

    expect(await runTempoRefresh(once, deps)).toBe(2);

    const [document] = documents();
    expect(document!.events).toEqual([]);
    expect(document!.projections[0]).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'NO_OBSERVATION',
    });
    expect(document!.projections[0]?.tariff).toBeUndefined();
    expect((document!.report as { sourceFailures?: unknown[] }).sourceFailures).toHaveLength(1);
  });

  test('operational days of a STALE snapshot are not billing input, like tempo:live', async () => {
    const store = new MemoryObservationStore();
    expect(await runTempoRefresh(once, harness({ store }).deps)).toBe(0);
    const failing: CalendarObservationProvider = {
      source: mirror,
      fetchObservations: () =>
        Promise.resolve({
          ok: false,
          failure: { code: 'server_error', status: 503, message: 'down', attempts: 1 },
        }),
    };

    // Past the cache's 6 h maximum age, in the tariff day of 2026-04-01.
    const { deps, documents } = harness({
      store,
      provider: failing,
      now: () => '2026-04-01T20:00:00Z',
    });
    expect(await runTempoRefresh(once, deps)).toBe(2);

    const [projection] = documents()[0]!.projections;
    expect(projection).toMatchObject({
      status: 'UNSUPPORTED',
      reason: 'STALE',
      firstUnresolvedDay: '2026-04-01',
    });
  });

  describe('--provider static over the real calendar fixture', () => {
    const calendar = readFixture(
      'calendars',
      'fr-tempo-2026-03-22_2026-04-05.json',
    ) as CalendarObservations;

    test('without acceptMirror, publishes nothing and exits 2 (MIRROR_NOT_ACCEPTED)', async () => {
      const { deps, documents } = harness({ provider: staticFixtureProvider(calendar) });

      expect(
        await runTempoRefresh({ ...once, provider: 'static', acceptMirror: false }, deps),
      ).toBe(2);

      const [document] = documents();
      expect(document!.projections[0]).toMatchObject({
        status: 'UNSUPPORTED',
        reason: 'MIRROR_NOT_ACCEPTED',
      });
      expect(document!.projections[0]?.tariff).toBeUndefined();
      expect(document!.events.some((e) => e.type === 'projection.updated')).toBe(false);
    });

    test('with acceptMirror, publishes stamped with the fixture publishedAt and exits 0', async () => {
      const { deps, documents } = harness({ provider: staticFixtureProvider(calendar) });

      expect(await runTempoRefresh({ ...once, provider: 'static' }, deps)).toBe(0);

      const [document] = documents();
      expect(document!.projections[0]?.status).not.toBe('UNSUPPORTED');
      // provenance.retrievedAt 2026-11-30, start of day in Europe/Paris.
      expect(document!.projections[0]?.tariff).toMatchObject({
        last_updated: '2026-11-29T23:00:00Z',
      });
      expect(document!.events.some((e) => e.type === 'projection.updated')).toBe(true);
    });
  });

  test('a corrupt refresh state file rejects the run and is left untouched', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'eto-tempo-refresh-'));
    try {
      const statePath = join(directory, 'tempo.json');
      const corrupt = 'not json {';
      writeFileSync(refreshStatePath(statePath), corrupt);
      const { deps, out } = harness({
        store: new JsonFileObservationStore(statePath),
        state: new JsonFileRefreshStateStore(refreshStatePath(statePath)),
      });

      await expect(runTempoRefresh(once, deps)).rejects.toThrow(/is not valid JSON/);

      expect(out).toEqual([]);
      expect(readFileSync(refreshStatePath(statePath), 'utf8')).toBe(corrupt);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('an invalid subscription exits 64 before any source call', async () => {
    const provider = syntheticTempoProvider(mirror);
    const { deps, out, err } = harness({
      provider,
      subscriptions: [{ ...early, tariffIdBase: 'x'.repeat(24) }],
    });

    expect(await runTempoRefresh(once, deps)).toBe(64);

    expect(provider.calls).toBe(0);
    expect(out).toEqual([]);
    expect(err.join('\n')).toContain('tariffIdBase of early must hold 1 to 23 characters');
  });
});

describe('runTempoRefresh: --watch', () => {
  test('prints one JSON line per refresh; a correction publishes a new revision', async () => {
    const source = mutableProvider();
    const { deps, out, sleeps, documents } = harness({ provider: source.provider, iterations: 3 });
    const watch = { ...once, watch: true, intervalSeconds: 600 };

    const running = runTempoRefresh(watch, {
      ...deps,
      sleep: async (ms) => {
        await deps.sleep!(ms);
        // RTE corrects 2026-03-31 before the second refresh.
        if (sleeps.length === 1) source.current.days = { '2026-03-31': { value: 'WHITE' } };
      },
    });

    expect(await running).toBe(0);
    expect(sleeps).toEqual([600_000, 600_000]);
    expect(source.calls).toBe(3);
    expect(out).toHaveLength(3);
    for (const line of out) expect(line).not.toContain('\n');

    const [first, second, third] = documents();
    const corrected = second!.events.find((e) => e.type === 'calendar.updated');
    expect(corrected).toMatchObject({ tariffDay: '2026-03-31', change: 'CORRECTED' });
    expect(second!.projections[0]).toMatchObject({
      status: 'PUBLISHED',
      previousTariffId: first!.projections[0]!.tariffId,
    });
    expect(second!.projections[0]!.tariffId).not.toBe(first!.projections[0]!.tariffId);
    expect(third!.events).toEqual([]);
  });

  test('keeps watching after an unpublishable refresh and returns the last code', async () => {
    const source = mutableProvider({ '2026-03-31': { status: 'PROVISIONAL' } });
    const { deps, documents } = harness({ provider: source.provider, iterations: 2 });

    const running = runTempoRefresh(
      { ...once, watch: true },
      {
        ...deps,
        sleep: async (ms) => {
          await deps.sleep!(ms);
          source.current.days = {};
        },
      },
    );

    expect(await running).toBe(0);
    expect(documents().map((d) => d.projections[0]!.status)).toEqual(['UNSUPPORTED', 'PUBLISHED']);
  });

  test('an unexpected error ends the watch with that error', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'eto-tempo-refresh-'));
    try {
      const statePath = join(directory, 'tempo.json');
      const refreshState = refreshStatePath(statePath);
      const { deps, out, sleeps } = harness({
        store: new JsonFileObservationStore(statePath),
        state: new JsonFileRefreshStateStore(refreshState),
        iterations: 3,
      });

      const running = runTempoRefresh(
        { ...once, watch: true },
        {
          ...deps,
          sleep: async (ms) => {
            await deps.sleep!(ms);
            // Another process overwrites the refresh state between two refreshes.
            writeFileSync(refreshState, '[]');
          },
        },
      );

      await expect(running).rejects.toThrow(/does not hold a refresh state object/);
      expect(out).toHaveLength(1);
      expect(sleeps).toHaveLength(1);
      expect(readFileSync(refreshState, 'utf8')).toBe('[]');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('runTempoRefresh: --ledger-url', () => {
  function ledgerFetch(response: () => Response) {
    const bodies: { tariffs: { id: string }[] }[] = [];
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(init!.body as string));
      return response();
    }) as typeof globalThis.fetch;
    return { fetch, bodies };
  }

  test('prices one sample session per published projection', async () => {
    const ledger = ledgerFetch(() =>
      Response.json({ total: { excl_vat: '1.0000', incl_vat: '1.2000' }, warnings: [] }),
    );
    const { deps, documents } = harness({
      ledger: createLedgerClient({ baseUrl: 'http://l', fetch: ledger.fetch }),
      iterations: 2,
    });

    expect(await runTempoRefresh({ ...once, watch: true }, deps)).toBe(0);

    const [first, second] = documents();
    expect(first!.samples).toEqual([
      {
        projectionId: 'early',
        tariffId: first!.projections[0]!.tariffId,
        // 06:00 is the start of the first tariff day, two hours at 7 kW.
        session: {
          start: '2026-03-30T06:00:00+02:00[Europe/Paris]',
          end: '2026-03-30T08:00:00+02:00[Europe/Paris]',
          powerKw: '7',
        },
        total: { exclVat: '1.0000', inclVat: '1.2000' },
      },
    ]);
    expect(ledger.bodies).toHaveLength(1);
    expect(ledger.bodies[0]?.tariffs[0]?.id).toBe(first!.projections[0]!.tariffId);
    // Nothing new was published by the second refresh: nothing priced.
    expect(second!.samples).toEqual([]);
  });

  test('a Ledger failure exits 1', async () => {
    const ledger = ledgerFetch(
      () => new Response(JSON.stringify({ message: 'boom' }), { status: 500 }),
    );
    const { deps, documents } = harness({
      ledger: createLedgerClient({ baseUrl: 'http://l', fetch: ledger.fetch }),
    });

    expect(await runTempoRefresh(once, deps)).toBe(1);

    expect(documents()[0]!.samples?.[0]).toMatchObject({
      projectionId: 'early',
      failure: { status: 500 },
    });
  });

  test('sampleSession stops at the end of a first interval shorter than two hours', () => {
    const schedule = {
      intervals: [
        {
          start: '2026-03-30T21:00:00+02:00[Europe/Paris]',
          end: '2026-03-30T22:00:00+02:00[Europe/Paris]',
        },
      ],
    } as unknown as Parameters<typeof sampleSession>[0];
    expect(sampleSession(schedule)).toEqual({
      start: '2026-03-30T21:00:00+02:00[Europe/Paris]',
      end: '2026-03-30T22:00:00+02:00[Europe/Paris]',
      powerKw: '7',
    });
  });
});
