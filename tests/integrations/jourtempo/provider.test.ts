import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import {
  confirmedCalendarObservations,
  createJourTempoProvider,
  JOUR_TEMPO_SOURCE,
  resolvePlan,
} from '../../../src/index.ts';
import type {
  CalendarObservationSnapshot,
  ProviderResult,
  TariffPlan,
} from '../../../src/index.ts';
import { recordingSleep } from '../../support/fake-fetch.ts';
import { exampleDir, readJson } from '../../support/fixtures.ts';
import { valuesOf } from '../../support/snapshot-values.ts';
import {
  csvResponse,
  historyCsv,
  jourTempoFake,
  tempoDocument,
  tempoResponse,
} from './fake-jourtempo.ts';

// Synthetic CC0 data: dates, colours, ETags and timestamps are invented.

const NOW = '2027-01-14T11:00:00+01:00';
const now = () => NOW;
const noSleep = () => Promise.resolve();

function snapshotOf(result: ProviderResult): CalendarObservationSnapshot {
  if (!result.ok)
    throw new Error(`provider failed: ${result.failure.code} ${result.failure.message}`);
  return result.snapshot;
}

const range = (fromTariffDay: string, toTariffDay: string) => ({ fromTariffDay, toTariffDay });

describe('createJourTempoProvider', () => {
  test('exposes Jour Tempo as a MIRROR source with its licence and attribution', () => {
    const provider = createJourTempoProvider({ fetch: jourTempoFake([]).fetch });
    expect(provider.source).toEqual(JOUR_TEMPO_SOURCE);
    expect(provider.source).toEqual({
      id: 'jourtempo',
      authority: 'MIRROR',
      uri: 'https://jourtempo.fr/api/v1/',
      licence: 'RTE CGU art. 9; Licence Ouverte 2.0 (Jour Tempo files)',
      attribution: 'Couleurs Tempo : RTE, via Jour Tempo (https://jourtempo.fr)',
    });
  });

  test('maps colours to CONFIRMED days, inconnu and uncovered days to UNKNOWN without a value', async () => {
    const fake = jourTempoFake([tempoResponse(tempoDocument(), '"etag-a"')]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });

    const snapshot = snapshotOf(
      await provider.fetchObservations(range('2027-01-12', '2027-01-17')),
    );

    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]!.url).toBe('https://jourtempo.fr/api/v1/tempo.json');
    expect(fake.calls[0]!.headers.get('If-None-Match')).toBeNull();
    expect(snapshot).toMatchObject({
      calendar: 'FR_TEMPO',
      timeZone: 'Europe/Paris',
      source: JOUR_TEMPO_SOURCE,
      retrievedAt: NOW,
      expiresAt: '2027-01-15T12:00:00+01:00',
      findings: [],
    });
    const common = {
      calendar: 'FR_TEMPO',
      source: JOUR_TEMPO_SOURCE,
      retrievedAt: NOW,
      expiresAt: '2027-01-15T12:00:00+01:00',
      publishedAt: '2027-01-14T10:47:00+01:00',
      sourceRevision: '"etag-a"',
    };
    expect(snapshot.days).toEqual([
      { ...common, tariffDay: '2027-01-12', status: 'CONFIRMED', value: 'BLUE' },
      { ...common, tariffDay: '2027-01-13', status: 'CONFIRMED', value: 'RED' },
      { ...common, tariffDay: '2027-01-14', status: 'CONFIRMED', value: 'WHITE' },
      { ...common, tariffDay: '2027-01-15', status: 'UNKNOWN' },
      {
        calendar: 'FR_TEMPO',
        source: JOUR_TEMPO_SOURCE,
        retrievedAt: NOW,
        expiresAt: '2027-01-15T12:00:00+01:00',
        tariffDay: '2027-01-16',
        status: 'UNKNOWN',
      },
    ]);
  });

  test('a snapshot projected directly makes operational days stale after perime_apres', async () => {
    const document = tempoDocument({ perime_apres: '2027-01-14T11:30:00+01:00' });
    const fake = jourTempoFake([tempoResponse(document, '"etag-a"')]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const snapshot = snapshotOf(
      await provider.fetchObservations(range('2027-01-13', '2027-01-15')),
    );
    const project = (at: string) =>
      confirmedCalendarObservations(snapshot, {
        acceptMirror: true,
        freshness: {
          mode: 'projection',
          now: at,
          policy: { maxAgeSeconds: 24 * 3600 },
          dayStartsAt: '06:00',
        },
      });

    expect(project('2027-01-14T11:30:00+01:00').excluded).toEqual([]);
    expect(project('2027-01-14T11:30:01+01:00').excluded).toEqual([
      { tariffDay: '2027-01-14', reason: 'STALE' },
    ]);
  });

  test('mirror days never reach billing without acceptMirror, and inconnu never becomes BLUE', async () => {
    const fake = jourTempoFake([tempoResponse(tempoDocument(), '"etag-a"')]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const snapshot = snapshotOf(
      await provider.fetchObservations(range('2027-01-14', '2027-01-16')),
    );
    const plan = readJson(
      join(exampleDir, 'tariff-plan.gladys-synthetic-tempo-6kva.json'),
    ) as TariffPlan;
    const resolve = (projection: ReturnType<typeof confirmedCalendarObservations>) =>
      resolvePlan({
        plan,
        observations: [projection.snapshot],
        period: { fromTariffDay: '2027-01-15', toTariffDay: '2027-01-16' },
      });

    const refused = confirmedCalendarObservations(snapshot, {
      freshness: { mode: 'historical-replay' },
    });
    expect(valuesOf(refused.snapshot)).toEqual({});
    expect(refused.excluded).toEqual([
      { tariffDay: '2027-01-14', reason: 'MIRROR_NOT_ACCEPTED' },
      { tariffDay: '2027-01-15', reason: 'UNKNOWN' },
    ]);

    const accepted = confirmedCalendarObservations(snapshot, {
      acceptMirror: true,
      freshness: { mode: 'historical-replay' },
    });
    expect(valuesOf(accepted.snapshot)).toEqual({ '2027-01-14': 'WHITE' });
    const resolution = resolve(accepted);
    expect(resolution.data?.gaps[0]?.reason).toBe('MISSING_CALENDAR_VALUE');
    expect(JSON.stringify(resolution)).not.toMatch(/BLUE/);
  });

  test('late publication: tomorrow goes from inconnu to blanc between two polls', async () => {
    const published = tempoDocument({
      collecte_le: '2027-01-14T12:05:00+01:00',
      demain: { date: '2027-01-15', code: 'blanc', libelle: 'Blanc' },
      calendrier: {
        '2027-01-12': 'bleu',
        '2027-01-13': 'rouge',
        '2027-01-14': 'blanc',
        '2027-01-15': 'blanc',
      },
    });
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      tempoResponse(published, '"etag-b"'),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });

    const before = snapshotOf(await provider.fetchObservations(range('2027-01-15', '2027-01-16')));
    expect(before.days[0]).toMatchObject({ status: 'UNKNOWN' });
    expect(before.days[0]).not.toHaveProperty('value');

    const after = await provider.fetchObservations(range('2027-01-15', '2027-01-16'));
    expect(fake.calls[1]!.headers.get('If-None-Match')).toBe('"etag-a"');
    expect(after.ok && after.notModified).toBe(false);
    expect(snapshotOf(after).days[0]).toMatchObject({
      status: 'CONFIRMED',
      value: 'WHITE',
      publishedAt: '2027-01-14T12:05:00+01:00',
      sourceRevision: '"etag-b"',
    });
  });

  test('unchanged (304): replays the cached body for the requested range, revalidated now', async () => {
    let clock = NOW;
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      new Response(null, { status: 304, headers: { ETag: '"etag-a"' } }),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now: () => clock });
    const first = snapshotOf(await provider.fetchObservations(range('2027-01-12', '2027-01-14')));

    clock = '2027-01-14T11:30:00+01:00';
    const second = await provider.fetchObservations(range('2027-01-13', '2027-01-16'));

    expect(fake.calls[1]!.headers.get('If-None-Match')).toBe('"etag-a"');
    expect(second.ok && second.notModified).toBe(true);
    const replayed = snapshotOf(second);
    expect(replayed.retrievedAt).toBe(clock);
    expect(replayed.expiresAt).toBe(first.expiresAt);
    expect(replayed.days.map((d) => [d.tariffDay, d.status, d.value])).toEqual([
      ['2027-01-13', 'CONFIRMED', 'RED'],
      ['2027-01-14', 'CONFIRMED', 'WHITE'],
      ['2027-01-15', 'UNKNOWN', undefined],
    ]);
    expect(replayed.days[0]).toMatchObject({
      publishedAt: '2027-01-14T10:47:00+01:00',
      sourceRevision: '"etag-a"',
    });
  });

  test('a 304 without a cached body is an invalid response', async () => {
    const fake = jourTempoFake([new Response(null, { status: 304 })]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const result = await provider.fetchObservations(range('2027-01-12', '2027-01-14'));
    expect(result).toMatchObject({
      ok: false,
      failure: { code: 'invalid_response', status: 304, attempts: 1 },
    });
  });

  const base = tempoDocument();
  test.each<[string, unknown]>([
    ['an unknown api version', { ...base, api: 'v2' }],
    [
      'an unexpected code in calendrier',
      { ...base, calendrier: { ...base.calendrier, '2027-01-13': 'vert' } },
    ],
    ['an unexpected code for tomorrow', { ...base, demain: { ...base.demain, code: 'vert' } }],
    ['an invalid date key', { ...base, calendrier: { ...base.calendrier, '2027-02-30': 'bleu' } }],
    ['a non-consecutive tomorrow', { ...base, demain: { ...base.demain, date: '2027-01-16' } }],
    [
      'a today colour that disagrees with calendrier',
      { ...base, aujourdhui: { ...base.aujourdhui, code: 'rouge' } },
    ],
    [
      'a today colour missing from calendrier',
      { ...base, calendrier: { '2027-01-12': 'bleu', '2027-01-13': 'rouge' } },
    ],
    [
      'inconnu while calendrier holds a colour',
      { ...base, calendrier: { ...base.calendrier, '2027-01-15': 'rouge' } },
    ],
    [
      'a calendrier day after tomorrow',
      { ...base, calendrier: { ...base.calendrier, '2027-01-16': 'bleu' } },
    ],
    ['a collecte_le without offset', { ...base, collecte_le: '2027-01-14T10:47:00' }],
    ['a missing perime_apres', { ...base, perime_apres: undefined }],
    ['a perime_apres equal to collecte_le', { ...base, perime_apres: '2027-01-14T09:47:00Z' }],
    ['a perime_apres before collecte_le', { ...base, perime_apres: '2027-01-14T10:46:59+01:00' }],
    ['a body that is not an object', ['bleu']],
  ])('rejects the whole response on %s', async (_, body) => {
    const fake = jourTempoFake([tempoResponse(body, '"etag-x"')]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const result = await provider.fetchObservations(range('2027-01-12', '2027-01-16'));
    expect(result).toMatchObject({
      ok: false,
      failure: { code: 'invalid_response', status: 200, attempts: 1 },
    });
  });

  test('rejects a body that is not JSON', async () => {
    const fake = jourTempoFake([new Response('<html>maintenance</html>', { status: 200 })]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const result = await provider.fetchObservations(range('2027-01-12', '2027-01-14'));
    expect(result).toMatchObject({ ok: false, failure: { code: 'invalid_response', status: 200 } });
  });

  test('a rejected response does not replace the cached body', async () => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      tempoResponse({ ...base, api: 'v2' }, '"etag-bad"'),
      new Response(null, { status: 304 }),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    await provider.fetchObservations(range('2027-01-12', '2027-01-14'));
    await provider.fetchObservations(range('2027-01-12', '2027-01-14'));
    const third = await provider.fetchObservations(range('2027-01-12', '2027-01-14'));
    expect(fake.calls[2]!.headers.get('If-None-Match')).toBe('"etag-a"');
    expect(third.ok && third.notModified).toBe(true);
  });

  test('429 with Retry-After is retried after that delay', async () => {
    const { sleep, delays } = recordingSleep();
    const fake = jourTempoFake([
      new Response('slow down', { status: 429, headers: { 'Retry-After': '2' } }),
      tempoResponse(tempoDocument(), '"etag-a"'),
    ]);
    const provider = createJourTempoProvider({
      fetch: fake.fetch,
      now,
      sleep,
      retry: { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 5_000 },
    });
    const result = await provider.fetchObservations(range('2027-01-14', '2027-01-15'));
    expect(snapshotOf(result).days[0]).toMatchObject({ status: 'CONFIRMED', value: 'WHITE' });
    expect(delays).toEqual([2_000]);
  });

  test('429 with a Retry-After beyond maxDelayMs fails as rate_limited', async () => {
    const fake = jourTempoFake([
      new Response('slow down', { status: 429, headers: { 'Retry-After': '600' } }),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now, sleep: noSleep });
    const result = await provider.fetchObservations(range('2027-01-14', '2027-01-15'));
    expect(result).toMatchObject({
      ok: false,
      failure: { code: 'rate_limited', status: 429, retryAfterSeconds: 600, attempts: 1 },
    });
  });

  test('503 then success', async () => {
    const fake = jourTempoFake([
      new Response('busy', { status: 503 }),
      tempoResponse(tempoDocument(), '"etag-a"'),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now, sleep: noSleep });
    const result = await provider.fetchObservations(range('2027-01-14', '2027-01-15'));
    expect(snapshotOf(result).days[0]).toMatchObject({ value: 'WHITE' });
    expect(fake.calls).toHaveLength(2);
  });

  test('timeout on every attempt fails as timeout', async () => {
    const fake = jourTempoFake(['hang']);
    const provider = createJourTempoProvider({
      fetch: fake.fetch,
      now,
      sleep: noSleep,
      timeoutMs: 5,
      retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1 },
    });
    const result = await provider.fetchObservations(range('2027-01-14', '2027-01-15'));
    expect(result).toMatchObject({
      ok: false,
      failure: { code: 'timeout', status: 0, attempts: 2 },
    });
  });

  test('a body that never ends fails as timeout once the attempts are spent', async () => {
    let calls = 0;
    const fetch = (() => {
      calls++;
      return Promise.resolve(
        new Response(new ReadableStream({ start() {} }), {
          status: 200,
          headers: { ETag: '"etag-slow"' },
        }),
      );
    }) as typeof globalThis.fetch;
    const provider = createJourTempoProvider({
      fetch,
      now,
      sleep: noSleep,
      timeoutMs: 5,
      retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1 },
    });
    const result = await provider.fetchObservations(range('2027-01-14', '2027-01-15'));
    expect(result).toMatchObject({
      ok: false,
      failure: { code: 'timeout', status: 0, attempts: 2 },
    });
    expect(calls).toBe(2);
  });

  test('a 404 releases its unread body', async () => {
    let cancelled = false;
    const fetch = (() =>
      Promise.resolve(
        new Response(
          new ReadableStream({
            cancel() {
              cancelled = true;
            },
          }),
          { status: 404 },
        ),
      )) as typeof globalThis.fetch;
    const provider = createJourTempoProvider({ fetch, now, sleep: noSleep });
    const result = await provider.fetchObservations(range('2027-01-14', '2027-01-15'));
    expect(result).toMatchObject({ ok: false, failure: { code: 'rejected_request', status: 404 } });
    expect(cancelled).toBe(true);
  });

  test('a 404 is a rejected request, not retried', async () => {
    const fake = jourTempoFake([new Response('not found', { status: 404 })]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now, sleep: noSleep });
    const result = await provider.fetchObservations(range('2027-01-14', '2027-01-15'));
    expect(result).toMatchObject({
      ok: false,
      failure: { code: 'rejected_request', status: 404, attempts: 1 },
    });
    expect(fake.calls).toHaveLength(1);
  });

  test('an invalid range is rejected without any request', async () => {
    const fake = jourTempoFake([]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const result = await provider.fetchObservations(range('2027-01-15', '2027-01-14'));
    expect(result).toMatchObject({
      ok: false,
      failure: { code: 'rejected_request', status: 0, attempts: 0 },
    });
    expect(fake.calls).toHaveLength(0);
  });

  test('a baseUrl without trailing slash still resolves tempo.json under it', async () => {
    const fake = jourTempoFake([tempoResponse(tempoDocument(), '"etag-a"')]);
    const provider = createJourTempoProvider({
      baseUrl: 'https://mirror.example.test/api/v1',
      fetch: fake.fetch,
      now,
    });
    await provider.fetchObservations(range('2027-01-14', '2027-01-15'));
    expect(fake.calls[0]!.url).toBe('https://mirror.example.test/api/v1/tempo.json');
    expect(provider.source.uri).toBe('https://mirror.example.test/api/v1/');
  });

  test.each([
    ['spring', '2026-03-29', { '2026-03-28': 'bleu', '2026-03-29': 'blanc' }],
    ['autumn', '2026-10-25', { '2026-10-24': 'rouge', '2026-10-25': 'bleu' }],
  ])('keys the %s DST day by its local date', async (_, day, calendrier) => {
    const dayBefore = Object.keys(calendrier)[0]!;
    const document = tempoDocument({
      aujourdhui: {
        date: dayBefore,
        code: calendrier[dayBefore as keyof typeof calendrier],
        libelle: '',
      },
      demain: { date: day, code: calendrier[day as keyof typeof calendrier], libelle: '' },
      calendrier,
    });
    const fake = jourTempoFake([tempoResponse(document, '"etag-dst"')]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const snapshot = snapshotOf(
      await provider.fetchObservations(
        range(day, Temporal.PlainDate.from(day).add({ days: 1 }).toString()),
      ),
    );
    expect(snapshot.days.map((d) => [d.tariffDay, d.status])).toEqual([[day, 'CONFIRMED']]);
  });
});

