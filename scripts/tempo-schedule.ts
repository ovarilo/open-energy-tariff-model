// Resolved Tempo prices from saved files, without a network, credentials or OCPI.
// Run `bun run tempo:schedule -- --help` for the options and exit codes.
import { readFileSync } from 'node:fs';
import { mainTempoSchedule } from './tempo-schedule-run.ts';

process.exitCode = mainTempoSchedule(process.argv.slice(2), {
  readJson: (path) => JSON.parse(readFileSync(path, 'utf8')) as unknown,
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
