import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { CalendarObservationSnapshot } from '../domain/calendar-observation.ts';
import type { RefreshEventType } from './events.ts';

/** One published revision of a projection. */
export interface PublishedRevision {
  /** OCPI tariff id; always carries the content of `contentHash`. */
  readonly tariffId: string;
  /** Hash of the OCPI tariff without its `id` (see `tariffContentHash`). */
  readonly contentHash: string;
  /** Caller-supplied definition version it was published under. */
  readonly definitionVersion: string;
  /** The tariff's `last_updated`. */
  readonly lastUpdated: string;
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
}

export interface RefreshState {
  readonly version: 1;
  /**
   * Calendar observations the last `calendar.updated` events were computed
   * against, accumulated across ranges (a later observation of a day wins).
   */
  readonly calendar?: CalendarObservationSnapshot;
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
 * Persistence port of `refreshTempoProjections`. Kept apart from the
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
 * file renamed over the target). A file that is not JSON or carries another
 * version is rejected, never reset.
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
    if (typeof projections !== 'object' || projections === null || Array.isArray(projections)) {
      throw new Error(`${this.path} has no projections object.`);
    }
    return state as RefreshState;
  }

  async save(state: RefreshState): Promise<void> {
    const temporary = `${this.path}.${process.pid}-${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
      await rename(temporary, this.path);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }
}
