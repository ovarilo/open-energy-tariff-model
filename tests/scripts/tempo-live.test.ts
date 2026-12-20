import type { CollectionWindow } from '../../scripts/tempo-cli-common.ts';
import { describe, expect, test } from 'vite-plus/test';
import {
  defaultTariffDayRange,
  fixtureRetrievedAt,
  liveTariffId,
  parseTempoLiveArgs,
  mainTempoLive,
  runTempoLive,
  runTempoLiveLoop,
  staticFixtureProvider,
  type TempoLiveDeps,
  type TempoLiveOptions,
} from '../../scripts/tempo-live-run.ts';
import { calendarFixtureSnapshot, type CalendarFixture } from '../../scripts/calendar-fixture.ts';
import {
  createLedgerClient,
  createStaticTempoProvider,
  MemoryObservationStore,
} from '../../src/index.ts';
import type {
  CalendarObservationProvider,
  ProviderResult,
  TariffDayRange,
} from '../../src/index.ts';
import {
  jourTempoFake,
  tempoDocument,
  tempoResponse,
} from '../integrations/jourtempo/fake-jourtempo.ts';
import {
  calendar as rteCalendar,
  type RteDay,
  rteFake,
  tokenResponse,
} from '../integrations/rte/fake-rte.ts';
import { readFixture } from '../support/fixtures.ts';
import { mirror } from '../support/observation-sources.ts';

const calendarFixture = readFixture(
  'calendars',
  'fr-tempo-2026-03-22_2026-04-05.json',
) as CalendarFixture;
const calendar = calendarFixtureSnapshot(calendarFixture);
const gladysFile = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');

/**
 * Fixture colours up to `lastDay`, published the day before at 10:40 (+01:00);
 * the `unpublished` days are `UNKNOWN`, without a value.
 */
function fakeMirror(
  lastDay = '2026-04-05',
  unpublished: readonly string[] = [],
): CalendarObservationProvider {
  return {
    source: mirror,
    fetchObservations(range: TariffDayRange): Promise<ProviderResult> {
      const days = Object.entries(calendarFixture.days)
        .filter(([d]) => d >= range.fromTariffDay && d < range.toTariffDay && d <= lastDay)
        .map(([tariffDay, value]) => ({
          calendar: 'FR_TEMPO',
          tariffDay,
          source: mirror,
          retrievedAt: '2026-04-03T08:00:00Z',
          ...(unpublished.includes(tariffDay)
            ? { status: 'UNKNOWN' as const }
            : {
                status: 'CONFIRMED' as const,
                value,
                publishedAt: `${Temporal.PlainDate.from(tariffDay).subtract({ days: 1 })}T10:40:00+01:00`,
              }),
        }));
      return Promise.resolve({
        ok: true,
        notModified: false,
        snapshot: {
          calendar: 'FR_TEMPO',
          timeZone: 'Europe/Paris',
          source: mirror,
          retrievedAt: '2026-04-03T08:00:00Z',
          days,
          findings: [],
        },
      });
    },
  };
}

const explicit: TempoLiveOptions = {
  providers: ['jourtempo'],
  from: '2026-03-27',
  to: '2026-03-31',
  acceptMirror: true,
};

/** Fits the OCPI 2.2.1 36-character id; the default {@link liveTariffId} does not. */
const shortId = (range: TariffDayRange) => `t-${range.fromTariffDay}-${range.toTariffDay}`;

async function run(
  options: TempoLiveOptions,
  provider: CalendarObservationProvider = fakeMirror(),
  fetch?: typeof globalThis.fetch,
  tariffId: NonNullable<TempoLiveDeps['tariffId']> = shortId,
) {
  const lines: string[] = [];
  const exitCode = await runTempoLive(options, {
    providers: [provider],
    store: new MemoryObservationStore(),
    now: () => '2026-04-03T10:00:00+02:00',
    gladysFile,
    ...(fetch === undefined ? {} : { ledger: createLedgerClient({ baseUrl: 'http://l', fetch }) }),
    out: (line) => lines.push(line),
    tariffId,
  });
  return { exitCode, output: lines.join('\n') };
}

