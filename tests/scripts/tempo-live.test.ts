import { describe, expect, test } from 'vite-plus/test';
import {
  defaultTariffDayRange,
  liveTariffId,
  parseTempoLiveArgs,
  runTempoLive,
  type TempoLiveDeps,
  type TempoLiveOptions,
} from '../../scripts/tempo-live-run.ts';
import {
  createLedgerClient,
  createStaticTempoProvider,
  MemoryObservationStore,
} from '../../src/index.ts';
import type {
  CalendarObservationProvider,
  CalendarObservations,
  ObservationSource,
  ProviderResult,
  TariffDayRange,
} from '../../src/index.ts';
import { readFixture } from '../support/fixtures.ts';

const calendar = readFixture(
  'calendars',
  'fr-tempo-2026-03-22_2026-04-05.json',
) as CalendarObservations;
const gladysFile = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');

const mirror: ObservationSource = {
  id: 'mirror-test',
  authority: 'MIRROR',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};

/** Fixture colours up to `lastDay`, published the day before at 10:40 (+01:00). */
function fakeMirror(lastDay = '2026-04-05'): CalendarObservationProvider {
  return {
    source: mirror,
    fetchObservations(range: TariffDayRange): Promise<ProviderResult> {
      const days = Object.entries(calendar.days)
        .filter(([d]) => d >= range.fromTariffDay && d < range.toTariffDay && d <= lastDay)
        .map(([tariffDay, value]) => ({
          calendar: 'FR_TEMPO',
          tariffDay,
          status: 'CONFIRMED' as const,
          value,
          source: mirror,
          retrievedAt: '2026-04-03T08:00:00Z',
          publishedAt: `${Temporal.PlainDate.from(tariffDay).subtract({ days: 1 })}T10:40:00+01:00`,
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
  provider: 'jourtempo',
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
    provider,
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
      options: { provider: 'jourtempo', acceptMirror: false },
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
        provider: 'static',
        from: '2026-03-27',
        to: '2026-03-31',
        acceptMirror: true,
        state: 'state.json',
        ledgerUrl: 'http://localhost:18080',
      },
    });
  });

  test.each([
    [['--provider', 'rte']],
    [['--from', '2026-03-27']],
    [['--from', '2026-3-27', '--to', '2026-03-31']],
    [['--from', '2026-03-31', '--to', '2026-03-27']],
    [['--bogus']],
    [['--state']],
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
      { provider: 'jourtempo', acceptMirror: true },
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

  test('a Ledger failure makes the run fail', async () => {
    const fetch = (async () =>
      Response.json({ error: 'boom' }, { status: 500 })) as unknown as typeof globalThis.fetch;
    const { exitCode, output } = await run(explicit, fakeMirror(), fetch);
    expect(exitCode).not.toBe(0);
    expect(output).toContain('Ledger');
  });
});
