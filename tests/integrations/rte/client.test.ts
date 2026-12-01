import { describe, expect, test } from 'vite-plus/test';
import { createRteClient } from '../../../src/integrations/rte/client.ts';
import {
  DATA_URL,
  empty,
  fakeClock,
  type FakeStep,
  json,
  recordingSleep,
  rteFake,
  tokenResponse,
} from './fake-rte.ts';

// Synthetic CC0 data: credentials, tokens and bodies are invented canaries.

const CLIENT_ID = 'canary-id-7f3a91';
const CLIENT_SECRET = 'canary-secret-c2e8d4';
const BASIC = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`, 'utf8').toString('base64');
const URL_ = `${DATA_URL}?start_date=2027-01-14T00:00:00%2B01:00&end_date=2027-01-15T00:00:00%2B01:00`;
const BODY = { tempo_like_calendars: [{ values: [] }] };

function setup(tokenSteps: readonly FakeStep[], dataSteps: readonly FakeStep[]) {
  const fake = rteFake(tokenSteps, dataSteps);
  const clock = fakeClock('2027-01-14T10:00:00Z');
  const { sleep, delays } = recordingSleep();
  const client = createRteClient({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    fetch: fake.fetch,
    now: clock.now,
    sleep,
    timeoutMs: 1_000,
    retry: { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 5_000 },
  });
  return { client, fake, clock, delays };
}

describe('createRteClient getJson', () => {
  test('sends the Bearer token and returns the parsed JSON body', async () => {
    const { client, fake } = setup([tokenResponse('tok-1')], [json(200, BODY)]);

    const result = await client.getJson(URL_);

    expect(result).toEqual({ ok: true, body: BODY, attempts: 1 });
    expect(fake.dataCalls).toHaveLength(1);
    expect(fake.dataCalls[0]!.url).toBe(URL_);
    expect(fake.dataCalls[0]!.method).toBe('GET');
    expect(fake.dataCalls[0]!.headers.get('Authorization')).toBe('Bearer tok-1');
    expect(fake.dataCalls[0]!.headers.get('Accept')).toBe('application/json');
  });

  test('reuses the cached token, then refreshes it after expiry', async () => {
    const { client, fake, clock } = setup(
      [tokenResponse('tok-1', 7200), tokenResponse('tok-2', 7200)],
      [json(200, BODY)],
    );

    await client.getJson(URL_);
    await client.getJson(URL_);
    expect(fake.tokenCalls).toHaveLength(1);

    clock.advance(7200 - 60);
    await client.getJson(URL_);
    expect(fake.tokenCalls).toHaveLength(2);
    expect(fake.dataCalls.map((call) => call.headers.get('Authorization'))).toEqual([
      'Bearer tok-1',
      'Bearer tok-1',
      'Bearer tok-2',
    ]);
  });

  test('on a data 401, invalidates the token and retries exactly once with a new one', async () => {
    const { client, fake } = setup(
      [tokenResponse('tok-revoked'), tokenResponse('tok-fresh')],
      [empty(401), json(200, BODY)],
    );

    const result = await client.getJson(URL_);

    expect(result).toEqual({ ok: true, body: BODY, attempts: 2 });
    expect(fake.tokenCalls).toHaveLength(2);
    expect(fake.dataCalls.map((call) => call.headers.get('Authorization'))).toEqual([
      'Bearer tok-revoked',
      'Bearer tok-fresh',
    ]);
  });

  test('maps a second data 401 to auth_invalid after a single retry', async () => {
    const { client, fake } = setup([tokenResponse('tok-1'), tokenResponse('tok-2')], [empty(401)]);

    const result = await client.getJson(URL_);

    expect(result).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'auth_invalid', status: 401, attempts: 2 }),
    });
    expect(fake.tokenCalls).toHaveLength(2);
    expect(fake.dataCalls).toHaveLength(2);
  });

  test('counts the data attempts when the fresh token after a data 401 fails', async () => {
    const { client, fake } = setup([tokenResponse('tok-1'), empty(401)], [empty(401)]);

    const result = await client.getJson(URL_);

    expect(result).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'auth_invalid', status: 401, attempts: 2 }),
    });
    expect(fake.tokenCalls).toHaveLength(2);
    expect(fake.dataCalls).toHaveLength(1);
  });

  test('maps a token 400 invalid_client to auth_invalid without any data request', async () => {
    const { client, fake } = setup([json(400, { error: 'invalid_client' })], [json(200, BODY)]);

    const result = await client.getJson(URL_);

    expect(result).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'auth_invalid', status: 400 }),
    });
    expect(fake.dataCalls).toHaveLength(0);
  });

  test('maps a data 400 with an empty body (no token received) to auth_missing', async () => {
    const { client } = setup(
      [tokenResponse('tok-1')],
      [empty(400, { 'WWW-Authenticate': 'Bearer error="invalid_request"' })],
    );

    expect(await client.getJson(URL_)).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'auth_missing', status: 400, attempts: 1 }),
    });
  });

  test('maps a 403 to not_subscribed without retry', async () => {
    const { client, fake } = setup([tokenResponse('tok-1')], [empty(403), json(200, BODY)]);

    expect(await client.getJson(URL_)).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'not_subscribed', status: 403, attempts: 1 }),
    });
    expect(fake.dataCalls).toHaveLength(1);
  });

  test.each(['01', '04', '05', '07'])(
    'maps a 400 TMPLIKSUPCON_TMPLIKCAL_F%s to rejected_request carrying the code',
    async (n) => {
      const code = `TMPLIKSUPCON_TMPLIKCAL_F${n}`;
      const { client, fake } = setup(
        [tokenResponse('tok-1')],
        [json(400, { error: code, error_description: 'synthetic description' })],
      );

      expect(await client.getJson(URL_)).toEqual({
        ok: false,
        failure: expect.objectContaining({
          code: 'rejected_request',
          status: 400,
          attempts: 1,
          sourceErrorCode: code,
        }),
      });
      expect(fake.dataCalls).toHaveLength(1);
    },
  );

  test('reads the F0x code from error_description when error does not carry it', async () => {
    const { client } = setup(
      [tokenResponse('tok-1')],
      [json(400, { error: 'invalid_request', error_description: 'TMPLIKSUPCON_TMPLIKCAL_F04: x' })],
    );

    const result = await client.getJson(URL_);

    expect(!result.ok && result.failure.sourceErrorCode).toBe('TMPLIKSUPCON_TMPLIKCAL_F04');
  });

  test.each([
    ['an unknown error code', json(400, { error: 'TMPLIKSUPCON_TMPLIKCAL_F0X' })],
    ['a non-JSON body', new Response('bad request', { status: 400 })],
  ])('maps a 400 with %s to rejected_request without a source code', async (_, response) => {
    const { client } = setup([tokenResponse('tok-1')], [response]);

    const result = await client.getJson(URL_);

    expect(result.ok).toBe(false);
    expect(!result.ok && result.failure.code).toBe('rejected_request');
    expect(!result.ok && 'sourceErrorCode' in result.failure).toBe(false);
  });

  test.each([404, 413, 414, 422])('maps a %s to rejected_request without retry', async (status) => {
    const { client, fake } = setup([tokenResponse('tok-1')], [empty(status), json(200, BODY)]);

    expect(await client.getJson(URL_)).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'rejected_request', status, attempts: 1 }),
    });
    expect(fake.dataCalls).toHaveLength(1);
    expect(fake.tokenCalls).toHaveLength(1);
  });

  test('honours a 429 Retry-After, then returns the success', async () => {
    const { client, delays } = setup(
      [tokenResponse('tok-1')],
      [empty(429, { 'Retry-After': '3' }), json(200, BODY)],
    );

    expect(await client.getJson(URL_)).toEqual({ ok: true, body: BODY, attempts: 2 });
    expect(delays).toEqual([3_000]);
  });

  test('reports rate_limited when 429 persists', async () => {
    const { client, fake } = setup([tokenResponse('tok-1')], [empty(429, { 'Retry-After': '1' })]);

    expect(await client.getJson(URL_)).toEqual({
      ok: false,
      failure: expect.objectContaining({
        code: 'rate_limited',
        status: 429,
        attempts: 3,
        retryAfterSeconds: 1,
      }),
    });
    expect(fake.dataCalls).toHaveLength(3);
  });

  test('retries a 503, then returns the success', async () => {
    const { client, delays } = setup([tokenResponse('tok-1')], [empty(503), json(200, BODY)]);

    expect(await client.getJson(URL_)).toEqual({ ok: true, body: BODY, attempts: 2 });
    expect(delays).toEqual([100]);
  });

  test('reports server_error once 5xx retries are exhausted', async () => {
    const { client, fake } = setup([tokenResponse('tok-1')], [empty(500)]);

    expect(await client.getJson(URL_)).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'server_error', status: 500, attempts: 3 }),
    });
    expect(fake.dataCalls).toHaveLength(3);
  });

  test('retries a 408, then reports timeout', async () => {
    const { client, fake } = setup([tokenResponse('tok-1')], [empty(408)]);

    expect(await client.getJson(URL_)).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'timeout', status: 408, attempts: 3 }),
    });
    expect(fake.dataCalls).toHaveLength(3);
  });

  test('aborts a hanging request, retries it and reports timeout', async () => {
    const { client, fake } = setup([tokenResponse('tok-1')], ['hang']);

    expect(await client.getJson(URL_)).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'timeout', status: 0, attempts: 3 }),
    });
    expect(fake.dataCalls).toHaveLength(3);
  }, 10_000);

  test('maps a 2xx body that is not JSON to invalid_response', async () => {
    const { client } = setup([tokenResponse('tok-1')], [new Response('<xml/>', { status: 200 })]);

    expect(await client.getJson(URL_)).toEqual({
      ok: false,
      failure: expect.objectContaining({ code: 'invalid_response', status: 200 }),
    });
  });
});

describe('createRteClient secret hygiene', () => {
  const TOKEN = 'canary-bearer-5b9e02';
  const SECRETS = [CLIENT_ID, CLIENT_SECRET, BASIC, TOKEN];
  // Every body, header and error echoes the secrets: a failure value that
  // copied any server or transport text would carry them. Before a token is
  // issued, only the credentials can be echoed.
  const credentials = `${CLIENT_ID} ${CLIENT_SECRET} Basic ${BASIC}`;
  const echo = `${credentials} Bearer ${TOKEN}`;
  const echoHeaders = { 'WWW-Authenticate': `Bearer error="invalid_token" ${echo}` };

  const paths: readonly [string, readonly FakeStep[], readonly FakeStep[]][] = [
    [
      'token invalid_client',
      [json(400, { error: 'invalid_client', error_description: echo }, echoHeaders)],
      [],
    ],
    ['token 401', [json(401, { error: echo }, echoHeaders)], []],
    ['token other 400', [json(400, { error: echo, error_description: echo })], []],
    ['token malformed', [json(200, { access_token: '', echo })], []],
    ['token network error', [new Error(`connect failed: ${credentials}`)], []],
    ['token 503', [json(503, { error: echo }, echoHeaders)], []],
    ['token timeout', ['hang'], []],
    ['data auth_missing', [tokenResponse(TOKEN)], [empty(400, echoHeaders)]],
    ['data 401', [tokenResponse(TOKEN)], [json(401, { error: echo }, echoHeaders)]],
    ['data 403', [tokenResponse(TOKEN)], [json(403, { error: echo }, echoHeaders)]],
    [
      'data 429',
      [tokenResponse(TOKEN)],
      [json(429, { error: echo }, { 'Retry-After': '1', ...echoHeaders })],
    ],
    [
      'data F0x',
      [tokenResponse(TOKEN)],
      [json(400, { error: 'TMPLIKSUPCON_TMPLIKCAL_F04', error_description: echo })],
    ],
    [
      'data other 400',
      [tokenResponse(TOKEN)],
      [json(400, { error: echo, error_description: echo })],
    ],
    ['data 404', [tokenResponse(TOKEN)], [json(404, { error: echo }, echoHeaders)]],
    ['data 503', [tokenResponse(TOKEN)], [json(503, { error: echo }, echoHeaders)]],
    ['data 408', [tokenResponse(TOKEN)], [json(408, { error: echo }, echoHeaders)]],
    ['data timeout', [tokenResponse(TOKEN)], ['hang']],
    ['data network error', [tokenResponse(TOKEN)], [new Error(`socket hang up: ${echo}`)]],
    ['data not JSON', [tokenResponse(TOKEN)], [new Response(`<${echo}>`, { status: 200 })]],
  ];

  test.each(paths)(
    'a %s failure carries no credential or token',
    async (_, tokenSteps, dataSteps) => {
      const { client } = setup(tokenSteps, dataSteps);

      const result = await client.getJson(URL_);

      expect(result.ok).toBe(false);
      const serialized = result.ok ? '' : `${JSON.stringify(result)} ${result.failure.message}`;
      for (const secret of SECRETS) expect(serialized).not.toContain(secret);
    },
    10_000,
  );
});