describe('parseTempoLiveArgs', () => {
  test('defaults to Jour Tempo, no mirror, no state, no Ledger', () => {
    expect(parseTempoLiveArgs([])).toEqual({
      ok: true,
      options: { providers: ['jourtempo'], acceptMirror: false },
    });
  });

  test('reads every flag', () => {
    expect(
      parseTempoLiveArgs([
        '--provider',
        'static',
        '--from',
        '2026-03-27',
        '--to',
        '2026-03-31',
        '--accept-mirror',
        '--state',
        'state.json',
        '--ledger-url',
        'http://localhost:18080',
      ]),
    ).toEqual({
      ok: true,
      options: {
        providers: ['static'],
        from: '2026-03-27',
        to: '2026-03-31',
        acceptMirror: true,
        state: 'state.json',
        ledgerUrl: 'http://localhost:18080',
      },
    });
  });

  test('reads a provider list and a refresh interval', () => {
    expect(parseTempoLiveArgs(['--provider', 'rte,jourtempo', '--interval', '600'])).toEqual({
      ok: true,
      options: { providers: ['rte', 'jourtempo'], acceptMirror: false, intervalSeconds: 600 },
    });
    expect(parseTempoLiveArgs(['--provider', 'rte'])).toMatchObject({
      ok: true,
      options: { providers: ['rte'] },
    });
    expect(parseTempoLiveArgs(['--interval', '86400'])).toMatchObject({
      ok: true,
      options: { intervalSeconds: 86_400 },
    });
  });

  test('--window needs --interval and reads rte or HH:MM-HH:MM', () => {
    expect(parseTempoLiveArgs(['--window', 'rte'])).toEqual({
      ok: false,
      message: '--window needs --interval.',
    });
    expect(
      parseTempoLiveArgs(['--interval', '600', '--window', 'rte', '--outside-interval', '3600']),
    ).toMatchObject({
      ok: true,
      options: {
        intervalSeconds: 600,
        window: { start: '10:40', end: '12:00', outsideIntervalSeconds: 3600 },
      },
    });
  });

  test('names the maximum when --interval is above one day', () => {
    // Above 2,147,483 s the delay in ms overflows a timer, which then fires at once.
    expect(parseTempoLiveArgs(['--interval', '86401'])).toEqual({
      ok: false,
      message: '--interval must be at most 86400 seconds, not 86401.',
    });
  });

  test.each([
    [['--provider', 'ledger']],
    [['--provider', 'rte,rte']],
    [['--provider', 'rte,']],
    [['--interval', '0']],
    [['--interval', '-5']],
    [['--interval', '1.5']],
    [['--interval', '60s']],
    [['--interval', '86401']],
    [['--interval', '2147484']],
    [['--interval']],
    [['--from', '2026-03-27']],
    [['--from', '2026-3-27', '--to', '2026-03-31']],
    [['--from', '2026-03-31', '--to', '2026-03-27']],
    [['--bogus']],
    [['--state']],
    [['--interval', '600', '--window', '10:40']],
    [['--interval', '600', '--outside-interval', '60']],
  ])('rejects %j', (argv) => {
    expect(parseTempoLiveArgs(argv).ok).toBe(false);
  });
});

describe('defaultTariffDayRange', () => {
  const day = (tariffDay: string, status: 'CONFIRMED' | 'UNKNOWN') => ({ tariffDay, status });

  test('ends at the first day from today on that is not confirmed, seven days long', () => {
    const days = [
      day('2026-04-01', 'CONFIRMED'),
      day('2026-04-02', 'CONFIRMED'),
      day('2026-04-03', 'CONFIRMED'),
      day('2026-04-04', 'UNKNOWN'),
    ];
    expect(defaultTariffDayRange(days, '2026-04-03')).toEqual({
      fromTariffDay: '2026-03-28',
      toTariffDay: '2026-04-04',
    });
  });

  test('is bounded to tomorrow included when every day is confirmed', () => {
    const days = [day('2026-04-03', 'CONFIRMED'), day('2026-04-04', 'CONFIRMED')];
    expect(defaultTariffDayRange(days, '2026-04-03')).toEqual({
      fromTariffDay: '2026-03-29',
      toTariffDay: '2026-04-05',
    });
  });

  test('ends at today when today is not observed', () => {
    expect(defaultTariffDayRange([], '2026-04-03')).toEqual({
      fromTariffDay: '2026-03-27',
      toTariffDay: '2026-04-03',
    });
  });
});

