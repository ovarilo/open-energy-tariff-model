import type { CalendarObservations } from '../domain/calendar.ts';
import type { CalendarDayObservation, ObservationSource } from '../domain/calendar-observation.ts';
import type {
  CalendarObservationProvider,
  ProviderResult,
  TariffDayRange,
} from '../domain/calendar-observation-provider.ts';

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
  return {
    source,
    fetchObservations(range: TariffDayRange): Promise<ProviderResult> {
      const bounds = parseRange(range);
      if (bounds === undefined) {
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
      const days: CalendarDayObservation[] = [];
      for (
        let date = bounds.from;
        Temporal.PlainDate.compare(date, bounds.to) < 0;
        date = date.add({ days: 1 })
      ) {
        const tariffDay = date.toString();
        const value = observations.days[tariffDay];
        days.push({
          calendar: observations.calendar,
          tariffDay,
          ...(value === undefined ? { status: 'UNKNOWN' } : { status: 'CONFIRMED', value }),
          source,
          retrievedAt,
        });
      }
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

function parseRange(
  range: TariffDayRange,
): { from: Temporal.PlainDate; to: Temporal.PlainDate } | undefined {
  const parse = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    try {
      return Temporal.PlainDate.from(value, { overflow: 'reject' });
    } catch {
      return undefined;
    }
  };
  const from = parse(range.fromTariffDay);
  const to = parse(range.toTariffDay);
  if (from === undefined || to === undefined || Temporal.PlainDate.compare(from, to) > 0) {
    return undefined;
  }
  return { from, to };
}
