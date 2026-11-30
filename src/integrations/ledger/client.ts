import { Decimal } from 'decimal.js';
import type { Tariff221 } from '../../ocpi/v221/types.ts';
import type { ChargeCurveInterval } from './charge-curve.ts';
import {
  checkLedgerSession,
  type LedgerProjectedEstimateRequest,
  type LedgerUnsafeSession,
} from './session-guard.ts';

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

export interface LedgerFailure {
  readonly ok: false;
  /** HTTP status, or 0 when no response was received. */
  readonly status: number;
  readonly code: string;
  readonly message: string;
}

export type LedgerEstimateResult =
  | {
      readonly ok: true;
      /** `null` when no period was priced; amounts are the Ledger's 4-dp strings. */
      readonly total: { readonly exclVat: string; readonly inclVat: string | null } | null;
      readonly warnings: readonly unknown[];
    }
  | LedgerFailure;

/** A Ledger lint finding: `code` is `schema_warning` or `lint_warning`. */
export interface LedgerLintWarning {
  readonly code: string;
  readonly message: string;
  readonly path: string;
}

/**
 * The Ledger's lint always answers `valid: true` and reports problems only as
 * warnings, so the result carries the warnings and no validity flag.
 */
export type LedgerValidateResult =
  | { readonly ok: true; readonly warnings: readonly LedgerLintWarning[] }
  | LedgerFailure;

export interface LedgerClient {
  /**
   * Low-level `POST /api/v1/prices/estimate`. It performs **no safety check**:
   * the Ledger prices a period no element matches at zero without warning, and
   * an interval crossing a price boundary at its start price. Prefer
   * {@link LedgerClient.estimateProjected} for a tariff projected from a
   * {@link ResolvedSchedule}.
   */
  estimate(request: LedgerEstimateRequest): Promise<LedgerEstimateResult>;
  /**
   * Same call as {@link LedgerClient.estimate}, sent only after
   * {@link checkLedgerSession} accepts the session against `request.schedule`;
   * otherwise resolves to an `unsafe_session` refusal without any network call.
   */
  estimateProjected(
    request: LedgerProjectedEstimateRequest,
  ): Promise<LedgerEstimateResult | LedgerUnsafeSession>;
  /** Lints an OCPI 2.2.1 tariff with `POST /api/v1/tariffs/validate`. */
  validateTariff(tariff: Tariff221): Promise<LedgerValidateResult>;
}

export function createLedgerClient(options: LedgerClientOptions): LedgerClient {
  const fetch = options.fetch ?? globalThis.fetch;
  const baseUrl = options.baseUrl.replace(/\/+$/, '');
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.apiToken !== undefined) headers.Authorization = `Bearer ${options.apiToken}`;

  async function post(path: string, payload: unknown): Promise<Response | LedgerFailure> {
    try {
      return await fetch(`${baseUrl}${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
    } catch (error) {
      return {
        ok: false,
        status: 0,
        code: 'network_error',
        message: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async function estimate(request: LedgerEstimateRequest): Promise<LedgerEstimateResult> {
    const response = await post('/api/v1/prices/estimate', estimateBody(request));
    if (!(response instanceof Response)) return response;
    const body = await readJson(response);
    if (!response.ok) return failure(response, body);
    return success(response, body);
  }

  return {
    estimate,
    async estimateProjected(request) {
      return checkLedgerSession(request) ?? estimate(request);
    },
    async validateTariff(tariff) {
      const response = await post('/api/v1/tariffs/validate', { tariff, ocpi_version: '2.2.1' });
      if (!(response instanceof Response)) return response;
      const body = await readJson(response);
      if (!response.ok) return failure(response, body);
      if (!isRecord(body) || !Array.isArray(body.warnings)) {
        return {
          ok: false,
          status: response.status,
          code: 'invalid_response',
          message: 'Ledger validate response has no `warnings` array.',
        };
      }
      return { ok: true, warnings: body.warnings as LedgerLintWarning[] };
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

function failure(response: Response, body: unknown): LedgerFailure {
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
