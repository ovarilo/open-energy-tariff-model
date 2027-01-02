// Testable core of `bun run tempo:schedule`: reads a plan, a contract and a
// colour snapshot, resolves them and prints the price of each span. Offline:
// it reads no clock, no network and no environment variable, so the same files
// always give the same output. It computes no amount.
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  confirmedCalendarObservations,
  contentHash,
  type ExcludedObservation,
  type PivotDocumentKind,
  type PivotDocuments,
  planContentHash,
  resolvePlan,
  type ResolvedScheduleDocument,
  SPEC_VERSION,
  validatePivotDocument,
  validatePivotSemantics,
} from '../src/index.ts';
import { parseLocalDate } from '../src/domain/tariff-day-range.ts';
import { USAGE_EXIT_CODE } from './tempo-cli-common.ts';

const root = join(import.meta.dirname, '..');
const cases = join(root, 'conformance', 'qualifications', 'cre-trve', 'documents');

/** The synthetic example: the three colours on three consecutive tariff days. */
export const TEMPO_SCHEDULE_DEFAULTS = {
  plan: join(root, 'spec/examples/0.1/tariff-plan.gladys-synthetic-tempo-6kva.json'),
  contract: join(cases, 'contract-tempo.json'),
  observations: join(cases, 'calendar-observation-snapshot-february.json'),
  from: '2026-02-08',
  to: '2026-02-11',
} as const;

export const TEMPO_SCHEDULE_USAGE = `Usage: bun run tempo:schedule -- [options]

Resolves a Tempo plan for a contract and a saved colour snapshot, and prints the
price of each span. Without an option, it resolves the synthetic example.

Options:
  --plan <file>          OETM tariff plan
  --contract <file>      OETM contract
  --observations <file>  OETM calendar observation snapshot
  --from <YYYY-MM-DD>    first tariff day
  --to <YYYY-MM-DD>      tariff day after the last one
  --accept-mirror        use the days of a source that republishes the colours;
                         without it, they have no price
  --json                 print { inputs, schedule }: the hash of each document,
                         the sources of the colours, the mirror policy and the
                         days left out, then the resolved schedule document
  -h, --help             print this help

Give the five values together, or none.

Exit codes:
  0   every span has a price
  2   at least one span has no price, for example an unknown colour
  64  invalid arguments, unreadable or invalid documents, or a refused request
`;

export interface TempoScheduleDeps {
  readonly readJson: (path: string) => unknown;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

const INPUTS = ['plan', 'contract', 'observations', 'from', 'to'] as const;

/** A reason to stop that the user can act on. */
class InputError extends Error {}

function parse(argv: readonly string[]) {
  const text = { type: 'string' } as const;
  const flag = { type: 'boolean', default: false } as const;
  try {
    return parseArgs({
      args: argv.filter((arg) => arg !== '--'),
      options: {
        plan: text,
        contract: text,
        observations: text,
        from: text,
        to: text,
        'accept-mirror': flag,
        json: flag,
        help: { ...flag, short: 'h' },
      },
    }).values;
  } catch (error) {
    throw new InputError((error as Error).message);
  }
}

/**
 * What the schedule was resolved from. The schedule names the colour of a day,
 * not who stated it: a mirror would otherwise look like the authority.
 */
export interface TempoScheduleInputs {
  readonly plan: { readonly id: string; readonly contentHash: string };
  readonly contract: { readonly contentHash: string };
  readonly observations: {
    readonly contentHash: string;
    readonly retrievedAt: string;
    /** Sources of the days used, each once. */
    readonly sources: readonly { readonly id: string; readonly authority: string }[];
    readonly acceptMirror: boolean;
    /** Days of the snapshot that give no price, and why. */
    readonly excluded: readonly ExcludedObservation[];
  };
}

interface Resolved {
  readonly json: boolean;
  readonly inputs: TempoScheduleInputs;
  readonly schedule: ResolvedScheduleDocument;
}

/** Real files mixed with the example's would resolve to prices of neither. */
function inputsOf(values: ReturnType<typeof parse>): Record<(typeof INPUTS)[number], string> {
  const missing = INPUTS.filter((name) => values[name] === undefined);
  if (missing.length === INPUTS.length) return TEMPO_SCHEDULE_DEFAULTS;
  if (missing.length > 0) {
    throw new InputError(`missing ${missing.map((name) => `--${name}`).join(', ')}.`);
  }
  for (const name of ['from', 'to'] as const) {
    if (parseLocalDate(values[name]!) === undefined) {
      throw new InputError(`--${name} takes a date YYYY-MM-DD, not ${values[name]}.`);
    }
  }
  return values as Record<(typeof INPUTS)[number], string>;
}

function load<K extends PivotDocumentKind>(
  kind: K,
  path: string,
  readJson: TempoScheduleDeps['readJson'],
): PivotDocuments[K] {
  let json: unknown;
  try {
    json = readJson(path);
  } catch (error) {
    throw new InputError(`${path} cannot be read as JSON: ${(error as Error).message}`);
  }
  const result = validatePivotDocument(kind, json);
  if (result.ok) return result.value;
  const errors = result.errors.map((e) => `${e.instancePath || '/'} ${e.message}`);
  throw new InputError(`${path} is not a valid ${kind}: ${errors.join('; ')}`);
}

function resolve(argv: readonly string[], deps: TempoScheduleDeps): Resolved | 'help' {
  const values = parse(argv);
  if (values.help) return 'help';
  const { from, to, ...files } = inputsOf(values);
  const plan = load('tariff-plan', files.plan, deps.readJson);
  const contract = load('contract', files.contract, deps.readJson);
  const snapshot = load('calendar-observation-snapshot', files.observations, deps.readJson);
  const period = { fromTariffDay: from, toTariffDay: to };
  const acceptMirror = values['accept-mirror'];
  const confirmed = confirmedCalendarObservations(snapshot, {
    acceptMirror,
    freshness: { mode: 'historical-replay' },
  });
  // The resolver refuses an invalid range by a result; the validator throws.
  const resolution = resolvePlan({ plan, contract, observations: [confirmed.snapshot], period });
  if (resolution.data === undefined) throw new InputError(resolution.warnings.join('\n'));
  const findings = validatePivotSemantics(
    { plan, contract, snapshot, usagePeriod: period },
    { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] },
  );
  if (findings.length > 0) {
    throw new InputError(findings.map((f) => `${f.code} ${f.name}: ${f.detail}`).join('\n'));
  }
  const sources = new Map(
    confirmed.snapshot.days.map(({ source: { id, authority } }) => [
      `${authority} ${id}`,
      { id, authority },
    ]),
  );
  return {
    json: values.json,
    inputs: {
      plan: { id: plan.id, contentHash: planContentHash(plan) },
      contract: { contentHash: contentHash(contract) },
      observations: {
        contentHash: contentHash(snapshot),
        retrievedAt: snapshot.retrievedAt,
        sources: [...sources.values()],
        acceptMirror,
        excluded: confirmed.excluded,
      },
    },
    schedule: resolution.data,
  };
}

