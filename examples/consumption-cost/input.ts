// Reads the documents of a calculation: an OETM plan, and the contract and calendar snapshots that
// it needs. Used by the command and by the cases.
import { readFileSync } from 'node:fs';
import {
  type CalendarObservationSnapshotDocument,
  type Contract,
  type PivotDocumentKind,
  resolvePlan,
  type TariffDayPeriod,
  type TariffPlan,
  validatePivotDocument,
} from '../../src/index.ts';
import {
  type CostFinding,
  energyCost,
  type EnergyCost,
  type Measurement,
  type RefusedCost,
} from './consumption-cost.ts';

export interface CostRequest {
  /** Paths of OETM documents. */
  readonly plan: string;
  readonly contract?: string;
  readonly calendars?: readonly string[];
  readonly period: TariffDayPeriod;
  readonly measurements: readonly Measurement[];
}

function read<T>(kind: PivotDocumentKind, path: string): T {
  const document: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const result = validatePivotDocument(kind, document);
  if (!result.ok) {
    throw new Error(`${path} is not a valid ${kind}: ${JSON.stringify(result.errors)}`);
  }
  return document as T;
}

/** Resolves the prices of the period, then applies the measurements to them. */
export function costOf(request: CostRequest): EnergyCost | RefusedCost {
  const resolution = resolvePlan({
    plan: read<TariffPlan>('tariff-plan', request.plan),
    ...(request.contract === undefined
      ? {}
      : { contract: read<Contract>('contract', request.contract) }),
    observations: (request.calendars ?? []).map((path) =>
      read<CalendarObservationSnapshotDocument>('calendar-observation-snapshot', path),
    ),
    period: request.period,
  });
  if (resolution.data === undefined) {
    const findings = resolution.warnings.map((detail): CostFinding => ({
      code: 'SCHEDULE_UNSUPPORTED',
      detail,
    }));
    return { status: 'REFUSED', findings };
  }
  return energyCost(resolution.data, request.measurements);
}
