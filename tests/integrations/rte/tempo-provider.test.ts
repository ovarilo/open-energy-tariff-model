import { describe, expect, test } from 'vite-plus/test';
import type { ProviderResult } from '../../../src/domain/calendar-observation-provider.ts';
import { createRteTempoProvider, RTE_TEMPO_SOURCE } from '../../../src/index.ts';
import { DATA_URL, fakeClock, type FakeStep, json, rteFake, tokenResponse } from './fake-rte.ts';

// Synthetic CC0 data shaped like the user guide sample (§5.1.1.3): every
// colour, date and `updated_date` is invented. No real RTE response here.

const CLIENT_ID = 'canary-id-5b1e07';
const CLIENT_SECRET = 'canary-secret-9d40aa';

interface Day {
  readonly day: string;
  readonly value: string;
  readonly fallback?: string;
  readonly updated?: string;
  /** Overrides of the raw interval, for malformed entries. */
  readonly start?: string;
  readonly end?: string;
}

/** Paris midnight of `day` as RTE writes it, `YYYY-MM-DDT00:00:00+hh:mm`. */
function parisMidnight(day: string): string {
  const zoned = Temporal.PlainDate.from(day).toZonedDateTime('Europe/Paris');
  return `${day}T00:00:00${zoned.offset}`;
}

function nextDay(day: string): string {
  return Temporal.PlainDate.from(day).add({ days: 1 }).toString();
}

function entry(d: Day) {
  return {
    start_date: d.start ?? parisMidnight(d.day),
    end_date: d.end ?? parisMidnight(nextDay(d.day)),
    value: d.value,
    ...(d.fallback === undefined ? {} : { fallback: d.fallback }),
    updated_date: d.updated ?? `${d.day}T00:00:00+01:00`,
  };
}

/** A synthetic response; entries are listed newest first, as RTE does (TLC-RG03). */
function calendar(days: readonly Day[]): Response {
  const values = days.map(entry).reverse();
  return json(200, {
    tempo_like_calendars: [
      {
        start_date: values.at(-1)?.start_date ?? '2099-01-01T00:00:00+01:00',
        end_date: values[0]?.end_date ?? '2099-01-02T00:00:00+01:00',
        values,
      },
    ],
  });
}

function setup(
  dataSteps: readonly FakeStep[],
  options: { now?: string; includeFallback?: boolean; tokenSteps?: readonly FakeStep[] } = {},
) {
  const fake = rteFake(options.tokenSteps ?? [tokenResponse('tok-1')], dataSteps);
  const clock = fakeClock(options.now ?? '2027-01-14T10:00:00Z');
  const provider = createRteTempoProvider({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    fetch: fake.fetch,
    now: clock.now,
    sleep: () => Promise.resolve(),
    retry: { maxAttempts: 1, baseDelayMs: 1, maxDelayMs: 1 },
    timeoutMs: 1_000,
    ...(options.includeFallback === undefined ? {} : { includeFallback: options.includeFallback }),
  });
  return { provider, fake, clock };
}

