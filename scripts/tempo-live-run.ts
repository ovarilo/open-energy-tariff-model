// Testable core of `bun run tempo:live`: every dependency (provider, store,
// clock, Ledger, output) is passed in; `scripts/tempo-live.ts` wires the real ones.
import {
  confirmedCalendarObservations,
  createLedgerClient,
  createObservationCache,
  projectGladysTariffToOcpi221,
  splitConstantPowerSession,
  JsonFileObservationStore,
  MemoryObservationStore,
  validateOcpiTariff221,
  type CalendarDayObservation,
  type CalendarObservationProvider,
  type LedgerClient,
  type LocalDate,
  type ObservationStore,
  type TariffDayRange,
} from '../src/index.ts';
import { latest } from '../src/domain/instants.ts';
import { parseLocalDate } from '../src/domain/tariff-day-range.ts';
import {
  buildTempoProviders,
  CACHE_POLICY,
  invalidProvidersMessage,
  nextRefreshDelayMs,
  parseTempoProviders,
  parseWindowFlags,
  sampleSession,
  TEMPO_DAY_STARTS_AT,
  TEMPO_PROVIDERS,
  TIME_ZONE,
  USAGE_EXIT_CODE,
  type CollectionWindow,
  type TempoProviderDeps,
  type TempoProviderName,
} from './tempo-cli-common.ts';

export {
  fixtureRetrievedAt,
  staticFixtureProvider,
  TEMPO_DAY_STARTS_AT,
  TIME_ZONE,
  USAGE_EXIT_CODE,
} from './tempo-cli-common.ts';

const VAT_RATE_PERCENT = '20';
/** Days observed before today when choosing the default range. */
const DEFAULT_DAYS = 7;

export const TEMPO_LIVE_PROVIDERS = TEMPO_PROVIDERS;
export type TempoLiveProviderName = TempoProviderName;

export interface TempoLiveOptions {
  /** Sources fed into one cache, in the order given (`--provider rte,jourtempo`). */
  readonly providers: readonly TempoLiveProviderName[];
  readonly from?: LocalDate;
  readonly to?: LocalDate;
  readonly acceptMirror: boolean;
  readonly state?: string;
  readonly ledgerUrl?: string;
  /** `--interval`: refresh and project again every this many seconds until SIGINT. */
  readonly intervalSeconds?: number;
  /** `--window`: with `--interval`, refresh every interval inside it only (#55). */
  readonly window?: CollectionWindow;
}

export type ParsedArgs =
  | { readonly ok: true; readonly options: TempoLiveOptions }
  | { readonly ok: false; readonly message: string };

/**
 * One day. Timers take at most 2³¹−1 ms (about 24.8 days) and fire at once
 * above it, which would turn the `--interval` loop into a busy loop.
 */
const MAX_INTERVAL_SECONDS = 86_400;

const VALUE_FLAGS = [
  '--provider',
  '--from',
  '--to',
  '--state',
  '--ledger-url',
  '--interval',
  '--window',
  '--outside-interval',
];

