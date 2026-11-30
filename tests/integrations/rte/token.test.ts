import { describe, expect, test } from 'vite-plus/test';
import type { FetchWithRetryOptions } from '../../../src/integrations/http/fetch-with-retry.ts';
import {
  createRteTokenClient,
  redactFailure,
  RTE_TOKEN_URL,
} from '../../../src/integrations/rte/token.ts';
import {
  empty,
  fakeClock,
  json,
  recordingSleep,
  rteFake,
  TOKEN_URL,
  tokenResponse,
} from './fake-rte.ts';

// Synthetic CC0 data: credentials and tokens are invented canaries.

const CLIENT_ID = 'canary-id-token';
const CLIENT_SECRET = 'canary-secret-token';
const BASIC = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`, 'utf8').toString('base64');

function tokenClient(
  fetch: typeof globalThis.fetch,
  now: () => string,
  overrides: Partial<{ clientId: string; clientSecret: string }> = {},
) {
  const http: FetchWithRetryOptions = {
    fetch,
    sleep: recordingSleep().sleep,
    timeoutMs: 1_000,
    retry: { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 1_000 },
  };
  return createRteTokenClient({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    http,
    now,
    ...overrides,
  });
}

describe('createRteTokenClient', () => {
  test('posts Basic credentials as a form without grant_type or scope', async () => {
    const fake = rteFake([tokenResponse('tok-1')], []);
    const clock = fakeClock('2027-01-14T10:00:00Z');

    const result = await tokenClient(fake.fetch, clock.now).get();

    expect(result).toEqual({ ok: true, accessToken: 'tok-1' });
    expect(RTE_TOKEN_URL).toBe(TOKEN_URL);
    expect(fake.tokenCalls).toHaveLength(1);
    const call = fake.tokenCalls[0]!;
    expect(call.url).toBe(TOKEN_URL);
    expect(call.method).toBe('POST');
    expect(call.headers.get('Authorization')).toBe(`Basic ${BASIC}`);
    expect(call.headers.get('Content-Type')).toBe('application/x-www-form-urlencoded');
    expect(call.body ?? '').toBe('');
  });

  test('encodes non-Latin-1 credentials as UTF-8 instead of throwing', async () => {
    const fake = rteFake([tokenResponse('tok-1')], []);
    const clientSecret = 'canary-secret-é€';

    const result = await tokenClient(fake.fetch, fakeClock('2027-01-14T10:00:00Z').now, {
      clientSecret,
    }).get();

    expect(result.ok).toBe(true);
    const expected = Buffer.from(`${CLIENT_ID}:${clientSecret}`, 'utf8').toString('base64');
    expect(fake.tokenCalls[0]!.headers.get('Authorization')).toBe(`Basic ${expected}`);
  });

  test('caches the token until expires_in minus 60 s, then fetches a new one', async () => {
    const fake = rteFake([tokenResponse('tok-1', 7200), tokenResponse('tok-2', 7200)], []);
    const clock = fakeClock('2027-01-14T10:00:00Z');
    const client = tokenClient(fake.fetch, clock.now);

    expect(await client.get()).toEqual({ ok: true, accessToken: 'tok-1' });
    clock.advance(7200 - 60 - 1);
    expect(await client.get()).toEqual({ ok: true, accessToken: 'tok-1' });
    expect(fake.tokenCalls).toHaveLength(1);

    clock.advance(1);
    expect(await client.get()).toEqual({ ok: true, accessToken: 'tok-2' });
    expect(fake.tokenCalls).toHaveLength(2);
  });

  test('uses a token valid for 60 s or less once, without caching it', async () => {
    const fake = rteFake([tokenResponse('tok-short', 60), tokenResponse('tok-2')], []);
    const client = tokenClient(fake.fetch, fakeClock('2027-01-14T10:00:00Z').now);

    expect(await client.get()).toEqual({ ok: true, accessToken: 'tok-short' });
    expect(await client.get()).toEqual({ ok: true, accessToken: 'tok-2' });
    expect(fake.tokenCalls).toHaveLength(2);
  });

  test('invalidate drops the cached token it names, and only that one', async () => {
    const fake = rteFake([tokenResponse('tok-1'), tokenResponse('tok-2')], []);
    const client = tokenClient(fake.fetch, fakeClock('2027-01-14T10:00:00Z').now);

    await client.get();
    client.invalidate('some-other-token');
    expect(await client.get()).toEqual({ ok: true, accessToken: 'tok-1' });

    client.invalidate('tok-1');
    expect(await client.get()).toEqual({ ok: true, accessToken: 'tok-2' });
    expect(fake.tokenCalls).toHaveLength(2);
  });

  test('shares one token request between concurrent callers', async () => {
    const fake = rteFake([tokenResponse('tok-1')], []);
    const client = tokenClient(fake.fetch, fakeClock('2027-01-14T10:00:00Z').now);

    const results = await Promise.all([client.get(), client.get()]);

    expect(results).toEqual([
      { ok: true, accessToken: 'tok-1' },
      { ok: true, accessToken: 'tok-1' },
    ]);
    expect(fake.tokenCalls).toHaveLength(1);
  });

  test('reports missing credentials as auth_missing without any request', async () => {
    const fake = rteFake([tokenResponse('tok-1')], []);

    const result = await tokenClient(fake.fetch, fakeClock('2027-01-14T10:00:00Z').now, {
      clientSecret: '',
    }).get();

    expect(result).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'auth_missing', status: 0, attempts: 0 }),
    });
    expect(fake.tokenCalls).toHaveLength(0);
  });

  test.each([
    ['400 invalid_client', json(400, { error: 'invalid_client' }), 'auth_invalid', 400],
    ['401', empty(401), 'auth_invalid', 401],
    ['400 other error', json(400, { error: 'invalid_request' }), 'rejected_request', 400],
    ['400 without a JSON body', new Response('nope', { status: 400 }), 'rejected_request', 400],
    ['403', empty(403), 'rejected_request', 403],
    ['200 without access_token', json(200, { expires_in: 7200 }), 'invalid_response', 200],
    [
      '200 with an empty access_token',
      json(200, { access_token: '', expires_in: 7200 }),
      'invalid_response',
      200,
    ],
    ['200 without expires_in', json(200, { access_token: 'tok' }), 'invalid_response', 200],
    [
      '200 with expires_in 0',
      json(200, { access_token: 'tok', expires_in: 0 }),
      'invalid_response',
      200,
    ],
    [
      '200 with a string expires_in',
      json(200, { access_token: 'tok', expires_in: '7200' }),
      'invalid_response',
      200,
    ],
    ['200 not JSON', new Response('<html>', { status: 200 }), 'invalid_response', 200],
    ['302', empty(302), 'invalid_response', 302],
  ] as const)('maps a token %s to %s without retry', async (_, response, code, status) => {
    const fake = rteFake([response, tokenResponse('tok-late')], []);

    const result = await tokenClient(fake.fetch, fakeClock('2027-01-14T10:00:00Z').now).get();

    expect(result).toEqual({
      ok: false,
      failure: expect.objectContaining({ code, status, attempts: 1 }),
    });
    expect(fake.tokenCalls).toHaveLength(1);
  });

  test('retries a token 503 and keeps no failure once it succeeds', async () => {
    const fake = rteFake([empty(503), tokenResponse('tok-1')], []);

    const result = await tokenClient(fake.fetch, fakeClock('2027-01-14T10:00:00Z').now).get();

    expect(result).toEqual({ ok: true, accessToken: 'tok-1' });
    expect(fake.tokenCalls).toHaveLength(2);
  });

  test('does not cache a failure: the next call asks again', async () => {
    const fake = rteFake([json(400, { error: 'invalid_client' }), tokenResponse('tok-1')], []);
    const client = tokenClient(fake.fetch, fakeClock('2027-01-14T10:00:00Z').now);

    expect((await client.get()).ok).toBe(false);
    expect(await client.get()).toEqual({ ok: true, accessToken: 'tok-1' });
  });
});

describe('redactFailure', () => {
  test('redacts a secret that contains another secret without leaving fragments', () => {
    const clientId = 'canary-id';
    const clientSecret = 'left-canary-id-right';
    const failure = {
      code: 'network_error' as const,
      status: 0,
      message: `connect failed: ${clientSecret}`,
      attempts: 1,
    };

    const redacted = redactFailure(failure, ['', clientId, clientSecret]);

    expect(redacted.message).toBe('connect failed: [redacted]');
    expect(redacted.message).not.toContain('left');
    expect(redacted.message).not.toContain('right');
  });
});
