import { describe, expect, test } from 'vite-plus/test';
import { runRteProbe } from '../../scripts/rte-probe-run.ts';
import {
  calendar,
  empty,
  type FakeStep,
  json,
  rteFake,
  tokenResponse,
} from '../integrations/rte/fake-rte.ts';

// Synthetic answers: what RTE really does is what the probe is for.

const CLIENT_ID = 'canary-id-77aa01';
const CLIENT_SECRET = 'canary-secret-31fe90';

async function probe(
  steps: readonly FakeStep[],
  {
    now = '2027-01-14T08:00:00Z',
    tokens = [tokenResponse('canary-token-c2')],
  }: { now?: string; tokens?: readonly FakeStep[] } = {},
) {
  const fake = rteFake(tokens, steps);
  const { lines, exitCode } = await runRteProbe({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    fetch: fake.fetch,
    now: () => now,
  });
  const windows = fake.dataCalls.map(({ url }) => {
    const query = new URL(url).searchParams;
    return [query.get('start_date'), query.get('end_date')];
  });
  return { text: lines.join('\n'), exitCode, windows };
}

const refused = json(400, { error: 'TMPLIKSUPCON_TMPLIKCAL_F01', error_description: 'RED secret' });

describe('runRteProbe', () => {
  test('reports the shape of each answer, never a colour, a body or a credential', async () => {
    const { text, exitCode } = await probe([
      calendar([
        { day: '2027-01-13', value: 'WHITE' },
        { day: '2027-01-14', value: 'RED', fallback: 'true' },
      ]),
      json(200, { tempo_like_calendars: [] }, { 'X-RateLimit-Limit': '50', 'X-Quota': 'RED' }),
      refused,
      json(200, { tempo_like_calendars: [{ values: [{ start_date: 'RED', fallback: 'RED' }] }] }),
    ]);
    expect(text).toBe(
      [
        'Asked at 2027-01-14T09:00:00+01:00',
        '#41 yesterday to tomorrow: accepted, 1 calendar(s), 2 day(s)',
        '  2027-01-14T00:00:00+01:00/2027-01-15T00:00:00+01:00 fallback=true',
        '  2027-01-13T00:00:00+01:00/2027-01-14T00:00:00+01:00',
        '  #42 token response, HTTP 200, quota headers: none',
        '  #42 data response, HTTP 200, quota headers: none',
        '#41 tomorrow alone: accepted, 0 calendar(s), 0 day(s)',
        '  #42 data response, HTTP 200, quota headers: x-quota=(not a number) x-ratelimit-limit=50',
        '#45 yesterday, bounds at 06:00: rejected_request, HTTP 400, TMPLIKSUPCON_TMPLIKCAL_F01',
        '  #42 data response, HTTP 400, quota headers: none',
        '#45 yesterday, midnights written in UTC: accepted, 1 calendar(s), 1 day(s)',
        '  (not a date)/(not a date) fallback=(string)',
        '  #42 data response, HTTP 200, quota headers: none',
      ].join('\n'),
    );
    expect(text).not.toMatch(/BLUE|WHITE|RED|canary/);
    expect(exitCode).toBe(0);
  });

  test('ties each quota header to its own response, token or data', async () => {
    const remaining = (count: string) => ({ 'X-RateLimit-Remaining': count });
    const body = { tempo_like_calendars: [] };
    const token = (name: string, count: string) =>
      json(200, { access_token: name, token_type: 'Bearer', expires_in: 7200 }, remaining(count));
    const { text } = await probe(
      [
        json(200, body, remaining('49')),
        empty(401, remaining('48')),
        json(200, body, remaining('47')),
        json(200, body),
      ],
      { tokens: [token('canary-t1', '900'), token('canary-t2', '899')] },
    );
    expect(text.split('\n').slice(1)).toEqual([
      '#41 yesterday to tomorrow: accepted, 0 calendar(s), 0 day(s)',
      '  #42 token response, HTTP 200, quota headers: x-ratelimit-remaining=900',
      '  #42 data response, HTTP 200, quota headers: x-ratelimit-remaining=49',
      '#41 tomorrow alone: accepted, 0 calendar(s), 0 day(s)',
      '  #42 data response, HTTP 401, quota headers: x-ratelimit-remaining=48',
      '  #42 token response, HTTP 200, quota headers: x-ratelimit-remaining=899',
      '  #42 data response, HTTP 200, quota headers: x-ratelimit-remaining=47',
      '#45 yesterday, bounds at 06:00: accepted, 0 calendar(s), 0 day(s)',
      '  #42 data response, HTTP 200, quota headers: none',
      '#45 yesterday, midnights written in UTC: accepted, 0 calendar(s), 0 day(s)',
      '  #42 data response, HTTP 200, quota headers: none',
    ]);
    expect(text).not.toContain('canary');
  });

  test('asks for the same days with each kind of bound, across a clock change', async () => {
    const { windows } = await probe([calendar([])], { now: '2026-03-30T08:00:00Z' });
    expect(windows).toEqual([
      ['2026-03-29T00:00:00+01:00', '2026-04-01T00:00:00+02:00'],
      ['2026-03-31T00:00:00+02:00', '2026-04-01T00:00:00+02:00'],
      ['2026-03-29T06:00:00+02:00', '2026-03-30T06:00:00+02:00'],
      ['2026-03-28T23:00:00Z', '2026-03-29T22:00:00Z'],
    ]);
  });

  test.each([
    ['not_subscribed, HTTP 403', empty(403)],
    ['rate_limited, HTTP 429', empty(429, { 'Retry-After': '60' })],
  ])('stops at the first answer that is not about the question: %s', async (reason, response) => {
    const { text, exitCode, windows } = await probe([response]);
    expect(text).toContain(`#41 yesterday to tomorrow: ${reason}`);
    expect(text).toContain(`data response, ${reason.split(', ')[1]!}`);
    expect(windows).toHaveLength(1);
    expect(exitCode).toBe(1);
  });
});
