import type { EstimatedPriceStatus, ResolvedScheduleDocument } from './resolved-schedule.ts';

/** A price or a charge of a schedule that derives from an index price not yet confirmed. */
export interface EstimatedPrice {
  /** JSON Pointer of its `priceStatus`. */
  readonly path: string;
  readonly start: string;
  readonly status: EstimatedPriceStatus;
}

/**
 * The first estimate of a schedule, if any: whoever bills it or publishes its
 * prices refuses it (ETP-SEM-062). An estimated subscription counts as much as
 * an estimated price per kWh.
 */
export function firstEstimatedPrice(
  schedule: Pick<ResolvedScheduleDocument, 'intervals' | 'subscriptions'>,
): EstimatedPrice | undefined {
  for (const member of ['intervals', 'subscriptions'] as const) {
    for (const [i, { priceStatus, start }] of schedule[member].entries()) {
      if (priceStatus === undefined) continue;
      return { path: `/${member}/${i}/priceStatus`, start, status: priceStatus };
    }
  }
  return undefined;
}
