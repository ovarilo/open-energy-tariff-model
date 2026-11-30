import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import type {
  CalendarDayObservation,
  ObservationFinding,
  ObservationSource,
} from '../domain/calendar-observation.ts';
import type { ProviderFailure } from '../domain/calendar-observation-provider.ts';
import type { LocalDate } from '../domain/tariff.ts';

/**
 * One tariff day of one source: its current revision and every earlier one,
 * oldest first. `history` is append-only: a correction never erases a value.
 */
export interface StoredDay {
  readonly current: CalendarDayObservation;
  readonly history: readonly CalendarDayObservation[];
}

/** What a source last answered successfully. */
export interface StoredSourceSnapshot {
  readonly calendar: string;
  readonly timeZone: string;
  readonly source: ObservationSource;
  /** `retrievedAt` of the last successful answer, ISO 8601 with offset. */
  readonly retrievedAt: string;
  readonly expiresAt?: string;
  /** Findings of the last successful answer. */
  readonly findings: readonly ObservationFinding[];
  readonly days: Readonly<Record<LocalDate, StoredDay>>;
}

export interface StoredSourceState {
  /** Last call to the source, successful or not, ISO 8601 with offset. */
  readonly lastAttemptAt: string;
  /** Failure of the last attempt; absent when it succeeded. */
  readonly lastFailure?: ProviderFailure;
  /** Kept through failures: the last good data is never discarded. */
  readonly lastGood?: StoredSourceSnapshot;
}

export interface StoredObservationState {
  readonly version: 1;
  /** Per source id. */
  readonly sources: Readonly<Record<string, StoredSourceState>>;
}

/** Persistence port of the observation cache. */
export interface ObservationStore {
  /** `undefined` when nothing was ever saved; rejects on unreadable state. */
  load(): Promise<StoredObservationState | undefined>;
  save(state: StoredObservationState): Promise<void>;
}

/** Default store: the state lives as long as the process. */
export class MemoryObservationStore implements ObservationStore {
  #state: StoredObservationState | undefined;

  load(): Promise<StoredObservationState | undefined> {
    return Promise.resolve(this.#state === undefined ? undefined : structuredClone(this.#state));
  }

  save(state: StoredObservationState): Promise<void> {
    this.#state = structuredClone(state);
    return Promise.resolve();
  }
}

/**
 * State in a JSON file `{ "version": 1, ... }`. Saves are atomic: the state is
 * written to a temporary file next to the target, then renamed over it. A
 * file that is not JSON or carries another version is rejected, never reset.
 */
export class JsonFileObservationStore implements ObservationStore {
  constructor(readonly path: string) {}

  async load(): Promise<StoredObservationState | undefined> {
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
      throw new Error(`${this.path} does not hold an observation state object.`);
    }
    const { version, sources } = state as { version?: unknown; sources?: unknown };
    if (version !== 1) {
      throw new Error(
        `${this.path} has observation state version ${JSON.stringify(version)}; only version 1 is supported.`,
      );
    }
    if (typeof sources !== 'object' || sources === null || Array.isArray(sources)) {
      throw new Error(`${this.path} has no sources object.`);
    }
    return state as StoredObservationState;
  }

  async save(state: StoredObservationState): Promise<void> {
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
