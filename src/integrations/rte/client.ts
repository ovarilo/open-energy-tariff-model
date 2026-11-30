import type { ProviderFailure } from '../../domain/calendar-observation-provider.ts';
import {
  defaultRetryPolicy,
  fetchWithRetry,
  type FetchWithRetryOptions,
  type RetryPolicy,
} from '../http/fetch-with-retry.ts';
import {
  createRteTokenClient,
  errorOf,
  parseJson,
  readBodyOf2xxOr400,
  redactFailure,
} from './token.ts';

export interface RteClientOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly fetch?: typeof globalThis.fetch;
  /** Current instant, ISO 8601 with offset; drives the token cache. */
  readonly now?: () => string;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly retry?: RetryPolicy;
  /** Per-attempt timeout in milliseconds; defaults to 10 s. */
  readonly timeoutMs?: number;
  /** Token endpoint; defaults to `RTE_TOKEN_URL`. */
  readonly tokenUrl?: string;
}

export type RteGetResult =
  | { readonly ok: true; readonly body: unknown; readonly attempts: number }
  | { readonly ok: false; readonly failure: ProviderFailure };

export interface RteClient {
  /** Authenticated `GET` of a JSON resource. Never throws. */
  getJson(url: string): Promise<RteGetResult>;
}

/** Functional 400 codes of the Tempo Like Supply Contract API (user guide §6.3). */
const TEMPO_ERROR_CODE = /^TMPLIKSUPCON_TMPLIKCAL_F0\d$/;
const TEMPO_ERROR_CODE_IN_TEXT = /\bTMPLIKSUPCON_TMPLIKCAL_F0\d\b/;

/**
 * Authenticated JSON client for the RTE Data portal, shared by RTE
 * providers. Sends `Authorization: Bearer <token>`; on a 401 it drops the
 * token and retries once with a new one.
 *
 * Mapping (RTE probes and user guide §6): 400 with an empty body, RTE's
 * answer when no token reached it, is `auth_missing`; 401 after the retry
 * is `auth_invalid`; 403 (no application or API not subscribed) is
 * `not_subscribed`; 400 with a `TMPLIKSUPCON_TMPLIKCAL_F0x` code is
 * `rejected_request` with that code in `sourceErrorCode`; any other 4xx is
 * `rejected_request`, never retried.
 *
 * Quota: RTE documents 429 with `Retry-After` but no numeric limit or quota
 * (open question #42). This client assumes a 429 is transient: it honours
 * `Retry-After` and retries within `retry`, as for 5xx, 408 and timeouts,
 * then reports `rate_limited`, `server_error` or `timeout`.
 */
export function createRteClient(options: RteClientOptions): RteClient {
  const http: FetchWithRetryOptions = {
    fetch: options.fetch ?? globalThis.fetch,
    sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
    timeoutMs: options.timeoutMs ?? 10_000,
    retry: options.retry ?? defaultRetryPolicy,
    retryRequestTimeout: true,
  };
  const tokens = createRteTokenClient({
    clientId: options.clientId,
    clientSecret: options.clientSecret,
    http,
    now: options.now ?? (() => Temporal.Now.instant().toString()),
    ...(options.tokenUrl === undefined ? {} : { tokenUrl: options.tokenUrl }),
  });
  const basic = Buffer.from(`${options.clientId}:${options.clientSecret}`, 'utf8').toString(
    'base64',
  );
  const credentials = [options.clientId, options.clientSecret, basic];

  async function getOnce(url: string, accessToken: string) {
    return fetchWithRetry(
      url,
      { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' } },
      http,
      readBodyOf2xxOr400,
    );
  }

  return {
    async getJson(url: string): Promise<RteGetResult> {
      const usedTokens: string[] = [];
      const failed = (failure: ProviderFailure): RteGetResult => ({
        ok: false,
        failure: redactFailure(failure, [...credentials, ...usedTokens]),
      });

      let token = await tokens.get();
      if (!token.ok) return failed(token.failure);
      usedTokens.push(token.accessToken);
      let result = await getOnce(url, token.accessToken);
      let previousAttempts = 0;

      if (result.ok && result.response.status === 401) {
        tokens.invalidate(token.accessToken);
        previousAttempts = result.attempts;
        token = await tokens.get();
        if (!token.ok) {
          return failed({
            ...token.failure,
            attempts: previousAttempts + token.failure.attempts,
          });
        }
        usedTokens.push(token.accessToken);
        result = await getOnce(url, token.accessToken);
      }
      if (!result.ok) {
        return failed({
          ...result.failure,
          attempts: previousAttempts + result.failure.attempts,
        });
      }

      const { response, value: text } = result;
      const attempts = previousAttempts + result.attempts;
      const fail = (code: ProviderFailure['code'], message: string, extra = {}) =>
        failed({ code, status: response.status, message, attempts, ...extra });

      if (response.ok) {
        const body = text === undefined || text === '' ? undefined : parseJson(text);
        return body === undefined
          ? fail('invalid_response', `RTE answered HTTP ${response.status} without a JSON body.`)
          : { ok: true, body, attempts };
      }
      switch (response.status) {
        case 400: {
          if (text === undefined || text.trim() === '') {
            return fail('auth_missing', 'RTE received no access token (HTTP 400, empty body).');
          }
          const code = tempoErrorCode(text);
          return code === undefined
            ? fail('rejected_request', 'RTE rejected the request (HTTP 400).')
            : fail('rejected_request', `RTE rejected the request (HTTP 400, ${code}).`, {
                sourceErrorCode: code,
              });
        }
        case 401:
          return fail('auth_invalid', 'RTE rejected the access token (HTTP 401).');
        case 403:
          return fail(
            'not_subscribed',
            'RTE refused access (HTTP 403): no application or API not subscribed.',
          );
        default:
          return response.status >= 400
            ? fail('rejected_request', `RTE rejected the request (HTTP ${response.status}).`)
            : fail('invalid_response', `RTE answered HTTP ${response.status}.`);
      }
    },
  };
}

/**
 * The documented error code of a 400 body: its `error` member, or the
 * first such code quoted in `error_description`. Only a validated code is
 * returned, never server text.
 */
function tempoErrorCode(text: string): string | undefined {
  const error = errorOf(text);
  if (typeof error === 'string' && TEMPO_ERROR_CODE.test(error)) return error;
  const body = parseJson(text);
  const description =
    typeof body === 'object' && body !== null
      ? (body as { error_description?: unknown }).error_description
      : undefined;
  if (typeof description !== 'string') return undefined;
  return TEMPO_ERROR_CODE_IN_TEXT.exec(description)?.[0];
}
