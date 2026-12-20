// Testable core of `bun run tempo:refresh`: every dependency (providers,
// stores, clock, sleep, Ledger, output) is passed in; `scripts/tempo-refresh.ts`
// wires the real ones.
import { dirname, join, resolve } from 'node:path';
import {
  createLedgerClient,
  createObservationCache,
  JsonFileObservationStore,
  JsonFileRefreshStateStore,
  MemoryObservationStore,
  MemoryRefreshStateStore,
  refreshTempoProjections,
  splitConstantPowerSession,
  type CalendarObservationProvider,
  type LedgerClient,
  type ObservationStore,
  type ProjectionRefresh,
  type ProjectionSubscription,
  type RefreshStateStore,
  type RefreshTempoProjectionsResult,
  type TariffDayRange,
} from '../src/index.ts';
import { isRecord } from '../src/domain/guards.ts';
import {
  buildTempoProviders,
  CACHE_POLICY,
  invalidProvidersMessage,
  nextRefreshDelayMs,
  parseTempoProviders,
  parseWindowFlags,
  sampleSession,
  TEMPO_DAY_STARTS_AT,
  TIME_ZONE,
  USAGE_EXIT_CODE,
  type CollectionWindow,
  type TempoProviderDeps,
  type TempoProviderName,
} from './tempo-cli-common.ts';

export { sampleSession } from './tempo-cli-common.ts';

/**
 * Below the cache's minimum refresh interval, a refresh of fresh data would
 * not call the source again: `--interval` is bounded by it.
 */
export const MIN_INTERVAL_SECONDS = CACHE_POLICY.minRefreshIntervalSeconds;
/**
 * One day. Well below 2147483 s, above which `setTimeout` overflows and
 * fires at once, refreshing in a loop without pause.
 */
export const MAX_INTERVAL_SECONDS = 86_400;

/** The synthetic example subscriptions. */
export const DEFAULT_SUBSCRIPTIONS = join(
  import.meta.dirname,
  '..',
  'fixtures',
  'refresh',
  'tempo-subscriptions.synthetic.json',
);

export const TEMPO_REFRESH_USAGE = `Usage: bun run tempo:refresh -- [options]

Refreshes the Tempo observations, emits calendar.updated for every changed
day, regenerates the OCPI 2.2.1 projections a change affects and prints one
JSON document { events, projections, report } on stdout. With --ledger-url,
the document also holds "samples": one Ledger-priced session per projection
published by this refresh. Unknown, provisional, conflicting, missing and
not-accepted mirror days never produce a published projection.

Options:
  --provider <names>           observation sources among rte, jourtempo and
                               static, comma-separated and fed into one cache
                               (default: jourtempo). rte is the authoritative
                               RTE API and needs RTE_CLIENT_ID and
                               RTE_CLIENT_SECRET in the environment; jourtempo
                               is a mirror; static serves the calendar fixture,
                               a mirror stamped with its retrieval date
  --accept-mirror              use CONFIRMED days of a mirror source (Jour Tempo)
  --subscriptions <file>       projection subscriptions, JSON (default: the
                               synthetic example
                               fixtures/refresh/tempo-subscriptions.synthetic.json);
                               each input.gladysFile is relative to this file
  --state <file>               observation state (JSON); the refresh state
                               (diffed calendar, published revisions) is kept
                               in <file>.refresh.json. Without it, both live in
                               memory for the life of the process
  --watch                      refresh again every --interval seconds, until
                               stopped; prints one JSON line per refresh;
                               an unexpected error ends the watch
  --interval <seconds>         with --watch, a whole number >= ${MIN_INTERVAL_SECONDS} (the
                               cache's minimum refresh interval; default ${MIN_INTERVAL_SECONDS})
                               and <= ${MAX_INTERVAL_SECONDS} (one day)
  --window <HH:MM-HH:MM|rte>   with --watch, refresh every --interval seconds
                               inside this daily window (Europe/Paris) and
                               wait for it to open again outside it; rte is
                               10:40-12:00, around RTE's advised call at 10:40
  --outside-interval <seconds> with --window, also refresh this often outside
                               the window (same bounds as --interval)
  --ledger-url <url>           price a sample session (up to two hours at 7 kW
                               from the start of the period) on an EV Charge
                               Ledger with estimateProjected
  -h, --help                   print this help

Exit codes (in watch mode, those of the last refresh):
  0   every projection is published or unchanged
  1   a Ledger sample failed or priced nothing, or an unexpected error (stack
      trace on stderr): a --state or refresh state file that cannot be read,
      is not JSON or holds another version, or cannot be written
  2   no Ledger failure, but a projection could not be published (see its
      reason; a mirror needs --accept-mirror)
  64  invalid arguments or subscriptions, or --provider rte without
      RTE_CLIENT_ID or RTE_CLIENT_SECRET (no request is sent)
`;

