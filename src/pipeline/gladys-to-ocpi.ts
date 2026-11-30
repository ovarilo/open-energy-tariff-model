import type { CalendarObservations } from '../domain/calendar.ts';
import { withFindingsOf, type ConversionResult } from '../domain/conversion.ts';
import type { ResolvedSchedule } from '../domain/schedule.ts';
import type { ContractParameters, LocalDate } from '../domain/tariff.ts';
import {
  exportOcpiTariff221,
  type OcpiTariffExportOptions,
} from '../exporters/ocpi/export-tariff.ts';
import { importGladysContract } from '../importers/gladys/import-contract.ts';
import type { Tariff221 } from '../ocpi/v221/types.ts';
import { resolveTariff } from '../resolution/resolve-tariff.ts';

export interface GladysToOcpiInput {
  /** Parsed Gladys `contracts.json` (v1). Malformed input yields `UNSUPPORTED`. */
  readonly gladysFile: unknown;
  readonly key: string;
  readonly kva: string;
  /** Contract parameters; `tariffId` is filled from the imported definition id. */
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
  const definition = imported.data;
  if (imported.status === 'UNSUPPORTED' || definition === undefined) return stop(imported);

  const resolution = resolveTariff({
    definition,
    ...(input.contract === undefined
      ? {}
      : { contract: { ...input.contract, tariffId: definition.id } }),
    calendars: input.calendars,
    period: input.period,
  });
  const resolved = withFindingsOf(imported, {
    status: resolution.status,
    ...(resolution.data === undefined ? {} : { data: resolution.data }),
    warnings: [
      ...resolution.warnings,
      ...resolution.gaps.map((gap) => `${gap.reason} at ${gap.start}: ${gap.detail}`),
    ],
    unmappedFeatures: resolution.unmappedFeatures,
  });
  const schedule = resolved.data;
  if (resolved.status === 'UNSUPPORTED' || schedule === undefined) return stop(resolved);

  const exported = withFindingsOf(resolved, exportOcpiTariff221(schedule, input.ocpi));
  if (exported.status === 'UNSUPPORTED' || exported.data === undefined) return stop(exported);
  return { ...exported, schedule };
}

function stop(result: ConversionResult<unknown>): GladysToOcpiResult {
  return {
    status: 'UNSUPPORTED',
    warnings: result.warnings,
    unmappedFeatures: result.unmappedFeatures,
  };
}
