// Test-only views of a calendar observation snapshot.
import type { CalendarObservationSnapshot, ResolutionRequest } from '../../src/index.ts';

/** The value of every day of `snapshot` that carries one, keyed by tariff day. */
export function valuesOf(snapshot: CalendarObservationSnapshot): Record<string, string> {
  return Object.fromEntries(
    snapshot.days.flatMap((d) => (d.value === undefined ? [] : [[d.tariffDay, d.value]])),
  );
}

/**
 * The legacy calendar input of `resolveTariff` holding the values of
 * `snapshot`, for the tests that still resolve a legacy definition (#58).
 */
export function legacyCalendarOf(
  snapshot: CalendarObservationSnapshot,
): ResolutionRequest['calendars'][number] {
  return {
    calendar: snapshot.calendar,
    timeZone: snapshot.timeZone,
    days: valuesOf(snapshot),
    provenance: {
      format: 'calendar-observation-snapshot/v1',
      sourceId: snapshot.source.id,
      licence: snapshot.source.licence,
    },
  };
}
