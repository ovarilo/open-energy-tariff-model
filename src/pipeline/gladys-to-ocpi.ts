import type { CalendarObservations } from '../domain/calendar.ts';
import type { CalendarObservationSnapshot } from '../domain/calendar-observation.ts';
import { withFindingsOf, type ConversionResult } from '../domain/conversion.ts';
import type { ScheduleGap } from '../domain/resolved-schedule.ts';
import type { ResolvedSchedule } from '../domain/schedule.ts';
import type { ContractParameters, LocalDate } from '../domain/tariff.ts';
import type { TariffPlan } from '../domain/tariff-plan.ts';
import {
  exportOcpiTariff221,
  type OcpiTariffExportOptions,
} from '../exporters/ocpi/export-tariff.ts';
import { importGladysContract } from '../importers/gladys/import-contract.ts';
import type { Tariff221 } from '../ocpi/v221/types.ts';
import { legacyToPivotContract } from '../resolution/legacy-to-pivot.ts';
import { resolvePlan } from '../resolution/resolve-tariff.ts';

export interface GladysToOcpiInput {
  /** Parsed Gladys `contracts.json` (v1). Malformed input yields `UNSUPPORTED`. */
  readonly gladysFile: unknown;
  readonly key: string;
  readonly kva: string;
  /** Contract parameters; `tariffId` is filled from the imported plan id. */
  readonly contract?: Omit<ContractParameters, 'tariffId'>;
  readonly calendars: readonly CalendarObservations[];
  /** Half-open range of tariff days `[from, to)`. */
  readonly period: { readonly fromTariffDay: LocalDate; readonly toTariffDay: LocalDate };
  readonly ocpi: OcpiTariffExportOptions;
}

/** The exported tariff, plus the schedule it was projected from (for session splitting). */
export type GladysToOcpiResult = ConversionResult<Tariff221> & {
  readonly schedule?: ResolvedSchedule;
};

/**
 * Imports a Gladys contract, resolves it over a bounded period and projects it
 * onto one OCPI 2.2.1 tariff. Findings accumulate across the three steps and
 * the status is never better than the worst step. The first `UNSUPPORTED`
 * step stops the pipeline with every finding gathered so far. Never throws on
 * malformed Gladys input.
 */
export function projectGladysTariffToOcpi221(input: GladysToOcpiInput): GladysToOcpiResult {
  const imported = importGladysContract(input.gladysFile, input.key, input.kva);
  const plan = imported.data?.plan;
  if (imported.status === 'UNSUPPORTED' || plan === undefined) return stop(imported);

  const resolved = withFindingsOf(imported, resolve(plan, input));
  const schedule = resolved.data;
  if (resolved.status === 'UNSUPPORTED' || schedule === undefined) return stop(resolved);

  const exported = withFindingsOf(resolved, exportOcpiTariff221(schedule, input.ocpi));
  if (exported.status === 'UNSUPPORTED' || exported.data === undefined) return stop(exported);
  return { ...exported, schedule };
}

/**
 * Resolves the plan with `resolvePlan`, keeping the results of the legacy
 * `resolveTariff` (#58, until the input takes observation snapshots): the
 * calendar values count as CONFIRMED, whether the plan declares them or not,
 * and the first calendar of an id wins; every gap is a warning, after the
 * first one's summary, and a gapped schedule carries no unmapped feature.
 */
function resolve(plan: TariffPlan, input: GladysToOcpiInput): ConversionResult<ResolvedSchedule> {
  const calendars = input.calendars.filter(
    (c, i) => input.calendars.findIndex((other) => other.calendar === c.calendar) === i,
  );
  const resolution = resolvePlan({
    plan: declaringObservedValues(plan, calendars),
    ...(input.contract === undefined
      ? {}
      : { contract: legacyToPivotContract({ ...input.contract, tariffId: plan.id }) }),
    observations: calendars.map((c) => confirmedSnapshot(c, plan.timeZone)),
    period: input.period,
  });
  const document = resolution.data;
  if (document === undefined) return resolution as ConversionResult<never>;
  const { specVersion: _, gaps, ...schedule } = document;
  const [first] = gaps;
  if (first !== undefined) {
    return {
      status: 'UNSUPPORTED',
      warnings: [
        gapWarning(first),
        ...gaps.map((gap) => `${gap.reason} at ${gap.start}: ${gap.detail}`),
      ],
      unmappedFeatures: [],
    };
  }
  return { ...resolution, data: schedule };
}

function gapWarning(gap: ScheduleGap): string {
  return (
    `Cannot resolve from ${gap.start} (${gap.reason}). ${gap.detail} ` +
    'Shrink the period to end before this tariff day.'
  );
}

/**
 * The plan, its calendar references extended with every value observed: a
 * value it does not declare then selects no element, as in the legacy
 * resolver, instead of being refused (ETP-SEM-020).
 */
function declaringObservedValues(
  plan: TariffPlan,
  calendars: readonly CalendarObservations[],
): TariffPlan {
  return {
    ...plan,
    calendarReferences: plan.calendarReferences.map((reference) => {
      const observed = Object.values(
        calendars.find((c) => c.calendar === reference.calendarId)?.days ?? {},
      );
      return { ...reference, values: [...new Set([...reference.values, ...observed])] };
    }),
  };
}

/**
 * Legacy observations as a snapshot of CONFIRMED days, in the plan's zone
 * (the legacy resolver ignored their own). Never persisted: the resolver
 * reads only each day's status and value.
 */
function confirmedSnapshot(
  calendars: CalendarObservations,
  timeZone: string,
): CalendarObservationSnapshot {
  const { provenance } = calendars;
  const source = {
    id: provenance.sourceId,
    authority: 'AUTHORITATIVE' as const,
    licence: provenance.licence,
    attribution: provenance.attribution ?? provenance.sourceId,
  };
  const retrievedAt = provenance.retrievedAt ?? '';
  return {
    calendar: calendars.calendar,
    timeZone,
    source,
    retrievedAt,
    days: Object.entries(calendars.days).map(([tariffDay, value]) => ({
      calendar: calendars.calendar,
      tariffDay,
      status: 'CONFIRMED' as const,
      value,
      source,
      retrievedAt,
    })),
    findings: [],
  };
}

function stop(result: ConversionResult<unknown>): GladysToOcpiResult {
  return {
    status: 'UNSUPPORTED',
    warnings: result.warnings,
    unmappedFeatures: result.unmappedFeatures,
  };
}
