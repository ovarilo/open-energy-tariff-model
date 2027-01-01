import type { TariffDayRange } from '../domain/calendar-observation-provider.ts';
import { parseLocalDate } from '../domain/tariff-day-range.ts';
import type { RefreshEvent } from './events.ts';

/**
 * A bounded projection the caller wants kept current as the calendar changes.
 * What it is generated from is added by the layer that projects it, as plain
 * JSON data: `subscriptionHash` covers every member.
 */
export interface RefreshSubscription {
  readonly projectionId: string;
  /** Prefix of the generated tariff ids. */
  readonly tariffIdBase: string;
  /** Caller-supplied version of the tariff definition. */
  readonly definitionVersion: string;
  /** Half-open range of tariff days `[from, to)`. */
  readonly period: TariffDayRange;
}

/**
 * The subscriptions, in their order, whose period holds the tariff day of at
 * least one `calendar.updated` event; other events are ignored. Every other
 * projection is left untouched.
 * @throws RangeError on a subscription whose period is invalid or reversed.
 */
export function affectedProjections<S extends RefreshSubscription>(
  subscriptions: readonly S[],
  events: readonly RefreshEvent[],
): S[] {
  const changedDays = events.flatMap((e) => (e.type === 'calendar.updated' ? [e.tariffDay] : []));
  return subscriptions.filter((subscription) => {
    const { fromTariffDay, toTariffDay } = subscription.period;
    const from = parseLocalDate(fromTariffDay);
    const to = parseLocalDate(toTariffDay);
    if (from === undefined || to === undefined || Temporal.PlainDate.compare(from, to) > 0) {
      throw new RangeError(
        `invalid period [${fromTariffDay}, ${toTariffDay}) for projection ${subscription.projectionId}.`,
      );
    }
    // Strict YYYY-MM-DD dates order like strings.
    return changedDays.some((day) => day >= fromTariffDay && day < toTariffDay);
  });
}
