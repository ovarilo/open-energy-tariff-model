// Reads the documents of a calculation, decides which calendar days may set a price, and keeps what
// a replay needs. Used by the command and by the cases.
import { readFileSync } from 'node:fs';
import {
  type CalendarObservationSnapshot,
  type CalendarObservationSnapshotDocument,
  confirmedCalendarObservations,
  contentHash,
  type Contract,
  type ConversionReport,
  creTrveReportSource,
  type CreTrveSelection,
  type ExcludedObservation,
  importCreTrveTariff,
  mergeObservationSnapshots,
  type PivotDocumentKind,
  resolvePlan,
  type SourceAuthority,
  type TariffDayPeriod,
  type TariffPlan,
  toConversionReport,
  validatePivotDocument,
} from '../../src/index.ts';
import {
  type CostFinding,
  type CostLine,
  energyCost,
  type EnergyCost,
  type Measurement,
  readMeasurements,
  type RefusedCost,
} from './consumption-cost.ts';

/** A downloaded table of the French regulated tariffs: docs/sources/cre-trve.md. */
export interface CreTable extends CreTrveSelection {
  /** Path of the file, as the CRE publishes it. */
  readonly table: string;
}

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

/** A calculation whose plan is imported from a table rather than read from a document. */
export interface CreCostRequest extends Omit<CostRequest, 'plan'> {
  readonly plan: CreTable;
  /** Codes of the assumptions of the import that the caller accepts, one by one. */
  readonly acceptedAssumptions?: readonly string[];
}

/**
 * What the result was computed from. Hashes are the `contentHash` of OETM, over
 * the parsed JSON: with the same documents and choices, a replay gives the same
 * ones. Keeping the documents themselves is up to the caller.
 */