export interface TempoRefreshOptions {
  /** Sources fed into one cache, in the order given (`--provider rte,jourtempo`). */
  readonly providers: readonly TempoProviderName[];
  readonly acceptMirror: boolean;
  readonly subscriptions: string;
  readonly state?: string;
  readonly watch: boolean;
  /** With `window`, the cadence inside it. */
  readonly intervalSeconds: number;
  /** `--window`: refresh every `intervalSeconds` inside it only (#55). */
  readonly window?: CollectionWindow;
  readonly ledgerUrl?: string;
}

export type ParsedRefreshArgs =
  | { readonly kind: 'options'; readonly options: TempoRefreshOptions }
  | { readonly kind: 'help' }
  | { readonly kind: 'error'; readonly message: string };

const VALUE_FLAGS = [
  '--provider',
  '--state',
  '--subscriptions',
  '--interval',
  '--window',
  '--outside-interval',
  '--ledger-url',
];

export function parseTempoRefreshArgs(argv: readonly string[]): ParsedRefreshArgs {
  const values: Record<string, string> = {};
  let acceptMirror = false;
  let watch = false;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    if (flag === '--help' || flag === '-h') return { kind: 'help' };
    if (flag === '--accept-mirror') {
      acceptMirror = true;
      continue;
    }
    if (flag === '--watch') {
      watch = true;
      continue;
    }
    if (!VALUE_FLAGS.includes(flag)) return { kind: 'error', message: `unknown argument ${flag}.` };
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      return { kind: 'error', message: `${flag} needs a value.` };
    }
    values[flag.slice(2)] = value;
    i += 1;
  }
  const providers = parseTempoProviders(values.provider ?? 'jourtempo');
  if (providers === undefined) {
    return { kind: 'error', message: invalidProvidersMessage(values.provider) };
  }
  let intervalSeconds: number = MIN_INTERVAL_SECONDS;
  if (values.interval !== undefined) {
    if (!watch) return { kind: 'error', message: '--interval needs --watch.' };
    intervalSeconds = /^\d+$/.test(values.interval) ? Number(values.interval) : Number.NaN;
    if (!(intervalSeconds >= MIN_INTERVAL_SECONDS && intervalSeconds <= MAX_INTERVAL_SECONDS)) {
      return {
        kind: 'error',
        message:
          `--interval must be a whole number of seconds, at least ${MIN_INTERVAL_SECONDS} ` +
          `(the cache does not call a source again sooner) and at most ${MAX_INTERVAL_SECONDS}.`,
      };
    }
  }
  const windowFlags = parseWindowFlags(values, MIN_INTERVAL_SECONDS, MAX_INTERVAL_SECONDS);
  if ('error' in windowFlags) return { kind: 'error', message: windowFlags.error };
  if (windowFlags.window !== undefined && !watch) {
    return { kind: 'error', message: '--window needs --watch.' };
  }
  return {
    kind: 'options',
    options: {
      providers,
      acceptMirror,
      subscriptions: values.subscriptions ?? DEFAULT_SUBSCRIPTIONS,
      ...(values.state === undefined ? {} : { state: values.state }),
      watch,
      intervalSeconds,
      ...(windowFlags.window === undefined ? {} : { window: windowFlags.window }),
      ...(values['ledger-url'] === undefined ? {} : { ledgerUrl: values['ledger-url'] }),
    },
  };
}

/** The refresh state file of `--state <file>`: the observation store rewrites its own file. */
export function refreshStatePath(observationStatePath: string): string {
  return `${observationStatePath}.refresh.json`;
}

export type LoadedSubscriptions =
  | { readonly ok: true; readonly subscriptions: readonly ProjectionSubscription[] }
  | { readonly ok: false; readonly message: string };

/**
 * Reads a subscriptions file: `{ "subscriptions": [ProjectionSubscription] }`,
 * where `input.gladysFile` is the path of a Gladys `contracts.json`, relative
 * to the subscriptions file, instead of its content. Checks the shape only;
 * `refreshTempoProjections` checks ids, lengths and periods.
 */
