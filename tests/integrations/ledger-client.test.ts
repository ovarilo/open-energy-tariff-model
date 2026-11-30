import { describe, expect, test } from 'vite-plus/test';
import { createLedgerClient } from '../../src/index.ts';
import type { LedgerEstimateRequest, Tariff221 } from '../../src/index.ts';

const tariff = {
  country_code: 'FR',
  party_id: 'ETO',
  id: 'hphc',
  currency: 'EUR',
  elements: [{ price_components: [{ type: 'ENERGY', price: 0.2, step_size: 1 }] }],
  last_updated: '2026-03-01T00:00:00Z',
} as Tariff221;

const request: LedgerEstimateRequest = {
  tariff,
  timeZone: 'Europe/Paris',
  currency: 'EUR',
  startDateTimeUtc: '2026-03-27T20:00:00Z',
  chargeCurve: [
    { duration_hours: 0.1, energy_kwh: 0.7 },
    { duration_hours: 0.2, energy_kwh: 1.4 },
  ],
};

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(response: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return response();
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const priced = {
  ocpi_version: '2.2.1',
  total: { excl_vat: '0.4200', incl_vat: '0.5040' },
  report: {},
  warnings: [{ code: 'pricing_warning', message: 'w', path: '$' }],
  estimated_cdr: {},
  differences: [],
};

describe('createLedgerClient().estimate', () => {
  test('posts an override estimate with the curve and its exact totals', async () => {
    const { fetch, calls } = fakeFetch(() => json(200, priced));
    await createLedgerClient({ baseUrl: 'http://ledger.test/', fetch }).estimate(request);

    expect(calls).toHaveLength(1);
    const [call] = calls;
    expect(call!.url).toBe('http://ledger.test/api/v1/prices/estimate');
    expect(call!.init.method).toBe('POST');
    expect(new Headers(call!.init.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(call!.init.body as string)).toEqual({
      start_date_time: '2026-03-27T20:00:00Z',
      currency: 'EUR',
      tariff_source: 'override',
      ocpi_version: '2.2.1',
      timezone: 'Europe/Paris',
      tariffs: [tariff],
      charge_curve: request.chargeCurve,
      elapsed_time_hours: 0.3,
      energy_kwh: 2.1,
    });
  });

  test('returns the total and the warnings', async () => {
    const { fetch } = fakeFetch(() => json(200, priced));
    const result = await createLedgerClient({ baseUrl: 'http://ledger.test', fetch }).estimate(
      request,
    );
    expect(result).toEqual({
      ok: true,
      total: { exclVat: '0.4200', inclVat: '0.5040' },
      warnings: priced.warnings,
    });
  });

  test('keeps a null total as null', async () => {
    const { fetch } = fakeFetch(() => json(200, { ...priced, total: null, warnings: [] }));
    const result = await createLedgerClient({ baseUrl: 'http://ledger.test', fetch }).estimate(
      request,
    );
    expect(result).toEqual({ ok: true, total: null, warnings: [] });
  });

  test('maps a 422 pricing_failed envelope', async () => {
    const { fetch } = fakeFetch(() =>
      json(422, {
        error: { code: 'pricing_failed', message: 'bad step (at $.elements[0])', details: [] },
      }),
    );
    const result = await createLedgerClient({ baseUrl: 'http://ledger.test', fetch }).estimate(
      request,
    );
    expect(result).toEqual({
      ok: false,
      status: 422,
      code: 'pricing_failed',
      message: 'bad step (at $.elements[0])',
    });
  });

  test('maps an error status without an envelope', async () => {
    const { fetch } = fakeFetch(() => new Response('nope', { status: 401 }));
    const result = await createLedgerClient({ baseUrl: 'http://ledger.test', fetch }).estimate(
      request,
    );
    expect(result).toMatchObject({ ok: false, status: 401, code: 'http_error' });
  });

  test('rejects a 200 response without a total', async () => {
    const { fetch } = fakeFetch(() => new Response('<html>', { status: 200 }));
    const result = await createLedgerClient({ baseUrl: 'http://ledger.test', fetch }).estimate(
      request,
    );
    expect(result).toMatchObject({ ok: false, status: 200, code: 'invalid_response' });
  });

  test('maps a network error to status 0', async () => {
    const { fetch } = fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    const result = await createLedgerClient({ baseUrl: 'http://ledger.test', fetch }).estimate(
      request,
    );
    expect(result).toEqual({
      ok: false,
      status: 0,
      code: 'network_error',
      message: 'fetch failed',
    });
  });

  test('sends a bearer token only when one is configured', async () => {
    const withToken = fakeFetch(() => json(200, priced));
    await createLedgerClient({
      baseUrl: 'http://ledger.test',
      fetch: withToken.fetch,
      apiToken: 'secret',
    }).estimate(request);
    expect(new Headers(withToken.calls[0]!.init.headers).get('authorization')).toBe(
      'Bearer secret',
    );

    const without = fakeFetch(() => json(200, priced));
    await createLedgerClient({ baseUrl: 'http://ledger.test', fetch: without.fetch }).estimate(
      request,
    );
    expect(new Headers(without.calls[0]!.init.headers).has('authorization')).toBe(false);
  });
});

describe('createLedgerClient().validateTariff', () => {
  const linted = {
    ocpi_version: '2.2.1',
    valid: true,
    warnings: [
      {
        code: 'lint_warning',
        message: 'The value is not valid',
        path: '$.elements[0].restrictions.start_time',
      },
    ],
  };

  test('posts the tariff as OCPI 2.2.1 to the lint endpoint', async () => {
    const { fetch, calls } = fakeFetch(() => json(200, linted));
    await createLedgerClient({ baseUrl: 'http://ledger.test/', fetch }).validateTariff(tariff);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://ledger.test/api/v1/tariffs/validate');
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      tariff,
      ocpi_version: '2.2.1',
    });
  });

  test('returns the warnings', async () => {
    const { fetch } = fakeFetch(() => json(200, linted));
    const result = await createLedgerClient({
      baseUrl: 'http://ledger.test',
      fetch,
    }).validateTariff(tariff);
    expect(result).toEqual({ ok: true, warnings: linted.warnings });
  });

  test('maps a 422 invalid_tariff envelope', async () => {
    const { fetch } = fakeFetch(() =>
      json(422, { error: { code: 'invalid_tariff', message: 'not a tariff', details: [] } }),
    );
    const result = await createLedgerClient({
      baseUrl: 'http://ledger.test',
      fetch,
    }).validateTariff(tariff);
    expect(result).toEqual({
      ok: false,
      status: 422,
      code: 'invalid_tariff',
      message: 'not a tariff',
    });
  });

  test('rejects a 200 response without a warnings array', async () => {
    const { fetch } = fakeFetch(() => json(200, { valid: true }));
    const result = await createLedgerClient({
      baseUrl: 'http://ledger.test',
      fetch,
    }).validateTariff(tariff);
    expect(result).toMatchObject({ ok: false, status: 200, code: 'invalid_response' });
  });

  test('maps a network error to status 0', async () => {
    const { fetch } = fakeFetch(() => {
      throw new TypeError('fetch failed');
    });
    const result = await createLedgerClient({
      baseUrl: 'http://ledger.test',
      fetch,
    }).validateTariff(tariff);
    expect(result).toMatchObject({ ok: false, status: 0, code: 'network_error' });
  });
});