export function parseTempoLiveArgs(argv: readonly string[]): ParsedArgs {
  const values: Record<string, string> = {};
  let acceptMirror = false;
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i]!;
    if (flag === '--accept-mirror') {
      acceptMirror = true;
      continue;
    }
    if (!VALUE_FLAGS.includes(flag)) {
      return { ok: false, message: `unknown argument ${flag}.` };
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      return { ok: false, message: `${flag} needs a value.` };
    }
    values[flag.slice(2)] = value;
    i += 1;
  }
  const providers = parseTempoProviders(values.provider ?? 'jourtempo');
  if (providers === undefined) {
    return { ok: false, message: invalidProvidersMessage(values.provider) };
  }
  const { interval } = values;
  if (interval !== undefined && !/^[1-9]\d*$/.test(interval)) {
    return {
      ok: false,
      message: `--interval must be a positive whole number of seconds, not ${interval}.`,
    };
  }
  if (interval !== undefined && Number(interval) > MAX_INTERVAL_SECONDS) {
    return {
      ok: false,
      message: `--interval must be at most ${MAX_INTERVAL_SECONDS} seconds, not ${interval}.`,
    };
  }
  const windowFlags = parseWindowFlags(values, 1, MAX_INTERVAL_SECONDS);
  if ('error' in windowFlags) return { ok: false, message: windowFlags.error };
  if (windowFlags.window !== undefined && interval === undefined) {
    return { ok: false, message: '--window needs --interval.' };
  }
  const { from, to } = values;
  if ((from === undefined) !== (to === undefined)) {
    return { ok: false, message: '--from and --to go together.' };
  }
  if (from !== undefined && to !== undefined) {
    const start = parseLocalDate(from);
    const end = parseLocalDate(to);
    if (start === undefined || end === undefined || Temporal.PlainDate.compare(start, end) >= 0) {
      return { ok: false, message: '--from and --to must be YYYY-MM-DD dates, --from first.' };
    }
  }
  return {
    ok: true,
    options: {
      providers,
      ...(from === undefined ? {} : { from }),
      ...(to === undefined ? {} : { to }),
      acceptMirror,
      ...(values.state === undefined ? {} : { state: values.state }),
      ...(values['ledger-url'] === undefined ? {} : { ledgerUrl: values['ledger-url'] }),
      ...(interval === undefined ? {} : { intervalSeconds: Number(interval) }),
      ...(windowFlags.window === undefined ? {} : { window: windowFlags.window }),
    },
  };
}

/**
 * Default range: seven tariff days ending (exclusive) at the first day from
 * `today` on that is not `CONFIRMED`, and at the latest after tomorrow.
 */
export function defaultTariffDayRange(
  days: readonly Pick<CalendarDayObservation, 'tariffDay' | 'status'>[],
  today: LocalDate,
): TariffDayRange {
  const confirmed = new Set(days.filter((d) => d.status === 'CONFIRMED').map((d) => d.tariffDay));
  let end = Temporal.PlainDate.from(today);
  const bound = end.add({ days: 2 });
  while (Temporal.PlainDate.compare(end, bound) < 0 && confirmed.has(end.toString())) {
    end = end.add({ days: 1 });
  }
  return {
    fromTariffDay: end.subtract({ days: DEFAULT_DAYS }).toString(),
    toTariffDay: end.toString(),
  };
}

export interface TempoLiveDeps {
  /** Fed into one cache: an AUTHORITATIVE source wins, a disagreement excludes the day. */
  readonly providers: readonly CalendarObservationProvider[];
  readonly store: ObservationStore;
  /** Current instant, ISO 8601 with offset: only picks the default range and stamps fetches. */
  readonly now: () => string;
  /** Parsed synthetic Gladys `contracts.json` (the demo's fixture). */
  readonly gladysFile: unknown;
  readonly ledger?: LedgerClient;
  readonly out: (line: string) => void;
  /** Tariff id of the projected period; defaults to {@link liveTariffId}. */
  readonly tariffId?: (range: TariffDayRange) => string;
}

/**
 * `syn-tempo-6kva-<fromYYYYMMDD>-<toYYYYMMDD>`: 32 characters, within the
 * OCPI 2.2.1 `id` limit (CiString(36)). Keeps the synthetic marker and both
 * bounds, so the same range always yields the same id.
 */
export function liveTariffId(range: TariffDayRange): string {
  const compact = (tariffDay: string) => tariffDay.replaceAll('-', '');
  return `syn-tempo-6kva-${compact(range.fromTariffDay)}-${compact(range.toTariffDay)}`;
}