describe('createJourTempoProvider history (tempo-historique.csv)', () => {
  // tempoDocument() starts its season calendar on 2027-01-12: earlier days need the CSV.
  const history = historyCsv([
    ['2027-01-08', 'rouge', '2026-2027'],
    ['2027-01-09', 'bleu', '2026-2027'],
    ['2027-01-10', 'inconnu', '2026-2027'],
    ['2027-01-11', 'blanc', '2026-2027'],
    ['2027-01-11', 'blanc', '2026-2027'],
    ['2027-01-12', 'bleu', '2026-2027'],
  ]);
  const csvUrl = 'https://jourtempo.fr/api/v1/tempo-historique.csv';

  test('a range before the season calendar is read from the CSV', async () => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      csvResponse(history, '"csv-1"'),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });

    const snapshot = snapshotOf(
      await provider.fetchObservations(range('2027-01-07', '2027-01-12')),
    );

    expect(fake.calls.map((c) => c.url)).toEqual([
      'https://jourtempo.fr/api/v1/tempo.json',
      csvUrl,
    ]);
    expect(fake.calls[1]!.headers.get('If-None-Match')).toBeNull();
    const common = {
      calendar: 'FR_TEMPO',
      source: JOUR_TEMPO_SOURCE,
      retrievedAt: NOW,
      expiresAt: '2027-01-15T12:00:00+01:00',
    };
    expect(snapshot.days).toEqual([
      { ...common, tariffDay: '2027-01-07', status: 'UNKNOWN' },
      {
        ...common,
        tariffDay: '2027-01-08',
        status: 'CONFIRMED',
        value: 'RED',
        sourceRevision: '"csv-1"',
      },
      {
        ...common,
        tariffDay: '2027-01-09',
        status: 'CONFIRMED',
        value: 'BLUE',
        sourceRevision: '"csv-1"',
      },
      { ...common, tariffDay: '2027-01-10', status: 'UNKNOWN', sourceRevision: '"csv-1"' },
      {
        ...common,
        tariffDay: '2027-01-11',
        status: 'CONFIRMED',
        value: 'WHITE',
        sourceRevision: '"csv-1"',
      },
    ]);
  });

  test('a range spanning history and the current season reads each part from its file', async () => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      csvResponse(history, '"csv-1"'),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });

    const snapshot = snapshotOf(
      await provider.fetchObservations(range('2027-01-10', '2027-01-16')),
    );

    expect(snapshot.days.map((d) => [d.tariffDay, d.status, d.value, d.sourceRevision])).toEqual([
      ['2027-01-10', 'UNKNOWN', undefined, '"csv-1"'],
      ['2027-01-11', 'CONFIRMED', 'WHITE', '"csv-1"'],
      ['2027-01-12', 'CONFIRMED', 'BLUE', '"etag-a"'],
      ['2027-01-13', 'CONFIRMED', 'RED', '"etag-a"'],
      ['2027-01-14', 'CONFIRMED', 'WHITE', '"etag-a"'],
      ['2027-01-15', 'UNKNOWN', undefined, '"etag-a"'],
    ]);
  });

  test('a range within the season calendar does not fetch the CSV', async () => {
    const fake = jourTempoFake([tempoResponse(tempoDocument(), '"etag-a"')]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    await provider.fetchObservations(range('2027-01-12', '2027-01-14'));
    expect(fake.calls).toHaveLength(1);
  });

  const row = (date: string, code: string, season = '2026-2027') => [date, code, season] as const;
  test.each<[string, string]>([
    ['a different header', historyCsv([]).replace('date,couleur,saison', 'date,color,season')],
    ['an empty body', ''],
    ['an unexpected code', historyCsv([row('2027-01-09', 'vert')])],
    ['an invalid date', historyCsv([row('2027-02-30', 'bleu')])],
    ['a date that is not YYYY-MM-DD', historyCsv([row('09/01/2027', 'bleu')])],
    [
      'a contradictory duplicate',
      historyCsv([row('2027-01-09', 'bleu'), row('2027-01-09', 'rouge')]),
    ],
    [
      'a season that does not contain the date',
      historyCsv([row('2027-01-09', 'bleu', '2027-2028')]),
    ],
    ['a missing column', 'date,couleur,saison\n2027-01-09,bleu\n'],
    ['an extra column', 'date,couleur,saison\n2027-01-09,bleu,2026-2027,x\n'],
    ['a blank line inside the body', 'date,couleur,saison\n\n2027-01-09,bleu,2026-2027\n'],
  ])('rejects the whole result on a CSV with %s', async (_, csv) => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      csvResponse(csv, '"csv-bad"'),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const result = await provider.fetchObservations(range('2027-01-09', '2027-01-14'));
    expect(result).toMatchObject({
      ok: false,
      failure: { code: 'invalid_response', status: 200, attempts: 1 },
    });
  });

  test('accepts CRLF line endings', async () => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      csvResponse(history.replaceAll('\n', '\r\n'), '"csv-1"'),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const snapshot = snapshotOf(
      await provider.fetchObservations(range('2027-01-08', '2027-01-09')),
    );
    expect(snapshot.days[0]).toMatchObject({ status: 'CONFIRMED', value: 'RED' });
  });

  test('a CSV failure fails the whole result, even for the days tempo.json covers', async () => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      new Response('busy', { status: 503 }),
    ]);
    const provider = createJourTempoProvider({
      fetch: fake.fetch,
      now,
      sleep: noSleep,
      retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1 },
    });
    const result = await provider.fetchObservations(range('2027-01-11', '2027-01-14'));
    expect(result).toMatchObject({
      ok: false,
      failure: { code: 'server_error', status: 503, attempts: 2 },
    });
    expect(fake.calls.map((c) => c.url)).toEqual([
      'https://jourtempo.fr/api/v1/tempo.json',
      csvUrl,
      csvUrl,
    ]);
  });

  test('a CSV 404 is a rejected request', async () => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      new Response('not found', { status: 404 }),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now, sleep: noSleep });
    const result = await provider.fetchObservations(range('2027-01-11', '2027-01-12'));
    expect(result).toMatchObject({
      ok: false,
      failure: { code: 'rejected_request', status: 404, attempts: 1 },
    });
  });

  test('CSV 304: conditional GET with its own ETag replays the cached history', async () => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      csvResponse(history, '"csv-1"'),
      new Response(null, { status: 304 }),
      new Response(null, { status: 304 }),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const first = await provider.fetchObservations(range('2027-01-08', '2027-01-13'));
    const second = await provider.fetchObservations(range('2027-01-08', '2027-01-13'));

    expect(fake.calls[2]!.headers.get('If-None-Match')).toBe('"etag-a"');
    expect(fake.calls[3]!.url).toBe(csvUrl);
    expect(fake.calls[3]!.headers.get('If-None-Match')).toBe('"csv-1"');
    expect(first.ok && first.notModified).toBe(false);
    expect(second.ok && second.notModified).toBe(true);
    expect(snapshotOf(second).days).toEqual(snapshotOf(first).days);
  });

  test('a changed CSV behind an unchanged tempo.json is not reported as notModified', async () => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      csvResponse(history, '"csv-1"'),
      new Response(null, { status: 304 }),
      csvResponse(history.replace('2027-01-10,inconnu', '2027-01-10,blanc'), '"csv-2"'),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    await provider.fetchObservations(range('2027-01-10', '2027-01-11'));
    const second = await provider.fetchObservations(range('2027-01-10', '2027-01-11'));
    expect(second.ok && second.notModified).toBe(false);
    expect(snapshotOf(second).days[0]).toMatchObject({
      status: 'CONFIRMED',
      value: 'WHITE',
      sourceRevision: '"csv-2"',
    });
  });

  test('a CSV 304 without a cached history is an invalid response', async () => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      new Response(null, { status: 304 }),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const result = await provider.fetchObservations(range('2027-01-11', '2027-01-12'));
    expect(result).toMatchObject({ ok: false, failure: { code: 'invalid_response', status: 304 } });
  });

  test("CSV days carry the file's Last-Modified as publishedAt, kept across a 304", async () => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      csvResponse(history, '"csv-1"', 'Wed, 13 Jan 2027 21:15:07 GMT'),
      new Response(null, { status: 304 }),
      new Response(null, { status: 304 }),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const first = snapshotOf(await provider.fetchObservations(range('2027-01-08', '2027-01-13')));
    const second = snapshotOf(await provider.fetchObservations(range('2027-01-08', '2027-01-13')));

    const csvDay = {
      status: 'CONFIRMED',
      value: 'RED',
      publishedAt: '2027-01-13T21:15:07Z',
      sourceRevision: '"csv-1"',
    };
    expect(first.days[0]).toMatchObject(csvDay);
    expect(second.days[0]).toMatchObject(csvDay);
    // tempo.json days keep the document's collecte_le.
    expect(first.days[4]).toMatchObject({ publishedAt: '2027-01-14T10:47:00+01:00' });
  });

  test.each([
    ['absent', undefined],
    ['not an IMF-fixdate', '2027-01-13T21:15:07Z'],
    ['an invalid date', 'Sat, 30 Feb 2027 21:15:07 GMT'],
  ])('without a valid Last-Modified (%s), CSV days carry no publishedAt', async (_name, header) => {
    const fake = jourTempoFake([
      tempoResponse(tempoDocument(), '"etag-a"'),
      csvResponse(history, '"csv-1"', header),
    ]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const snapshot = snapshotOf(
      await provider.fetchObservations(range('2027-01-08', '2027-01-09')),
    );
    expect(snapshot.days[0]).toMatchObject({ status: 'CONFIRMED', sourceRevision: '"csv-1"' });
    expect(snapshot.days[0]).not.toHaveProperty('publishedAt');
  });
});
