// Tempo refresh: refresh Tempo observations (Jour Tempo by default), emit
// calendar.updated / projection.updated / tariff.version.published events and
// regenerate the subscribed OCPI 2.2.1 projections a change affects.
// Run `bun run tempo:refresh -- --help` for the options and exit codes.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createJourTempoProvider,
  createLedgerClient,
  JsonFileObservationStore,
  JsonFileRefreshStateStore,
  MemoryObservationStore,
  MemoryRefreshStateStore,
  type CalendarObservations,
} from '../src/index.ts';
import { staticFixtureProvider } from './tempo-cli-common.ts';
import {
  loadSubscriptions,
  parseTempoRefreshArgs,
  refreshStatePath,
  runTempoRefresh,
  TEMPO_REFRESH_USAGE,
} from './tempo-refresh-run.ts';

const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const parsed = parseTempoRefreshArgs(process.argv.slice(2));
if (parsed.kind === 'help') {
  console.log(TEMPO_REFRESH_USAGE);
  process.exit(0);
}
if (parsed.kind === 'error') {
  console.error(`tempo:refresh: ${parsed.message}`);
  console.error('Run with --help for the usage.');
  process.exit(64);
}
const { options } = parsed;

const loaded = loadSubscriptions(options.subscriptions, readJson);
if (!loaded.ok) {
  console.error(`tempo:refresh: ${loaded.message}`);
  process.exit(64);
}

// The entry point is the only place that reads the clock; it only drives the
// cache's freshness, never an event id or a tariff's last_updated.
const now = () => Temporal.Now.instant().toString();

const staticProvider = () =>
  staticFixtureProvider(
    readJson(
      join(
        import.meta.dirname,
        '..',
        'fixtures',
        'calendars',
        'fr-tempo-2026-03-22_2026-04-05.json',
      ),
    ) as CalendarObservations,
  );

process.exitCode = await runTempoRefresh(options, {
  provider: options.provider === 'static' ? staticProvider() : createJourTempoProvider({ now }),
  store:
    options.state === undefined
      ? new MemoryObservationStore()
      : new JsonFileObservationStore(options.state),
  state:
    options.state === undefined
      ? new MemoryRefreshStateStore()
      : new JsonFileRefreshStateStore(refreshStatePath(options.state)),
  now,
  subscriptions: loaded.subscriptions,
  ...(options.ledgerUrl === undefined
    ? {}
    : { ledger: createLedgerClient({ baseUrl: options.ledgerUrl }) }),
  out: (line) => console.log(line),
  err: (line) => console.error(line),
});
