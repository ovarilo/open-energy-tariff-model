import { withFindingsOf, type ConversionResult } from '../domain/conversion.ts';
import type { ResolvedSchedule } from '../domain/schedule.ts';
import {
  exportOcpiTariff221,
  type OcpiTariffExportOptions,
} from '../exporters/ocpi/export-tariff.ts';
import type { Tariff221 } from '../ocpi/v221/types.ts';
import { gaplessSchedule } from '../resolution/gapless-schedule.ts';
import { resolvePlan, type PlanResolutionRequest } from '../resolution/resolve-tariff.ts';

/** The exported tariff, plus the schedule it was projected from. */
export type OcpiProjectionResult = ConversionResult<Tariff221> & {
  readonly schedule?: ResolvedSchedule;
};

/**
 * Resolves a plan, whatever it was imported from, over a bounded period and
 * projects it onto one OCPI 2.2.1 tariff. Findings accumulate and the status
 * is never better than the worst step; a schedule with a gap is refused. The
 * findings of the import are the caller's to keep.
 */
export function projectPlanToOcpi221(
  request: PlanResolutionRequest,
  ocpi: Omit<OcpiTariffExportOptions, 'plan'>,
): OcpiProjectionResult {
  return exportResolved(gaplessSchedule(resolvePlan(request)), { ...ocpi, plan: request.plan });
}

/** Exports a resolved schedule, or stops with the findings gathered so far. */
export function exportResolved(
  resolved: ConversionResult<ResolvedSchedule>,
  options: OcpiTariffExportOptions,
): OcpiProjectionResult {
  const schedule = resolved.data;
  if (resolved.status === 'UNSUPPORTED' || schedule === undefined) return stop(resolved);
  const exported = withFindingsOf(resolved, exportOcpiTariff221(schedule, options));
  if (exported.status === 'UNSUPPORTED' || exported.data === undefined) return stop(exported);
  return { ...exported, schedule };
}

/** An `UNSUPPORTED` result without data, keeping the findings of `result`. */
export function stop(result: ConversionResult<unknown>): OcpiProjectionResult {
  return {
    status: 'UNSUPPORTED',
    warnings: result.warnings,
    unmappedFeatures: result.unmappedFeatures,
  };
}
