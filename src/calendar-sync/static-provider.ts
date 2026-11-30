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
  /**
   * When the fixture or archive was published, ISO 8601 with offset; stamped
   * as `publishedAt` on every day. Without it the days carry none.
   */
  readonly publishedAt?: string;
}

/**
 * Offline provider over already known observations (fixtures, archives).
 * A day present in `observations` is returned as `CONFIRMED`; any other day of
 * the range is `UNKNOWN`, never invented.
 */
export function createStaticTempoProvider(
  options: StaticTempoProviderOptions,
): CalendarObservationProvider {
  const { observations, source, retrievedAt, publishedAt } = options;
  requireInstant('retrievedAt', retrievedAt);
  if (publishedAt !== undefined) requireInstant('publishedAt', publishedAt);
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
          ...(publishedAt === undefined ? {} : { publishedAt }),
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

function requireInstant(name: string, value: string): void {
  try {
    Temporal.Instant.from(value);
  } catch {
    // A programmer error in the wiring, not a provider failure: fail at construction.
    throw new Error(
      `createStaticTempoProvider: ${name} must be an ISO 8601 instant with offset, not ${JSON.stringify(value)}.`,
    );
  }
}
