import type { ProviderFailure } from '../../domain/calendar-observation-provider.ts';
import { discard } from '../http/body.ts';
import { fetchWithRetry, type FetchWithRetryOptions } from '../http/fetch-with-retry.ts';

/** RTE OAuth 2 token endpoint (`client_credentials` is the only flow offered). */
export const RTE_TOKEN_URL = 'https://digital.iservices.rte-france.com/token/oauth/';

/** A token is renewed this long before RTE says it expires. */
const EXPIRY_MARGIN_MS = 60_000;

export interface RteTokenClientOptions {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly http: FetchWithRetryOptions;
  /** Current instant, ISO 8601; drives the token cache. */
  readonly now: () => string;
  readonly tokenUrl?: string;
}

export type RteTokenResult =
  | { readonly ok: true; readonly accessToken: string }
  | { readonly ok: false; readonly failure: ProviderFailure };

export interface RteTokenClient {
  /** A cached token while it is valid, otherwise a new one. Never throws. */
  get(): Promise<RteTokenResult>;
  /** Drops the cached token if it is `accessToken` (rejected by RTE). */
  invalidate(accessToken: string): void;
}

/**
 * OAuth client for the RTE Data portal: `POST` with
 * `Authorization: Basic base64(clientId:clientSecret)` and a form content
 * type, no `grant_type` nor `scope` (RTE OAuth guide). The token is cached
 * until `expires_in` minus 60 s; one valid for 60 s or less serves the
 * current call only. Failures are values whose messages never carry the
 * credentials (see {@link redactFailure}).
 */
export function createRteTokenClient(options: RteTokenClientOptions): RteTokenClient {
  const { clientId, clientSecret, http, now } = options;
  const tokenUrl = options.tokenUrl ?? RTE_TOKEN_URL;
  const basic = basicCredentials(clientId, clientSecret);
  const secrets = redactionSecrets(clientId, clientSecret);
  let cached: { readonly accessToken: string; readonly expiresAtMs: number } | undefined;
  let inFlight: Promise<RteTokenResult> | undefined;

  async function request(): Promise<RteTokenResult> {
    const result = await fetchWithRetry(
      tokenUrl,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
      },
      { ...http, retryRequestTimeout: true },
      readBodyOf2xxOr400,
    );
    if (!result.ok) return { ok: false, failure: redactFailure(result.failure, secrets) };
    const { response, attempts, value: text } = result;
    const fail = (code: ProviderFailure['code'], message: string): RteTokenResult => ({
      ok: false,
      failure: { code, status: response.status, message, attempts },
    });

    if (response.status === 400) {
      return errorOf(text) === 'invalid_client'
        ? fail('auth_invalid', 'RTE token endpoint rejected the client credentials (HTTP 400).')
        : fail('rejected_request', 'RTE token endpoint rejected the request (HTTP 400).');
    }
    if (response.status === 401) {
      return fail('auth_invalid', 'RTE token endpoint rejected the client credentials (HTTP 401).');
    }
    if (response.status >= 400) {
      return fail('rejected_request', `RTE token endpoint answered HTTP ${response.status}.`);
    }
    if (text === undefined) {
      return fail('invalid_response', `RTE token endpoint answered HTTP ${response.status}.`);
    }
    const token = parseToken(text);
    if (token === undefined) {
      return fail('invalid_response', 'RTE token response lacks a usable access_token/expires_in.');
    }
    const lifetimeMs = token.expiresIn * 1_000;
    if (lifetimeMs > EXPIRY_MARGIN_MS) {
      cached = {
        accessToken: token.accessToken,
        expiresAtMs: nowMs(now) + lifetimeMs - EXPIRY_MARGIN_MS,
      };
    }
    return { ok: true, accessToken: token.accessToken };
  }

  return {
    get(): Promise<RteTokenResult> {
      if (clientId === '' || clientSecret === '') {
        return Promise.resolve({
          ok: false,
          failure: {
            code: 'auth_missing',
            status: 0,
            message: 'RTE client id or client secret is not set.',
            attempts: 0,
          },
        });
      }
      if (cached !== undefined && nowMs(now) < cached.expiresAtMs) {
        return Promise.resolve({ ok: true, accessToken: cached.accessToken });
      }
      cached = undefined;
      inFlight ??= request().finally(() => {
        inFlight = undefined;
      });
      return inFlight;
    },
    invalidate(accessToken: string): void {
      if (cached?.accessToken === accessToken) cached = undefined;
    },
  };
}

/** `base64(clientId:clientSecret)`, the Basic credentials RTE's token endpoint expects. */
function basicCredentials(clientId: string, clientSecret: string): string {
  return Buffer.from(`${clientId}:${clientSecret}`, 'utf8').toString('base64');
}

/**
 * The client credentials in every form they leave this module: the id, the
 * secret and their Basic encoding. Every failure message is redacted
 * against this list (see {@link redactFailure}).
 */
export function redactionSecrets(clientId: string, clientSecret: string): readonly string[] {
  return [clientId, clientSecret, basicCredentials(clientId, clientSecret)];
}

/**
 * Replaces every known secret in a failure message. `fetchWithRetry` copies
 * the message of a thrown fetch error verbatim, and a transport may quote
 * the request in it; every other message here is fixed text. Longer
 * secrets go first: one may contain another (a secret holding the client
 * id), and replacing the shorter one first would leave the rest in clear.
 */
export function redactFailure(
  failure: ProviderFailure,
  secrets: readonly string[],
): ProviderFailure {
  let message = failure.message;
  const longestFirst = secrets.filter((s) => s !== '').sort((a, b) => b.length - a.length);
  for (const secret of longestFirst) message = message.replaceAll(secret, '[redacted]');
  return message === failure.message ? failure : { ...failure, message };
}

/**
 * Reads the body of a 2xx or a 400 (whose JSON `error` decides the
 * mapping) under the request timeout; releases any other body unread.
 */
export function readBodyOf2xxOr400(response: Response): Promise<string | undefined> {
  if (response.ok || response.status === 400) return response.text();
  discard(response);
  return Promise.resolve(undefined);
}

/** The `error` member of an OAuth-style JSON error body, if any. */
export function errorOf(text: string | undefined): unknown {
  const body = parseJson(text);
  return typeof body === 'object' && body !== null
    ? (body as { error?: unknown }).error
    : undefined;
}

export function parseJson(text: string | undefined): unknown {
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parseToken(text: string): { accessToken: string; expiresIn: number } | undefined {
  const body = parseJson(text);
  if (typeof body !== 'object' || body === null) return undefined;
  const { access_token: accessToken, expires_in: expiresIn } = body as Record<string, unknown>;
  if (typeof accessToken !== 'string' || accessToken === '') return undefined;
  if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) {
    return undefined;
  }
  return { accessToken, expiresIn };
}

function nowMs(now: () => string): number {
  return Temporal.Instant.from(now()).epochMilliseconds;
}
