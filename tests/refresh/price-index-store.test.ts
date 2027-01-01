import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vite-plus/test';
import {
  JsonDirectoryPriceIndexSnapshotStore,
  MemoryPriceIndexSnapshotStore,
  priceIndexSnapshotHash,
} from '../../src/index.ts';
import { priceSnapshot } from '../support/price-indexes.ts';

const first = priceSnapshot('2026-05-31T12:00:00Z', [['00:00', '24:00', 'CONFIRMED', '80']]);
const second = priceSnapshot('2026-05-31T13:00:00Z', [['00:00', '24:00', 'CONFIRMED', '90']]);
const other = { ...first, index: { ...first.index, id: 'other' } };

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'price-index-store-'));
});
afterEach(() => rm(directory, { recursive: true }));

describe.each([
  ['memory', () => new MemoryPriceIndexSnapshotStore()],
  ['directory', () => new JsonDirectoryPriceIndexSnapshotStore(join(directory, 'archive'))],
])('%s archive', (_name, create) => {
  test('keeps every snapshot of an index, each once', async () => {
    const store = create();
    expect(await store.list('day-ahead')).toEqual([]);
    for (const snapshot of [first, second, first, other]) await store.add(snapshot);

    const kept = await store.list('day-ahead');
    expect(kept.map(priceIndexSnapshotHash).sort()).toEqual(
      [first, second].map(priceIndexSnapshotHash).sort(),
    );
    expect(await store.list('other')).toEqual([other]);
  });

  test('gives copies, which cannot change what is kept', async () => {
    const store = create();
    await store.add(first);
    const [copy] = await store.list('day-ahead');
    (copy as { retrievedAt: string }).retrievedAt = 'edited';
    expect(await store.list('day-ahead')).toEqual([first]);
  });
});

describe('JsonDirectoryPriceIndexSnapshotStore', () => {
  const file = () => join(directory, `${priceIndexSnapshotHash(first)}.json`);

  test('reads what another instance kept, and ignores other files', async () => {
    await new JsonDirectoryPriceIndexSnapshotStore(directory).add(first);
    await writeFile(join(directory, 'README.md'), 'notes');
    expect(await readdir(directory)).toContain(`${priceIndexSnapshotHash(first)}.json`);
    expect(await new JsonDirectoryPriceIndexSnapshotStore(directory).list('day-ahead')).toEqual([
      first,
    ]);
  });

  test.each([
    ['an edited price', (json: string) => json.replace('"80"', '"81"'), /content its name states/],
    ['another document', () => '{}', /is not a price index snapshot/],
    ['no JSON', () => '{', /cannot read/],
  ])('rejects %s', async (_case, edit, message) => {
    await new JsonDirectoryPriceIndexSnapshotStore(directory).add(first);
    await writeFile(file(), edit(await readFile(file(), 'utf8')));
    await expect(
      new JsonDirectoryPriceIndexSnapshotStore(directory).list('day-ahead'),
    ).rejects.toThrow(message);
  });
});
