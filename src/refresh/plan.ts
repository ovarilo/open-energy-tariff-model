import type { TariffDayRange } from '../domain/calendar-observation-provider.ts';
import { parseLocalDate } from '../domain/tariff-day-range.ts';
import type { DecimalString } from '../domain/pivot-common.ts';
import type { GladysToOcpiInput } from '../pipeline/gladys-to-ocpi.ts';
import type { RefreshEvent } from './events.ts';

/** A bounded projection the caller wants kept current as the calendar changes. */
export interface ProjectionSubscription {
  readonly projectionId: string;
  /** Prefix of the generated OCPI tariff ids. */
  readonly tariffIdBase: string;
  /** Caller-supplied version of the tariff definition. */
  readonly definitionVersion: string;
  /** Half-open range of tariff days `[from, to)`. */
  readonly period: TariffDayRange;
  readonly input: Omit<GladysToOcpiInput, 'observations' | 'period' | 'ocpi'>;
  readonly ocpi: {
    readonly countryCode: string;
    readonly partyId: string;
    readonly vatRatePercent: DecimalString;
  };
}

/**
 * The subscriptions, in their order, whose period holds the tariff day of at
 * least one `calendar.updated` event; other events are ignored. Every other
 * projection is left untouched.
 * @throws RangeError on a subscription whose period is invalid or reversed.
 */
export function affectedProjections(
  subscriptions: readonly ProjectionSubscription[],
  events: readonly RefreshEvent[],
): ProjectionSubscription[] {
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
