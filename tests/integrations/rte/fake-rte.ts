// Synthetic RTE responses for tests (CC0): shapes follow the RTE OAuth guide
// and the Tempo Like Supply Contract user guide; every token, identifier and
// value is invented. No real RTE response is reproduced here.

export const TOKEN_URL = 'https://digital.iservices.rte-france.com/token/oauth/';
export const DATA_URL =
  'https://digital.iservices.rte-france.com/open_api/tempo_like_supply_contract/v1/tempo_like_calendars';

/** A factory builds a fresh response per call; 'hang' never answers until aborted. */
export type FakeStep = Response | Error | 'hang' | (() => Response);

export interface FakeCall {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: unknown;
}

/**
 * Fake fetch routing the token endpoint and every other URL to two scripted
 * queues; the last step of each queue repeats.
 */
export function rteFake(tokenSteps: readonly FakeStep[], dataSteps: readonly FakeStep[]) {
  const tokenCalls: FakeCall[] = [];
  const dataCalls: FakeCall[] = [];
  const fetch = ((url: string | URL | Request, init?: RequestInit) => {
    const isToken = String(url) === TOKEN_URL;
    const calls = isToken ? tokenCalls : dataCalls;
    const steps = isToken ? tokenSteps : dataSteps;
    calls.push({
      url: String(url),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: init?.body,
    });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)];
    if (step === undefined) return Promise.reject(new Error('unexpected request'));
    if (step === 'hang') {
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    if (typeof step === 'function') return Promise.resolve(step());
    return step instanceof Error ? Promise.reject(step) : Promise.resolve(step.clone());
  }) as typeof globalThis.fetch;
  return { fetch, tokenCalls, dataCalls };
}

export function tokenResponse(accessToken: string, expiresIn: number = 7200): Response {
  return json(200, { access_token: accessToken, token_type: 'Bearer', expires_in: expiresIn });
}

export function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/** One day of a synthetic `tempo_like_calendars` response. */
export interface RteDay {
  readonly day: string;
  readonly value: string;
  readonly fallback?: string;
  readonly updated?: string;
  /** Overrides of the raw interval, for malformed entries. */
  readonly start?: string;
  readonly end?: string;
}

/** Paris midnight of `day` as RTE writes it, `YYYY-MM-DDT00:00:00+hh:mm`. */
export function parisMidnight(day: string): string {
  const zoned = Temporal.PlainDate.from(day).toZonedDateTime('Europe/Paris');
  return `${day}T00:00:00${zoned.offset}`;
}

export function nextDay(day: string): string {
  return Temporal.PlainDate.from(day).add({ days: 1 }).toString();
}

export function entry(d: RteDay) {
  return {
    start_date: d.start ?? parisMidnight(d.day),
    end_date: d.end ?? parisMidnight(nextDay(d.day)),
    value: d.value,
    ...(d.fallback === undefined ? {} : { fallback: d.fallback }),
    updated_date: d.updated ?? `${d.day}T00:00:00+01:00`,
  };
}

/** A synthetic response; entries are listed newest first, as RTE does (TLC-RG03). */
export function calendar(days: readonly RteDay[]): Response {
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

export function empty(status: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status, headers });
}

/** Records every delay instead of waiting. */
export function recordingSleep() {
  const delays: number[] = [];
  const sleep = (ms: number) => {
    delays.push(ms);
    return Promise.resolve();
  };
  return { sleep, delays };
}

/** A clock the test moves forward, as ISO 8601 instants. */
export function fakeClock(start: string) {
  let instant = Temporal.Instant.from(start);
  return {
    now: () => instant.toString(),
    advance: (seconds: number) => {
      instant = instant.add({ seconds });
    },
  };
}
