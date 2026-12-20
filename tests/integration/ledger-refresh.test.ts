// End-to-end check of refreshTempoProjections against a live EV Charge
// Ledger. Skipped unless LEDGER_URL is set; run it with `bun run test:ledger`.
//
// Expected amounts are hard-coded from the exported OCPI prices, with the
// arithmetic next to them: this library never rates a session itself.
import { Decimal } from 'decimal.js';
import { describe, expect, test } from 'vite-plus/test';
import {
  createLedgerClient,
  MemoryObservationStore,
  MemoryRefreshStateStore,
  refreshTempoProjections,
  splitConstantPowerSession,
  tariffContentHash,
  type LedgerClient,
  type ObservationCache,
  type ObservationSource,
  type ProjectionRefresh,
  type ProjectionSubscription,
  type RefreshStateStore,
} from '../../src/index.ts';
import {
  gladysFile,
  observationCacheOf,
  syntheticTempoProvider,
} from '../support/tempo-observations.ts';

const ledgerUrl = process.env.LEDGER_URL;
const timeZone = 'Europe/Paris';

const source: ObservationSource = {
  id: 'authoritative-ledger-it',
  authority: 'AUTHORITATIVE',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};

/** Sample colours: 2026-03-30 RED, 03-31 RED, 04-01 WHITE. */
const subscription: ProjectionSubscription = {
  projectionId: 'ledger-it',
  tariffIdBase: 'SYN-REFRESH-IT',
  definitionVersion: '2026-08',
  period: { fromTariffDay: '2026-03-30', toTariffDay: '2026-04-02' },
  input: { gladysFile, key: 'synthetic-tempo', kva: '6' },
  ocpi: { countryCode: 'FR', partyId: 'OVA', vatRatePercent: '20' },
};

/** 2 kWh at 1 kW in the peak hours of tariff day 2026-03-31. */
const session = {
  start: '2026-03-31T10:00:00+02:00[Europe/Paris]',
  end: '2026-03-31T12:00:00+02:00[Europe/Paris]',
  powerKw: '1',
};

async function refresh(cache: ObservationCache, state: RefreshStateStore) {
  const result = await refreshTempoProjections({
    cache,
    range: { fromTariffDay: '2026-03-30', toTariffDay: '2026-04-03' },
    subscriptions: [subscription],
    acceptMirror: false,
    freshness: { mode: 'historical-replay' },
    state,
  });
  await result.commit();
  return result;
}

async function exclVatOf(projection: ProjectionRefresh, ledger: LedgerClient) {
  const { tariff, schedule } = projection;
  if (tariff === undefined || schedule === undefined) throw new Error(JSON.stringify(projection));
  const priced = await ledger.estimateProjected({
    schedule,
    vatRatePercent: subscription.ocpi.vatRatePercent,
    tariff,
    timeZone,
    currency: 'EUR',
    ...splitConstantPowerSession(schedule, session),
  });
  if (!priced.ok) throw new Error(JSON.stringify(priced));
  return priced.total?.exclVat;
}

describe.skipIf(!ledgerUrl)('EV Charge Ledger: refreshed Tempo projections', () => {
  const ledger = createLedgerClient({ baseUrl: ledgerUrl ?? '' });

  test('a correction is priced with the new colour; the tariff kept from the first refresh keeps the old amount', async () => {
    const observations = new MemoryObservationStore();
    const state = new MemoryRefreshStateStore();

    const first = await refresh(
      observationCacheOf(syntheticTempoProvider(source), observations),
      state,
    );
    const published = first.projections[0]!;
    expect(published.status).toBe('PUBLISHED');
    expect(published.tariffId).toMatch(/^SYN-REFRESH-IT-[0-9a-f]{12}$/);

    // RED peak: 0.6000 TTC / 1.2 = 0.5000 HT; 2 kWh × 0.5000 = 1.0000
    const red = new Decimal('2').times('0.6000').dividedBy('1.2');
    expect(await exclVatOf(published, ledger)).toBe(red.toFixed(4));
    expect(red.toFixed(4)).toBe('1.0000');

    // 2026-03-31 corrected to BLUE. The cache skips refreshes within 300 s
    // of the last one, so the second refresh runs an hour later.
    const second = await refresh(
      observationCacheOf(
        syntheticTempoProvider(source, {
          '2026-03-31': { value: 'BLUE', publishedAt: '2026-03-31T12:00:00Z' },
        }),
        observations,
        '2026-04-01T09:00:00Z',
      ),
      state,
    );
    const corrected = second.projections[0]!;
    expect(corrected.status).toBe('PUBLISHED');
    expect(corrected.previousTariffId).toBe(published.tariffId);
    expect(corrected.tariffId).not.toBe(published.tariffId);
    expect(second.events.map((e) => e.type)).toEqual(['calendar.updated', 'projection.updated']);

    // BLUE peak: 0.1500 TTC / 1.2 = 0.1250 HT; 2 kWh × 0.1250 = 0.2500
    const blue = new Decimal('2').times('0.1500').dividedBy('1.2');
    expect(blue.toFixed(4)).toBe('0.2500');
    expect(await exclVatOf(corrected, ledger)).toBe(blue.toFixed(4));

    // The state keeps the first revision in its history, as an id and a
    // content hash only: it is not a tariff archive and cannot restore the
    // tariff after a restart. The tariff re-priced below is the one this
    // test kept in memory from the first refresh, as a caller or the
    // Ledger archives it; the id and hash tie it to the recorded revision.
    const recorded = (await state.load())?.projections[subscription.projectionId];
    expect(recorded?.current).toMatchObject({
      tariffId: corrected.tariffId,
      contentHash: tariffContentHash(corrected.tariff!),
    });
    expect(recorded?.history).toEqual([
      expect.objectContaining({
        tariffId: published.tariffId,
        contentHash: tariffContentHash(published.tariff!),
      }),
    ]);
    const evidence = recorded!.history[0]!;
    expect(published.tariff?.id).toBe(evidence.tariffId);
    expect(tariffContentHash(published.tariff!)).toBe(evidence.contentHash);

    // The tariff kept from the first refresh still prices the RED amount.
    expect(await exclVatOf(published, ledger)).toBe('1.0000');
  });
});
