import type { LocalDate, Provenance } from './pivot-common.ts';

/**
 * Observed values of an external categorical calendar, such as Tempo colours.
 * Kept separate from tariff definitions: a new observation never creates a new
 * tariff version.
 */
export interface CalendarObservations {
  readonly calendar: string;
  readonly timeZone: string;
  /** Observed value per calendar day. A missing day is unknown, not a default. */
  readonly days: Readonly<Record<LocalDate, string>>;
  readonly provenance: Provenance;
}
