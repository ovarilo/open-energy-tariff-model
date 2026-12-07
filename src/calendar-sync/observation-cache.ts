import {
  assessFreshness,
  type CalendarDayObservation,
  type CalendarObservationSnapshot,
  mergeObservationSnapshots,
} from '../domain/calendar-observation.ts';
import type {
  CalendarObservationProvider,
  ProviderFailure,
  TariffDayRange,
} from '../domain/calendar-observation-provider.ts';
import { earliest } from '../domain/instants.ts';
import { tariffDaysOf } from '../domain/tariff-day-range.ts';
import type { LocalDate } from '../domain/pivot-common.ts';
import type {
  ObservationStore,
  StoredDay,
  StoredObservationState,
  StoredSourceSnapshot,
  StoredSourceState,
} from './observation-store.ts';

export interface ObservationCachePolicy {
  /**
   * Do not call a source again within this many seconds of its last attempt
   * while its data is fresh, or after a failed attempt whatever the freshness.
   */
  readonly minRefreshIntervalSeconds: number;
  /** A stored snapshot older than this is stale (see `assessFreshness`). */
  readonly maxAgeSeconds: number;
  /**
   * Upper bound of a failure's `retryAfterSeconds`, which comes from upstream
   * or from the store; defaults to 21600 (6 h).
   */
  readonly maxRetryAfterSeconds?: number;
}

const DEFAULT_MAX_RETRY_AFTER_SECONDS = 6 * 3600;

export interface ObservationCacheOptions {
  readonly providers: readonly CalendarObservationProvider[];
  readonly store: ObservationStore;
  /** Current instant, ISO 8601 with offset. */
  readonly now: () => string;
  readonly policy: ObservationCachePolicy;
}

export interface SourceFailure {
  readonly sourceId: string;
  readonly failure: ProviderFailure;
}

export interface ObservationRefreshResult {
  /**
   * Stored observations of the range after the refresh, merged across
   * sources; `undefined` when no source ever answered.
   */
  readonly snapshot: CalendarObservationSnapshot | undefined;
  /**
   * Sources that failed this time, or whose last failure still holds them
   * back (also listed in `skipped`); their last good data is still in `snapshot`.
   */
  readonly failures: readonly SourceFailure[];
  /**
   * Sources not called: stored data fresh, covering the range, and attempted
   * recently, or a last attempt that failed too recently.
   */
  readonly skipped: readonly string[];
}

export interface ObservationCache {
  refresh(
    range: TariffDayRange,
    options?: { readonly force?: boolean },
  ): Promise<ObservationRefreshResult>;
  /** Stored observations of the range, without any call; `undefined` when nothing is stored. */
  current(range: TariffDayRange): Promise<CalendarObservationSnapshot | undefined>;
}

/**
 * Caller-driven cache over calendar observation providers.
 *
 * `refresh` calls each provider unless its stored data is fresh, covers every
 * day of the range and was attempted less than `minRefreshIntervalSeconds`
 * ago. A source whose last attempt failed is not called again, fresh or not,
 * until `minRefreshIntervalSeconds` (or the failure's longer
 * `retryAfterSeconds`) has elapsed; its last failure is returned again.
 * `force` bypasses both rules. A failure is returned as a value and never
 * discards the last good data. A snapshot whose source id, calendar or time
 * zone does not match the stored state, or that holds a day outside the
 * range, is not stored and counts as an `invalid_response` failure. A day
 * answered twice with a different status or value in one snapshot is stored
 * as `UNKNOWN` with a `DUPLICATE_OBSERVATION` finding. A day
 * whose status or value changes for the same source becomes a new revision;
 * the previous one is appended to the day's `history`. A day whose status
 * and value are unchanged keeps its stored revision, with its first
 * `publishedAt` and `sourceRevision`; only its `retrievedAt` is updated.
 * Findings of days a new answer does not cover are kept. Only the sources
 * of `providers` are merged into the returned snapshots; the stored state of
 * a source no longer configured is kept untouched, never merged nor deleted.
 *
 * There is no locking: `refresh` calls must not overlap on one store.
 * @throws RangeError on an invalid tariff day range.
 */
