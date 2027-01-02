// Reads the documents of a calculation, decides which calendar days may set a price, and keeps what
// a replay needs. Used by the command and by the cases.
import { readFileSync } from 'node:fs';
import {
  type CalendarObservationSnapshot,
  type CalendarObservationSnapshotDocument,
  confirmedCalendarObservations,
  contentHash,
  type Contract,
  type ExcludedObservation,
  mergeObservationSnapshots,
  type PivotDocumentKind,
  resolvePlan,
  type SourceAuthority,
  type TariffDayPeriod,
  type TariffPlan,
  validatePivotDocument,
} from '../../src/index.ts';
import {
  type CostFinding,
  energyCost,
  type EnergyCost,
  type Measurement,
  readMeasurements,
  type RefusedCost,
} from './consumption-cost.ts';

export interface CostRequest {
  /** Paths of OETM documents. */
  readonly plan: string;
  readonly contract?: string;
  readonly calendars?: readonly string[];
  /** Lets the confirmed days of a mirror set a price. Off unless asked for. */
  readonly acceptMirror?: boolean;
  readonly period: TariffDayPeriod;
  /** Checked when read: a list that is not valid gives findings. */
  readonly measurements: readonly Measurement[];
}

/**
 * What the result was computed from. Hashes are the `contentHash` of OETM, over
 * the parsed JSON: with the same documents and choices, a replay gives the same
 * ones. Keeping the documents themselves is up to the caller.
 */
export interface CostEvidence {
  readonly plan: string;
  readonly contract?: string;
  readonly calendars: readonly {
    readonly contentHash: string;
    readonly calendar: string;
    readonly sourceId: string;
    readonly authority: SourceAuthority;
  }[];
  readonly acceptMirror: boolean;
  /** Days of the period that were observed but could not set a price, and why. */
  readonly excludedDays: readonly (ExcludedObservation & { readonly calendar: string })[];
  readonly period: TariffDayPeriod;
  /** Of `start`, `end` and `quantityKwh`, ordered by start; absent when one is unreadable. */
  readonly measurements?: string;
  /** Absent when the plan could not be resolved. */
  readonly schedule?: string;
}

export type TracedCost = (EnergyCost | RefusedCost) & { readonly evidence: CostEvidence };

/** A document that cannot be used. The message is for the person who gave it. */
export class InputError extends Error {}

export function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new InputError(`Cannot read ${path} as JSON: ${(error as Error).message}`);
  }
}

function read<T>(kind: PivotDocumentKind, path: string): T {
  const document = readJson(path);
  const result = validatePivotDocument(kind, document);
  if (!result.ok) {
    throw new InputError(`${path} is not a valid ${kind}: ${JSON.stringify(result.errors)}`);
  }
  return document as T;
}

/**
 * The days that may set a price, one snapshot per calendar. Snapshots are
 * merged first: a day that one source withdraws or disputes stays unknown,
 * which filtering each snapshot on its own would hide.
 */
function accepted(snapshots: readonly CalendarObservationSnapshot[], acceptMirror: boolean) {
  return [...Map.groupBy(snapshots, (snapshot) => snapshot.calendar)].map(([calendar, group]) => ({
    calendar,
    ...confirmedCalendarObservations(mergeObservationSnapshots(group), {
      acceptMirror,
      freshness: { mode: 'historical-replay' },
    }),
  }));
}

/** Resolves the prices of the period, then applies the measurements to them. */
export function costOf(request: CostRequest): TracedCost {
  const { period, acceptMirror = false } = request;
  const plan = read<TariffPlan>('tariff-plan', request.plan);
  const contract =
    request.contract === undefined ? undefined : read<Contract>('contract', request.contract);
  const snapshots = (request.calendars ?? []).map((path) =>
    read<CalendarObservationSnapshotDocument>('calendar-observation-snapshot', path),
  );
  const calendars = accepted(snapshots, acceptMirror);
  const { measurements, unreadable } = readMeasurements(request.measurements);

  const resolution = resolvePlan({
    plan,
    ...(contract === undefined ? {} : { contract }),
    observations: calendars.map(({ snapshot }) => snapshot),
    period,
  });
  const schedule = resolution.data;
  const evidence: CostEvidence = {
    plan: contentHash(plan),
    ...(contract === undefined ? {} : { contract: contentHash(contract) }),
    calendars: snapshots.map((snapshot) => ({
      contentHash: contentHash(snapshot),
      calendar: snapshot.calendar,
      sourceId: snapshot.source.id,
      authority: snapshot.source.authority,
    })),
    acceptMirror,
    excludedDays: calendars.flatMap(({ calendar, excluded }) =>
      excluded
        .filter(
          ({ tariffDay }) => tariffDay >= period.fromTariffDay && tariffDay < period.toTariffDay,
        )
        .map((day) => ({ calendar, ...day })),
    ),
    period,
    ...(unreadable.length > 0
      ? {}
      : {
          measurements: contentHash(
            measurements.map(({ start, end, quantityKwh }) => ({ start, end, quantityKwh })),
          ),
        }),
    ...(schedule === undefined ? {} : { schedule: contentHash(schedule) }),
  };
  if (schedule === undefined) {
    const findings = resolution.warnings.map((detail): CostFinding => ({
      code: 'SCHEDULE_UNSUPPORTED',
      detail,
    }));
    return { status: 'REFUSED', findings, evidence };
  }
  return { ...energyCost(schedule, request.measurements), evidence };
}
