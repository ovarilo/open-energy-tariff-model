// Test-only views of a calendar observation snapshot.
import type { CalendarObservationSnapshot } from '../../src/index.ts';

/** The value of every day of `snapshot` that carries one, keyed by tariff day. */
export function valuesOf(snapshot: CalendarObservationSnapshot): Record<string, string> {
  return Object.fromEntries(
    snapshot.days.flatMap((d) => (d.value === undefined ? [] : [[d.tariffDay, d.value]])),
  );
}
