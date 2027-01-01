import { expect, test } from 'vite-plus/test';
import {
  type PriceIndex,
  type PriceIndexProvider,
  type PriceIndexProviderResult,
  type PriceIndexSnapshot,
  combinePriceSources,
  fetchPriceSnapshots,
} from '../../src/index.ts';

const index: PriceIndex = {
  id: 'SYNTHETIC',
  zone: { scheme: 'EIC', code: '10YFR-RTE------C' },
  currency: 'EUR',
  unit: 'MWH',
  priceBasis: 'TAX_EXCLUDED',
};
const period = { start: '2026-03-01T23:00:00Z', end: '2026-03-02T23:00:00Z' };
const sourceOf = (id: string) => ({
  id,
  authority: 'MIRROR' as const,
  licence: 'CC0-1.0',
  attribution: 'Synthetic data',
});
const snapshotOf = (id: string, of: PriceIndex = index): PriceIndexSnapshot => ({
  specVersion: '0.1',
  index: of,
  source: sourceOf(id),
  retrievedAt: '2026-03-01T12:00:00Z',
  observations: [],
  findings: [],
});
const provider = (id: string, result: PriceIndexProviderResult): PriceIndexProvider => ({
  source: sourceOf(id),
  fetchSnapshot: () => Promise.resolve(result),
});

test('keeps the answers of the other sources when one has no credentials and one is down', async () => {
  const auth = { code: 'auth_missing', status: 0, message: 'no token', attempts: 0 } as const;
  const down = { code: 'server_error', status: 503, message: 'down', attempts: 3 } as const;
  const fetched = await fetchPriceSnapshots(
    [
      provider('no-credentials', { ok: false, failure: auth }),
      provider('up', { ok: true, snapshot: snapshotOf('up') }),
      provider('down', { ok: false, failure: down }),
    ],
    index,
    period,
  );
  expect(fetched).toEqual({
    snapshots: [snapshotOf('up')],
    failures: [
      { sourceId: 'no-credentials', failure: auth },
      { sourceId: 'down', failure: down },
    ],
  });
});

test.each<[string, PriceIndexSnapshot]>([
  ['another zone', snapshotOf('source', { ...index, zone: { scheme: 'ISO-3166-1', code: 'FR' } })],
  ['another source', snapshotOf('someone-else')],
  [
    'a mirror that claims to be the authority',
    { ...snapshotOf('source'), source: { ...sourceOf('source'), authority: 'AUTHORITATIVE' } },
  ],
  [
    'another licence',
    { ...snapshotOf('source'), source: { ...sourceOf('source'), licence: 'MIT' } },
  ],
  ['an invalid snapshot', { ...snapshotOf('source'), retrievedAt: 'yesterday' }],
])('refuses an answer about %s', async (_what, snapshot) => {
  const fetched = await fetchPriceSnapshots(
    [provider('source', { ok: true, snapshot })],
    index,
    period,
  );
  expect(fetched.snapshots).toEqual([]);
  expect(fetched.failures).toMatchObject([
    { sourceId: 'source', failure: { code: 'invalid_response' } },
  ]);
});

const observed = (start: string, end: string, value: string) =>
  ({ start, end, status: 'CONFIRMED', value }) as const;

test.each([
  [
    'ETP-SEM-070',
    'an empty observation',
    [observed('2026-03-02T01:00:00Z', '2026-03-02T01:00:00Z', '1')],
  ],
  [
    'ETP-SEM-071',
    'overlapping observations',
    [
      observed('2026-03-02T00:00:00Z', '2026-03-02T02:00:00Z', '1'),
      observed('2026-03-02T01:00:00Z', '2026-03-02T03:00:00Z', '2'),
    ],
  ],
])('%s: %s of one source does not disable the other', async (rule, _what, observations) => {
  const healthy: PriceIndexSnapshot = {
    ...snapshotOf('healthy'),
    observations: [observed('2026-03-02T00:00:00Z', '2026-03-02T03:00:00Z', '60')],
  };
  const fetched = await fetchPriceSnapshots(
    [
      provider('broken', { ok: true, snapshot: { ...snapshotOf('broken'), observations } }),
      provider('healthy', { ok: true, snapshot: healthy }),
    ],
    index,
    period,
  );
  expect(fetched.snapshots).toEqual([healthy]);
  expect(fetched.failures).toMatchObject([
    {
      sourceId: 'broken',
      failure: { code: 'invalid_response', message: expect.stringContaining(rule) },
    },
  ]);
  const combined = combinePriceSources(fetched.snapshots, {
    ranking: ['broken', 'healthy'],
    onConflict: 'EXCLUDE',
  });
  expect(combined).toMatchObject({ ok: true, prices: [{ sourceId: 'healthy', value: '60' }] });
});