/** Runs one refresh and projection; resolves to the process exit code. */
export async function runTempoLive(
  options: TempoLiveOptions,
  deps: TempoLiveDeps,
): Promise<number> {
  const { out } = deps;
  const cache = createObservationCache({
    providers: deps.providers,
    store: deps.store,
    now: deps.now,
    policy: CACHE_POLICY,
  });

  let range: TariffDayRange;
  let refreshed;
  if (options.from !== undefined && options.to !== undefined) {
    range = { fromTariffDay: options.from, toTariffDay: options.to };
    refreshed = await cache.refresh(range);
  } else {
    const today = Temporal.Instant.from(deps.now()).toZonedDateTimeISO(TIME_ZONE).toPlainDate();
    refreshed = await cache.refresh({
      fromTariffDay: today.subtract({ days: DEFAULT_DAYS }).toString(),
      toTariffDay: today.add({ days: 2 }).toString(),
    });
    range = defaultTariffDayRange(refreshed.snapshot?.days ?? [], today.toString());
    refreshed = { ...refreshed, snapshot: await cache.current(range) };
  }
  const { fromTariffDay: from, toTariffDay: to } = range;
  out(
    `## Tempo ${deps.providers.map((p) => p.source.id).join('+')}, tariff days ${from} to ${to} (exclusive)`,
  );
  for (const { sourceId, failure } of refreshed.failures) {
    out(`source failure: ${sourceId}: ${failure.code} (${failure.message})`);
  }
  const snapshot = refreshed.snapshot;
  if (snapshot === undefined) {
    out('status: UNSUPPORTED');
    out('No observation available: nothing is stored and the source failed.');
    return 2;
  }

  const {
    snapshot: kept,
    excluded,
    freshness,
  } = confirmedCalendarObservations(snapshot, {
    acceptMirror: options.acceptMirror,
    freshness: {
      mode: 'projection',
      now: deps.now(),
      policy: CACHE_POLICY,
      dayStartsAt: TEMPO_DAY_STARTS_AT,
    },
  });
  out(
    `snapshot freshness: ${freshness} (report only: today's and later tariff days each need a FRESH observation)`,
  );
  out(`excluded days (${excluded.length}):`);
  for (const e of excluded) out(`  - ${e.tariffDay} ${e.reason}`);
  if (excluded.some((e) => e.reason === 'STALE')) {
    out(
      'STALE days come from observations past their maximum age or expiry: refresh the source to use them.',
    );
  }
  const mirrorDays = new Set(
    excluded.filter((e) => e.reason === 'MIRROR_NOT_ACCEPTED').map((e) => e.tariffDay),
  );
  if (mirrorDays.size > 0) {
    // Name the sources of the refused days, not the merged snapshot's (RTE when combined).
    const mirrors = [
      ...new Set(snapshot.days.filter((d) => mirrorDays.has(d.tariffDay)).map((d) => d.source.id)),
    ];
    out('status: UNSUPPORTED');
    out(
      `${mirrors.join(', ')} ${mirrors.length === 1 ? 'is a mirror: its' : 'are mirrors: their'} ` +
        'days are excluded from billing input. Pass --accept-mirror to use them.',
    );
    return 2;
  }

  const used = new Set(kept.days.map((d) => d.tariffDay));
  const lastUpdated = latest(
    snapshot.days.flatMap((d) =>
      used.has(d.tariffDay) && d.publishedAt !== undefined ? [d.publishedAt] : [],
    ),
  );
  if (lastUpdated === undefined) {
    out('status: UNSUPPORTED');
    out(
      'No used day carries a publishedAt: the tariff last_updated cannot be set ' +
        'without reading the clock, which is refused.',
    );
    return 2;
  }
  const result = projectGladysTariffToOcpi221({
    gladysFile: deps.gladysFile,
    key: 'synthetic-tempo',
    kva: '6',
    observations: [kept],
    period: { fromTariffDay: from, toTariffDay: to },
    ocpi: {
      countryCode: 'FR',
      partyId: 'OVA',
      tariffId: (deps.tariffId ?? liveTariffId)(range),
      lastUpdated,
      vatRatePercent: VAT_RATE_PERCENT,
    },
  });
  out(`status: ${result.status}`);
  out(`warnings (${result.warnings.length}):`);
  for (const warning of result.warnings) out(`  - ${warning}`);
  out(`unmapped features (${result.unmappedFeatures.length}):`);
  for (const f of result.unmappedFeatures) out(`  - ${f.code} (${f.source})`);
  if (result.status === 'UNSUPPORTED' || result.data === undefined || !result.schedule) return 2;

  const tariff = result.data;
  out(`start_date_time: ${tariff.start_date_time}`);
  out(`end_date_time: ${tariff.end_date_time}`);
  const validation = validateOcpiTariff221(tariff, { timeZone: TIME_ZONE });
  out(`OCPI 2.2.1 validation: ${validation.valid ? 'valid' : 'INVALID'}`);
  for (const error of validation.errors) out(`  - ${error}`);
  out('OCPI 2.2.1 tariff:');
  out(JSON.stringify(tariff, null, 2));

  if (deps.ledger === undefined) return 0;
  const session = sampleSession(result.schedule);
  const priced = await deps.ledger.estimateProjected({
    schedule: result.schedule,
    vatRatePercent: VAT_RATE_PERCENT,
    tariff,
    timeZone: TIME_ZONE,
    currency: 'EUR',
    ...splitConstantPowerSession(result.schedule, session),
  });
  out(`Ledger sample session: ${session.start} to ${session.end} at ${session.powerKw} kW`);
  if (!priced.ok) {
    out(`Ledger failure: ${priced.code} (HTTP ${priced.status}): ${priced.message}`);
    return 1;
  }
  if (priced.total === null) {
    out('Ledger total: none (no period priced)');
    return 1;
  }
  out(
    `Ledger total: excl. VAT ${priced.total.exclVat} EUR, incl. VAT ${priced.total.inclVat ?? 'n/a'} EUR`,
  );
  return 0;
}

