// Live Tempo projection: refresh Tempo observations (Jour Tempo by default),
// keep the confirmed days and project the synthetic Tempo 6 kVA Gladys contract
// onto an OCPI 2.2.1 tariff; optionally price a sample session on a Ledger.
// Run it with `bun run tempo:live -- [--accept-mirror] [--from D --to D]
// [--provider jourtempo|static] [--state file.json] [--ledger-url URL]`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createJourTempoProvider,
  createLedgerClient,
  createStaticTempoProvider,
  JsonFileObservationStore,
  MemoryObservationStore,
  type CalendarObservations,
} from '../src/index.ts';
import { parseTempoLiveArgs, runTempoLive } from './tempo-live-run.ts';

const fixtures = join(import.meta.dirname, '..', 'fixtures');
const readFixture = (...segments: string[]): unknown =>
  JSON.parse(readFileSync(join(fixtures, ...segments), 'utf8'));

const parsed = parseTempoLiveArgs(process.argv.slice(2));
if (!parsed.ok) {
  console.error(`tempo:live: ${parsed.message}`);
  process.exit(64);
}
const { options } = parsed;

// The entry point is the only place that reads the clock.
const now = () => Temporal.Now.instant().toString();

function staticProvider() {
  const observations = readFixture(
    'calendars',
    'fr-tempo-2026-03-22_2026-04-05.json',
  ) as CalendarObservations;
  const { provenance } = observations;
  return createStaticTempoProvider({
    observations,
    source: {
      id: provenance.sourceId,
      authority: 'MIRROR',
      ...(provenance.uri === undefined ? {} : { uri: provenance.uri }),
      licence: provenance.licence,
      attribution: provenance.attribution ?? provenance.sourceId,
    },
    // Never the clock: a fixture without a retrieval time is refused.
    retrievedAt:
      provenance.retrievedAt ??
      (() => {
        throw new Error('the static Tempo fixture has no provenance.retrievedAt.');
      })(),
  });
}

process.exitCode = await runTempoLive(options, {
  provider: options.provider === 'static' ? staticProvider() : createJourTempoProvider({ now }),
  store:
    options.state === undefined
      ? new MemoryObservationStore()
      : new JsonFileObservationStore(options.state),
  now,
  gladysFile: readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json'),
  ...(options.ledgerUrl === undefined
    ? {}
    : { ledger: createLedgerClient({ baseUrl: options.ledgerUrl }) }),
  out: (line) => console.log(line),
});
