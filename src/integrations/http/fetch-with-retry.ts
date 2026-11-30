import type { ProviderFailure } from '../../domain/calendar-observation-provider.ts';
import { discard } from './body.ts';

/** Bounded, deterministic retry policy (exponential backoff, no jitter). */
export interface RetryPolicy {
  /** Total number of attempts, the first one included; at least 1. */
  readonly maxAttempts: number;
  /** Delay before the second attempt; doubled before each later one. */
  readonly baseDelayMs: number;
  /** Upper bound of any delay, `Retry-After` included. */
  readonly maxDelayMs: number;
}

export interface FetchWithRetryOptions {
  readonly fetch: typeof globalThis.fetch;
  readonly sleep: (ms: number) => Promise<void>;
  /** Per-attempt timeout; the attempt is aborted through its `signal`. */
  readonly timeoutMs: number;
  readonly retry: RetryPolicy;
  /**
   * Retries a 408 Request Timeout like a timed-out attempt (`timeout`,
   * status 408, when exhausted). Off by default: a 408 is then returned.
   */
  readonly retryRequestTimeout?: boolean;
}

/** `value` is what the optional `read` returned; `undefined` without one. */
export type FetchWithRetryResult<T = undefined> =
  | {
      readonly ok: true;
      readonly response: Response;
      readonly attempts: number;
      readonly value: T;
    }
  | { readonly ok: false; readonly failure: ProviderFailure };

export const defaultRetryPolicy: RetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 10_000,
};

/**
 * `fetch` with a per-attempt timeout and bounded retries. Never throws.
 *
 * Retries network errors, timeouts, 429 and 5xx only (and 408 with
 * `retryRequestTimeout`). A 429 waits for its
 * `Retry-After` (integer seconds; an HTTP-date, any other form or a missing
 * value falls back to the backoff); when that wait exceeds `maxDelayMs` it stops at once with
 * `rate_limited`. Exhausted retries give `network_error`, `timeout`,
 * `rate_limited` or `server_error`.
 *
 * Every other response (2xx, 3xx such as 304, and 4xx other than 429) is
 * returned as `ok: true` without retry: the caller maps it, for example a 401
 * to `auth_invalid` or a 304 to "not modified".
 *
 * `read`, when given, runs on each such response inside the same attempt and
 * under the same timeout: a body that stalls fails as `timeout`, a body read
 * that rejects as `network_error`, and both are retried like a failed
 * request. It must consume or release the body of every response it gets.
 */
export function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: FetchWithRetryOptions,
): Promise<FetchWithRetryResult>;
export function fetchWithRetry<T>(
  url: string,
  init: RequestInit,
  options: FetchWithRetryOptions,
  read: (response: Response) => Promise<T>,
): Promise<FetchWithRetryResult<T>>;
export async function fetchWithRetry<T>(
  url: string,
  init: RequestInit,
  options: FetchWithRetryOptions,
  read?: (response: Response) => Promise<T>,
): Promise<FetchWithRetryResult<T | undefined>> {
  const { retry } = options;
  const maxAttempts = Math.max(1, Math.floor(retry.maxAttempts));
  let failure: ProviderFailure | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const outcome = await attemptOnce(url, init, options, read);
    let delayMs = backoffDelay(retry, attempt);

    if ('error' in outcome) {
      failure = outcome.timedOut
        ? {
            code: 'timeout',
            status: 0,
            message: `no response within ${options.timeoutMs} ms.`,
            attempts: attempt,
          }
        : { code: 'network_error', status: 0, message: outcome.error, attempts: attempt };
    } else {
      const { response } = outcome;
      if (!isRetriableStatus(response.status, options)) {
        return { ok: true, response, attempts: attempt, value: outcome.value };
      }
      discard(response);
      if (response.status === 429) {
        const retryAfterSeconds = parseRetryAfter(response.headers.get('Retry-After'));
        failure = {
          code: 'rate_limited',
          status: 429,
          message:
            retryAfterSeconds === undefined
              ? 'rate limited (HTTP 429).'
              : `rate limited (HTTP 429), retry after ${retryAfterSeconds} s.`,
          attempts: attempt,
          ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
        };
        if (retryAfterSeconds !== undefined) {
          const retryAfterMs = retryAfterSeconds * 1_000;
          if (retryAfterMs > retry.maxDelayMs) return { ok: false, failure };
          delayMs = retryAfterMs;
        }
      } else if (response.status === 408) {
        failure = {
          code: 'timeout',
          status: 408,
          message: 'request timeout (HTTP 408).',
          attempts: attempt,
        };
      } else {
        failure = {
          code: 'server_error',
          status: response.status,
          message: `server error (HTTP ${response.status}).`,
          attempts: attempt,
        };
      }
    }

    if (attempt < maxAttempts) await options.sleep(delayMs);
  }
  return { ok: false, failure: failure! };
}

type AttemptOutcome<T> =
  | { readonly response: Response; readonly value: T | undefined }
  | { error: string; timedOut: boolean };

async function attemptOnce<T>(
  url: string,
  init: RequestInit,
  options: FetchWithRetryOptions,
  read: ((response: Response) => Promise<T>) | undefined,
): Promise<AttemptOutcome<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await options.fetch(url, { ...init, signal: controller.signal });
    if (read === undefined || isRetriableStatus(response.status, options)) {
      return { response, value: undefined };
    }
    try {
      return { response, value: await raceAbort(read(response), controller.signal) };
    } catch (error) {
      discard(response);
      throw error;
    }
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      timedOut: controller.signal.aborted,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Settles with `work`, or rejects once `signal` aborts: a fake or a
 * misbehaving body may ignore the abort, the attempt must not.
 */
function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('aborted'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('aborted'));
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** 429, 5xx, and 408 with `retryRequestTimeout`: the statuses that are retried. */
function isRetriableStatus(status: number, options: FetchWithRetryOptions): boolean {
  return (
    status === 429 || status >= 500 || (status === 408 && options.retryRequestTimeout === true)
  );
}

function backoffDelay(retry: RetryPolicy, attempt: number): number {
  return Math.min(retry.baseDelayMs * 2 ** (attempt - 1), retry.maxDelayMs);
}

/**
 * `Retry-After` as whole seconds: digits only, and a safe integer. Anything
 * else (an HTTP-date, a sign, a fraction, an exponent, a value too large to
 * be exact) is ignored and the caller falls back to the backoff.
 */
function parseRetryAfter(value: string | null): number | undefined {
  if (value === null || !/^\s*\d+\s*$/.test(value)) return undefined;
  const seconds = Number(value.trim());
  return Number.isSafeInteger(seconds) ? seconds : undefined;
}
