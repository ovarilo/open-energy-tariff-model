// Calendar fixtures (`fixtures/calendars`: one value per tariff day) read as
// calendar observation snapshots, for the scripts and the tests.
import type { CalendarObservationSnapshot, ObservationSource } from '../src/index.ts';
import { fixtureRetrievedAt } from './tempo-cli-common.ts';

/** The shape of a file under `fixtures/calendars`. */
export interface CalendarFixture {
  readonly calendar: string;
  readonly timeZone: string;
  /** Observed value per tariff day. A missing day is unknown, not a default. */
  readonly days: Readonly<Record<string, string>>;
  readonly provenance: {
    readonly sourceId: string;
    readonly uri?: string;
    readonly retrievedAt?: string;
    readonly licence: string;
    readonly attribution?: string;
  };
}

/**
 * The fixture as a snapshot of `CONFIRMED` days from an `AUTHORITATIVE`
 * source (`staticFixtureProvider` serves it as a mirror). Its `retrievedAt`
 * is the fixture's `provenance.retrievedAt` (a plain date stands for the
 * start of that day in Paris), else `options.retrievedAt`; a fixture with
 * neither is refused, never stamped with the clock.
 */
export function calendarFixtureSnapshot(
  fixture: CalendarFixture,
  options: { readonly retrievedAt?: string } = {},
): CalendarObservationSnapshot {
  const { calendar, provenance } = fixture;
  const retrievedAt = fixtureRetrievedAt(provenance.retrievedAt) ?? options.retrievedAt;
  if (retrievedAt === undefined) {
    throw new Error(`the ${provenance.sourceId} calendar fixture has no provenance.retrievedAt.`);
  }
  const source: ObservationSource = {
    id: provenance.sourceId,
    authority: 'AUTHORITATIVE',
    ...(provenance.uri === undefined ? {} : { uri: provenance.uri }),
    licence: provenance.licence,
    attribution: provenance.attribution ?? provenance.sourceId,
  };
  return {
    calendar,
    timeZone: fixture.timeZone,
    source,
    retrievedAt,
    days: Object.entries(fixture.days).map(([tariffDay, value]) => ({
      calendar,
      tariffDay,
      status: 'CONFIRMED',
      value,
      source,
      retrievedAt,
    })),
    findings: [],
  };
}
