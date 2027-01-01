import { readFile } from 'node:fs/promises';
import { writeJsonAtomic } from '../calendar-sync/json-file.ts';
import type { CalendarObservationSnapshot } from '../domain/calendar-observation.ts';
import { isRecord } from '../domain/guards.ts';
import type { RefreshEventType } from './events.ts';

/** One published revision of a projection. */
export interface PublishedRevision {
  /** Tariff id; always carries the content of `contentHash`. */
  readonly tariffId: string;
  /** Hash of the tariff without its `id` (see `tariffContentHash`). */
  readonly contentHash: string;
  /** Caller-supplied definition version it was published under. */
  readonly definitionVersion: string;
  /** Latest `publishedAt` of the days used: the OCPI tariff's `last_updated`. */
  readonly lastUpdated: string;
  /**
   * Price index snapshots it was generated from, and the instant their prices
   * were used at. Generating it again takes these snapshots, the subscription,
   * `lastUpdated` and, when it reads a calendar, the observations of that time,
   * which are not recorded here. Absent when it reads no index.
   */
  readonly priceIndexSnapshotIds?: readonly string[];
  readonly pricesUsedAt?: string;
}

/** What was published for one projection. */
export interface ProjectionRecord {
  /** The revision in force: never replaced by an unresolved regeneration. */
  readonly current: PublishedRevision;
  /** Earlier revisions, oldest first. Append-only: evidence is never erased. */
  readonly history: readonly PublishedRevision[];
  /** Set while the last regeneration was UNSUPPORTED: retried on every refresh. */
  readonly pending?: true;
  /**
   * `subscriptionHash` of the subscription `current` was generated from. A
   * different (or missing) hash makes the projection due for regeneration.
   */
  readonly subscriptionHash?: string;
  /**
   * `trustPolicyHash` of the `acceptMirror` and freshness policy `current`
   * was generated under. A different (or missing) hash makes the projection
   * due for regeneration.
   */
  readonly trustPolicyHash?: string;
}

export interface RefreshState {
  readonly version: 1;
  /**
   * Calendar observations the last `calendar.updated` events were computed
   * against, accumulated across ranges (a later observation of a day wins).
   */
  readonly calendar?: CalendarObservationSnapshot;
  /**
   * Ids of the snapshots the last `price-index.updated` events were computed
   * against, per index. The snapshots themselves are in the archive.
   */
  readonly priceIndexSnapshotIds?: Readonly<Record<string, readonly string[]>>;
  /** Per projection id. */
  readonly projections: Readonly<Record<string, ProjectionRecord>>;
  /**
   * Id of the last event emitted, per event type then subject: the next
   * event of that subject chains to it (`previousEventId`).
   */
  readonly lastEventIds?: LastEventIds;
}

export type LastEventIds = {
  readonly [type in RefreshEventType]?: Readonly<Record<string, string>>;
};

/**
 * Persistence port of `refreshProjections`. Kept apart from the
 * observation store, whose `refresh` rewrites its whole state.
 */
export interface RefreshStateStore {
  /** `undefined` when nothing was ever saved; rejects on unreadable state. */
  load(): Promise<RefreshState | undefined>;
  save(state: RefreshState): Promise<void>;
}

/** The state lives as long as the process. */
export class MemoryRefreshStateStore implements RefreshStateStore {
  #state: RefreshState | undefined;

  load(): Promise<RefreshState | undefined> {
    return Promise.resolve(this.#state === undefined ? undefined : structuredClone(this.#state));
  }

  save(state: RefreshState): Promise<void> {
    this.#state = structuredClone(state);
    return Promise.resolve();
  }
}

/**
 * State in a JSON file `{ "version": 1, ... }`, saved atomically (temporary
 * file renamed over the target). A file that is not JSON, carries another
 * version, or holds a malformed `calendar`, `priceIndexSnapshotIds` or
 * `lastEventIds` is rejected, never reset.
 */
export class JsonFileRefreshStateStore implements RefreshStateStore {
  constructor(readonly path: string) {}

  async load(): Promise<RefreshState | undefined> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    let state: unknown;
    try {
      state = JSON.parse(text);
    } catch (error) {
      throw new Error(
        `${this.path} is not valid JSON: ${error instanceof Error ? error.message : error}`,
      );
    }
    if (typeof state !== 'object' || state === null || Array.isArray(state)) {
      throw new Error(`${this.path} does not hold a refresh state object.`);
    }
    const { version, projections } = state as { version?: unknown; projections?: unknown };
    if (version !== 1) {
      throw new Error(
        `${this.path} has refresh state version ${JSON.stringify(version)}; only version 1 is supported.`,
      );
    }
    if (!isRecord(projections)) {
      throw new Error(`${this.path} has no projections object.`);
    }
    const { calendar, lastEventIds, priceIndexSnapshotIds } = state as {
      calendar?: unknown;
      lastEventIds?: unknown;
      priceIndexSnapshotIds?: unknown;
    };
    if (priceIndexSnapshotIds !== undefined && !isIdsByIndex(priceIndexSnapshotIds)) {
      throw new Error(`${this.path} has priceIndexSnapshotIds that are not snapshot ids by index.`);
    }
    if (calendar !== undefined && !isCalendarSnapshot(calendar)) {
      throw new Error(`${this.path} has a calendar that is not an observation snapshot.`);
    }
    if (lastEventIds !== undefined && !isLastEventIds(lastEventIds)) {
      throw new Error(`${this.path} has lastEventIds that are not event ids by type and subject.`);
    }
    return state as RefreshState;
  }

  save(state: RefreshState): Promise<void> {
    return writeJsonAtomic(this.path, state);
  }
}

/** The fields `diffCalendarStates` and the next save rely on. */
function isCalendarSnapshot(value: unknown): value is CalendarObservationSnapshot {
  return (
    isRecord(value) &&
    typeof value.calendar === 'string' &&
    typeof value.timeZone === 'string' &&
    Array.isArray(value.days) &&
    value.days.every(
      (day) => isRecord(day) && typeof day.tariffDay === 'string' && typeof day.status === 'string',
    ) &&
    Array.isArray(value.findings) &&
    value.findings.every(isRecord)
  );
}

function isIdsByIndex(value: unknown): value is RefreshState['priceIndexSnapshotIds'] {
  return (
    isRecord(value) &&
    Object.values(value).every(
      (ids) => Array.isArray(ids) && ids.every((id) => typeof id === 'string'),
    )
  );
}

function isLastEventIds(value: unknown): value is LastEventIds {
  return (
    isRecord(value) &&
    Object.values(value).every(
      (ids) => isRecord(ids) && Object.values(ids).every((id) => typeof id === 'string'),
    )
  );
}
