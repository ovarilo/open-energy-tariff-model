// Live Tempo projection: refresh Tempo observations (Jour Tempo by default),
// keep the confirmed days and project the synthetic Tempo 6 kVA Gladys contract
// onto an OCPI 2.2.1 tariff; optionally price a sample session on a Ledger.
// Run it with `bun run tempo:live -- [--accept-mirror] [--from D --to D]
// [--provider NAME[,NAME…]] (jourtempo, rte, static) [--interval seconds
// [--window HH:MM-HH:MM|rte [--outside-interval seconds]]]
// [--state file.json] [--ledger-url URL]`. `--provider rte` reads
// RTE_CLIENT_ID and RTE_CLIENT_SECRET from the environment.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { calendarFixtureSnapshot, type CalendarFixture } from './calendar-fixture.ts';
import { mainTempoLive } from './tempo-live-run.ts';

const fixtures = join(import.meta.dirname, '..', 'fixtures');
const readFixture = (...segments: string[]): unknown =>
  JSON.parse(readFileSync(join(fixtures, ...segments), 'utf8'));

// With `--interval`, the first SIGINT ends the loop after the current
// iteration; a second one, or any SIGINT of a single run, kills the process.
const interrupt = new AbortController();
if (process.argv.includes('--interval')) process.once('SIGINT', () => interrupt.abort());

process.exitCode = await mainTempoLive(process.argv.slice(2), {
  env: process.env,
  // The entry point is the only place that reads the clock.
  now: () => Temporal.Now.instant().toString(),
  sleep: (ms, signal) => delay(ms, undefined, { signal }).catch(() => undefined),
  signal: interrupt.signal,
  gladysFile: readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json'),
  staticCalendar: () =>
    calendarFixtureSnapshot(
      readFixture('calendars', 'fr-tempo-2026-03-22_2026-04-05.json') as CalendarFixture,
    ),
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
