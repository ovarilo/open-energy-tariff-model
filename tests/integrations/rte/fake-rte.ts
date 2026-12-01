// Synthetic RTE responses for tests (CC0): shapes follow the RTE OAuth guide
// and the Tempo Like Supply Contract user guide; every token, identifier and
// value is invented. No real RTE response is reproduced here.

import { type ScriptedCall, type ScriptedStep, scriptedFetch } from '../../support/fake-fetch.ts';

export { recordingSleep } from '../../support/fake-fetch.ts';

export const TOKEN_URL = 'https://digital.iservices.rte-france.com/token/oauth/';
export const DATA_URL =
  'https://digital.iservices.rte-france.com/open_api/tempo_like_supply_contract/v1/tempo_like_calendars';

/** A factory builds a fresh response per call; 'hang' never answers until aborted. */
export type FakeStep = ScriptedStep;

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
  const token = scriptedFetch(tokenSteps);
  const data = scriptedFetch(dataSteps);
  const fetch = ((url: string | URL | Request, init?: RequestInit) =>
    String(url) === TOKEN_URL
      ? token.fetch(url, init)
      : data.fetch(url, init)) as typeof globalThis.fetch;
  return {
    fetch,
    get tokenCalls(): FakeCall[] {
      return token.calls.map(toFakeCall);
    },
    get dataCalls(): FakeCall[] {
      return data.calls.map(toFakeCall);
    },
  };
}

function toFakeCall(call: ScriptedCall): FakeCall {
  return {
    url: call.url,
    method: call.init.method ?? 'GET',
    headers: call.headers,
    body: call.init.body,
  };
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