describe('runTempoLive', () => {
  test('without --accept-mirror, lists the mirror days and stops UNSUPPORTED without a tariff', async () => {
    const { exitCode, output } = await run({ ...explicit, acceptMirror: false });
    expect(exitCode).not.toBe(0);
    expect(output).toContain('2026-03-27 MIRROR_NOT_ACCEPTED');
    expect(output).toContain('status: UNSUPPORTED');
    expect(output).toContain('--accept-mirror');
    expect(output).not.toContain('"elements"');
    expect(output).not.toContain('BLUE');
  });

  test('with --accept-mirror, projects the tariff with its id, period and publication time', async () => {
    const { exitCode, output } = await run(explicit);
    expect(exitCode).toBe(0);
    expect(output).toContain('status: PARTIAL');
    expect(output).toContain('"id": "t-2026-03-27-2026-03-31"');
    // Max publishedAt of the used days: 2026-03-29T10:40:00+01:00, never the clock.
    expect(output).toContain('"last_updated": "2026-03-29T09:40:00Z"');
    expect(output).toContain('start_date_time: 2026-03-27T05:00:00Z');
    expect(output).toContain('end_date_time: 2026-03-31T04:00:00Z');
  });

  test('a later collection of the same colours keeps last_updated', async () => {
    // The second answer is collected a day later: every publishedAt moves, no colour does.
    const base = fakeMirror();
    let calls = 0;
    const provider: CalendarObservationProvider = {
      source: mirror,
      async fetchObservations(range) {
        const result = await base.fetchObservations(range);
        const shift = calls++;
        if (!result.ok || shift === 0) return result;
        const days = result.snapshot.days.map((d) =>
          d.publishedAt === undefined
            ? d
            : {
                ...d,
                publishedAt: Temporal.Instant.from(d.publishedAt).add({ hours: 24 }).toString(),
              },
        );
        return { ...result, snapshot: { ...result.snapshot, days } };
      },
    };
    const store = new MemoryObservationStore();
    const runAt = async (now: string) => {
      const lines: string[] = [];
      const exitCode = await runTempoLive(explicit, {
        providers: [provider],
        store,
        now: () => now,
        gladysFile,
        out: (line) => lines.push(line),
        tariffId: shortId,
      });
      return { exitCode, output: lines.join('\n') };
    };
    const first = await runAt('2026-04-03T10:00:00+02:00');
    const second = await runAt('2026-04-04T10:00:00+02:00');
    expect(calls).toBe(2);
    expect(first.exitCode).toBe(0);
    expect(second.exitCode).toBe(0);
    expect(first.output).toContain('"last_updated": "2026-03-29T09:40:00Z"');
    expect(second.output).toContain('"last_updated": "2026-03-29T09:40:00Z"');
  });

  test('the default tariff id fits the OCPI 36-character limit, so the tariff is exported', async () => {
    const id = liveTariffId({ fromTariffDay: '2026-03-27', toTariffDay: '2026-03-31' });
    expect(id).toBe('syn-tempo-6kva-20260327-20260331');
    expect(id.length).toBeLessThanOrEqual(36);
    const { exitCode, output } = await run(explicit, fakeMirror(), undefined, liveTariffId);
    expect(exitCode).toBe(0);
    expect(output).not.toContain('status: UNSUPPORTED');
    expect(output).toContain(`"id": "${id}"`);
    expect(output).toContain('"elements"');
  });

  test('defaults the range from the observations when --from/--to are absent', async () => {
    const { exitCode, output } = await run(
      { providers: ['jourtempo'], acceptMirror: true },
      fakeMirror('2026-04-03'),
    );
    expect(exitCode).toBe(0);
    expect(output).toContain('"id": "t-2026-03-28-2026-04-04"');
  });

  test('refuses when no used day carries a publishedAt, instead of reading the clock', async () => {
    const provider = createStaticTempoProvider({
      observations: calendar,
      source: mirror,
      retrievedAt: '2026-04-03T08:00:00Z',
    });
    const { exitCode, output } = await run(explicit, provider);
    expect(exitCode).not.toBe(0);
    expect(output).toContain('publishedAt');
    expect(output).not.toContain('"elements"');
  });

  test('with --accept-mirror, an unpublished day in range stops the run UNSUPPORTED before the Ledger', async () => {
    const requests: unknown[] = [];
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      requests.push(init?.body);
      return Response.json({ total: { excl_vat: '1.0000', incl_vat: '1.2000' }, warnings: [] });
    }) as typeof globalThis.fetch;
    const { exitCode, output } = await run(
      explicit,
      fakeMirror('2026-04-05', ['2026-03-29']),
      fetch,
    );
    expect(exitCode).not.toBe(0);
    expect(output).toContain('excluded days (1):');
    expect(output).toContain('2026-03-29 UNKNOWN');
    expect(output).toContain('status: UNSUPPORTED');
    expect(output).not.toContain('"elements"');
    expect(output).not.toContain('Ledger total');
    expect(requests).toHaveLength(0);
  });

  test('a stale cache excludes today and tomorrow as STALE, keeps past days and prints its freshness', async () => {
    const store = new MemoryObservationStore();
    const runAt = async (now: string, provider: CalendarObservationProvider) => {
      const lines: string[] = [];
      const exitCode = await runTempoLive(
        { ...explicit, from: '2026-03-30', to: '2026-04-05' },
        {
          providers: [provider],
          store,
          now: () => now,
          gladysFile,
          out: (l) => lines.push(l),
          tariffId: shortId,
        },
      );
      return { exitCode, output: lines.join('\n') };
    };
    // Collected at 10:00 (fresh), then every refresh fails until 18:00: 8 h > 6 h.
    const fresh = await runAt('2026-04-03T10:00:00+02:00', fakeMirror());
    expect(fresh.exitCode).toBe(0);
    expect(fresh.output).toContain('snapshot freshness: FRESH');
    const failing: CalendarObservationProvider = {
      source: mirror,
      fetchObservations: () =>
        Promise.resolve({
          ok: false,
          failure: { code: 'timeout', status: 0, message: 'too slow', attempts: 3 },
        }),
    };
    const { exitCode, output } = await runAt('2026-04-03T18:00:00+02:00', failing);
    expect(output).toContain('snapshot freshness: STALE');
    expect(output).toContain('excluded days (2):');
    expect(output).toContain('2026-04-03 STALE');
    expect(output).toContain('2026-04-04 STALE');
    expect(output).not.toContain('2026-04-02 STALE');
    expect(output).toContain('status: UNSUPPORTED');
    expect(output).not.toContain('"elements"');
    expect(exitCode).not.toBe(0);
  });

  test('stops when the provider fails and nothing is stored', async () => {
    const failing: CalendarObservationProvider = {
      source: mirror,
      fetchObservations: () =>
        Promise.resolve({
          ok: false,
          failure: { code: 'timeout', status: 0, message: 'too slow', attempts: 3 },
        }),
    };
    const { exitCode, output } = await run(explicit, failing);
    expect(exitCode).not.toBe(0);
    expect(output).toContain('mirror-test: timeout');
  });

  test('with a Ledger, prices one sample session inside the period and prints its total', async () => {
    const requests: unknown[] = [];
    const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ total: { excl_vat: '1.0000', incl_vat: '1.2000' }, warnings: [] });
    }) as typeof globalThis.fetch;
    const { exitCode, output } = await run(explicit, fakeMirror(), fetch);
    expect(exitCode).toBe(0);
    expect(requests).toHaveLength(1);
    expect(output).toContain('Ledger total: excl. VAT 1.0000 EUR, incl. VAT 1.2000 EUR');
  });

  describe('--provider static over the real calendar fixture', () => {
    const range = { from: '2026-03-27', to: '2026-03-31' } as const;

    test('stamps the fixture date as the start of that day in Paris, never the clock', () => {
      expect(staticFixtureProvider(calendar).source.authority).toBe('MIRROR');
      expect(fixtureRetrievedAt('2026-11-30')).toBe('2026-11-29T23:00:00Z');
      expect(fixtureRetrievedAt('2026-11-30T09:00:00+01:00')).toBe('2026-11-30T08:00:00Z');
      expect(fixtureRetrievedAt(undefined)).toBeUndefined();
      expect(() =>
        staticFixtureProvider(
          calendarFixtureSnapshot({
            ...calendarFixture,
            provenance: { ...calendarFixture.provenance, retrievedAt: undefined },
          } as unknown as CalendarFixture),
        ),
      ).toThrow(/retrievedAt/);
    });

    test('without --accept-mirror, refuses with the excluded mirror days (exit 2)', async () => {
      const { exitCode, output } = await run(
        { providers: ['static'], ...range, acceptMirror: false },
        staticFixtureProvider(calendar),
      );
      expect(exitCode).toBe(2);
      expect(output).toContain('excluded days (4):');
      expect(output).toContain('2026-03-27 MIRROR_NOT_ACCEPTED');
      expect(output).toContain('status: UNSUPPORTED');
      expect(output).not.toContain('"elements"');
    });

    test('with --accept-mirror, exports offline with last_updated from the fixture (exit 0)', async () => {
      const { exitCode, output } = await run(
        { providers: ['static'], ...range, acceptMirror: true },
        staticFixtureProvider(calendar),
        undefined,
        liveTariffId,
      );
      expect(exitCode).toBe(0);
      expect(output).toContain('excluded days (0):');
      expect(output).toContain('status: PARTIAL');
      expect(output).toContain('"id": "syn-tempo-6kva-20260327-20260331"');
      // The fixture's retrievedAt (2026-11-30) at midnight in Paris, never the clock.
      expect(output).toContain('"last_updated": "2026-11-29T23:00:00Z"');
      expect(output).toContain('"elements"');
    });

    test('a fixture day missing from the range is still refused, not exported', async () => {
      const { exitCode, output } = await run(
        { providers: ['static'], from: '2026-04-04', to: '2026-04-08', acceptMirror: true },
        staticFixtureProvider(calendar),
      );
      expect(exitCode).toBe(2);
      expect(output).toContain('status: UNSUPPORTED');
      expect(output).not.toContain('"elements"');
    });
  });

  test('a Ledger failure makes the run fail', async () => {
    const fetch = (async () =>
      Response.json({ error: 'boom' }, { status: 500 })) as unknown as typeof globalThis.fetch;
    const { exitCode, output } = await run(explicit, fakeMirror(), fetch);
    expect(exitCode).not.toBe(0);
    expect(output).toContain('Ledger');
  });
});

