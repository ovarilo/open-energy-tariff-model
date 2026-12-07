import { describe, expect, test } from 'vite-plus/test';
import {
  createLedgerClient,
  exportOcpiTariff221,
  splitConstantPowerSession,
} from '../../src/index.ts';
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
  elements: [{ price_components: [{ type: 'ENERGY', price: 0.2, vat: 20, step_size: 1 }] }],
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
      contributions: [{ groupId: 'energy', elementId: 'c1', price: '0.2' }],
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
    vatRatePercent: '20',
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

  // Tariff/schedule correspondence: the tariff sent must price every schedule
  // interval the session touches at the schedule's price.
  const withPrices = (s: ResolvedSchedule, ...prices: string[]): ResolvedSchedule => ({
    ...s,
    intervals: s.intervals.map((interval, i) => ({ ...interval, pricePerKwh: prices[i]! })),
  });
  const energy = (price: number, restrictions?: Record<string, string>) => ({
    price_components: [{ type: 'ENERGY' as const, price, vat: 20, step_size: 1 }],
    ...(restrictions === undefined ? {} : { restrictions }),
  });
  /** A one-hour session starting at `startDateTimeUtc`. */
  const hourAt = (startDateTimeUtc: string) => ({
    startDateTimeUtc,
    chargeCurve: [{ duration_hours: 1, energy_kwh: 7 }],
  });

  test('refuses a tariff whose validity ends before the session', async () => {
    // Seven local days (UTC+2) and an unrestricted tariff at the schedule
    // price, valid for the first day only.
    const week = schedule(
      ...Array.from({ length: 8 }, (_, i) =>
        Temporal.PlainDate.from('2026-06-08').add({ days: i }).toString().concat('T00:00'),
      ),
    );
    const result = await refused(
      projected({
        schedule: week,
        tariff: {
          ...tariff,
          start_date_time: '2026-06-07T22:00:00Z',
          end_date_time: '2026-06-08T22:00:00Z',
        },
        ...hourAt('2026-06-10T08:00:00Z'),
      }),
    );
    expect(result.details.reason).toBe('tariff_validity');
  });

  test('refuses a tariff whose validity starts after the session', async () => {
    const result = await refused(
      projected({
        tariff: { ...tariff, start_date_time: '2026-03-27T21:00:00Z' },
        ...hourAt('2026-03-27T20:00:00Z'),
      }),
    );
    expect(result.details.reason).toBe('tariff_validity');
  });

  test('refuses a tariff whose price differs from the schedule', async () => {
    const result = await refused(
      projected({
        tariff: { ...tariff, elements: [energy(0.3)] },
        ...hourAt('2026-03-27T20:00:00Z'),
      }),
    );
    expect(result.details.reason).toBe('tariff_mismatch');
    expect(result.message).toContain('0.3');
  });

  describe('a tariff whose boundary differs from the schedule', () => {
    // Schedule: 0.2 from 06:00 to 22:00, then 0.1. Session 23:00 to 00:00,
    // inside the 22:00-00:00 interval.
    const hphc = withPrices(day, '0.2', '0.1', '0.1');
    const elements = (boundary: string) => [
      energy(0.2, { start_time: '06:00', end_time: boundary }),
      energy(0.1, { start_time: boundary, end_time: '06:00' }),
    ];

    test('is refused when the touched interval changes price inside', async () => {
      const result = await refused(
        projected({
          schedule: hphc,
          tariff: { ...tariff, elements: elements('23:00') },
          ...hourAt('2026-03-27T22:00:00Z'),
        }),
      );
      expect(result.details.reason).toBe('tariff_mismatch');
      expect(result.message).toContain('2026-03-27T22:00:00+01:00');
    });

    test('control: the same session is sent when the boundary matches', async () => {
      const { fetch, calls } = fakeFetch(() => json(200, priced));
      await createLedgerClient({ baseUrl: 'http://ledger.test', fetch }).estimateProjected(
        projected({
          schedule: hphc,
          tariff: { ...tariff, elements: elements('22:00') },
          ...hourAt('2026-03-27T22:00:00Z'),
        }),
      );
      expect(calls).toHaveLength(1);
    });
  });

  test.each([
    // 22:00-00:00 removed: a session at 22:30 touches no interval.
    ['a gap', day.intervals.filter((_, i) => i !== 1)],
    // 22:00-00:00 duplicated.
    ['an overlap', [day.intervals[0]!, day.intervals[1]!, day.intervals[1]!, day.intervals[2]!]],
  ])('refuses a schedule whose intervals leave %s', async (_name, intervals) => {
    const result = await refused(
      projected({ schedule: { ...day, intervals }, ...hourAt('2026-03-27T21:30:00Z') }),
    );
    expect(result.details.reason).toBe('schedule_not_contiguous');
  });

  test('refuses a schedule whose intervals do not reach the period end', async () => {
    const result = await refused(
      projected({
        schedule: { ...day, intervals: day.intervals.slice(0, 2) },
        ...hourAt('2026-03-28T01:00:00Z'),
      }),
    );
    expect(result.details.reason).toBe('schedule_not_contiguous');
  });

  describe('a tax-included schedule exported to OCPI', () => {
    // 0.24 and 0.15 tax included, 20 % VAT: 0.2000 and 0.1250 in OCPI.
    const ttc: ResolvedSchedule = {
      ...withPrices(day, '0.24', '0.15', '0.15'),
      priceBasis: 'TAX_INCLUDED',
    };
    const exported = exportOcpiTariff221(ttc, {
      countryCode: 'FR',
      partyId: 'ETO',
      tariffId: 'ttc',
      lastUpdated: '2026-03-01T00:00:00Z',
      vatRatePercent: '20',
    }).data!;
    const night = () =>
      splitConstantPowerSession(ttc, {
        start: at('2026-03-27T21:00'),
        end: at('2026-03-28T05:00'),
        powerKw: '7',
      });

    test('is sent', async () => {
      const { fetch, calls } = fakeFetch(() => json(200, priced));
      await createLedgerClient({ baseUrl: 'http://ledger.test', fetch }).estimateProjected(
        projected({ schedule: ttc, tariff: exported, ...night() }),
      );
      expect(calls).toHaveLength(1);
    });

    test('is refused when its VAT rate and prices were altered consistently', async () => {
      // 10 % instead of the projection's 20 %: 0.24 / 1.1 and 0.15 / 1.1.
      const altered = new Map([
        [0.2, 0.2182],
        [0.125, 0.1364],
      ]);
      const result = await refused(
        projected({
          schedule: ttc,
          tariff: {
            ...exported,
            elements: exported.elements.map((element) => ({
              ...element,
              price_components: element.price_components.map((c) => ({
                ...c,
                vat: 10,
                price: altered.get(c.price)!,
              })),
            })),
          },
          ...night(),
        }),
      );
      expect(result.details.reason).toBe('tariff_mismatch');
      expect(result.message).toContain('VAT');
    });

    test('is refused when its ENERGY component carries no VAT rate', async () => {
      const result = await refused(
        projected({
          schedule: ttc,
          tariff: {
            ...exported,
            elements: exported.elements.map((element) => ({
              ...element,
              price_components: element.price_components.map(({ vat: _vat, ...rest }) => rest),
            })),
          },
          ...night(),
        }),
      );
      expect(result.details.reason).toBe('tariff_mismatch');
    });
  });

  test('refuses a tax-excluded tariff whose VAT rate differs from the projection', async () => {
    const result = await refused(
      projected({
        tariff: {
          ...tariff,
          elements: [{ price_components: [{ type: 'ENERGY', price: 0.2, vat: 10, step_size: 1 }] }],
        },
      }),
    );
    expect(result.details.reason).toBe('tariff_mismatch');
    expect(result.message).toContain('VAT');
  });

  // The exporter emits one ENERGY component per element, with step_size 1,
  // and no price cap: anything else changes the amount the Ledger computes.
  describe('a tariff outside the exported energy-only profile', () => {
    const component = (type: 'FLAT' | 'TIME' | 'PARKING_TIME' | 'ENERGY', step_size = 1) => ({
      type,
      price: 1,
      vat: 20,
      step_size,
    });
    const withComponents = (...extra: ReturnType<typeof component>[]): Tariff221 => ({
      ...tariff,
      elements: [
        { price_components: [...energy(0.2).price_components, ...extra] },
      ] as Tariff221['elements'],
    });

    test.each([
      ['a FLAT component', withComponents(component('FLAT'))],
      ['a TIME component', withComponents(component('TIME'))],
      ['a PARKING_TIME component', withComponents(component('PARKING_TIME'))],
      [
        'an element with a FLAT component only',
        {
          ...tariff,
          elements: [...tariff.elements, { price_components: [component('FLAT')] }],
        } as Tariff221,
      ],
      ['two ENERGY components in one element', withComponents(component('ENERGY'))],
    ])('refuses %s', async (_name, altered) => {
      const result = await refused(projected({ tariff: altered }));
      expect(result.details.reason).toBe('unsupported_profile');
    });

    test('refuses an ENERGY step_size other than 1 Wh', async () => {
      const result = await refused(
        projected({
          tariff: {
            ...tariff,
            elements: [
              { price_components: [{ type: 'ENERGY', price: 0.2, vat: 20, step_size: 1000 }] },
            ],
          },
        }),
      );
      expect(result.details.reason).toBe('unsupported_profile');
      expect(result.message).toContain('step_size');
    });

    test.each([
      ['min_price', { min_price: { excl_vat: 5 } }],
      ['max_price', { max_price: { excl_vat: 0.1 } }],
    ])('refuses a tariff with a %s cap', async (field, cap) => {
      const result = await refused(projected({ tariff: { ...tariff, ...cap } }));
      expect(result.details.reason).toBe('unsupported_profile');
      expect(result.message).toContain(field);
    });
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
    expect(JSON.parse(safe.calls[0]!.init.body as string)).not.toHaveProperty('vatRatePercent');
    expect(result).toEqual({
      ok: true,
      total: { exclVat: '0.4200', inclVat: '0.5040' },
      warnings: priced.warnings,
    });
  });
});
