import { describe, expect, test } from 'vite-plus/test';
import {
  confirmedCalendarObservations,
  createJourTempoProvider,
  JOUR_TEMPO_SOURCE,
  resolveTariff,
} from '../../../src/index.ts';
import type {
  CalendarObservationSnapshot,
  ProviderResult,
  TariffDefinition,
} from '../../../src/index.ts';
import { readFixture } from '../../support/fixtures.ts';
import { jourTempoFake, tempoDocument, tempoResponse } from './fake-jourtempo.ts';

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
        tariffDay: '2027-01-16',
        status: 'UNKNOWN',
      },
    ]);
  });

  test('mirror days never reach billing without acceptMirror, and inconnu never becomes BLUE', async () => {
    const fake = jourTempoFake([tempoResponse(tempoDocument(), '"etag-a"')]);
    const provider = createJourTempoProvider({ fetch: fake.fetch, now });
    const snapshot = snapshotOf(
      await provider.fetchObservations(range('2027-01-14', '2027-01-16')),
    );
    const definition = readFixture('ir', 'synthetic-tempo.6kva.json') as TariffDefinition;
    const resolve = (observations: ReturnType<typeof confirmedCalendarObservations>) =>
      resolveTariff({
        definition,
        calendars: [observations.observations],
        period: { fromTariffDay: '2027-01-15', toTariffDay: '2027-01-16' },
      });

    const refused = confirmedCalendarObservations(snapshot);
    expect(refused.observations.days).toEqual({});
    expect(refused.excluded).toEqual([
      { tariffDay: '2027-01-14', reason: 'MIRROR_NOT_ACCEPTED' },
      { tariffDay: '2027-01-15', reason: 'UNKNOWN' },
    ]);

    const accepted = confirmedCalendarObservations(snapshot, { acceptMirror: true });
    expect(accepted.observations.days).toEqual({ '2027-01-14': 'WHITE' });
    const resolution = resolve(accepted);
    expect(resolution.gaps[0]?.reason).toBe('MISSING_CALENDAR_VALUE');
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
    const delays: number[] = [];
    const fake = jourTempoFake([
      new Response('slow down', { status: 429, headers: { 'Retry-After': '2' } }),
      tempoResponse(tempoDocument(), '"etag-a"'),
    ]);
    const provider = createJourTempoProvider({
      fetch: fake.fetch,
      now,
      sleep: (ms) => {
        delays.push(ms);
        return Promise.resolve();
      },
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