function header({ inputs, schedule }: Resolved): string[] {
  const { sources, retrievedAt, excluded } = inputs.observations;
  const names = sources.map(({ id, authority }) => `${id} (${authority})`);
  return [
    `${inputs.plan.id}, ${schedule.priceBasis}`,
    `colours: ${names.join(', ') || 'none used'}, retrieved at ${retrievedAt}`,
    ...excluded.map(({ tariffDay, reason }) => `not used: ${tariffDay}, ${reason}`),
  ];
}

/** `2026-02-08 06:00`, with the offset that tells the two passages of a repeated hour apart. */
const local = (zoned: string) =>
  `${zoned.slice(0, 10)} ${zoned.slice(11, 16)} ${zoned.slice(19, 25)}`;

/** Intervals and gaps in time order, one line each. */
function lines(schedule: ResolvedScheduleDocument): string[] {
  const spans = [
    ...schedule.intervals.map(({ start, end, pricePerKwh, calendarValue, versionId }) => ({
      start,
      end,
      text:
        `${pricePerKwh} ${schedule.currency}/kWh  ${calendarValue?.value ?? '-'}` +
        ` of ${calendarValue?.calendarDay ?? '-'}  ${versionId}`,
    })),
    ...schedule.gaps.map(({ start, end, reason, detail }) => ({
      start,
      end,
      text: `NO PRICE  ${reason}: ${detail}`,
    })),
  ];
  const instant = (zoned: string) => Temporal.ZonedDateTime.from(zoned).epochMilliseconds;
  return spans
    .toSorted((a, b) => instant(a.start) - instant(b.start))
    .map(({ start, end, text }) => `${local(start)} to ${local(end)}  ${text}`);
}

/** Runs the command and returns its exit code. */
export function mainTempoSchedule(argv: readonly string[], deps: TempoScheduleDeps): number {
  try {
    const result = resolve(argv, deps);
    if (result === 'help') {
      deps.out(TEMPO_SCHEDULE_USAGE);
      return 0;
    }
    const { json, inputs, schedule } = result;
    if (json) deps.out(JSON.stringify({ inputs, schedule }, null, 2));
    else for (const line of [...header(result), ...lines(schedule)]) deps.out(line);
    return schedule.gaps.length === 0 ? 0 : 2;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    deps.err(error.message);
    return USAGE_EXIT_CODE;
  }
}
