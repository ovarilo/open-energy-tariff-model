// Prints the energy charge of measured consumption, offline. Without arguments, two days of the
// synthetic Base plan around a price change. See README.md.
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  costOf,
  type CostRequest,
  type CreCostRequest,
  type CreTable,
  InputError,
  readJson,
  type TracedCost,
} from './input.ts';

const USAGE =
  'Usage: bun run cost:demo -- --plan <file> [--contract <file>] [--calendar <file>]... [--accept-mirror] ' +
  '--from <tariff day> --to <tariff day, excluded> --measurements <file> [--json]\n' +
  'Instead of --plan: --cre-table <file> --option BASE|TEMPO --power <kVA> ' +
  '--price-basis TAX_EXCLUDED|TAX_INCLUDED [--accept <assumption>]...';

function example(): CostRequest {
  const cases = join(import.meta.dirname, 'cases');
  const request = readJson(join(cases, 'base-price-change.json')) as CostRequest;
  return { ...request, plan: join(cases, request.plan) };
}

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    plan: { type: 'string' },
    'cre-table': { type: 'string' },
    option: { type: 'string' },
    power: { type: 'string' },
    'price-basis': { type: 'string' },
    accept: { type: 'string', multiple: true },
    contract: { type: 'string' },
    calendar: { type: 'string', multiple: true },
    'accept-mirror': { type: 'boolean', default: false },
    from: { type: 'string' },
    to: { type: 'string' },
    measurements: { type: 'string' },
    json: { type: 'boolean', default: false },
  },
});

/** The importer itself refuses an unknown option, power or price basis. */
function requestedPlan(): string | CreTable | undefined {
  const { plan, 'cre-table': table, option, power, 'price-basis': priceBasis } = values;
  const selection = [table, option, power, priceBasis];
  if (selection.every((value) => value === undefined)) return plan;
  if (plan !== undefined || selection.includes(undefined)) return undefined;
  return { table, option, subscribedPowerKva: power, priceBasis } as CreTable;
}

function requested(): CostRequest | CreCostRequest {
  if (Object.entries(values).every(([name, value]) => name === 'json' || value === false)) {
    return example();
  }
  const { accept, contract, calendar, from, to, measurements } = values;
  const plan = requestedPlan();
  // A plan document has no import whose assumptions could be accepted.
  const acceptsNothing = typeof plan === 'string' && accept !== undefined;
  if (!plan || acceptsNothing || !from || !to || !measurements) throw new InputError(USAGE);
  const rest = {
    ...(contract === undefined ? {} : { contract }),
    ...(calendar === undefined ? {} : { calendars: calendar }),
    acceptMirror: values['accept-mirror'],
    period: { fromTariffDay: from, toTariffDay: to },
    measurements: readJson(measurements) as CostRequest['measurements'],
  };
  return typeof plan === 'string'
    ? { plan, ...rest }
    : { plan, acceptedAssumptions: accept ?? [], ...rest };
}

/** An input that cannot be used gives exit code 2, a message and no result. */
function calculated(): TracedCost {
  try {
    return costOf(requested());
  } catch (error) {
    // The resolver and the merge of calendars refuse an impossible request with a RangeError.
    if (!(error instanceof InputError || error instanceof RangeError)) throw error;
    console.error(error.message);
    process.exit(2);
  }
}

const cost = calculated();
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
  for (const { calendar, tariffDay, reason } of cost.evidence.excludedDays) {
    console.log(`Calendar day not used: ${calendar} ${tariffDay}, ${reason}`);
  }
} else {
  const { tariffId, period, lines, totalKwh, total, currency, priceBasis, priceScope } = cost;
  console.log(`${tariffId}, ${period.start} to ${period.end}`);
  for (const line of lines) {
    const colours = (line.calendarValues ?? []).map(
      (c) => `${c.calendarDay} ${c.value} from ${c.sourceId} at ${c.retrievedAt}`,
    );
    const sources = [...line.versions.map((v) => v.versionId), ...colours].join(', ');
    console.log(
      `${line.start} to ${line.end}: ${line.quantityKwh} kWh x ${line.pricePerKwh} = ${line.amount} ${currency} (${sources})`,
    );
  }
  console.log(`Energy charge: ${total} ${currency} for ${totalKwh} kWh, ${priceBasis}`);
  console.log(`Price scope: ${priceScope?.join(', ') ?? 'not stated by the plan'}`);
  const imported = cost.evidence.import;
  if (imported !== undefined) {
    const { format, sourceId, revision } = imported.report.source;
    console.log(`Prices imported from ${format} ${sourceId}, ${revision}`);
    for (const note of imported.provenance?.notes ?? []) console.log(`  ${note}`);
    console.log(`Assumptions accepted: ${imported.acceptedAssumptions.join(', ')}`);
  }
  if (cost.evidence.acceptMirror) console.log('Calendar days of mirrors were accepted.');
  const { subscriptions, powerCharges = [], conditionalCredits = [] } = cost.notIncluded;
  const left = subscriptions.length + powerCharges.length + conditionalCredits.length;
  console.log(
    `This is not a bill. Left out: ${left} fixed charge(s), power charge(s) or credit(s).`,
  );
}
