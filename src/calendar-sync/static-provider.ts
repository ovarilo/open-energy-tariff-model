import type { CalendarObservations } from '../domain/calendar.ts';
import type { CalendarDayObservation, ObservationSource } from '../domain/calendar-observation.ts';
import type {
  CalendarObservationProvider,
  ProviderResult,
  TariffDayRange,
} from '../domain/calendar-observation-provider.ts';
import { tariffDaysOf } from '../domain/tariff-day-range.ts';

export interface StaticTempoProviderOptions {
  /** Known values, for example a calendar fixture. */
  readonly observations: CalendarObservations;
  readonly source: ObservationSource;
  /** When the observations were collected, ISO 8601 with offset. */
  readonly retrievedAt: string;
}

/**
 * Offline provider over already known observations (fixtures, archives).
 * A day present in `observations` is returned as `CONFIRMED`; any other day of
 * the range is `UNKNOWN`, never invented.
 */
export function createStaticTempoProvider(
  options: StaticTempoProviderOptions,
): CalendarObservationProvider {
  const { observations, source, retrievedAt } = options;
  try {
    Temporal.Instant.from(retrievedAt);
  } catch {
    // A programmer error in the wiring, not a provider failure: fail at construction.
    throw new Error(
      `createStaticTempoProvider: retrievedAt must be an ISO 8601 instant with offset, not ${JSON.stringify(retrievedAt)}.`,
    );
  }
  return {
    source,
    fetchObservations(range: TariffDayRange): Promise<ProviderResult> {
      const tariffDays = tariffDaysOf(range);
      if (tariffDays === undefined) {
        return Promise.resolve({
          ok: false,
          failure: {
            code: 'rejected_request',
            status: 0,
            message: `invalid tariff day range [${range.fromTariffDay}, ${range.toTariffDay}).`,
            attempts: 0,
          },
        });
      }
      const days: CalendarDayObservation[] = tariffDays.map((tariffDay) => {
        const value = observations.days[tariffDay];
        return {
          calendar: observations.calendar,
          tariffDay,
          ...(value === undefined ? { status: 'UNKNOWN' } : { status: 'CONFIRMED', value }),
          source,
          retrievedAt,
        };
      });
      return Promise.resolve({
        ok: true,
        notModified: false,
        snapshot: {
          calendar: observations.calendar,
          timeZone: observations.timeZone,
          source,
          retrievedAt,
          days,
          findings: [],
        },
      });
    },
  };
}
