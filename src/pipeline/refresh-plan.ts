import type { OcpiTariffExportOptions } from '../exporters/ocpi/export-tariff.ts';
import { latest } from '../domain/instants.ts';
import type { PriceIndexSnapshot } from '../domain/price-index.ts';
import type { ScheduleIndexValue } from '../domain/resolved-schedule.ts';
import type { ResolvedSchedule } from '../domain/schedule.ts';
import type { RefreshSubscription } from '../refresh/plan.ts';
import {
  type ProjectionReads,
  refreshProjections,
  type RefreshProjectionsInput,
  type RefreshProjectionsResult,
} from '../refresh/refresh.ts';
import { priceIndexSnapshotHash } from '../domain/identity.ts';
import { gaplessSchedule } from '../resolution/gapless-schedule.ts';
import { resolvePlan, type PlanResolutionRequest } from '../resolution/resolve-tariff.ts';
import { exportResolved, stop } from './plan-to-ocpi.ts';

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
  extends
    RefreshSubscription,
    Omit<
      PlanResolutionRequest,
      'observations' | 'period' | 'priceIndexSnapshots' | 'pricesUsedAt'
    > {
  readonly exporter: PlanExporter;
}

export type RefreshPlanProjectionsInput = Omit<
  RefreshProjectionsInput<PlanProjectionSubscription>,
  'project' | 'reads'
>;

/**
 * {@link refreshProjections} for tariff plans. It reads the price indexes that
 * the formulas of the plan and its complementary plans follow, and the calendar
 * of the cache: a plan that needs another one, or a price that is not confirmed
 * or has expired, has a gap, and is `UNSUPPORTED` with reason `CONVERSION`.
 *
 * A plan that follows indexes and references no calendar needs none. One with
 * neither needs confirmed days all the same, as nothing else dates it: project
 * it with `projectPlanToOcpi221` instead.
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
  return refreshProjections({ ...input, reads, project });
}

function reads({ plan, complementaryPlans = [] }: PlanProjectionSubscription): ProjectionReads {
  const plans = [plan, ...complementaryPlans];
  const priceIndexIds = new Set(
    plans
      .flatMap((p) => p.versions)
      .flatMap((v) => v.componentGroups)
      .flatMap((g) => g.elements)
      .flatMap((e) => e.priceComponents)
      .flatMap((c) => c.priceFormula?.terms.map((t) => t.indexId) ?? []),
  );
  return {
    calendar: priceIndexIds.size === 0 || plans.some((p) => p.calendarReferences.length > 0),
    priceIndexIds: [...priceIndexIds].sort(),
  };
}

const project: RefreshProjectionsInput<PlanProjectionSubscription>['project'] = (
  {
    projectionId: _projectionId,
    definitionVersion: _definitionVersion,
    tariffIdBase,
    exporter: { format: _format, ...options },
    ...request
  },
  {
    observations,
    lastUpdated: calendarDate,
    priceIndexSnapshots,
    pricesUsedAt,
    recordedLastUpdated,
  },
) => {
  const resolved = gaplessSchedule(
    resolvePlan({
      ...request,
      observations,
      ...(pricesUsedAt === undefined ? {} : { priceIndexSnapshots, pricesUsedAt }),
    }),
  );
  if (resolved.data === undefined) return stop(resolved);
  const lastUpdated =
    recordedLastUpdated ??
    latest([
      ...(calendarDate === undefined ? [] : [calendarDate]),
      ...datesOfPricesUsed(resolved.data, priceIndexSnapshots),
    ]);
  if (lastUpdated === undefined) {
    return stop({
      ...resolved,
      warnings: [...resolved.warnings, 'No index price is used over the period: nothing dates it.'],
    });
  }
  const options221 = { ...options, plan: request.plan, tariffId: tariffIdBase, lastUpdated };
  return { ...exportResolved(resolved, options221), lastUpdated };
};

/** `publishedAt`, else `retrievedAt`, of each price the schedule was computed with (§6.5.4). */
function datesOfPricesUsed(
  { intervals, subscriptions }: ResolvedSchedule,
  snapshots: readonly PriceIndexSnapshot[],
): Iterable<string> {
  const epoch = (instant: string) => Temporal.Instant.from(instant).epochMilliseconds;
  // Observations of a snapshot are sorted and do not overlap.
  const statements = new Map(
    snapshots.map((snapshot) => [
      priceIndexSnapshotHash(snapshot),
      snapshot.observations.map(({ start, end, publishedAt }) => ({
        start: epoch(start),
        end: epoch(end),
        statedAt: publishedAt ?? snapshot.retrievedAt,
      })),
    ]),
  );
  const dates = new Set<string>();
  const addDates = (
    span: { readonly start: string; readonly end: string },
    indexValues: readonly ScheduleIndexValue[] = [],
  ) => {
    if (indexValues.length === 0) return;
    const start = epoch(span.start);
    const end = epoch(span.end);
    for (const snapshotId of new Set(indexValues.map((v) => v.snapshotId))) {
      const all = statements.get(snapshotId) ?? [];
      let low = 0;
      for (let high = all.length; low < high;) {
        const middle = (low + high) >> 1;
        if (all[middle]!.end <= start) low = middle + 1;
        else high = middle;
      }
      for (let i = low; i < all.length && all[i]!.start < end; i++) dates.add(all[i]!.statedAt);
    }
  };
  for (const interval of intervals) {
    for (const { indexValues } of interval.contributions) addDates(interval, indexValues);
  }
  for (const subscription of subscriptions) addDates(subscription, subscription.indexValues);
  return dates;
}
