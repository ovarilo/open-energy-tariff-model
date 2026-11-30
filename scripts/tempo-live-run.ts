// Testable core of `bun run tempo:live`: every dependency (provider, store,
// clock, Ledger, output) is passed in; `scripts/tempo-live.ts` wires the real ones.
import {
  confirmedCalendarObservations,
  createJourTempoProvider,
  createLedgerClient,
  createObservationCache,
  createRteTempoProvider,
  createStaticTempoProvider,
  projectGladysTariffToOcpi221,
  splitConstantPowerSession,
  JsonFileObservationStore,
  MemoryObservationStore,
  validateOcpiTariff221,
  type CalendarDayObservation,
  type CalendarObservationProvider,
  type CalendarObservations,
  type LedgerClient,
  type LocalDate,
  type ObservationStore,
  type TariffDayRange,
} from '../src/index.ts';
import { parseLocalDate } from '../src/domain/tariff-day-range.ts';

export const TIME_ZONE = 'Europe/Paris';
const VAT_RATE_PERCENT = '20';
/** Days observed before today when choosing the default range. */
const DEFAULT_DAYS = 7;
/** Tempo days start at 06:00, as the imported tariff's calendar dependency says. */
export const TEMPO_DAY_STARTS_AT = '06:00';
const CACHE_POLICY = { minRefreshIntervalSeconds: 300, maxAgeSeconds: 6 * 3600 } as const;

export const TEMPO_LIVE_PROVIDERS = ['jourtempo', 'rte', 'static'] as const;
export type TempoLiveProviderName = (typeof TEMPO_LIVE_PROVIDERS)[number];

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
}

export type ParsedArgs =
  | { readonly ok: true; readonly options: TempoLiveOptions }
  | { readonly ok: false; readonly message: string };

/**
 * One day. Timers take at most 2³¹−1 ms (about 24.8 days) and fire at once
 * above it, which would turn the `--interval` loop into a busy loop.
 */
const MAX_INTERVAL_SECONDS = 86_400;

const VALUE_FLAGS = ['--provider', '--from', '--to', '--state', '--ledger-url', '--interval'];

