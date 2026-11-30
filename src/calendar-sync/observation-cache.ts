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
import { tariffDaysOf } from '../domain/tariff-day-range.ts';
import type { LocalDate } from '../domain/tariff.ts';
import type {
  ObservationStore,
  StoredDay,
  StoredObservationState,
  StoredSourceSnapshot,
  StoredSourceState,
} from './observation-store.ts';

export interface ObservationCachePolicy {
  /** Do not call a source again within this many seconds of its last attempt. */
  readonly minRefreshIntervalSeconds: number;
  /** A stored snapshot older than this is stale (see `assessFreshness`). */
  readonly maxAgeSeconds: number;
}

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
  /** Sources that failed this time; their last good data is still in `snapshot`. */
  readonly failures: readonly SourceFailure[];
  /** Sources not called: stored data fresh, covering the range, and attempted recently. */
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
 * ago (`force` bypasses that). A failure is returned as a value and never
 * discards the last good data. A day whose status, value or `publishedAt`
 * changes for the same source becomes a new revision; the previous one is
 * appended to the day's `history`.
 * @throws RangeError on an invalid tariff day range.
 */
export function createObservationCache(options: ObservationCacheOptions): ObservationCache {
  const { providers, store, now, policy } = options;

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
        if (!force && stored !== undefined && canSkip(stored, tariffDays, at, policy)) {
          skipped.push(id);
          continue;
        }
        const result = await provider.fetchObservations(range);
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
          lastGood: withSnapshot(stored?.lastGood, result.snapshot),
        };
      }

      const state: StoredObservationState = { version: 1, sources };
      await store.save(state);
      return { snapshot: snapshotOfState(state, tariffDays), failures, skipped };
    },

    async current(range) {
      const tariffDays = daysOf(range);
      return snapshotOfState(await loadState(), tariffDays);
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
  const nextAttempt = Temporal.Instant.from(stored.lastAttemptAt).add({
    seconds: policy.minRefreshIntervalSeconds,
  });
  if (Temporal.Instant.compare(Temporal.Instant.from(at), nextAttempt) >= 0) return false;
  return assessFreshness(sourceSnapshot(lastGood, tariffDays), at, policy) === 'FRESH';
}

const sameRevision = (a: CalendarDayObservation, b: CalendarDayObservation) =>
  a.status === b.status && a.value === b.value && a.publishedAt === b.publishedAt;

function withSnapshot(
  previous: StoredSourceSnapshot | undefined,
  snapshot: CalendarObservationSnapshot,
): StoredSourceSnapshot {
  const days: Record<LocalDate, StoredDay> = { ...previous?.days };
  for (const observation of snapshot.days) {
    const kept = days[observation.tariffDay];
    days[observation.tariffDay] =
      kept === undefined
        ? { current: observation, history: [] }
        : {
            current: observation,
            history: sameRevision(kept.current, observation)
              ? kept.history
              : [...kept.history, kept.current],
          };
  }
  return {
    calendar: snapshot.calendar,
    timeZone: snapshot.timeZone,
    source: snapshot.source,
    retrievedAt: snapshot.retrievedAt,
    ...(snapshot.expiresAt === undefined ? {} : { expiresAt: snapshot.expiresAt }),
    findings: snapshot.findings,
    days,
  };
}

/**
 * The stored days of the range as a snapshot. Its `retrievedAt` is the
 * oldest `retrievedAt` of those days, so freshness is never overstated for
 * days fetched by an earlier, different range.
 */
function sourceSnapshot(
  stored: StoredSourceSnapshot,
  tariffDays: readonly LocalDate[],
): CalendarObservationSnapshot {
  const days = tariffDays.flatMap((day) => {
    const kept = stored.days[day];
    return kept === undefined ? [] : [kept.current];
  });
  const inRange = new Set(tariffDays);
  const retrievedAt = days.reduce(
    (oldest, d) =>
      Temporal.Instant.compare(
        Temporal.Instant.from(d.retrievedAt),
        Temporal.Instant.from(oldest),
      ) < 0
        ? d.retrievedAt
        : oldest,
    stored.retrievedAt,
  );
  return {
    calendar: stored.calendar,
    timeZone: stored.timeZone,
    source: stored.source,
    retrievedAt,
    ...(stored.expiresAt === undefined ? {} : { expiresAt: stored.expiresAt }),
    days,
    findings: stored.findings.filter((f) => f.tariffDay === undefined || inRange.has(f.tariffDay)),
  };
}

function snapshotOfState(
  state: StoredObservationState,
  tariffDays: readonly LocalDate[],
): CalendarObservationSnapshot | undefined {
  const snapshots = Object.values(state.sources).flatMap((s) =>
    s.lastGood === undefined ? [] : [sourceSnapshot(s.lastGood, tariffDays)],
  );
  return snapshots.length === 0 ? undefined : mergeObservationSnapshots(snapshots);
}