export function loadSubscriptions(
  path: string,
  readJson: (path: string) => unknown,
): LoadedSubscriptions {
  const read = (file: string): { value: unknown } | { error: string } => {
    try {
      return { value: readJson(file) };
    } catch (error) {
      return { error: `cannot read ${file}: ${(error as Error).message}` };
    }
  };
  const document = read(path);
  if ('error' in document) return { ok: false, message: document.error };
  const list = isRecord(document.value) ? document.value.subscriptions : undefined;
  if (!Array.isArray(list)) {
    return { ok: false, message: `${path} holds no "subscriptions" array.` };
  }
  if (list.length === 0) return { ok: false, message: `${path} holds no subscription.` };

  const subscriptions: ProjectionSubscription[] = [];
  for (const [index, entry] of list.entries()) {
    const at = `subscriptions[${index}]`;
    const missing = [
      'projectionId',
      'tariffIdBase',
      'definitionVersion',
      'period.fromTariffDay',
      'period.toTariffDay',
      'input.gladysFile',
      'input.key',
      'input.kva',
      'ocpi.countryCode',
      'ocpi.partyId',
      'ocpi.vatRatePercent',
    ].find((field) => typeof fieldOf(entry, field) !== 'string');
    if (missing !== undefined) {
      return { ok: false, message: `${path}: ${at}.${missing} must be a string.` };
    }
    const e = entry as Record<string, Record<string, unknown>>;
    const gladys = read(resolve(dirname(path), e.input!.gladysFile as string));
    if ('error' in gladys) return { ok: false, message: `${path}: ${at}: ${gladys.error}` };
    subscriptions.push({
      projectionId: entry.projectionId as string,
      tariffIdBase: entry.tariffIdBase as string,
      definitionVersion: entry.definitionVersion as string,
      period: e.period as unknown as TariffDayRange,
      input: {
        ...(e.input as object),
        gladysFile: gladys.value,
      } as ProjectionSubscription['input'],
      ocpi: e.ocpi as unknown as ProjectionSubscription['ocpi'],
    });
  }
  return { ok: true, subscriptions };
}

function fieldOf(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), value);
}

export interface TempoRefreshDeps {
  /** Fed into one cache: an AUTHORITATIVE source wins, a disagreement excludes the day. */
  readonly providers: readonly CalendarObservationProvider[];
  readonly store: ObservationStore;
  readonly state: RefreshStateStore;
  /** Current instant, ISO 8601 with offset: only drives the cache's freshness. */
  readonly now: () => string;
  readonly subscriptions: readonly ProjectionSubscription[];
  readonly ledger?: LedgerClient;
  /** stdout: one JSON document per refresh. */
  readonly out: (line: string) => void;
  /** stderr: usage errors and hints. */
  readonly err: (line: string) => void;
  /** Waits between refreshes in watch mode. */
  readonly sleep?: (milliseconds: number) => Promise<void>;
  /** Stops watch mode after this many refreshes (tests); unbounded otherwise. */
  readonly iterations?: number;
}

/** Runs one refresh, or keeps refreshing with `--watch`; resolves to the exit code. */
export async function runTempoRefresh(
  options: TempoRefreshOptions,
  deps: TempoRefreshDeps,
): Promise<number> {
  const cache = createObservationCache({
    providers: deps.providers,
    store: deps.store,
    now: deps.now,
    policy: CACHE_POLICY,
  });
  const range = refreshRange(deps.subscriptions);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));

  for (let iteration = 1; ; iteration += 1) {
    let result: RefreshTempoProjectionsResult;
    try {
      result = await refreshTempoProjections({
        cache,
        range,
        subscriptions: deps.subscriptions,
        acceptMirror: options.acceptMirror,
        // As tempo:live: operational days need a FRESH snapshot.
        freshness: {
          mode: 'projection',
          now: deps.now(),
          policy: CACHE_POLICY,
          dayStartsAt: TEMPO_DAY_STARTS_AT,
        },
        state: deps.state,
      });
    } catch (error) {
      // Invalid subscriptions are refused before any source call. Any other
      // error (state file unreadable, corrupt or not writable) is unexpected:
      // it ends the run, and a watch, with its stack trace and exit code 1.
      if (!(error instanceof RangeError)) throw error;
      deps.err(`tempo:refresh: ${error.message}`);
      return USAGE_EXIT_CODE;
    }
    const code = await report(result, options, deps);
    // Commit only once the events are printed: a crash before this line
    // makes the next run print the same event ids again (#53).
    await result.commit();
    if (!options.watch || (deps.iterations !== undefined && iteration >= deps.iterations)) {
      return code;
    }
    await sleep(nextRefreshDelayMs(deps.now(), options.intervalSeconds, options.window));
  }
}

/** From the earliest period start to the latest period end. */
function refreshRange(subscriptions: readonly ProjectionSubscription[]): TariffDayRange {
  const froms = subscriptions.map((s) => s.period.fromTariffDay).sort();
  const tos = subscriptions.map((s) => s.period.toTariffDay).sort();
  // Strict YYYY-MM-DD dates order like strings; refreshTempoProjections checks them.
  return { fromTariffDay: froms[0] ?? '', toTariffDay: tos.at(-1) ?? '' };
}