function parseProviders(value: string): readonly TempoLiveProviderName[] | undefined {
  const names = value.split(',');
  const known: readonly string[] = TEMPO_LIVE_PROVIDERS;
  if (names.some((n) => !known.includes(n)) || new Set(names).size !== names.length) {
    return undefined;
  }
  return names as TempoLiveProviderName[];
}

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
  const providers = parseProviders(values.provider ?? 'jourtempo');
  if (providers === undefined) {
    return {
      ok: false,
      message: `--provider takes distinct names among ${TEMPO_LIVE_PROVIDERS.join(', ')}, comma-separated, not ${values.provider}.`,
    };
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

/**
 * The fixture's `provenance.retrievedAt` as an instant: a plain date stands for
 * the start of that day in Paris; an instant is kept. Never reads the clock.
 */
export function fixtureRetrievedAt(at: string | undefined): string | undefined {
  if (at === undefined) return undefined;
  const day = parseLocalDate(at);
  return day === undefined
    ? Temporal.Instant.from(at).toString()
    : day.toZonedDateTime({ timeZone: TIME_ZONE }).toInstant().toString();
}

/** `--provider static`: the calendar fixture, as a mirror. */
export function staticFixtureProvider(
  observations: CalendarObservations,
): CalendarObservationProvider {
  const { provenance } = observations;
  const retrievedAt = fixtureRetrievedAt(provenance.retrievedAt);
  if (retrievedAt === undefined) {
    // Never the clock: a fixture without a retrieval time is refused.
    throw new Error('the static Tempo fixture has no provenance.retrievedAt.');
  }
  return createStaticTempoProvider({
    observations,
    source: {
      id: provenance.sourceId,
      authority: 'MIRROR',
      ...(provenance.uri === undefined ? {} : { uri: provenance.uri }),
      licence: provenance.licence,
      attribution: provenance.attribution ?? provenance.sourceId,
    },
    retrievedAt,
    // The fixture's retrieval is its publication: it gives OCPI `last_updated`.
    publishedAt: retrievedAt,
  });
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

  const { observations, excluded, freshness } = confirmedCalendarObservations(snapshot, {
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

  const used = new Set(Object.keys(observations.days));
  const published = snapshot.days.flatMap((d) =>
    used.has(d.tariffDay) && d.publishedAt !== undefined
      ? [Temporal.Instant.from(d.publishedAt)]
      : [],
  );
  if (published.length === 0) {
    out('status: UNSUPPORTED');
    out(
      'No used day carries a publishedAt: the tariff last_updated cannot be set ' +
        'without reading the clock, which is refused.',
    );
    return 2;
  }
  const lastUpdated = published
    .reduce((max, at) => (Temporal.Instant.compare(at, max) > 0 ? at : max))
    .toString({ smallestUnit: 'second' });

  const result = projectGladysTariffToOcpi221({
    gladysFile: deps.gladysFile,
    key: 'synthetic-tempo',
    kva: '6',
    calendars: [observations],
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
  // Sample session: up to two hours at 7 kW from the start of the first interval.
  const first = result.schedule.intervals[0]!;
  const start = Temporal.ZonedDateTime.from(first.start);
  const intervalEnd = Temporal.ZonedDateTime.from(first.end);
  const twoHours = start.add({ hours: 2 });
  const end = Temporal.ZonedDateTime.compare(twoHours, intervalEnd) < 0 ? twoHours : intervalEnd;
  const priced = await deps.ledger.estimateProjected({
    schedule: result.schedule,
    vatRatePercent: VAT_RATE_PERCENT,
    tariff,
    timeZone: TIME_ZONE,
    currency: 'EUR',
    ...splitConstantPowerSession(result.schedule, {
      start: start.toString(),
      end: end.toString(),
      powerKw: '7',
    }),
  });
  out(`Ledger sample session: ${start.toString()} to ${end.toString()} at 7 kW`);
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
    await deps.sleep(options.intervalSeconds * 1000, deps.signal);
  } while (!deps.signal.aborted);
  deps.out(`tempo:live: stopped after ${iteration} iteration(s), exit code ${exitCode}`);
  return exitCode;
}

export interface TempoLiveMainDeps {
  /** Process environment: only `RTE_CLIENT_ID` and `RTE_CLIENT_SECRET` are read. */
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly fetch?: typeof globalThis.fetch;
  readonly now: () => string;
  readonly sleep: TempoLiveLoopDeps['sleep'];
  readonly signal: AbortSignal;
  readonly gladysFile: unknown;
  /** The `--provider static` calendar fixture, read only when that provider is asked for. */
  readonly staticCalendar: () => CalendarObservations;
  readonly out: (line: string) => void;
  readonly err: (line: string) => void;
}

/** Exit code of a bad argument or a missing RTE credential (EX_USAGE). */
export const USAGE_EXIT_CODE = 64;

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
  const clientId = deps.env.RTE_CLIENT_ID ?? '';
  const clientSecret = deps.env.RTE_CLIENT_SECRET ?? '';
  if (options.providers.includes('rte')) {
    const missing = [
      ...(clientId === '' ? ['RTE_CLIENT_ID'] : []),
      ...(clientSecret === '' ? ['RTE_CLIENT_SECRET'] : []),
    ];
    if (missing.length > 0) {
      deps.err(`tempo:live: --provider rte needs ${missing.join(', ')} (unset or empty).`);
      return USAGE_EXIT_CODE;
    }
  }
  const { fetch, now } = deps;
  const http = fetch === undefined ? {} : { fetch };
  const build: Record<TempoLiveProviderName, () => CalendarObservationProvider> = {
    jourtempo: () => createJourTempoProvider({ now, ...http }),
    rte: () => createRteTempoProvider({ clientId, clientSecret, now, ...http }),
    static: () => staticFixtureProvider(deps.staticCalendar()),
  };
  const runDeps: TempoLiveDeps = {
    providers: options.providers.map((name) => build[name]()),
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