export interface CostEvidence {
  readonly plan: string;
  /** Present when the plan was imported. */
  readonly import?: {
    readonly selection: CreTrveSelection;
    /** Every finding of the import. The `revision` of its source is the hash of the file read. */
    readonly report: ConversionReport;
    /** What the source is and is not: its attribution, and that these are reference prices. */
    readonly provenance?: TariffPlan['provenance'];
    /** The assumptions of this import that decide a price, and that the caller accepted. */
    readonly acceptedAssumptions: readonly string[];
  };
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

/** The observation that set the calendar value of a price: what was seen, where and when. */
export type ObservedCalendarValue = NonNullable<CostLine['calendarValues']>[number] & {
  readonly sourceId: string;
  readonly authority: SourceAuthority;
  readonly retrievedAt: string;
};

export interface TracedLine extends CostLine {
  readonly calendarValues?: readonly ObservedCalendarValue[];
}

export type TracedCost = (
  | (Omit<EnergyCost, 'lines'> & { readonly lines: readonly TracedLine[] })
  | RefusedCost
) & { readonly evidence: CostEvidence };

/** A document that cannot be used. The message is for the person who gave it. */
export class InputError extends Error {}

/**
 * Strict, and keeping a byte order mark: the text encodes back to the very
 * bytes of the file, so the hash of the text in a receipt is that of the file.
 */
const UTF_8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function readText(path: string): string {
  try {
    return UTF_8.decode(readFileSync(path));
  } catch (error) {
    throw new InputError(`Cannot read ${path}: ${(error as Error).message}`);
  }
}

export function readJson(path: string): unknown {
  const text = readText(path);
  try {
    return JSON.parse(text);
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

/** Findings that do not decide which price applies (docs/sources/cre-trve.md). */
const NOT_ON_THE_PRICE: ReadonlySet<string> = new Set([
  'TIME_ZONE_FROM_FORMAT',
  'CURRENCY_FROM_FORMAT',
  'PRICE_SCOPE_FROM_FORMAT',
  'TEMPO_HOURS_FROM_FORMAT',
  // An unknown price is a gap of the schedule, refused when the period meets it.
  'PRICE_NOT_STATED',
]);

/** A code that is not known here must be accepted: silence never accepts a new assumption. */
const mustBeAccepted = ({ code, category }: ConversionReport['findings'][number]): boolean =>
  category !== 'LICENSING' && !NOT_ON_THE_PRICE.has(code);

const isCreRequest = (request: CostRequest | CreCostRequest): request is CreCostRequest =>
  typeof request.plan !== 'string';

type Import = NonNullable<CostEvidence['import']>;

function importPlan(request: CreCostRequest): {
  readonly plan: TariffPlan;
  readonly imported: Import;
  readonly notAccepted: readonly CostFinding[];
} {
  const { table, ...selection } = request.plan;
  const csv = readText(table);
  const result = importCreTrveTariff(csv, selection);
  if (result.data === undefined) {
    throw new InputError(`Cannot import ${table}: ${result.warnings.join(' ')}`);
  }
  const report = toConversionReport(result, creTrveReportSource(csv, selection));
  const assumptions = report.findings.filter(mustBeAccepted);
  const isAccepted = ({ code }: { readonly code: string }) =>
    request.acceptedAssumptions?.includes(code) ?? false;
  const { provenance } = result.data;
  return {
    plan: result.data,
    imported: {
      selection,
      report,
      ...(provenance === undefined ? {} : { provenance }),
      acceptedAssumptions: assumptions.filter(isAccepted).map(({ code }) => code),
    },
    notAccepted: assumptions
      .filter((finding) => !isAccepted(finding))
      .map(({ code, detail }) => ({
        code: 'ASSUMPTION_NOT_ACCEPTED',
        detail: `${code}: ${detail}`,
      })),
  };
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

/** A schedule names the value of a calendar day, not who observed it: this adds it to the line. */
function traced(line: CostLine, snapshots: readonly CalendarObservationSnapshot[]): TracedLine {
  const { calendarValues, ...rest } = line;
  if (calendarValues === undefined) return rest;
  return {
    ...rest,
    calendarValues: calendarValues.map((value) => {
      // The resolver read the value from this very day.
      const { source, retrievedAt } = snapshots
        .find(({ calendar }) => calendar === value.calendar)!
        .days.find(({ tariffDay }) => tariffDay === value.calendarDay)!;
      return { ...value, sourceId: source.id, authority: source.authority, retrievedAt };
    }),
  };
}

/** Resolves the prices of the period, then applies the measurements to them. */
export function costOf(request: CostRequest | CreCostRequest): TracedCost {
  const { period, acceptMirror = false } = request;
  const { plan, imported, notAccepted } = isCreRequest(request)
    ? importPlan(request)
    : { plan: read<TariffPlan>('tariff-plan', request.plan), imported: undefined, notAccepted: [] };
  const contract =
    request.contract === undefined ? undefined : read<Contract>('contract', request.contract);
  const snapshots = (request.calendars ?? []).map((path) =>
    read<CalendarObservationSnapshotDocument>('calendar-observation-snapshot', path),
  );
  const calendars = accepted(snapshots, acceptMirror);
  const { measurements, unreadable } = readMeasurements(request.measurements);

  const observations = calendars.map(({ snapshot }) => snapshot);
  const resolution = resolvePlan({
    plan,
    ...(contract === undefined ? {} : { contract }),
    observations,
    period,
  });
  const schedule = resolution.data;
  const evidence: CostEvidence = {
    plan: contentHash(plan),
    ...(imported === undefined ? {} : { import: imported }),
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
  const cost: EnergyCost | RefusedCost =
    schedule === undefined
      ? {
          status: 'REFUSED',
          findings: resolution.warnings.map((detail) => ({ code: 'SCHEDULE_UNSUPPORTED', detail })),
        }
      : energyCost(schedule, request.measurements);
  if (cost.status === 'REFUSED' || notAccepted.length > 0) {
    const others = cost.status === 'REFUSED' ? cost.findings : [];
    return { status: 'REFUSED', findings: [...notAccepted, ...others], evidence };
  }
  return { ...cost, lines: cost.lines.map((line) => traced(line, observations)), evidence };
}
