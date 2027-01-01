// Literal ids of a Tempo refresh. Consumers deduplicate on the event ids, and
// stored refresh states hold the tariff ids and subscription hashes: a change
// here breaks both, whatever the refactoring behind it.
import { expect, test } from 'vite-plus/test';
import {
  MemoryObservationStore,
  MemoryRefreshStateStore,
  refreshTempoProjections,
  subscriptionHash,
} from '../../src/index.ts';
import type { ObservationSource, ProjectionSubscription } from '../../src/index.ts';
import {
  gladysFile,
  observationCacheOf,
  syntheticTempoProvider,
} from '../support/tempo-observations.ts';

const source: ObservationSource = {
  id: 'authoritative-test',
  authority: 'AUTHORITATIVE',
  licence: 'CC0-1.0',
  attribution: 'synthetic',
};

const subscription: ProjectionSubscription = {
  projectionId: 'pinned',
  tariffIdBase: 'syn-tempo-pinned',
  definitionVersion: '2026-08',
  period: { fromTariffDay: '2026-03-30', toTariffDay: '2026-04-01' },
  input: {
    gladysFile,
    key: 'synthetic-tempo',
    kva: '6',
    // Wraps midnight: hashed as the caller wrote it.
    contract: { offPeakWindows: [{ start: '22:00', end: '06:00' }] },
  },
  ocpi: { countryCode: 'FR', partyId: 'EXA', vatRatePercent: '20' },
};

test('the ids and hashes of a Tempo refresh keep their recorded values', async () => {
  const store = new MemoryObservationStore();
  const state = new MemoryRefreshStateStore();
  const refresh = async (value: string, now: string, definitionVersion: string) => {
    const result = await refreshTempoProjections({
      cache: observationCacheOf(
        syntheticTempoProvider(source, { '2026-03-31': { value } }),
        store,
        now,
      ),
      range: subscription.period,
      subscriptions: [{ ...subscription, definitionVersion }],
      acceptMirror: false,
      freshness: { mode: 'historical-replay' },
      state,
    });
    await result.commit();
    return {
      tariffId: result.projections[0]?.tariffId,
      events: result.events.map((e) => [e.type, e.id, e.source.id]),
    };
  };

  expect(subscriptionHash(subscription)).toMatchInlineSnapshot(
    `"1f784d062fefb4dbab0b5911dd31dfeaa13ce46dd8487577f6480d7a1ebbb488"`,
  );
  expect(await refresh('RED', '2026-04-01T08:00:00Z', '2026-08')).toMatchInlineSnapshot(`
    {
      "events": [
        [
          "calendar.updated",
          "evt_6f51907e0a87d7c22a4333d498a7760657bc554fcf28a81491751f190a8f9daf",
          "authoritative-test",
        ],
        [
          "calendar.updated",
          "evt_ec7894a7c17e226fc86145b4f4a3ba302908f6e261eaa301a2b4350f51907426",
          "authoritative-test",
        ],
        [
          "projection.updated",
          "evt_ea4c77063c926ed7c10d52e68618f8814828d3566176d00574850c7922bef7a8",
          "energy-tariff-ocpi/tempo-refresh",
        ],
      ],
      "tariffId": "syn-tempo-pinned-45e87b5b011f",
    }
  `);
  expect(await refresh('BLUE', '2026-04-01T09:00:00Z', '2026-09')).toMatchInlineSnapshot(`
    {
      "events": [
        [
          "calendar.updated",
          "evt_f1512bfc6006c7fb25ea039a61c5aabdde82aca9ae5aab49d29ea755e7e446e8",
          "authoritative-test",
        ],
        [
          "projection.updated",
          "evt_6393c20ed08c1def4b491c0aa20e2a2ddd6463fa904a3741a4948e5c912b213c",
          "energy-tariff-ocpi/tempo-refresh",
        ],
        [
          "tariff.version.published",
          "evt_ebc78cce670b06a3f938c05d63cc72312e620123f6c313cab733e46ec1bc9eb6",
          "energy-tariff-ocpi/tempo-refresh",
        ],
      ],
      "tariffId": "syn-tempo-pinned-ec6a8e1b2249",
    }
  `);
  expect((await state.load())?.projections).toMatchInlineSnapshot(`
    {
      "pinned": {
        "current": {
          "contentHash": "ec6a8e1b2249cfe1abad4811002adb2695fb8c964a044a2cbf4243adfe84644e",
          "definitionVersion": "2026-09",
          "lastUpdated": "2026-03-30T09:40:00Z",
          "tariffId": "syn-tempo-pinned-ec6a8e1b2249",
        },
        "history": [
          {
            "contentHash": "45e87b5b011f60e4e0d956ff1a6fe54fde6647fa20c9d2ae57bc415659e0b40e",
            "definitionVersion": "2026-08",
            "lastUpdated": "2026-03-30T09:40:00Z",
            "tariffId": "syn-tempo-pinned-45e87b5b011f",
          },
        ],
        "subscriptionHash": "1f784d062fefb4dbab0b5911dd31dfeaa13ce46dd8487577f6480d7a1ebbb488",
        "trustPolicyHash": "c19aa518b3df943f03adda4456ef676ca39dfae8976fe0d267fc2c2c2697da15",
      },
    }
  `);
});
