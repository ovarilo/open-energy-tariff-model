// Tempo refresh: refresh Tempo observations (Jour Tempo by default), emit
// calendar.updated / projection.updated / tariff.version.published events and
// regenerate the subscribed OCPI 2.2.1 projections a change affects.
// Run `bun run tempo:refresh -- --help` for the options and exit codes.
// `--provider rte` reads RTE_CLIENT_ID and RTE_CLIENT_SECRET from the environment.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { calendarFixtureSnapshot, type CalendarFixture } from './calendar-fixture.ts';
import { mainTempoRefresh } from './tempo-refresh-run.ts';

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

process.exitCode = await mainTempoRefresh(process.argv.slice(2), {
  env: process.env,
  // The entry point is the only place that reads the clock; it only drives the
  // cache's freshness, never an event id or a tariff's last_updated.
  now: () => Temporal.Now.instant().toString(),
  staticCalendar: () =>
    calendarFixtureSnapshot(
      readJson(
        join(
          import.meta.dirname,
          '..',
          'fixtures',
          'calendars',
          'fr-tempo-2026-03-22_2026-04-05.json',
        ),
      ) as CalendarFixture,
    ),
  readJson,
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
