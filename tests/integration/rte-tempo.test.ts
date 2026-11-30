// Live checks against RTE's Tempo Like Supply Contract API (data.rte-france.com).
// Skipped unless RTE_LIVE=1 and RTE_CLIENT_ID is set, so exported credentials
// alone never make `bun run test` call RTE; run them with `bun run test:rte`
// (which sets RTE_LIVE=1), with RTE_CLIENT_ID and RTE_CLIENT_SECRET of an
// application subscribed to the API (see docs/tempo-live.md).
//
// The colours change every day, so these tests assert only the invariants
// the provider guarantees. No colour is asserted and no response is printed
// or saved (RTE CGU art. 7.1).
import { describe, expect, test } from 'vite-plus/test';
import { createRteTempoProvider, type TariffDayRange } from '../../src/index.ts';

const clientId = process.env.RTE_CLIENT_ID;
const clientSecret = process.env.RTE_CLIENT_SECRET ?? '';
const TIME_ZONE = 'Europe/Paris';
const VALUES = ['BLUE', 'WHITE', 'RED'];
const STATUSES = ['CONFIRMED', 'PROVISIONAL', 'UNKNOWN'];

describe.skipIf(process.env.RTE_LIVE !== '1' || !clientId)('RTE Tempo live API', () => {
  test('yesterday to tomorrow: every day, a valid status, never an invented value', async () => {
    const today = Temporal.Now.zonedDateTimeISO(TIME_ZONE).toPlainDate();
    const range: TariffDayRange = {
      fromTariffDay: today.subtract({ days: 1 }).toString(),
      toTariffDay: today.add({ days: 2 }).toString(),
    };
    const provider = createRteTempoProvider({ clientId: clientId!, clientSecret });
    expect(provider.source.authority).toBe('AUTHORITATIVE');

    const result = await provider.fetchObservations(range);
    if (!result.ok) {
      // The failure message is redacted by the client; the credentials never reach it.
      throw new Error(`RTE failed: ${result.failure.code} (${result.failure.message})`);
    }
    const { snapshot } = result;
    expect(snapshot.calendar).toBe('FR_TEMPO');
    expect(snapshot.timeZone).toBe(TIME_ZONE);
    expect(snapshot.source.authority).toBe('AUTHORITATIVE');
    expect(() => Temporal.Instant.from(snapshot.retrievedAt)).not.toThrow();
    expect(snapshot.days.map((d) => d.tariffDay)).toEqual([
      range.fromTariffDay,
      today.toString(),
      today.add({ days: 1 }).toString(),
    ]);

    for (const day of snapshot.days) {
      expect(STATUSES, day.tariffDay).toContain(day.status);
      if (day.status === 'UNKNOWN') expect(day.value, day.tariffDay).toBeUndefined();
      else expect(VALUES, day.tariffDay).toContain(day.value);
    }
  });
});