export function createObservationCache(options: ObservationCacheOptions): ObservationCache {
  const { providers, store, now, policy } = options;
  const configured = new Set(providers.map((p) => p.source.id));

  async function loadState(): Promise<StoredObservationState> {
    return (await store.load()) ?? { version: 1, sources: {} };
  }

  return {
    async refresh(range, { force = false } = {}) {
      const tariffDays = daysOf(range);
      const sources: Record<string, StoredSourceState> = { ...(await loadState()).sources };
      const failures: SourceFailure[] = [];
      const skipped: string[] = [];

      for (const provider of providers) {
        const id = provider.source.id;
        const stored = sources[id];
        const at = now();
        if (!force && stored?.lastFailure !== undefined && inBackoff(stored, at, policy)) {
          skipped.push(id);
          failures.push({ sourceId: id, failure: stored.lastFailure });
          continue;
        }
        if (!force && stored !== undefined && canSkip(stored, tariffDays, at, policy)) {
          skipped.push(id);
          continue;
        }
        const fetched = await provider.fetchObservations(range);
        const result = fetched.ok ? checked(fetched.snapshot, id, tariffDays, sources) : fetched;
        if (!result.ok) {
          failures.push({ sourceId: id, failure: result.failure });
          sources[id] = {
            lastAttemptAt: at,
            lastFailure: result.failure,
            ...(stored?.lastGood === undefined ? {} : { lastGood: stored.lastGood }),
          };
          continue;
        }
        sources[id] = {
          lastAttemptAt: at,
          lastGood: withSnapshot(stored?.lastGood, withoutDuplicates(result.snapshot)),
        };
      }

      const state: StoredObservationState = { version: 1, sources };
      await store.save(state);
      return { snapshot: snapshotOfState(state, configured, tariffDays), failures, skipped };
    },

    async current(range) {
      const tariffDays = daysOf(range);
      return snapshotOfState(await loadState(), configured, tariffDays);
    },
  };
}

function daysOf(range: TariffDayRange): LocalDate[] {
  const days = tariffDaysOf(range);
  if (days === undefined) {
    throw new RangeError(
      `invalid tariff day range [${range.fromTariffDay}, ${range.toTariffDay}).`,
    );
  }
  return days;
}

function canSkip(
  stored: StoredSourceState,
  tariffDays: readonly LocalDate[],
  at: string,
  policy: ObservationCachePolicy,
): boolean {
  const { lastGood } = stored;
  if (lastGood === undefined || !tariffDays.every((day) => day in lastGood.days)) return false;
  if (!before(at, stored.lastAttemptAt, policy.minRefreshIntervalSeconds)) return false;
  return assessFreshness(sourceSnapshot(lastGood, tariffDays), at, policy) === 'FRESH';
}

/**
 * True while a source that failed on its last attempt must not be called:
 * until `minRefreshIntervalSeconds`, or the failure's `retryAfterSeconds`
 * when longer, has elapsed since that attempt, whatever the freshness.
 * `retryAfterSeconds` is capped at `maxRetryAfterSeconds` and ignored unless
 * it is a finite non-negative number; the stored state may be tampered with.
 */
function inBackoff(stored: StoredSourceState, at: string, policy: ObservationCachePolicy): boolean {
  const retryAfter: unknown = stored.lastFailure?.retryAfterSeconds;
  const waitSeconds = Math.max(
    policy.minRefreshIntervalSeconds,
    typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter >= 0
      ? Math.min(retryAfter, policy.maxRetryAfterSeconds ?? DEFAULT_MAX_RETRY_AFTER_SECONDS)
      : 0,
  );
  return before(at, stored.lastAttemptAt, waitSeconds);
}