function snapshotOf(result: ProviderResult) {
  if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result.failure)}`);
  return result.snapshot;
}

function failureOf(result: ProviderResult) {
  if (result.ok) throw new Error('expected a failure');
  return result.failure;
}

const statuses = (result: ProviderResult) =>
  snapshotOf(result).days.map((d) => [d.tariffDay, d.status, d.value]);

function windowOf(url: string) {
  const params = new URL(url).searchParams;
  return {
    start: params.get('start_date'),
    end: params.get('end_date'),
    fallback: params.get('fallback_status'),
  };
}

describe('createRteTempoProvider', () => {
  test('exposes the authoritative RTE source', () => {
    const { provider } = setup([]);
    expect(provider.source).toEqual({
      id: 'rte',
      authority: 'AUTHORITATIVE',
      uri: 'https://data.rte-france.com/catalog/-/api/consumption/Tempo-Like-Supply-Contract/v1.1',
      licence: 'RTE CGU art. 9',
      attribution: 'Source : RTE (data.rte-france.com)',
    });
    expect(RTE_TEMPO_SOURCE).toEqual(provider.source);
  });

  test('requests Paris midnights with an encoded offset and confirms a valid range', async () => {
    const { provider, fake } = setup([
      calendar([
        { day: '2027-01-12', value: 'BLUE', updated: '2027-01-11T10:45:00+01:00' },
        { day: '2027-01-13', value: 'WHITE', updated: '2027-01-12T10:45:00+01:00' },
        { day: '2027-01-14', value: 'RED', updated: '2027-01-13T10:45:00+01:00' },
      ]),
    ]);
    const result = await provider.fetchObservations({
      fromTariffDay: '2027-01-12',
      toTariffDay: '2027-01-15',
    });

    expect(fake.dataCalls).toHaveLength(1);
    const url = fake.dataCalls[0]!.url;
    expect(url.startsWith(`${DATA_URL}?`)).toBe(true);
    expect(url).toContain('start_date=2027-01-12T00%3A00%3A00%2B01%3A00');
    expect(windowOf(url)).toEqual({
      start: '2027-01-12T00:00:00+01:00',
      end: '2027-01-15T00:00:00+01:00',
      fallback: 'true',
    });
    const snapshot = snapshotOf(result);
    expect(result.ok && result.notModified).toBe(false);
    expect(snapshot).toMatchObject({
      calendar: 'FR_TEMPO',
      timeZone: 'Europe/Paris',
      source: RTE_TEMPO_SOURCE,
      retrievedAt: '2027-01-14T10:00:00Z',
      findings: [],
    });
    expect(snapshot.days[2]).toEqual({
      calendar: 'FR_TEMPO',
      tariffDay: '2027-01-14',
      status: 'CONFIRMED',
      value: 'RED',
      source: RTE_TEMPO_SOURCE,
      publishedAt: '2027-01-13T10:45:00+01:00',
      sourceRevision: '2027-01-13T10:45:00+01:00',
      retrievedAt: '2027-01-14T10:00:00Z',
    });
    expect(statuses(result)).toEqual([
      ['2027-01-12', 'CONFIRMED', 'BLUE'],
      ['2027-01-13', 'CONFIRMED', 'WHITE'],
      ['2027-01-14', 'CONFIRMED', 'RED'],
    ]);
  });

  test('accepts entries in any order', async () => {
    const days = [
      { day: '2027-01-12', value: 'BLUE' },
      { day: '2027-01-13', value: 'WHITE' },
    ];
    const newestFirst = setup([calendar(days)]);
    const oldestFirst = setup([
      json(200, { tempo_like_calendars: [{ values: days.map((d) => entry(d)) }] }),
    ]);
    const range = { fromTariffDay: '2027-01-12', toTariffDay: '2027-01-14' };
    expect(statuses(await oldestFirst.provider.fetchObservations(range))).toEqual(
      statuses(await newestFirst.provider.fetchObservations(range)),
    );
  });

  test('leaves an unpublished tomorrow UNKNOWN, then confirms it at the next poll', async () => {
    const today = { day: '2027-01-14', value: 'WHITE', updated: '2027-01-13T10:45:00+01:00' };
    const { provider } = setup([
      calendar([today]),
      calendar([today, { day: '2027-01-15', value: 'RED', updated: '2027-01-14T10:42:00+01:00' }]),
    ]);
    const range = { fromTariffDay: '2027-01-14', toTariffDay: '2027-01-16' };

    const before = await provider.fetchObservations(range);
    expect(statuses(before)).toEqual([
      ['2027-01-14', 'CONFIRMED', 'WHITE'],
      ['2027-01-15', 'UNKNOWN', undefined],
    ]);
    expect(snapshotOf(before).days[1]).not.toHaveProperty('value');

    const after = await provider.fetchObservations(range);
    expect(statuses(after)).toEqual([
      ['2027-01-14', 'CONFIRMED', 'WHITE'],
      ['2027-01-15', 'CONFIRMED', 'RED'],
    ]);
  });

  test('reports a correction as a new revision of the day', async () => {
    const { provider } = setup([
      calendar([{ day: '2027-01-14', value: 'WHITE', updated: '2027-01-13T10:45:00+01:00' }]),
      calendar([{ day: '2027-01-14', value: 'RED', updated: '2027-01-13T16:05:00+01:00' }]),
    ]);
    const range = { fromTariffDay: '2027-01-14', toTariffDay: '2027-01-15' };
    const first = snapshotOf(await provider.fetchObservations(range)).days[0]!;
    const second = snapshotOf(await provider.fetchObservations(range)).days[0]!;
    expect([first.value, first.sourceRevision]).toEqual(['WHITE', '2027-01-13T10:45:00+01:00']);
    expect([second.value, second.sourceRevision]).toEqual(['RED', '2027-01-13T16:05:00+01:00']);
  });

  test('marks a fallback day PROVISIONAL and an explicit "false" CONFIRMED', async () => {
    const { provider } = setup([
      calendar([
        { day: '2027-01-14', value: 'BLUE', fallback: 'false' },
        { day: '2027-01-15', value: 'WHITE', fallback: 'true' },
      ]),
    ]);
    const result = await provider.fetchObservations({
      fromTariffDay: '2027-01-14',
      toTariffDay: '2027-01-16',
    });
    expect(statuses(result)).toEqual([
      ['2027-01-14', 'CONFIRMED', 'BLUE'],
      ['2027-01-15', 'PROVISIONAL', 'WHITE'],
    ]);
  });

  test('omits fallback_status when includeFallback is off', async () => {
    const { provider, fake } = setup([calendar([])], { includeFallback: false });
    await provider.fetchObservations({ fromTariffDay: '2027-01-14', toTariffDay: '2027-01-15' });
    expect(new URL(fake.dataCalls[0]!.url).searchParams.has('fallback_status')).toBe(false);
  });

  test.each([
    ['a boolean', true],
    ['an unknown string', 'yes'],
  ])('rejects a fallback given as %s', async (_, fallback) => {
    const body = {
      tempo_like_calendars: [
        { values: [{ ...entry({ day: '2027-01-14', value: 'RED' }), fallback }] },
      ],
    };
    const { provider } = setup([json(200, body)]);
    const failure = failureOf(
      await provider.fetchObservations({ fromTariffDay: '2027-01-14', toTariffDay: '2027-01-15' }),
    );
    expect(failure.code).toBe('invalid_response');
  });

  test('collapses an identical duplicate', async () => {
    const day = { day: '2027-01-14', value: 'RED', updated: '2027-01-13T10:45:00+01:00' };
    const { provider } = setup([calendar([day, day])]);
    const result = await provider.fetchObservations({
      fromTariffDay: '2027-01-14',
      toTariffDay: '2027-01-15',
    });
    expect(statuses(result)).toEqual([['2027-01-14', 'CONFIRMED', 'RED']]);
    expect(snapshotOf(result).findings).toEqual([]);
  });

  test('turns a contradictory duplicate into UNKNOWN with a SOURCE_CONFLICT finding', async () => {
    const { provider } = setup([
      calendar([
        { day: '2027-01-13', value: 'BLUE' },
        { day: '2027-01-14', value: 'RED' },
        { day: '2027-01-14', value: 'WHITE' },
      ]),
    ]);
    const result = await provider.fetchObservations({
      fromTariffDay: '2027-01-13',
      toTariffDay: '2027-01-15',
    });
    expect(statuses(result)).toEqual([
      ['2027-01-13', 'CONFIRMED', 'BLUE'],
      ['2027-01-14', 'UNKNOWN', undefined],
    ]);
    expect(snapshotOf(result).findings).toEqual([
      { code: 'SOURCE_CONFLICT', tariffDay: '2027-01-14', detail: expect.any(String) },
    ]);
  });

  test.each([
    // Spring forward: the day lasts 23 h, the offset changes at its end.
    ['2026-03-29', '2026-03-29T00:00:00+01:00', '2026-03-30T00:00:00+02:00'],
    // Fall back: the day lasts 25 h.
    ['2026-10-25', '2026-10-25T00:00:00+02:00', '2026-10-26T00:00:00+01:00'],
  ])('handles the DST day %s', async (day, start, end) => {
    const { provider, fake } = setup([calendar([{ day, value: 'BLUE' }])], {
      now: '2026-12-01T10:00:00Z',
    });
    const result = await provider.fetchObservations({
      fromTariffDay: day,
      toTariffDay: nextDay(day),
    });
    expect(windowOf(fake.dataCalls[0]!.url)).toMatchObject({ start, end });
    expect(entry({ day, value: 'BLUE' })).toMatchObject({ start_date: start, end_date: end });
    expect(statuses(result)).toEqual([[day, 'CONFIRMED', 'BLUE']]);
  });

  test.each([
    ['a wrong offset', { start: '2027-01-14T00:00:00+02:00' }],
    // 01:00 in Paris, still on the right day: only the offset gives it away.
    ['a UTC offset', { start: '2027-01-14T00:00:00+00:00' }],
    ['a UTC start', { start: '2027-01-13T23:00:00Z' }],
    ['a start after midnight', { start: '2027-01-14T06:00:00+01:00' }],
    ['an end that is not the next midnight', { end: '2027-01-16T00:00:00+01:00' }],
    ['an end with a wrong offset', { end: '2027-01-15T00:00:00+02:00' }],
    ['an unknown colour', { value: 'BLEU' }],
    ['an invalid updated_date', { updated: 'yesterday' }],
  ])('rejects %s as invalid_response', async (_, override) => {
    const { provider } = setup([calendar([{ day: '2027-01-14', value: 'RED', ...override }])]);
    const failure = failureOf(
      await provider.fetchObservations({ fromTariffDay: '2027-01-14', toTariffDay: '2027-01-15' }),
    );
    expect(failure).toMatchObject({ code: 'invalid_response', status: 200 });
  });

  test.each([
    ['not an envelope', { values: [] }],
    ['two calendars', { tempo_like_calendars: [{ values: [] }, { values: [] }] }],
    ['values not an array', { tempo_like_calendars: [{ values: {} }] }],
  ])('rejects a body that is %s', async (_, body) => {
    const { provider } = setup([json(200, body)]);
    const failure = failureOf(
      await provider.fetchObservations({ fromTariffDay: '2027-01-14', toTariffDay: '2027-01-15' }),
    );
    expect(failure.code).toBe('invalid_response');
  });

  test('rejects a day outside the requested window', async () => {
    const { provider } = setup([calendar([{ day: '2027-01-10', value: 'RED' }])]);
    const failure = failureOf(
      await provider.fetchObservations({ fromTariffDay: '2027-01-14', toTariffDay: '2027-01-15' }),
    );
    expect(failure.code).toBe('invalid_response');
  });

  test('never asks beyond today + 2 (F04): later days are UNKNOWN', async () => {
    // 2027-01-14T23:30Z is already 2027-01-15 in Paris: tomorrow is 2027-01-16.
    const { provider, fake } = setup([calendar([{ day: '2027-01-15', value: 'WHITE' }])], {
      now: '2027-01-14T23:30:00Z',
    });
    const result = await provider.fetchObservations({
      fromTariffDay: '2027-01-15',
      toTariffDay: '2027-01-20',
    });
    expect(fake.dataCalls).toHaveLength(1);
    expect(windowOf(fake.dataCalls[0]!.url)).toMatchObject({
      start: '2027-01-15T00:00:00+01:00',
      end: '2027-01-17T00:00:00+01:00',
    });
    expect(statuses(result)).toEqual([
      ['2027-01-15', 'CONFIRMED', 'WHITE'],
      ['2027-01-16', 'UNKNOWN', undefined],
      ['2027-01-17', 'UNKNOWN', undefined],
      ['2027-01-18', 'UNKNOWN', undefined],
      ['2027-01-19', 'UNKNOWN', undefined],
    ]);
  });

  test('sends no request for a range entirely after tomorrow or empty (F05)', async () => {
    const { provider, fake } = setup([]);
    const future = await provider.fetchObservations({
      fromTariffDay: '2027-01-16',
      toTariffDay: '2027-01-18',
    });
    const empty = await provider.fetchObservations({
      fromTariffDay: '2027-01-14',
      toTariffDay: '2027-01-14',
    });
    expect(fake.dataCalls).toHaveLength(0);
    expect(fake.tokenCalls).toHaveLength(0);
    expect(statuses(future)).toEqual([
      ['2027-01-16', 'UNKNOWN', undefined],
      ['2027-01-17', 'UNKNOWN', undefined],
    ]);
    expect(statuses(empty)).toEqual([]);
  });

  test('splits a range longer than 365 days into windows of at most 365 days', async () => {
    const { provider, fake } = setup(
      [
        calendar([{ day: '2024-01-01', value: 'RED' }]),
        calendar([{ day: '2025-01-01', value: 'BLUE' }]),
        calendar([{ day: '2026-01-02', value: 'WHITE' }]),
      ],
      { now: '2026-01-10T10:00:00Z' },
    );
    const result = await provider.fetchObservations({
      fromTariffDay: '2024-01-01',
      toTariffDay: '2026-01-03',
    });
    expect(fake.dataCalls.map((c) => windowOf(c.url))).toEqual([
      { start: '2024-01-01T00:00:00+01:00', end: '2024-12-31T00:00:00+01:00', fallback: 'true' },
      { start: '2024-12-31T00:00:00+01:00', end: '2025-12-31T00:00:00+01:00', fallback: 'true' },
      { start: '2025-12-31T00:00:00+01:00', end: '2026-01-03T00:00:00+01:00', fallback: 'true' },
    ]);
    const days = snapshotOf(result).days;
    expect(days).toHaveLength(733);
    expect(days.filter((d) => d.status === 'CONFIRMED').map((d) => d.tariffDay)).toEqual([
      '2024-01-01',
      '2025-01-01',
      '2026-01-02',
    ]);
  });

  test('keeps every window under 366 × 24 h across two autumn DST changes', async () => {
    const { provider, fake } = setup([calendar([]), calendar([])], {
      now: '2026-11-10T10:00:00Z',
    });
    await provider.fetchObservations({
      fromTariffDay: '2025-10-26',
      toTariffDay: '2026-10-28',
    });
    const durations = fake.dataCalls.map((c) => {
      const { start, end } = windowOf(c.url);
      return Temporal.Instant.from(start!).until(Temporal.Instant.from(end!)).total('hours');
    });
    expect(durations).toHaveLength(2);
    for (const hours of durations) expect(hours).toBeLessThanOrEqual(366 * 24);
  });

  test('fails whole when one window fails', async () => {
    const { provider } = setup(
      [calendar([{ day: '2024-01-01', value: 'RED' }]), json(200, { nothing: true })],
      { now: '2026-01-10T10:00:00Z' },
    );
    const result = await provider.fetchObservations({
      fromTariffDay: '2024-01-01',
      toTariffDay: '2025-06-01',
    });
    expect(failureOf(result).code).toBe('invalid_response');
  });

  test('propagates an authentication failure', async () => {
    const { provider, fake } = setup([], {
      tokenSteps: [json(401, { error: 'invalid_client' })],
    });
    const failure = failureOf(
      await provider.fetchObservations({ fromTariffDay: '2027-01-14', toTariffDay: '2027-01-15' }),
    );
    expect(failure.code).toBe('auth_invalid');
    expect(fake.dataCalls).toHaveLength(0);
    expect(JSON.stringify(failure)).not.toContain(CLIENT_SECRET);
  });

  test('rejects an invalid range without a request', async () => {
    const { provider, fake } = setup([]);
    const failure = failureOf(
      await provider.fetchObservations({ fromTariffDay: '2027-01-15', toTariffDay: '2027-01-14' }),
    );
    expect(failure).toMatchObject({ code: 'rejected_request', attempts: 0 });
    expect(fake.dataCalls).toHaveLength(0);
  });
});
