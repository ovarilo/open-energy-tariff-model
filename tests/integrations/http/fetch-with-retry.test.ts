import { describe, expect, test } from 'vite-plus/test';
import { fetchWithRetry, type FetchWithRetryOptions } from '../../../src/index.ts';

/** A factory step builds a fresh response per call, for bodies that cannot be replayed. */
type Step = Response | Error | 'hang' | (() => Response);

/** Fake fetch answering each call with the next scripted step. */
function scriptedFetch(steps: readonly Step[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = ((url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)]!;
    if (step === 'hang') {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    if (typeof step === 'function') return Promise.resolve(step());
    return step instanceof Error ? Promise.reject(step) : Promise.resolve(step);
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

function recordingSleep() {
  const delays: number[] = [];
  const sleep = (ms: number) => {
    delays.push(ms);
    return Promise.resolve();
  };
  return { sleep, delays };
}

const status = (code: number, headers: Record<string, string> = {}) =>
  new Response(code === 204 || code === 304 ? null : 'body', { status: code, headers });

function options(
  fetch: typeof globalThis.fetch,
  sleep: (ms: number) => Promise<void>,
  overrides: Partial<FetchWithRetryOptions> = {},
): FetchWithRetryOptions {
  return {
    fetch,
    sleep,
    timeoutMs: 1_000,
    retry: { maxAttempts: 3, baseDelayMs: 100, maxDelayMs: 1_000 },
    ...overrides,
  };
}

const url = 'https://example.test/data.json';

describe('fetchWithRetry', () => {
  test('returns a 2xx response at the first attempt without sleeping', async () => {
    const { fetch, calls } = scriptedFetch([status(200)]);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(
      url,
      { headers: { Accept: 'application/json' } },
      options(fetch, sleep),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.response.status).toBe(200);
    expect(result.attempts).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(url);
    expect(new Headers(calls[0]!.init.headers).get('Accept')).toBe('application/json');
    expect(delays).toEqual([]);
  });

  test('returns a 304 as a response, not as a failure', async () => {
    const { fetch } = scriptedFetch([status(304)]);
    const { sleep } = recordingSleep();
    const result = await fetchWithRetry(url, {}, options(fetch, sleep));
    expect(result.ok && result.response.status).toBe(304);
  });

  test.each([400, 401, 403, 404])(
    'never retries a %i and returns it to the caller',
    async (code) => {
      const { fetch, calls } = scriptedFetch([status(code), status(200)]);
      const { sleep, delays } = recordingSleep();
      const result = await fetchWithRetry(url, {}, options(fetch, sleep));
      expect(result.ok && result.response.status).toBe(code);
      expect(calls).toHaveLength(1);
      expect(delays).toEqual([]);
    },
  );

  test('retries a 503 with exponential backoff, then returns the success', async () => {
    const { fetch, calls } = scriptedFetch([status(503), status(502), status(200)]);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(url, {}, options(fetch, sleep));
    expect(result.ok && result.response.status).toBe(200);
    expect(result.ok && result.attempts).toBe(3);
    expect(calls).toHaveLength(3);
    expect(delays).toEqual([100, 200]);
  });

  test('caps the backoff at maxDelayMs and stops after maxAttempts on 5xx', async () => {
    const { fetch, calls } = scriptedFetch([status(500)]);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(
      url,
      {},
      options(fetch, sleep, { retry: { maxAttempts: 5, baseDelayMs: 300, maxDelayMs: 1_000 } }),
    );
    expect(result).toEqual({
      ok: false,
      failure: {
        code: 'server_error',
        status: 500,
        message: expect.stringContaining('500'),
        attempts: 5,
      },
    });
    expect(calls).toHaveLength(5);
    expect(delays).toEqual([300, 600, 1_000, 1_000]);
  });

  test('honours a 429 Retry-After in seconds, then returns the success', async () => {
    const { fetch, calls } = scriptedFetch([status(429, { 'Retry-After': '1' }), status(200)]);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(url, {}, options(fetch, sleep));
    expect(result.ok && result.attempts).toBe(2);
    expect(calls).toHaveLength(2);
    expect(delays).toEqual([1_000]);
  });

  test('stops at once with rate_limited when Retry-After exceeds maxDelayMs', async () => {
    const { fetch, calls } = scriptedFetch([status(429, { 'Retry-After': '120' }), status(200)]);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(url, {}, options(fetch, sleep));
    expect(result).toEqual({
      ok: false,
      failure: {
        code: 'rate_limited',
        status: 429,
        message: expect.stringContaining('120'),
        attempts: 1,
        retryAfterSeconds: 120,
      },
    });
    expect(calls).toHaveLength(1);
    expect(delays).toEqual([]);
  });

  test('falls back to backoff without a usable Retry-After and reports rate_limited when exhausted', async () => {
    const { fetch, calls } = scriptedFetch([
      status(429),
      status(429, { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' }),
      status(429, { 'Retry-After': '0' }),
    ]);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(url, {}, options(fetch, sleep));
    expect(result).toEqual({
      ok: false,
      failure: {
        code: 'rate_limited',
        status: 429,
        message: expect.any(String),
        attempts: 3,
        retryAfterSeconds: 0,
      },
    });
    expect(calls).toHaveLength(3);
    expect(delays).toEqual([100, 200]);
  });

  test.each([
    ['negative', '-5'],
    ['NaN', 'NaN'],
    ['Infinity', 'Infinity'],
    ['exponent', '1e400'],
    ['decimal', '1.5'],
    ['400 digits', '9'.repeat(400)],
    ['30 digits', '9'.repeat(30)],
  ])('ignores a %s Retry-After and falls back to the backoff', async (_name, value) => {
    const { fetch } = scriptedFetch([
      status(429, { 'Retry-After': value }),
      status(429, { 'Retry-After': value }),
      status(429, { 'Retry-After': value }),
    ]);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(url, {}, options(fetch, sleep));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.failure.code).toBe('rate_limited');
    expect(result.failure.attempts).toBe(3);
    expect(result.failure).not.toHaveProperty('retryAfterSeconds');
    expect(delays).toEqual([100, 200]);
  });

  test('retries a network error and reports network_error when exhausted', async () => {
    const { fetch, calls } = scriptedFetch([new TypeError('fetch failed')]);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(url, {}, options(fetch, sleep));
    expect(result).toEqual({
      ok: false,
      failure: { code: 'network_error', status: 0, message: 'fetch failed', attempts: 3 },
    });
    expect(calls).toHaveLength(3);
    expect(delays).toEqual([100, 200]);
  });

  test('aborts an attempt after timeoutMs, retries it, and reports timeout when exhausted', async () => {
    const { fetch, calls } = scriptedFetch(['hang']);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(
      url,
      {},
      options(fetch, sleep, {
        timeoutMs: 5,
        retry: { maxAttempts: 2, baseDelayMs: 10, maxDelayMs: 10 },
      }),
    );
    expect(result).toEqual({
      ok: false,
      failure: {
        code: 'timeout',
        status: 0,
        message: expect.stringContaining('5 ms'),
        attempts: 2,
      },
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
    expect(delays).toEqual([10]);
  });

  test('recovers from a timeout when the next attempt answers', async () => {
    const { fetch } = scriptedFetch(['hang', status(200)]);
    const { sleep } = recordingSleep();
    const result = await fetchWithRetry(url, {}, options(fetch, sleep, { timeoutMs: 5 }));
    expect(result.ok && result.attempts).toBe(2);
  });

  test('returns the value of read with the response', async () => {
    const { fetch } = scriptedFetch([new Response('payload', { status: 200 })]);
    const { sleep } = recordingSleep();
    const result = await fetchWithRetry(url, {}, options(fetch, sleep), (response) =>
      response.text(),
    );
    expect(result.ok && result.value).toBe('payload');
    expect(result.ok && result.attempts).toBe(1);
  });

  test('bounds the body read by timeoutMs, retries it, and reports timeout when exhausted', async () => {
    // A stream that ignores the abort, unlike a real fetch body.
    const endless = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"partial":'));
          },
        }),
        { status: 200 },
      );
    const { fetch, calls } = scriptedFetch([endless]);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(
      url,
      {},
      options(fetch, sleep, {
        timeoutMs: 5,
        retry: { maxAttempts: 2, baseDelayMs: 10, maxDelayMs: 10 },
      }),
      (response) => response.text(),
    );
    expect(result).toEqual({
      ok: false,
      failure: {
        code: 'timeout',
        status: 0,
        message: expect.stringContaining('5 ms'),
        attempts: 2,
      },
    });
    expect(calls).toHaveLength(2);
    expect(delays).toEqual([10]);
  });

  test('retries a body read that fails, then returns the value', async () => {
    const { fetch, calls } = scriptedFetch([() => new Response('payload', { status: 200 })]);
    const { sleep, delays } = recordingSleep();
    let reads = 0;
    const result = await fetchWithRetry(url, {}, options(fetch, sleep), (response) => {
      reads++;
      return reads === 1 ? Promise.reject(new TypeError('terminated')) : response.text();
    });
    expect(result.ok && result.value).toBe('payload');
    expect(result.ok && result.attempts).toBe(2);
    expect(calls).toHaveLength(2);
    expect(delays).toEqual([100]);
  });

  test('reports a body read that keeps failing as network_error', async () => {
    const { fetch } = scriptedFetch([() => new Response('payload', { status: 200 })]);
    const { sleep } = recordingSleep();
    const result = await fetchWithRetry(url, {}, options(fetch, sleep), () =>
      Promise.reject(new TypeError('terminated')),
    );
    expect(result).toEqual({
      ok: false,
      failure: { code: 'network_error', status: 0, message: 'terminated', attempts: 3 },
    });
  });

  test('makes a single attempt when maxAttempts is 1', async () => {
    const { fetch, calls } = scriptedFetch([status(503)]);
    const { sleep, delays } = recordingSleep();
    const result = await fetchWithRetry(
      url,
      {},
      options(fetch, sleep, { retry: { maxAttempts: 1, baseDelayMs: 100, maxDelayMs: 100 } }),
    );
    expect(!result.ok && result.failure.attempts).toBe(1);
    expect(calls).toHaveLength(1);
    expect(delays).toEqual([]);
  });
});