/**
 * True when `at` is earlier than `waitSeconds` after `since`. False, so the
 * source may be called, when `since` is not a valid instant (a corrupted
 * store) or the sum is out of range: the check never throws.
 */
function before(at: string, since: unknown, waitSeconds: number): boolean {
  const now = Temporal.Instant.from(at);
  let nextAttempt: Temporal.Instant;
  try {
    nextAttempt = Temporal.Instant.from(since as string).add({ seconds: Math.trunc(waitSeconds) });
  } catch {
    return false;
  }
  return Temporal.Instant.compare(now, nextAttempt) < 0;
}

/**
 * The provider's snapshot when it can be stored next to what is already
 * there, otherwise an `invalid_response` failure: its source id must be the
 * provider's, its calendar and time zone those already stored (for this
 * source, or any other one), and its days within the requested range.
 */
function checked(
  snapshot: CalendarObservationSnapshot,
  sourceId: string,
  tariffDays: readonly LocalDate[],
  sources: Readonly<Record<string, StoredSourceState>>,
):
  | { readonly ok: true; readonly snapshot: CalendarObservationSnapshot }
  | { readonly ok: false; readonly failure: ProviderFailure } {
  const reference =
    sources[sourceId]?.lastGood ?? Object.values(sources).find((s) => s.lastGood)?.lastGood;
  const inRange = new Set(tariffDays);
  const problem =
    snapshot.source.id !== sourceId
      ? `source ${snapshot.source.id} instead of ${sourceId}`
      : reference !== undefined &&
          (snapshot.calendar !== reference.calendar || snapshot.timeZone !== reference.timeZone)
        ? `${snapshot.calendar} (${snapshot.timeZone}) instead of ${reference.calendar} (${reference.timeZone})`
        : snapshot.days.find(
            (d) =>
              d.calendar !== snapshot.calendar ||
              d.source.id !== sourceId ||
              !inRange.has(d.tariffDay),
          )?.tariffDay;
  if (problem === undefined) return { ok: true, snapshot };
  return {
    ok: false,
    failure: {
      code: 'invalid_response',
      status: 0,
      message: `inconsistent snapshot from ${sourceId}: ${problem}.`,
      attempts: 1,
    },
  };
}

/**
 * A day's revision is identified by its source, status and value only: a
 * source that restamps `publishedAt` or `sourceRevision` on every collection
 * (Jour Tempo) must not create a revision, nor move `last_updated`, daily.
 */
const sameRevision = (a: CalendarDayObservation, b: CalendarDayObservation) =>
  a.source.id === b.source.id && a.status === b.status && a.value === b.value;

/**
 * One observation per day, whatever the adapter answered. Duplicates of a day
 * with the same status and value collapse to the first one; contradictory
 * ones (a different status or value) make the day `UNKNOWN` with a
 * `DUPLICATE_OBSERVATION` finding: nothing is picked silently.
 * `SOURCE_CONFLICT` stays for disagreements between sources.
 */
function withoutDuplicates(snapshot: CalendarObservationSnapshot): CalendarObservationSnapshot {
  const perDay = new Map<LocalDate, CalendarDayObservation>();
  const conflicts = new Map<LocalDate, CalendarDayObservation[]>();
  for (const observation of snapshot.days) {
    const day = observation.tariffDay;
    const kept = perDay.get(day);
    if (kept === undefined) perDay.set(day, observation);
    else if (!sameRevision(kept, observation)) {
      conflicts.set(day, [...(conflicts.get(day) ?? [kept]), observation]);
    }
  }
  if (perDay.size === snapshot.days.length) return snapshot;
  const summary = (o: CalendarDayObservation) =>
    `${o.status}${o.value === undefined ? '' : ` ${o.value}`}`;
  return {
    ...snapshot,
    days: [...perDay.values()].map((o) =>
      conflicts.has(o.tariffDay)
        ? {
            calendar: o.calendar,
            tariffDay: o.tariffDay,
            status: 'UNKNOWN',
            source: o.source,
            retrievedAt: o.retrievedAt,
          }
        : o,
    ),
    findings: [
      ...snapshot.findings,
      ...[...conflicts].map(([tariffDay, observations]) => ({
        code: 'DUPLICATE_OBSERVATION' as const,
        tariffDay,
        detail: `${snapshot.source.id} answered contradictory observations for ${tariffDay}: ${observations.map(summary).join(', ')}.`,
      })),
    ],
  };
}

