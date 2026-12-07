// M0 demo: project the synthetic Tempo 6 kVA Gladys contract onto an OCPI 2.2.1
// tariff over real Tempo colours, then show the same pipeline stopping on a
// missing calendar day. Run it with `bun run demo`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { calendarFixtureSnapshot, type CalendarFixture } from './calendar-fixture.ts';
import { projectGladysTariffToOcpi221, type GladysToOcpiResult } from '../src/index.ts';

const fixtures = join(import.meta.dirname, '..', 'fixtures');

function readFixture(...segments: string[]): unknown {
  return JSON.parse(readFileSync(join(fixtures, ...segments), 'utf8'));
}

const gladysFile = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');

const ocpi = {
  countryCode: 'FR',
  partyId: 'OVA',
  tariffId: 'synthetic-tempo-6kva-2026-03-27',
  lastUpdated: '2026-03-26T10:30:00Z',
  vatRatePercent: '20',
};

function project(
  calendarSegments: string[],
  fromTariffDay: string,
  toTariffDay: string,
): GladysToOcpiResult {
  return projectGladysTariffToOcpi221({
    gladysFile,
    key: 'synthetic-tempo',
    kva: '6',
    observations: [
      calendarFixtureSnapshot(readFixture('calendars', ...calendarSegments) as CalendarFixture),
    ],
    period: { fromTariffDay, toTariffDay },
    ocpi,
  });
}

function report(title: string, result: GladysToOcpiResult): void {
  console.log(`## ${title}`);
  console.log(`status: ${result.status}`);
  console.log(`warnings (${result.warnings.length}):`);
  for (const warning of result.warnings) console.log(`  - ${warning}`);
  console.log(`unmapped features (${result.unmappedFeatures.length}):`);
  for (const feature of result.unmappedFeatures) {
    console.log(`  - ${feature.code} (${feature.source})`);
  }
}

const observed = project(['fr-tempo-2026-03-22_2026-04-05.json'], '2026-03-27', '2026-03-31');
report('Tempo 6 kVA, tariff days 2026-03-27 to 2026-03-31 (exclusive)', observed);
console.log('OCPI 2.2.1 tariff:');
console.log(JSON.stringify(observed.data, null, 2));

console.log();
const missing = project(
  ['synthetic', 'fr-tempo-missing-day-2026-03-25.json'],
  '2026-03-24',
  '2026-03-27',
);
report('Same contract, calendar missing 2026-03-25', missing);