/** Counts the calls of `inner`; optionally aborts `controller` on the given call. */
function counted(
  inner: CalendarObservationProvider,
  onCall?: (call: number) => void,
): CalendarObservationProvider & { calls: () => number } {
  let calls = 0;
  return {
    source: inner.source,
    calls: () => calls,
    fetchObservations(range) {
      calls += 1;
      onCall?.(calls);
      return inner.fetchObservations(range);
    },
  };
}

describe('runTempoLiveLoop (--interval)', () => {
  /** Runs the loop; the fake sleep moves the clock and aborts on its `stopAfter`-th call. */
  async function loop(
    provider: CalendarObservationProvider,
    intervalSeconds: number,
    stopAfter: number,
    controller = new AbortController(),
    window?: CollectionWindow,
  ) {
    let instant = Temporal.Instant.from('2026-04-03T08:00:00Z');
    const sleeps: number[] = [];
    const lines: string[] = [];
    const exitCode = await runTempoLiveLoop(
      { ...explicit, intervalSeconds, ...(window === undefined ? {} : { window }) },
      {
        providers: [provider],
        store: new MemoryObservationStore(),
        now: () => instant.toString(),
        gladysFile,
        out: (line) => lines.push(line),
        tariffId: shortId,
        signal: controller.signal,
        sleep: (ms) => {
          sleeps.push(ms);
          instant = instant.add({ milliseconds: ms });
          if (sleeps.length === stopAfter) controller.abort();
          return Promise.resolve();
        },
      },
    );
    return { exitCode, output: lines.join('\n'), sleeps };
  }

  test('with --window, waits for it to open, then repeats every interval (#55)', async () => {
    // The loop clock starts at 08:00Z, 10:00 in Paris (CEST).
    const { sleeps } = await loop(counted(fakeMirror()), 600, 3, undefined, {
      start: '10:40',
      end: '12:00',
    });
    expect(sleeps).toEqual([2_400_000, 600_000, 600_000]);
  });

  test('repeats refresh and projection every interval until aborted', async () => {
    const provider = counted(fakeMirror());
    const { exitCode, output, sleeps } = await loop(provider, 600, 3);
    expect(sleeps).toEqual([600_000, 600_000, 600_000]);
    expect(provider.calls()).toBe(3);
    expect(output.match(/^# tempo:live iteration \d+ at /gm)).toHaveLength(3);
    expect(output).toContain('# tempo:live iteration 3 at 2026-04-03T08:20:00Z');
    expect(output.match(/^status: PARTIAL$/gm)).toHaveLength(3);
    expect(output).toContain('tempo:live: stopped after 3 iteration(s), exit code 0');
    expect(exitCode).toBe(0);
  });

  test('an interval below minRefreshIntervalSeconds reuses the cache instead of calling', async () => {
    const provider = counted(fakeMirror());
    const { exitCode } = await loop(provider, 60, 3);
    // 0 s, 60 s, 120 s: fresh data attempted under 300 s ago is not fetched again.
    expect(provider.calls()).toBe(1);
    expect(exitCode).toBe(0);
  });

  test('a failing source is held back by the failure backoff', async () => {
    const failing = counted({
      source: mirror,
      fetchObservations: () =>
        Promise.resolve({
          ok: false,
          failure: { code: 'timeout', status: 0, message: 'too slow', attempts: 3 },
        }),
    });
    const { exitCode, output } = await loop(failing, 60, 4);
    // 0, 60, 120, 180, 240 s: one call, then the last failure is reported again.
    expect(failing.calls()).toBe(1);
    expect(output.match(/mirror-test: timeout/g)).toHaveLength(4);
    expect(exitCode).toBe(2);
  });

  test('an abort during an iteration (SIGINT) stops after it, without sleeping', async () => {
    const controller = new AbortController();
    const provider = counted(fakeMirror(), (call) => {
      if (call === 2) controller.abort();
    });
    const { exitCode, output, sleeps } = await loop(provider, 600, 99, controller);
    expect(provider.calls()).toBe(2);
    expect(sleeps).toHaveLength(1);
    expect(output).toContain('tempo:live: stopped after 2 iteration(s), exit code 0');
    expect(exitCode).toBe(0);
  });
});

describe('mainTempoLive', () => {
  const CANARY_ID = 'canary-id-3f9c1b7e';
  const CANARY_SECRET = 'canary-secret-a41d2e88';

  async function main(argv: readonly string[], env: Record<string, string>, fetch: Fetch) {
    const out: string[] = [];
    const err: string[] = [];
    const exitCode = await mainTempoLive(argv, {
      env,
      fetch,
      now: () => '2026-04-03T08:00:00Z',
      sleep: () => Promise.resolve(),
      signal: new AbortController().signal,
      gladysFile,
      staticCalendar: () => calendar,
      out: (line) => out.push(line),
      err: (line) => err.push(line),
    });
    return { exitCode, out: out.join('\n'), err: err.join('\n') };
  }

  type Fetch = typeof globalThis.fetch;
  const range = ['--from', '2026-03-27', '--to', '2026-03-31'];
  const recording = (respond: (url: string) => Response) => {
    const urls: string[] = [];
    const fetch = ((url: string | URL | Request) => {
      urls.push(String(url));
      return Promise.resolve(respond(String(url)));
    }) as Fetch;
    return { fetch, urls };
  };

  test.each([
    [{}, 'RTE_CLIENT_ID, RTE_CLIENT_SECRET'],
    [{ RTE_CLIENT_ID: CANARY_ID }, 'RTE_CLIENT_SECRET'],
    [{ RTE_CLIENT_ID: CANARY_ID, RTE_CLIENT_SECRET: '' }, 'RTE_CLIENT_SECRET'],
    [{ RTE_CLIENT_ID: '', RTE_CLIENT_SECRET: CANARY_SECRET }, 'RTE_CLIENT_ID'],
  ])('--provider rte with env %j refuses before any request', async (env, missing) => {
    const { fetch, urls } = recording(() => new Response(null, { status: 500 }));
    for (const provider of ['rte', 'rte,jourtempo']) {
      const result = await main(['--provider', provider, ...range], env, fetch);
      expect(result.exitCode).toBe(64);
      expect(result.err).toBe(`tempo:live: --provider rte needs ${missing} (unset or empty).`);
      expect(result.out).toBe('');
      expect(`${result.out}${result.err}`).not.toContain(CANARY_ID);
      expect(`${result.out}${result.err}`).not.toContain(CANARY_SECRET);
    }
    expect(urls).toEqual([]);
  });

  test('never prints the RTE credentials, even when the token endpoint echoes them', async () => {
    const basic = Buffer.from(`${CANARY_ID}:${CANARY_SECRET}`).toString('base64');
    const { fetch, urls } = recording(() =>
      Response.json(
        {
          error: 'invalid_client',
          error_description: `bad ${CANARY_ID} ${CANARY_SECRET} ${basic}`,
        },
        { status: 400 },
      ),
    );
    const env = { RTE_CLIENT_ID: CANARY_ID, RTE_CLIENT_SECRET: CANARY_SECRET };
    const { exitCode, out, err } = await main(['--provider', 'rte', ...range], env, fetch);
    expect(urls.length).toBeGreaterThan(0);
    expect(exitCode).toBe(2);
    expect(out).toContain('source failure: rte:');
    for (const leak of [CANARY_ID, CANARY_SECRET, basic]) {
      expect(out).not.toContain(leak);
      expect(err).not.toContain(leak);
    }
  });

  test('--provider rte,jourtempo calls both sources through the cache', async () => {
    const { fetch, urls } = recording(() => new Response(null, { status: 404 }));
    const env = { RTE_CLIENT_ID: CANARY_ID, RTE_CLIENT_SECRET: CANARY_SECRET };
    const { exitCode, out } = await main(['--provider', 'rte,jourtempo', ...range], env, fetch);
    expect(urls.some((u) => u.startsWith('https://digital.iservices.rte-france.com/'))).toBe(true);
    expect(urls.some((u) => u.startsWith('https://jourtempo.fr/'))).toBe(true);
    expect(out).toContain('## Tempo rte+jourtempo, tariff days 2026-03-27 to 2026-03-31');
    expect(out).toMatch(/^source failure: rte: /m);
    expect(out).toMatch(/^source failure: jourtempo: /m);
    expect(exitCode).toBe(2);
  });

  describe('--provider rte,jourtempo with both sources answering', () => {
    // Synthetic CC0 answers: RTE lists `rteDays`, Jour Tempo confirms the
    // fixture-range days of `jourTempoDays` (French codes) up to today.
    const env = { RTE_CLIENT_ID: CANARY_ID, RTE_CLIENT_SECRET: CANARY_SECRET };
    const published = (day: string) =>
      `${Temporal.PlainDate.from(day).subtract({ days: 1 })}T10:45:00+01:00`;

    function bothSources(rteDays: readonly RteDay[], jourTempoDays: Record<string, string>) {
      const rte = rteFake([tokenResponse('tok-cli')], [rteCalendar(rteDays)]);
      const jourTempo = jourTempoFake([
        tempoResponse(
          tempoDocument({
            collecte_le: '2026-04-03T09:47:00+02:00',
            perime_apres: '2026-04-04T12:00:00+02:00',
            aujourdhui: { date: '2026-04-03', code: 'bleu', libelle: 'Bleu' },
            demain: { date: '2026-04-04', code: 'inconnu', libelle: 'Pas encore annoncée' },
            calendrier: { '2026-03-20': 'bleu', ...jourTempoDays, '2026-04-03': 'bleu' },
          }),
          '"etag-cli"',
        ),
      ]);
      const fetch = ((url: string | URL | Request, init?: RequestInit) =>
        String(url).startsWith('https://jourtempo.fr/')
          ? jourTempo.fetch(url, init)
          : rte.fetch(url, init)) as Fetch;
      return { fetch, rte, jourTempo };
    }

    const rteDays = (values: Record<string, string>): RteDay[] =>
      Object.entries(values).map(([day, value]) => ({ day, value, updated: published(day) }));

    test('agreeing sources: the RTE days are used without --accept-mirror', async () => {
      const { fetch, rte, jourTempo } = bothSources(
        rteDays({
          '2026-03-27': 'BLUE',
          '2026-03-28': 'WHITE',
          '2026-03-29': 'BLUE',
          '2026-03-30': 'RED',
        }),
        {
          '2026-03-27': 'bleu',
          '2026-03-28': 'blanc',
          '2026-03-29': 'bleu',
          '2026-03-30': 'rouge',
        },
      );
      const { exitCode, out } = await main(['--provider', 'rte,jourtempo', ...range], env, fetch);
      expect(rte.dataCalls.length).toBeGreaterThan(0);
      expect(jourTempo.calls.length).toBeGreaterThan(0);
      expect(out).not.toMatch(/^source failure:/m);
      expect(out).toContain('excluded days (0):');
      expect(out).not.toContain('mirror');
      expect(out).toContain('OCPI 2.2.1 validation: valid');
      expect(exitCode).toBe(0);
    });

    test('disagreeing sources: the day is excluded as SOURCE_CONFLICT', async () => {
      const { fetch } = bothSources(
        rteDays({
          '2026-03-27': 'BLUE',
          '2026-03-28': 'WHITE',
          '2026-03-29': 'BLUE',
          '2026-03-30': 'RED',
        }),
        {
          '2026-03-27': 'bleu',
          '2026-03-28': 'rouge',
          '2026-03-29': 'bleu',
          '2026-03-30': 'rouge',
        },
      );
      const { out } = await main(['--provider', 'rte,jourtempo', ...range], env, fetch);
      expect(out).toContain('excluded days (1):\n  - 2026-03-28 SOURCE_CONFLICT\n');
      expect(out).not.toContain('MIRROR_NOT_ACCEPTED');
    });

    test('a day only the mirror confirms is refused, naming the mirror', async () => {
      const { fetch } = bothSources(
        rteDays({ '2026-03-27': 'BLUE', '2026-03-28': 'WHITE', '2026-03-29': 'BLUE' }),
        {
          '2026-03-27': 'bleu',
          '2026-03-28': 'blanc',
          '2026-03-29': 'bleu',
          '2026-03-30': 'rouge',
        },
      );
      const { exitCode, out } = await main(['--provider', 'rte,jourtempo', ...range], env, fetch);
      expect(out).toContain('excluded days (1):\n  - 2026-03-30 MIRROR_NOT_ACCEPTED\n');
      expect(out).toContain(
        'jourtempo is a mirror: its days are excluded from billing input. ' +
          'Pass --accept-mirror to use them.',
      );
      expect(out).not.toContain('rte is a mirror');
      expect(exitCode).toBe(2);
    });
  });

  test('without --interval, runs once and prints no iteration line', async () => {
    const { fetch } = recording(() => new Response(null, { status: 500 }));
    const { exitCode, out } = await main(
      ['--provider', 'static', '--accept-mirror', ...range],
      {},
      fetch,
    );
    expect(exitCode).toBe(0);
    expect(out).toContain('## Tempo ');
    expect(out).not.toContain('iteration');
    expect(out).not.toContain('stopped');
  });

  test('an invalid argument exits 64 with the parser message', async () => {
    const { fetch } = recording(() => new Response(null, { status: 500 }));
    const result = await main(['--interval', '0'], {}, fetch);
    expect(result.exitCode).toBe(64);
    expect(result.err).toMatch(/^tempo:live: --interval/);
  });
});
