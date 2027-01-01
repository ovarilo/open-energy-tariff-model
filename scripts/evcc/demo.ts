// Prototype (#190): serves the synthetic Tempo plan, resolved from yesterday to
// tomorrow, to an evcc custom tariff on 127.0.0.1. The colours are invented.
// Run it with `bun run evcc:demo -- [--port 7071] [--tomorrow-unknown]`, and
// start evcc with the configuration it prints.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { resolvePlan, type TariffPlan } from '../../src/index.ts';
import { calendarFixtureSnapshot } from '../calendar-fixture.ts';
import { evccForecast, evccTariffYaml } from './rates.ts';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    port: { type: 'string', default: '7071' },
    'tomorrow-unknown': { type: 'boolean', default: false },
  },
});
const plan = JSON.parse(
  readFileSync(
    join(
      import.meta.dirname,
      '../../spec/examples/0.1/tariff-plan.gladys-synthetic-tempo-6kva.json',
    ),
    'utf8',
  ),
) as TariffPlan;

const COLOURS = ['WHITE', 'RED', 'BLUE'];

/** Resolved again at each request, so that the horizon moves with the clock. */
function forecast() {
  const now = Temporal.Now.zonedDateTimeISO(plan.timeZone);
  const from = now.toPlainDate().subtract({ days: 1 });
  const days = COLOURS.slice(0, values['tomorrow-unknown'] ? 2 : 3);
  const resolution = resolvePlan({
    plan,
    observations: [
      calendarFixtureSnapshot(
        {
          calendar: 'FR_TEMPO',
          timeZone: plan.timeZone,
          days: Object.fromEntries(days.map((c, i) => [from.add({ days: i }).toString(), c])),
          provenance: { sourceId: 'synthetic-evcc-demo', licence: 'CC0-1.0' },
        },
        { retrievedAt: now.toInstant().toString() },
      ),
    ],
    period: { fromTariffDay: from.toString(), toTariffDay: from.add({ days: 3 }).toString() },
  });
  if (resolution.data === undefined) throw new Error(resolution.warnings.join('\n'));
  return evccForecast(resolution.data);
}

const first = forecast();
if (first.data === undefined) throw new Error(first.warnings.join('\n'));
const port = Number(values.port);
createServer((_, response) => {
  const { data, warnings } = forecast();
  // An error, not an empty list: evcc plans with its last rates in both cases, but marks them
  // outdated only after an error. Neither withdraws a price (docs/research/evcc.md).
  response.writeHead(data === undefined ? 503 : 200, { 'content-type': 'application/json' });
  response.end(JSON.stringify(data?.rates ?? { warnings }));
}).listen(port, '127.0.0.1', () => {
  console.log(evccTariffYaml(first.data!, `http://127.0.0.1:${port}/`));
  console.log(`# ${first.status}`);
  for (const { code, detail } of first.unmappedFeatures) console.log(`# ${code}: ${detail}`);
});
