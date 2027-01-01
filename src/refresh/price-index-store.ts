import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from '../calendar-sync/json-file.ts';
import { priceIndexSnapshotHash } from '../domain/identity.ts';
import type { PriceIndexSnapshot } from '../domain/price-index.ts';
import { validatePivotDocument } from '../validation/pivot/validate-document.ts';

/**
 * Archive of price index snapshots, kept apart from the refresh state. It only
 * grows: a correction is another snapshot, and a schedule resolved earlier can
 * be resolved again from the snapshots it lists (specification §6.5.4).
 */
export interface PriceIndexSnapshotStore {
  /** Every snapshot kept of the index `indexId`, in any order. */
  list(indexId: string): Promise<readonly PriceIndexSnapshot[]>;
  /** Keeps `snapshot`; does nothing when it is already there. */
  add(snapshot: PriceIndexSnapshot): Promise<void>;
}

/** The archive lives as long as the process. */
export class MemoryPriceIndexSnapshotStore implements PriceIndexSnapshotStore {
  readonly #byId = new Map<string, PriceIndexSnapshot>();

  constructor(snapshots: readonly PriceIndexSnapshot[] = []) {
    for (const snapshot of snapshots) this.#keep(snapshot);
  }

  list(indexId: string): Promise<readonly PriceIndexSnapshot[]> {
    return Promise.resolve(
      [...this.#byId.values()].filter((s) => s.index.id === indexId).map((s) => structuredClone(s)),
    );
  }

  add(snapshot: PriceIndexSnapshot): Promise<void> {
    this.#keep(snapshot);
    return Promise.resolve();
  }

  #keep(snapshot: PriceIndexSnapshot): void {
    const id = priceIndexSnapshotHash(snapshot);
    if (!this.#byId.has(id)) this.#byId.set(id, structuredClone(snapshot));
  }
}

const SNAPSHOT_FILE = /^([0-9a-f]{64})\.json$/;

/**
 * One file per snapshot, `<content hash>.json`, in a directory that is created
 * when needed. A file is never written again. One whose content is not a valid
 * snapshot, or does not have the hash its name states, is rejected: an archive
 * that was edited proves nothing. Other files are ignored.
 */
export class JsonDirectoryPriceIndexSnapshotStore implements PriceIndexSnapshotStore {
  /** What was read, by file name: a file never changes. */
  readonly #read = new Map<string, PriceIndexSnapshot>();

  constructor(readonly directory: string) {}

  async list(indexId: string): Promise<readonly PriceIndexSnapshot[]> {
    const snapshots: PriceIndexSnapshot[] = [];
    for (const name of await this.#names()) {
      const snapshot = this.#read.get(name) ?? (await this.#load(name));
      this.#read.set(name, snapshot);
      if (snapshot.index.id === indexId) snapshots.push(structuredClone(snapshot));
    }
    return snapshots;
  }

  async add(snapshot: PriceIndexSnapshot): Promise<void> {
    const name = `${priceIndexSnapshotHash(snapshot)}.json`;
    await mkdir(this.directory, { recursive: true });
    if ((await this.#names()).includes(name)) return;
    await writeJsonAtomic(join(this.directory, name), snapshot);
  }

  async #names(): Promise<readonly string[]> {
    try {
      return (await readdir(this.directory)).filter((name) => SNAPSHOT_FILE.test(name)).sort();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }

  async #load(name: string): Promise<PriceIndexSnapshot> {
    const path = join(this.directory, name);
    let json: unknown;
    try {
      json = JSON.parse(await readFile(path, 'utf8'));
    } catch (error) {
      throw new Error(`cannot read ${path}: ${error instanceof Error ? error.message : error}`);
    }
    const document = validatePivotDocument('price-index-snapshot', json);
    if (!document.ok) {
      const [first] = document.errors;
      throw new Error(
        `${path} is not a price index snapshot: ${first?.instancePath} ${first?.message}.`,
      );
    }
    if (`${priceIndexSnapshotHash(document.value)}.json` !== name) {
      throw new Error(`${path} does not have the content its name states.`);
    }
    return document.value;
  }
}
