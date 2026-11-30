import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vite-plus/test';
import { JsonFileObservationStore, MemoryObservationStore } from '../../src/index.ts';
import type { StoredObservationState } from '../../src/index.ts';

const state: StoredObservationState = {
  version: 1,
  sources: {
    'mirror-test': {
      lastAttemptAt: '2026-11-30T08:00:00Z',
      lastGood: {
        calendar: 'FR_TEMPO',
        timeZone: 'Europe/Paris',
        source: { id: 'mirror-test', authority: 'MIRROR', licence: 'CC0-1.0', attribution: 'x' },
        retrievedAt: '2026-11-30T08:00:00Z',
        findings: [],
        days: {},
      },
    },
  },
};

describe('MemoryObservationStore', () => {
  test('starts empty and returns what was saved', async () => {
    const store = new MemoryObservationStore();
    expect(await store.load()).toBeUndefined();
    await store.save(state);
    expect(await store.load()).toEqual(state);
  });
});

describe('JsonFileObservationStore', () => {
  let directory: string;
  let path: string;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'eto-observation-store-'));
    path = join(directory, 'state.json');
  });
  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  test('loads nothing when the file does not exist', async () => {
    expect(await new JsonFileObservationStore(path).load()).toBeUndefined();
  });

  test('round-trips a versioned state and leaves no temporary file behind', async () => {
    const store = new JsonFileObservationStore(path);
    await store.save(state);
    expect(await new JsonFileObservationStore(path).load()).toEqual(state);
    expect(JSON.parse(readFileSync(path, 'utf8')).version).toBe(1);
    expect(readdirSync(directory)).toEqual(['state.json']);
  });

  test('replaces the previous state whole', async () => {
    const store = new JsonFileObservationStore(path);
    await store.save(state);
    await store.save({ version: 1, sources: {} });
    expect(await store.load()).toEqual({ version: 1, sources: {} });
  });

  test('rejects an unknown version instead of resetting the state', async () => {
    writeFileSync(path, JSON.stringify({ version: 2, sources: {} }));
    await expect(new JsonFileObservationStore(path).load()).rejects.toThrow(/version/);
    expect(JSON.parse(readFileSync(path, 'utf8')).version).toBe(2);
  });

  test('rejects a file that is not JSON', async () => {
    writeFileSync(path, '{ not json');
    await expect(new JsonFileObservationStore(path).load()).rejects.toThrow(/not valid JSON/);
  });

  test('rejects a state without sources', async () => {
    writeFileSync(path, JSON.stringify({ version: 1 }));
    await expect(new JsonFileObservationStore(path).load()).rejects.toThrow(/sources/);
  });
});