async function report(
  result: RefreshTempoProjectionsResult,
  options: TempoRefreshOptions,
  deps: TempoRefreshDeps,
): Promise<number> {
  const document: Record<string, unknown> = {
    events: result.events,
    projections: result.projections.map(({ schedule: _schedule, ...printed }) => printed),
    report: result.report,
  };
  let ledgerFailed = false;
  if (deps.ledger !== undefined) {
    const samples = [];
    for (const [index, projection] of result.projections.entries()) {
      if (projection.status !== 'PUBLISHED') continue;
      // One projection per subscription, in order.
      const { vatRatePercent } = deps.subscriptions[index]!.ocpi;
      const sample = await price(projection, vatRatePercent, deps.ledger);
      if (!('total' in sample) || sample.total === null) ledgerFailed = true;
      samples.push(sample);
    }
    document.samples = samples;
  }
  deps.out(options.watch ? JSON.stringify(document) : JSON.stringify(document, null, 2));

  const unsupported = result.projections.filter((p) => p.status === 'UNSUPPORTED');
  if (unsupported.some((p) => p.reason === 'MIRROR_NOT_ACCEPTED')) {
    deps.err(
      'tempo:refresh: the source is a mirror: its days are excluded from billing input. ' +
        'Pass --accept-mirror to use them.',
    );
  }
  if (ledgerFailed) return 1;
  return unsupported.length > 0 ? 2 : 0;
}

/** A `PUBLISHED` projection always carries its tariff and schedule. */
async function price(projection: ProjectionRefresh, vatRatePercent: string, ledger: LedgerClient) {
  const { projectionId, tariff, schedule } = projection;
  const tariffId = projection.tariffId!;
  const session = sampleSession(schedule!);
  const priced = await ledger.estimateProjected({
    schedule: schedule!,
    vatRatePercent,
    tariff: tariff!,
    timeZone: TIME_ZONE,
    currency: 'EUR',
    ...splitConstantPowerSession(schedule!, session),
  });
  if (!priced.ok) {
    const { code, status, message } = priced;
    return { projectionId, tariffId, session, failure: { code, status, message } };
  }
  return { projectionId, tariffId, session, total: priced.total };
}

export interface TempoRefreshMainDeps extends TempoProviderDeps {
  /** Reads and parses a JSON file: the subscriptions and their Gladys files. */
  readonly readJson: (path: string) => unknown;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
  readonly sleep?: TempoRefreshDeps['sleep'];
}

/**
 * The whole `tempo:refresh` command: parses `argv`, loads the subscriptions,
 * builds the providers and stores, then runs {@link runTempoRefresh}.
 * `--provider rte` needs `RTE_CLIENT_ID` and `RTE_CLIENT_SECRET`: when one is
 * unset or empty, it names the missing variables and exits 64 before any
 * request. The credentials themselves are never printed.
 */
export async function mainTempoRefresh(
  argv: readonly string[],
  deps: TempoRefreshMainDeps,
): Promise<number> {
  const parsed = parseTempoRefreshArgs(argv);
  if (parsed.kind === 'help') {
    deps.out(TEMPO_REFRESH_USAGE);
    return 0;
  }
  if (parsed.kind === 'error') {
    deps.err(`tempo:refresh: ${parsed.message}`);
    deps.err('Run with --help for the usage.');
    return USAGE_EXIT_CODE;
  }
  const { options } = parsed;
  const loaded = loadSubscriptions(options.subscriptions, deps.readJson);
  if (!loaded.ok) {
    deps.err(`tempo:refresh: ${loaded.message}`);
    return USAGE_EXIT_CODE;
  }
  const built = buildTempoProviders(options.providers, deps);
  if (!built.ok) {
    deps.err(`tempo:refresh: ${built.message}`);
    return USAGE_EXIT_CODE;
  }
  const { fetch } = deps;
  const http = fetch === undefined ? {} : { fetch };
  return runTempoRefresh(options, {
    providers: built.providers,
    store:
      options.state === undefined
        ? new MemoryObservationStore()
        : new JsonFileObservationStore(options.state),
    state:
      options.state === undefined
        ? new MemoryRefreshStateStore()
        : new JsonFileRefreshStateStore(refreshStatePath(options.state)),
    now: deps.now,
    subscriptions: loaded.subscriptions,
    ...(options.ledgerUrl === undefined
      ? {}
      : { ledger: createLedgerClient({ baseUrl: options.ledgerUrl, ...http }) }),
    out: deps.out,
    err: deps.err,
    ...(deps.sleep === undefined ? {} : { sleep: deps.sleep }),
  });
}
