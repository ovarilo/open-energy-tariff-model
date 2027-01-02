// Prints the energy charge of measured consumption, offline. Without arguments, two days of the
// synthetic Base plan around a price change. See README.md.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { costOf, type CostRequest } from './input.ts';

const USAGE =
  'Usage: bun run cost:demo -- --plan <file> [--contract <file>] [--calendar <file>]... ' +
  '--from <tariff day> --to <tariff day, excluded> --measurements <file> [--json]';

function example(): CostRequest {
  const cases = join(import.meta.dirname, 'cases');
  const request = JSON.parse(
    readFileSync(join(cases, 'base-price-change.json'), 'utf8'),
  ) as CostRequest;
  return { ...request, plan: join(cases, request.plan) };
}

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    plan: { type: 'string' },
    contract: { type: 'string' },
    calendar: { type: 'string', multiple: true },
    from: { type: 'string' },
    to: { type: 'string' },
    measurements: { type: 'string' },
    json: { type: 'boolean', default: false },
  },
});

function requested(): CostRequest {
  const { plan, contract, calendar, from, to, measurements } = values;
  const given = [plan, contract, calendar, from, to, measurements];
  if (given.every((value) => value === undefined)) return example();
  if (!plan || !from || !to || !measurements) {
    console.error(USAGE);
    process.exit(2);
  }
  return {
    plan,
    ...(contract === undefined ? {} : { contract }),
    ...(calendar === undefined ? {} : { calendars: calendar }),
    period: { fromTariffDay: from, toTariffDay: to },
    measurements: JSON.parse(readFileSync(measurements, 'utf8')) as CostRequest['measurements'],
  };
}

const cost = costOf(requested());
if (cost.status === 'REFUSED') process.exitCode = 1;
if (values.json) {
  console.log(JSON.stringify(cost, null, 2));
} else if (cost.status === 'REFUSED') {
  console.log('No total, for these reasons:');
  for (const { code, start, end, detail } of cost.findings) {
    console.log(
      start === undefined ? `${code}: ${detail}` : `${code} ${start} to ${end}: ${detail}`,
    );
  }
} else {
  const { tariffId, period, lines, totalKwh, total, currency, priceBasis, priceScope } = cost;
  console.log(`${tariffId}, ${period.start} to ${period.end}`);
  for (const line of lines) {
    const colours = (line.calendarValues ?? []).map((c) => `${c.calendarDay} ${c.value}`);
    const sources = [...line.versions.map((v) => v.versionId), ...colours].join(', ');
    console.log(
      `${line.start} to ${line.end}: ${line.quantityKwh} kWh x ${line.pricePerKwh} = ${line.amount} ${currency} (${sources})`,
    );
  }
  console.log(`Energy charge: ${total} ${currency} for ${totalKwh} kWh, ${priceBasis}`);
  console.log(`Price scope: ${priceScope?.join(', ') ?? 'not stated by the plan'}`);
  const { subscriptions, powerCharges = [], conditionalCredits = [] } = cost.notIncluded;
  const left = subscriptions.length + powerCharges.length + conditionalCredits.length;
  console.log(
    `This is not a bill. Left out: ${left} fixed charge(s), power charge(s) or credit(s).`,
  );
}
