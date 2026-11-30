import type { ProviderFailure } from '../../domain/calendar-observation-provider.ts';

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
}

export type FetchWithRetryResult =
  | { readonly ok: true; readonly response: Response; readonly attempts: number }
  | { readonly ok: false; readonly failure: ProviderFailure };

export const defaultRetryPolicy: RetryPolicy = {
  maxAttempts: 3,
  baseDelayMs: 500,
  maxDelayMs: 10_000,
};

/**
 * `fetch` with a per-attempt timeout and bounded retries. Never throws.
 *
 * Retries network errors, timeouts, 429 and 5xx only. A 429 waits for its
 * `Retry-After` (integer seconds; an HTTP-date or a missing value falls back
 * to the backoff); when that wait exceeds `maxDelayMs` it stops at once with
 * `rate_limited`. Exhausted retries give `network_error`, `timeout`,
 * `rate_limited` or `server_error`.
 *
 * Every other response (2xx, 3xx such as 304, and 4xx other than 429) is
 * returned as `ok: true` without retry: the caller maps it, for example a 401
 * to `auth_invalid` or a 304 to "not modified".
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  options: FetchWithRetryOptions,
): Promise<FetchWithRetryResult> {
  const { retry } = options;
  const maxAttempts = Math.max(1, Math.floor(retry.maxAttempts));
  let failure: ProviderFailure | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const outcome = await attemptOnce(url, init, options);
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
      if (response.status === 429) {
        const retryAfterSeconds = parseRetryAfter(response.headers.get('Retry-After'));
        discard(response);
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
          if (retryAfterSeconds * 1_000 > retry.maxDelayMs) return { ok: false, failure };
          delayMs = retryAfterSeconds * 1_000;
        }
      } else if (response.status >= 500) {
        discard(response);
        failure = {
          code: 'server_error',
          status: response.status,
          message: `server error (HTTP ${response.status}).`,
          attempts: attempt,
        };
      } else {
        return { ok: true, response, attempts: attempt };
      }
    }

    if (attempt < maxAttempts) await options.sleep(delayMs);
  }
  return { ok: false, failure: failure! };
}

type AttemptOutcome = { readonly response: Response } | { error: string; timedOut: boolean };

async function attemptOnce(
  url: string,
  init: RequestInit,
  options: FetchWithRetryOptions,
): Promise<AttemptOutcome> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    return { response: await options.fetch(url, { ...init, signal: controller.signal }) };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : String(error),
      timedOut: controller.signal.aborted,
    };
  } finally {
    clearTimeout(timer);
  }
}

function backoffDelay(retry: RetryPolicy, attempt: number): number {
  return Math.min(retry.baseDelayMs * 2 ** (attempt - 1), retry.maxDelayMs);
}

function parseRetryAfter(value: string | null): number | undefined {
  if (value === null || !/^\s*\d+\s*$/.test(value)) return undefined;
  return Number(value.trim());
}

/**
 * Releases a body that will not be read. Not awaited: cancelling one branch
 * of a teed (cloned) body only settles once the other branch is cancelled too.
 */
function discard(response: Response): void {
  response.body?.cancel().catch(() => {
    // The body is not needed; a failure to release it changes nothing.
  });
}
