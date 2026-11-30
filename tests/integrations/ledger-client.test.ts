import { describe, expect, test } from 'vite-plus/test';
import { createLedgerClient, splitConstantPowerSession } from '../../src/index.ts';
import type {
  LedgerEstimateRequest,
  LedgerProjectedEstimateRequest,
  LedgerUnsafeSession,
  ResolvedInterval,
  ResolvedSchedule,
  Tariff221,
} from '../../src/index.ts';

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

describe('createLedgerClient().estimateProjected', () => {
  const timeZone = 'Europe/Paris';
  const at = (local: string) =>
    Temporal.PlainDateTime.from(local).toZonedDateTime(timeZone).toString();

  /** A schedule whose intervals run between consecutive local boundaries. */
  function schedule(...boundaries: string[]): ResolvedSchedule {
    const zoned = boundaries.map(at);
    const intervals: ResolvedInterval[] = zoned.slice(0, -1).map((start, i) => ({
      date: start.slice(0, 10),
      startTime: start.slice(11, 16),
      endTime: zoned[i + 1]!.slice(11, 16),
      start,
      end: zoned[i + 1]!,
      pricePerKwh: '0.2',
      versionId: 'v1',
      componentId: 'c1',
    }));
    return {
      tariffId: 't',
      currency: 'EUR',
      timeZone,
      priceBasis: 'TAX_EXCLUDED',
      period: { start: zoned[0]!, end: zoned.at(-1)! },
      intervals,
      versionIds: ['v1'],
    } as ResolvedSchedule;
  }

  // Exported period: 2026-03-27 06:00 to 2026-03-28 06:00 local (UTC+1).
  const day = schedule(
    '2026-03-27T06:00',
    '2026-03-27T22:00',
    '2026-03-28T00:00',
    '2026-03-28T06:00',
  );

  const projected = (
    overrides: Partial<LedgerProjectedEstimateRequest> = {},
  ): LedgerProjectedEstimateRequest => ({
    schedule: day,
    tariff,
    timeZone,
    currency: 'EUR',
    // 21:00 local.
    startDateTimeUtc: '2026-03-27T20:00:00Z',
    chargeCurve: [
      { duration_hours: 1, energy_kwh: 7 },
      { duration_hours: 2, energy_kwh: 14 },
    ],
    ...overrides,
  });

  async function refused(request: LedgerProjectedEstimateRequest) {
    const { fetch, calls } = fakeFetch(() => json(200, priced));
    const result = await createLedgerClient({
      baseUrl: 'http://ledger.test',
      fetch,
    }).estimateProjected(request);
    expect(calls).toHaveLength(0);
    expect(result.ok).toBe(false);
    return result as LedgerUnsafeSession;
  }

  test('refuses a session that ends after the exported period', async () => {
    const result = await refused(
      projected({
        startDateTimeUtc: '2026-03-28T04:00:00Z',
        chargeCurve: [{ duration_hours: 2, energy_kwh: 14 }],
      }),
    );
    expect(result).toMatchObject({
      status: 0,
      code: 'unsafe_session',
      details: { reason: 'outside_schedule' },
    });
    expect(result.message).toContain('2026-03-28T07:00:00+01:00[Europe/Paris]');
  });

  test('refuses a session that starts before the exported period', async () => {
    const result = await refused(
      projected({
        startDateTimeUtc: '2026-03-27T04:00:00Z',
        chargeCurve: [{ duration_hours: 1, energy_kwh: 7 }],
      }),
    );
    expect(result.details.reason).toBe('outside_schedule');
  });

  test('refuses an interval that crosses the 22:00 boundary and names it', async () => {
    const result = await refused(
      projected({ chargeCurve: [{ duration_hours: 4, energy_kwh: 28 }] }),
    );
    expect(result.details.reason).toBe('crosses_boundary');
    expect(result.message).toContain('crosses the schedule boundary 2026-03-27T22:00:00+01:00');
    expect(result.details.boundaries).toEqual([
      '2026-03-27T22:00:00+01:00[Europe/Paris]',
      '2026-03-28T00:00:00+01:00[Europe/Paris]',
    ]);
  });

  test('a boundary reached exactly by summed float hours is not crossed', async () => {
    const { fetch, calls } = fakeFetch(() => json(200, priced));
    await createLedgerClient({ baseUrl: 'http://ledger.test', fetch }).estimateProjected(
      projected({
        chargeCurve: [
          { duration_hours: 1 / 3, energy_kwh: 1 },
          { duration_hours: 1 / 3, energy_kwh: 1 },
          { duration_hours: 1 / 3, energy_kwh: 1 },
          { duration_hours: 2, energy_kwh: 14 },
        ],
      }),
    );
    expect(calls).toHaveLength(1);
  });

  test('refuses a request currency differing from the schedule', async () => {
    const result = await refused(
      projected({ schedule: { ...day, currency: 'USD' }, tariff: { ...tariff, currency: 'USD' } }),
    );
    expect(result.details.reason).toBe('currency_mismatch');
  });

  test('refuses a request currency differing from the tariff', async () => {
    const result = await refused(projected({ tariff: { ...tariff, currency: 'USD' } }));
    expect(result.details.reason).toBe('currency_mismatch');
  });

  test('refuses a time zone differing from the schedule', async () => {
    const result = await refused(projected({ timeZone: 'Europe/London' }));
    expect(result.details.reason).toBe('time_zone_mismatch');
  });

  test('refuses an empty curve', async () => {
    const result = await refused(projected({ chargeCurve: [] }));
    expect(result.details.reason).toBe('invalid_curve');
  });

  test('refuses a non-positive duration', async () => {
    const result = await refused(
      projected({
        chargeCurve: [
          { duration_hours: 1, energy_kwh: 7 },
          { duration_hours: 0, energy_kwh: 0 },
        ],
      }),
    );
    expect(result.details.reason).toBe('invalid_curve');
  });

  test('passes a split session through with the same body as estimate', async () => {
    const split = splitConstantPowerSession(day, {
      start: at('2026-03-27T21:00'),
      end: at('2026-03-28T05:00'),
      powerKw: '7',
    });
    const request = projected(split);

    const safe = fakeFetch(() => json(200, priced));
    const result = await createLedgerClient({
      baseUrl: 'http://ledger.test',
      fetch: safe.fetch,
    }).estimateProjected(request);
    const raw = fakeFetch(() => json(200, priced));
    await createLedgerClient({ baseUrl: 'http://ledger.test', fetch: raw.fetch }).estimate(request);

    expect(safe.calls).toHaveLength(1);
    expect(safe.calls[0]!.url).toBe(raw.calls[0]!.url);
    expect(safe.calls[0]!.init.body).toBe(raw.calls[0]!.init.body);
    expect(JSON.parse(safe.calls[0]!.init.body as string)).not.toHaveProperty('schedule');
    expect(result).toEqual({
      ok: true,
      total: { exclVat: '0.4200', inclVat: '0.5040' },
      warnings: priced.warnings,
    });
  });
});
