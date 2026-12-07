import type { CalendarObservationSnapshot } from '../domain/calendar-observation.ts';
import { withFindingsOf, type ConversionResult } from '../domain/conversion.ts';
import type { ScheduleGap } from '../domain/resolved-schedule.ts';
import type { ResolvedSchedule } from '../domain/schedule.ts';
import type { Contract, ContractTerms } from '../domain/contract.ts';
import { SPEC_VERSION, type LocalDate, type TimeWindow } from '../domain/pivot-common.ts';
import type { TariffPlan } from '../domain/tariff-plan.ts';
import {
  exportOcpiTariff221,
  type OcpiTariffExportOptions,
} from '../exporters/ocpi/export-tariff.ts';
import { importGladysContract } from '../importers/gladys/import-contract.ts';
import type { Tariff221 } from '../ocpi/v221/types.ts';
import { resolvePlan } from '../resolution/resolve-tariff.ts';
import { MINUTES_PER_DAY, parseTime } from '../resolution/time-of-day.ts';

export interface GladysToOcpiInput {
  /** Parsed Gladys `contracts.json` (v1). Malformed input yields `UNSUPPORTED`. */
  readonly gladysFile: unknown;
  readonly key: string;
  readonly kva: string;
  /**
   * Terms of the subscribed contract; an off-peak window may wrap midnight
   * (`22:00`–`06:00`), see `pivotContractOf`.
   */
  readonly contract?: ContractTerms;
  /**
   * Calendar observations; only their `CONFIRMED` days select a price. A
   * caller that must not bill provisional, stale or mirror days passes the
   * snapshot `confirmedCalendarObservations` keeps.
   */
  readonly observations: readonly CalendarObservationSnapshot[];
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
 * Resolves the plan with `resolvePlan`, keeping the results the pipeline
 * gave before the pivot 0.1 model (#58): a CONFIRMED value counts whether
 * the plan declares it or not, the first snapshot of a calendar wins and is
 * read in the plan's time zone, whatever its own; every gap is a warning,
 * after the first one's summary, and a gapped schedule carries no unmapped
 * feature.
 */
function resolve(plan: TariffPlan, input: GladysToOcpiInput): ConversionResult<ResolvedSchedule> {
  const observations = input.observations
    .filter((s, i) => input.observations.findIndex((other) => other.calendar === s.calendar) === i)
    .map((s) => ({ ...s, timeZone: plan.timeZone }));
  const resolution = resolvePlan({
    plan: declaringObservedValues(plan, observations),
    ...(input.contract === undefined ? {} : { contract: pivotContractOf(plan.id, input.contract) }),
    observations,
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

/**
 * The 0.1 contract subscribing `terms` to the plan `tariffPlanId`. Each
 * off-peak window that wraps midnight (`22:00`–`06:00`) is written as the
 * two windows 0.1 requires (`22:00`–`24:00`, `00:00`–`06:00`; ETP-SEM-012);
 * they cover the same minutes. Any other window, malformed ones included
 * (`24:00`–`06:00`, `22:75`–`06:00`), is kept whole for the resolver to
 * refuse: no half of it may apply. `terms` itself is never changed: it is
 * part of the refresh subscription hash.
 */
export function pivotContractOf(tariffPlanId: string, terms: ContractTerms): Contract {
  const { subscribedPowerKva, offPeakWindows } = terms;
  return {
    specVersion: SPEC_VERSION,
    tariffPlanId,
    parameters: {
      ...(subscribedPowerKva === undefined ? {} : { subscribedPowerKva }),
      ...(offPeakWindows === undefined ? {} : { offPeakWindows: splitAtMidnight(offPeakWindows) }),
    },
  };
}

function splitAtMidnight(windows: readonly TimeWindow[]): TimeWindow[] {
  return windows.flatMap((w) => {
    const start = parseTime(w.start);
    const end = parseTime(w.end);
    if (start === undefined || end === undefined || start >= MINUTES_PER_DAY || start <= end) {
      return [w];
    }
    return [
      { start: w.start, end: '24:00' },
      ...(end === 0 ? [] : [{ start: '00:00', end: w.end }]),
    ];
  });
}

function gapWarning(gap: ScheduleGap): string {
  return (
    `Cannot resolve from ${gap.start} (${gap.reason}). ${gap.detail} ` +
    'Shrink the period to end before this tariff day.'
  );
}

/**
 * The plan, its calendar references extended with every CONFIRMED value
 * observed: a value it does not declare then selects no element, as before
 * the pivot 0.1 model, instead of being refused (ETP-SEM-020).
 */
function declaringObservedValues(
  plan: TariffPlan,
  observations: readonly CalendarObservationSnapshot[],
): TariffPlan {
  return {
    ...plan,
    calendarReferences: plan.calendarReferences.map((reference) => {
      const observed = (
        observations.find((s) => s.calendar === reference.calendarId)?.days ?? []
      ).flatMap((d) => (d.status === 'CONFIRMED' && d.value !== undefined ? [d.value] : []));
      return { ...reference, values: [...new Set([...reference.values, ...observed])] };
    }),
  };
}

function stop(result: ConversionResult<unknown>): GladysToOcpiResult {
  return {
    status: 'UNSUPPORTED',
    warnings: result.warnings,
    unmappedFeatures: result.unmappedFeatures,
  };
}
