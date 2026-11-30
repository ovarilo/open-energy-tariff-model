import { Decimal } from 'decimal.js';
import type { Tariff221 } from '../../ocpi/v221/types.ts';
import type { ChargeCurveInterval } from './charge-curve.ts';

/**
 * Adapter for the EV Charge Ledger pricing API. It is the only module of this
 * library that does network I/O; amounts come from the Ledger, never from here.
 */
export interface LedgerClientOptions {
  readonly baseUrl: string;
  readonly fetch?: typeof globalThis.fetch;
  /** Sent as `Authorization: Bearer <token>` when set. */
  readonly apiToken?: string;
}

export interface LedgerEstimateRequest {
  readonly tariff: Tariff221;
  /** IANA zone the Ledger evaluates restrictions in; the tariff carries none. */
  readonly timeZone: string;
  readonly currency: string;
  /** UTC instant, e.g. `2026-03-27T20:00:00Z`. */
  readonly startDateTimeUtc: string;
  readonly chargeCurve: readonly ChargeCurveInterval[];
}

export type LedgerEstimateResult =
  | {
      readonly ok: true;
      /** `null` when no period was priced; amounts are the Ledger's 4-dp strings. */
      readonly total: { readonly exclVat: string; readonly inclVat: string | null } | null;
      readonly warnings: readonly unknown[];
    }
  | {
      readonly ok: false;
      /** HTTP status, or 0 when no response was received. */
      readonly status: number;
      readonly code: string;
      readonly message: string;
    };

export interface LedgerClient {
  estimate(request: LedgerEstimateRequest): Promise<LedgerEstimateResult>;
}

export function createLedgerClient(options: LedgerClientOptions): LedgerClient {
  const fetch = options.fetch ?? globalThis.fetch;
  const endpoint = `${options.baseUrl.replace(/\/+$/, '')}/api/v1/prices/estimate`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.apiToken !== undefined) headers.Authorization = `Bearer ${options.apiToken}`;

  return {
    async estimate(request) {
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(estimateBody(request)),
        });
      } catch (error) {
        return {
          ok: false,
          status: 0,
          code: 'network_error',
          message: error instanceof Error ? error.message : String(error),
        };
      }
      const body = await readJson(response);
      if (!response.ok) return failure(response, body);
      return success(response, body);
    },
  };
}

/**
 * The Ledger accepts `elapsed_time_hours` and `energy_kwh` as optional with a
 * `charge_curve`, and checks them against the curve sums within 0.001; they
 * are sent as those sums, added exactly.
 */
function estimateBody(request: LedgerEstimateRequest) {
  const sum = (pick: (i: ChargeCurveInterval) => number) =>
    request.chargeCurve.reduce((acc, i) => acc.plus(pick(i)), new Decimal(0)).toNumber();
  return {
    start_date_time: request.startDateTimeUtc,
    currency: request.currency,
    tariff_source: 'override',
    ocpi_version: '2.2.1',
    timezone: request.timeZone,
    tariffs: [request.tariff],
    charge_curve: request.chargeCurve,
    elapsed_time_hours: sum((i) => i.duration_hours),
    energy_kwh: sum((i) => i.energy_kwh),
  };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

function failure(response: Response, body: unknown): LedgerEstimateResult {
  const error = isRecord(body) && isRecord(body.error) ? body.error : undefined;
  return {
    ok: false,
    status: response.status,
    code: typeof error?.code === 'string' ? error.code : 'http_error',
    message:
      typeof error?.message === 'string'
        ? error.message
        : `Ledger answered HTTP ${response.status} without an error envelope.`,
  };
}

function success(response: Response, body: unknown): LedgerEstimateResult {
  if (!isRecord(body) || !('total' in body)) {
    return {
      ok: false,
      status: response.status,
      code: 'invalid_response',
      message: 'Ledger estimate response has no `total` field.',
    };
  }
  const total = body.total;
  const warnings = Array.isArray(body.warnings) ? body.warnings : [];
  if (total === null) return { ok: true, total: null, warnings };
  if (
    !isRecord(total) ||
    typeof total.excl_vat !== 'string' ||
    (total.incl_vat !== null && typeof total.incl_vat !== 'string')
  ) {
    return {
      ok: false,
      status: response.status,
      code: 'invalid_response',
      message: 'Ledger estimate `total` is not `{ excl_vat, incl_vat }` strings.',
    };
  }
  return {
    ok: true,
    total: { exclVat: total.excl_vat, inclVat: total.incl_vat },
    warnings,
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