export interface TempoLiveLoopDeps extends TempoLiveDeps {
  /** Waits `ms`; may resolve early once `signal` is aborted. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Aborted on SIGINT: the loop ends after the current iteration. */
  readonly signal: AbortSignal;
}

/**
 * `--interval`: runs {@link runTempoLive} every `intervalSeconds` over the
 * same store, so the cache policy (`minRefreshIntervalSeconds`, failure
 * backoff) decides which sources are called again. Each iteration starts
 * with a `# tempo:live iteration <n> at <instant>` line. Once `signal` is
 * aborted, prints the stop line and resolves to the last iteration's exit code.
 */
export async function runTempoLiveLoop(
  options: TempoLiveOptions & { readonly intervalSeconds: number },
  deps: TempoLiveLoopDeps,
): Promise<number> {
  let iteration = 0;
  let exitCode: number;
  do {
    iteration += 1;
    deps.out(`# tempo:live iteration ${iteration} at ${deps.now()}`);
    exitCode = await runTempoLive(options, deps);
    if (deps.signal.aborted) break;
    await deps.sleep(
      nextRefreshDelayMs(deps.now(), options.intervalSeconds, options.window),
      deps.signal,
    );
  } while (!deps.signal.aborted);
  deps.out(`tempo:live: stopped after ${iteration} iteration(s), exit code ${exitCode}`);
  return exitCode;
}

export interface TempoLiveMainDeps extends TempoProviderDeps {
  readonly sleep: TempoLiveLoopDeps['sleep'];
  readonly signal: AbortSignal;
  readonly gladysFile: unknown;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/**
 * The whole `tempo:live` command: parses `argv`, builds the providers and
 * runs once, or in a loop with `--interval`. `--provider rte` needs
 * `RTE_CLIENT_ID` and `RTE_CLIENT_SECRET`: when one is unset or empty, it
 * names the missing variables and exits 64 before any request. The
 * credentials themselves are never printed.
 */
export async function mainTempoLive(
  argv: readonly string[],
  deps: TempoLiveMainDeps,
): Promise<number> {
  const parsed = parseTempoLiveArgs(argv);
  if (!parsed.ok) {
    deps.err(`tempo:live: ${parsed.message}`);
    return USAGE_EXIT_CODE;
  }
  const { options } = parsed;
  const built = buildTempoProviders(options.providers, deps);
  if (!built.ok) {
    deps.err(`tempo:live: ${built.message}`);
    return USAGE_EXIT_CODE;
  }
  const { fetch, now } = deps;
  const http = fetch === undefined ? {} : { fetch };
  const runDeps: TempoLiveDeps = {
    providers: built.providers,
    store:
      options.state === undefined
        ? new MemoryObservationStore()
        : new JsonFileObservationStore(options.state),
    now,
    gladysFile: deps.gladysFile,
    ...(options.ledgerUrl === undefined
      ? {}
      : { ledger: createLedgerClient({ baseUrl: options.ledgerUrl, ...http }) }),
    out: deps.out,
  };
  const { intervalSeconds } = options;
  return intervalSeconds === undefined
    ? runTempoLive(options, runDeps)
    : runTempoLiveLoop(
        { ...options, intervalSeconds },
        { ...runDeps, sleep: deps.sleep, signal: deps.signal },
      );
}
