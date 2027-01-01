import type { OcpiTariffExportOptions } from '../exporters/ocpi/export-tariff.ts';
import type { RefreshSubscription } from '../refresh/plan.ts';
import {
  refreshProjections,
  type RefreshProjectionsInput,
  type RefreshProjectionsResult,
} from '../refresh/refresh.ts';
import type { PlanResolutionRequest } from '../resolution/resolve-tariff.ts';
import { projectPlanToOcpi221 } from './plan-to-ocpi.ts';

/** The exporter a plan is projected with, and its options. */
export interface PlanExporter extends Omit<
  OcpiTariffExportOptions,
  'plan' | 'tariffId' | 'lastUpdated'
> {
  readonly format: 'OCPI_2_2_1';
}

/**
 * A projection of a tariff plan, whatever it was imported from: the plan, its
 * contract and what else its resolution reads, and the exporter to use. All of
 * it is hashed, so a corrected plan is projected again.
 */
export interface PlanProjectionSubscription
  extends RefreshSubscription, Omit<PlanResolutionRequest, 'observations' | 'period'> {
  readonly exporter: PlanExporter;
}

export type RefreshPlanProjectionsInput = Omit<
  RefreshProjectionsInput<PlanProjectionSubscription>,
  'project'
>;

/**
 * {@link refreshProjections} for tariff plans. Only the calendar of the cache
 * is observed: a plan that needs another one has a gap, and is `UNSUPPORTED`
 * with reason `CONVERSION`. A plan without a calendar needs confirmed days all
 * the same: project it with `projectPlanToOcpi221` instead.
 * @throws RangeError before any call on an unknown exporter format.
 */
export async function refreshPlanProjections(
  input: RefreshPlanProjectionsInput,
): Promise<RefreshProjectionsResult> {
  for (const { projectionId, exporter } of input.subscriptions) {
    if (exporter.format !== 'OCPI_2_2_1') {
      throw new RangeError(
        `unknown exporter format ${JSON.stringify(exporter.format)} for projection ${projectionId}.`,
      );
    }
  }
  return refreshProjections({ ...input, project });
}

const project: RefreshProjectionsInput<PlanProjectionSubscription>['project'] = (
  {
    projectionId: _projectionId,
    definitionVersion: _definitionVersion,
    tariffIdBase,
    exporter: { format: _format, ...options },
    ...request
  },
  { observations, lastUpdated },
) =>
  projectPlanToOcpi221(
    { ...request, observations: [observations] },
    { ...options, tariffId: tariffIdBase, lastUpdated },
  );