function withSnapshot(
  previous: StoredSourceSnapshot | undefined,
  snapshot: CalendarObservationSnapshot,
): StoredSourceSnapshot {
  const days: Record<LocalDate, StoredDay> = { ...previous?.days };
  const answered = new Set(snapshot.days.map((d) => d.tariffDay));
  // A day's expiresAt is transient: the source's expiry is stored once, on
  // the snapshot, and stamped again on each day by `sourceSnapshot`.
  for (const { expiresAt: _transient, ...observation } of snapshot.days) {
    const kept = days[observation.tariffDay];
    days[observation.tariffDay] =
      kept === undefined
        ? { current: observation, history: [] }
        : sameRevision(kept.current, observation)
          ? {
              // Same revision: keep its first publishedAt and sourceRevision,
              // only the retrieval time follows the latest answer.
              current: { ...kept.current, retrievedAt: observation.retrievedAt },
              history: kept.history,
            }
          : { current: observation, history: [...kept.history, kept.current] };
  }
  return {
    calendar: snapshot.calendar,
    timeZone: snapshot.timeZone,
    source: snapshot.source,
    retrievedAt: snapshot.retrievedAt,
    ...(snapshot.expiresAt === undefined ? {} : { expiresAt: snapshot.expiresAt }),
    findings: [
      ...(previous?.findings ?? []).filter(
        (f) => f.tariffDay !== undefined && !answered.has(f.tariffDay),
      ),
      ...snapshot.findings,
    ],
    days,
  };
}

/**
 * The stored days of the range as a snapshot. Its `retrievedAt` is the
 * oldest `retrievedAt` of those days, so the snapshot's freshness is never
 * overstated for days fetched by an earlier, different range. Each day keeps
 * its own `retrievedAt` and carries this source's last `expiresAt`, if any,
 * so a projection can judge each day's freshness after the merge across
 * sources; that per-day `expiresAt` is never stored.
 */
function sourceSnapshot(
  stored: StoredSourceSnapshot,
  tariffDays: readonly LocalDate[],
): CalendarObservationSnapshot {
  const { expiresAt } = stored;
  const days = tariffDays.flatMap((day) => {
    const kept = stored.days[day];
    if (kept === undefined) return [];
    return [expiresAt === undefined ? kept.current : { ...kept.current, expiresAt }];
  });
  const inRange = new Set(tariffDays);
  return {
    calendar: stored.calendar,
    timeZone: stored.timeZone,
    source: stored.source,
    retrievedAt: earliest([stored.retrievedAt, ...days.map((d) => d.retrievedAt)])!,
    ...(expiresAt === undefined ? {} : { expiresAt }),
    days,
    findings: stored.findings.filter((f) => f.tariffDay === undefined || inRange.has(f.tariffDay)),
  };
}

/**
 * The stored days of the range merged across the configured sources only.
 * A source stored but no longer configured takes no part in the merge: it
 * neither supplies a value nor conflicts; its stored state is left as is.
 */
function snapshotOfState(
  state: StoredObservationState,
  configured: ReadonlySet<string>,
  tariffDays: readonly LocalDate[],
): CalendarObservationSnapshot | undefined {
  const snapshots = Object.entries(state.sources).flatMap(([id, s]) =>
    !configured.has(id) || s.lastGood === undefined ? [] : [sourceSnapshot(s.lastGood, tariffDays)],
  );
  return snapshots.length === 0 ? undefined : mergeObservationSnapshots(snapshots);
}
