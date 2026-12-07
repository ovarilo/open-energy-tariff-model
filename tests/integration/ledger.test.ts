// End-to-end checks against a live EV Charge Ledger. Skipped unless LEDGER_URL
// is set; run them with `bun run test:ledger`.
//
// Every expected amount is hard-coded from the exported OCPI prices, with the
// arithmetic next to it: this library never rates a session itself. Sessions
// run at 1 kW over whole hours, so each charge_curve interval carries an
// integer number of kWh and every product is exact.
import { Decimal } from 'decimal.js';
import { describe, expect, test, vi } from 'vite-plus/test';
import { calendarFixtureSnapshot, type CalendarFixture } from '../../scripts/calendar-fixture.ts';
import {
  createLedgerClient,
  exportNativeOcpiTariff221,
  importNativeOcpiTariff221,
  projectGladysTariffToOcpi221,
  splitConstantPowerSession,
  type GladysToOcpiInput,
  type GladysToOcpiResult,
  type LedgerClient,
  type LedgerEstimateResult,
  type LedgerUnsafeSession,
} from '../../src/index.ts';
import { readFixture } from '../support/fixtures.ts';

const ledgerUrl = process.env.LEDGER_URL;
const timeZone = 'Europe/Paris';

const gladysFile = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');
// The synthetic calendar fixtures record no retrieval time; the resolver never reads it.
const calendar = (...segments: string[]) =>
  calendarFixtureSnapshot(readFixture('calendars', ...segments) as CalendarFixture, {
    retrievedAt: '2026-11-30T00:00:00Z',
  });

const ocpi = {
  countryCode: 'FR',
  partyId: 'OVA',
  tariffId: 'SYNTHETIC-LEDGER-IT',
  lastUpdated: '2026-11-30T00:00:00Z',
  vatRatePercent: '20',
};

function project(
  key: string,
  observations: GladysToOcpiInput['observations'],
  period: GladysToOcpiInput['period'],
  contract?: GladysToOcpiInput['contract'],
  file: unknown = gladysFile,
): GladysToOcpiResult {
  return projectGladysTariffToOcpi221({
    gladysFile: file,
    key,
    kva: '6',
    ...(contract === undefined ? {} : { contract }),
    observations,
    period,
    ocpi,
  });
}

/**
 * Real Jour Tempo colours: 2026-03-27 RED, 03-28 and 03-29 BLUE, 03-30 and
 * 03-31 RED, 04-01 and 04-02 WHITE. Synthetic v1 prices exported as
 * TTC / 1.2, 4 dp, half-even (peak / off-peak): RED 0.6000 / 0.1560 →
 * 0.5000 / 0.1300, BLUE 0.1500 / 0.1200 → 0.1250 / 0.1000, WHITE
 * 0.1850 / 0.1440 → 0.1542 (0.154166…) / 0.1200.
 */
const tempo = () =>
  project('synthetic-tempo', [calendar('fr-tempo-2026-03-22_2026-04-05.json')], {
    fromTariffDay: '2026-03-27',
    toTariffDay: '2026-04-03',
  });

/**
 * Prices the projected tariff for a session split at every schedule boundary,
 * through the guarded {@link LedgerClient.estimateProjected}.
 */
async function priceIfSupported(
  result: GladysToOcpiResult,
  session: { start: string; end: string; powerKw?: string },
  ledger: LedgerClient,
): Promise<LedgerEstimateResult | LedgerUnsafeSession | undefined> {
  if (result.status === 'UNSUPPORTED' || !result.data || !result.schedule) return undefined;
  const split = splitConstantPowerSession(result.schedule, { powerKw: '1', ...session });
  return ledger.estimateProjected({
    schedule: result.schedule,
    // Every projection here is exported with these options.
    vatRatePercent: ocpi.vatRatePercent,
    tariff: result.data,
    timeZone,
    currency: 'EUR',
    ...split,
  });
}

async function totalOf(
  result: GladysToOcpiResult,
  session: { start: string; end: string },
  ledger: LedgerClient,
) {
  expect(result.status).toBe('PARTIAL');
  const priced = await priceIfSupported(result, session, ledger);
  if (priced === undefined || !priced.ok) throw new Error(JSON.stringify(priced));
  return priced.total;
}

describe.skipIf(!ledgerUrl)('EV Charge Ledger integration', () => {
  const ledger = createLedgerClient({ baseUrl: ledgerUrl ?? '' });

  describe('Tempo: one kWh per colour and band identifies the element', () => {
    // `ttc` is the synthetic Gladys price; incl_vat is the Ledger's 4-dp
    // rounding of excl × 1.2, so it may differ from it.
    test.each([
      // 0.5000 × 1.2 = 0.6000; 0.6000 − 0.6000 = 0
      ['RED peak', '2026-03-27T10:00', '0.5000', '0.6', '0'],
      // 0.1300 × 1.2 = 0.1560; 0.1560 − 0.1560 = 0
      ['RED off-peak', '2026-03-27T23:00', '0.1300', '0.156', '0'],
      // 0.1250 × 1.2 = 0.1500; 0.1500 − 0.1500 = 0
      ['BLUE peak', '2026-03-28T10:00', '0.1250', '0.15', '0'],
      // 0.1000 × 1.2 = 0.1200; 0.1200 − 0.1200 = 0
      ['BLUE off-peak', '2026-03-28T23:00', '0.1000', '0.12', '0'],
      // 0.1542 × 1.2 = 0.18504 → 0.1850; 0.1850 − 0.1850 = 0
      ['WHITE peak', '2026-04-01T10:00', '0.1542', '0.185', '0'],
      // 0.1200 × 1.2 = 0.1440; 0.1440 − 0.1440 = 0
      ['WHITE off-peak', '2026-04-01T23:00', '0.1200', '0.144', '0'],
    ])('%s: 1 kWh × price', async (_name, localStart, exclVat, ttc, delta) => {
      const start = Temporal.PlainDateTime.from(localStart).toZonedDateTime(timeZone);
      const total = await totalOf(
        tempo(),
        { start: start.toString(), end: start.add({ hours: 1 }).toString() },
        ledger,
      );

      expect(total?.exclVat).toBe(exclVat);
      expect(new Decimal(total!.inclVat!).minus(ttc).toString()).toBe(delta);
    });
  });

  test('a 21:00 to 07:00 night is cut at 22:00, 00:00 and 06:00', async () => {
    const total = await totalOf(
      tempo(),
      {
        start: '2026-03-27T21:00:00+01:00[Europe/Paris]',
        end: '2026-03-28T07:00:00+01:00[Europe/Paris]',
      },
      ledger,
    );

    // 1 kWh × 0.5000 (RED peak) + 2 kWh × 0.1300 (RED off-peak, 22-24)
    // + 6 kWh × 0.1300 (RED off-peak, 00-06) + 1 kWh × 0.1250 (BLUE peak)
    // = 0.5000 + 0.2600 + 0.7800 + 0.1250 = 1.6650
    expect(total?.exclVat).toBe('1.6650');
  });

  test('spring DST night: the 00:00 to 06:00 slice lasts 5 h', async () => {
    // 2026-03-28 WHITE (0.1542 / 0.1200), 2026-03-29 RED (0.5000 / 0.1300).
    const result = project(
      'synthetic-tempo',
      [calendar('synthetic', 'fr-tempo-spring-dst-2026.json')],
      {
        fromTariffDay: '2026-03-28',
        toTariffDay: '2026-03-30',
      },
    );
    const total = await totalOf(
      result,
      {
        start: '2026-03-28T21:00:00+01:00[Europe/Paris]',
        end: '2026-03-29T07:00:00+02:00[Europe/Paris]',
      },
      ledger,
    );

    // 1 kWh × 0.1542 (WHITE peak) + 2 kWh × 0.1200 + 5 kWh × 0.1200 (WHITE
    // off-peak) + 1 kWh × 0.5000 (RED peak)
    // = 0.1542 + 0.2400 + 0.6000 + 0.5000 = 1.4942
    expect(total?.exclVat).toBe('1.4942');
  });

  test('autumn DST night: the 00:00 to 06:00 slice lasts 7 h', async () => {
    // From 2026-08-01: WHITE 0.1900 / 0.1500 TTC → 0.1583 (0.158333…) /
    // 0.1250, BLUE 0.1590 / 0.1260 TTC → 0.1325 / 0.1050.
    const result = project(
      'synthetic-tempo',
      [calendar('synthetic', 'fr-tempo-autumn-dst-2026.json')],
      {
        fromTariffDay: '2026-10-24',
        toTariffDay: '2026-10-26',
      },
    );
    const total = await totalOf(
      result,
      {
        start: '2026-10-24T21:00:00+02:00[Europe/Paris]',
        end: '2026-10-25T07:00:00+01:00[Europe/Paris]',
      },
      ledger,
    );

    // 1 kWh × 0.1583 (WHITE peak) + 2 kWh × 0.1250 + 7 kWh × 0.1250 (WHITE
    // off-peak) + 1 kWh × 0.1325 (BLUE peak)
    // = 0.1583 + 0.2500 + 0.8750 + 0.1325 = 1.4158
    expect(total?.exclVat).toBe('1.4158');
  });

  test('a price version change applies the new prices from 00:00', async () => {
    // 2026-07-31 and 2026-08-01 are both RED; the 2026-08-01 version moves
    // RED peak 0.5000 → 0.5250 (0.6300 / 1.2) and RED off-peak 0.1300 →
    // 0.1375 (0.1650 / 1.2).
    const result = project(
      'synthetic-tempo',
      [calendar('synthetic', 'fr-tempo-version-change-2026-08.json')],
      { fromTariffDay: '2026-07-30', toTariffDay: '2026-08-02' },
    );
    const total = await totalOf(
      result,
      {
        start: '2026-07-31T21:00:00+02:00[Europe/Paris]',
        end: '2026-08-01T07:00:00+02:00[Europe/Paris]',
      },
      ledger,
    );

    // 1 kWh × 0.5000 (old RED peak) + 2 kWh × 0.1300 (old RED off-peak)
    // + 6 kWh × 0.1375 (new RED off-peak) + 1 kWh × 0.5250 (new RED peak)
    // = 0.5000 + 0.2600 + 0.8250 + 0.5250 = 2.1100
    expect(total?.exclVat).toBe('2.1100');
  });

  const june = { fromTariffDay: '2026-06-10', toTariffDay: '2026-06-12' };
  const acrossTen = {
    start: '2026-06-10T21:00:00+02:00[Europe/Paris]',
    end: '2026-06-10T23:00:00+02:00[Europe/Paris]',
  };

  test('BASE across 22:00 has a single price', async () => {
    const total = await totalOf(project('synthetic-base', [], june), acrossTen, ledger);

    // 2 kWh × 0.1500 (BASE, 0.1800 / 1.2) = 0.3000
    expect(total?.exclVat).toBe('0.3000');
  });

  test('HP/HC across 22:00 switches to off-peak', async () => {
    const result = project('synthetic-peak-off-peak', [], june, {
      subscribedPowerKva: '6',
      offPeakWindows: [{ start: '22:00', end: '06:00' }],
    });
    const total = await totalOf(result, acrossTen, ledger);

    // 1 kWh × 0.2000 (HP, 0.2400 / 1.2) + 1 kWh × 0.1250 (HC, 0.1500 / 1.2)
    // = 0.3250
    expect(total?.exclVat).toBe('0.3250');
  });

  describe('TTC → HT rounding: a 0.0001 EUR gap on incl_vat', () => {
    // Every price of the synthetic fixture has at most 3 decimals, so p / 1.2
    // is never a 4-dp tie: its rounding error is at most 1/3 of 0.0001, i.e.
    // under 0.00005 once multiplied by 1.2, and the Ledger's 4-dp incl_vat
    // rounds back to p (the zero deltas of the Tempo table). A 4-dp price p
    // with p × 10000 ≡ 3 (mod 6) makes p / 1.2 a tie: half-even rounding moves
    // it by 0.00005, i.e. 0.00006 tax included, and incl_vat keeps 0.0001.
    // This in-memory variant of the HP/HC contract carries two such prices.
    type Row = { price_type: string; hour_slots: string | null; price: number };
    const source = (gladysFile as Record<string, Record<string, Row[]>>)[
      'synthetic-peak-off-peak'
    ]!['6']!;
    const roundingFile = {
      'synthetic-rounding': {
        '6': source.map((row) =>
          row.price_type !== 'consumption'
            ? row
            : { ...row, price: row.hour_slots === 'TO_REPLACE_PEAK' ? 1839 : 1833 },
        ),
      },
    };

    test.each([
      // 0.1839 / 1.2 = 0.15325 → 0.1532 (half-even; half-up would give
      // 0.1533); 0.1532 × 1.2 = 0.18384 → 0.1838; 0.1838 − 0.1839 = −0.0001
      ['HP', '2026-06-10T10:00', '0.1532', '0.1839', '-0.0001'],
      // 0.1833 / 1.2 = 0.15275 → 0.1528 (half-even; truncation would give
      // 0.1527); 0.1528 × 1.2 = 0.18336 → 0.1834; 0.1834 − 0.1833 = 0.0001
      ['HC', '2026-06-10T23:00', '0.1528', '0.1833', '0.0001'],
    ])('%s: 1 kWh × price', async (_name, localStart, exclVat, ttc, delta) => {
      const result = project(
        'synthetic-rounding',
        [],
        june,
        { subscribedPowerKva: '6', offPeakWindows: [{ start: '22:00', end: '06:00' }] },
        roundingFile,
      );
      const start = Temporal.PlainDateTime.from(localStart).toZonedDateTime(timeZone);
      const total = await totalOf(
        result,
        { start: start.toString(), end: start.add({ hours: 1 }).toString() },
        ledger,
      );

      expect(total?.exclVat).toBe(exclVat);
      expect(new Decimal(total!.inclVat!).minus(ttc).toString()).toBe(delta);
    });
  });

  test('a missing calendar day stops the pipeline before any Ledger request', async () => {
    const fetchSpy = vi.fn(globalThis.fetch);
    const spiedLedger = createLedgerClient({ baseUrl: ledgerUrl ?? '', fetch: fetchSpy });
    const session = {
      start: '2026-03-25T10:00:00+01:00[Europe/Paris]',
      end: '2026-03-25T11:00:00+01:00[Europe/Paris]',
    };

    const missing = project(
      'synthetic-tempo',
      [calendar('synthetic', 'fr-tempo-missing-day-2026-03-25.json')],
      { fromTariffDay: '2026-03-24', toTariffDay: '2026-03-27' },
    );
    expect(missing.status).toBe('UNSUPPORTED');
    expect(await priceIfSupported(missing, session, spiedLedger)).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Control: the same spy sees the request once the day is observed.
    const observed = project('synthetic-tempo', [calendar('fr-tempo-2026-03-22_2026-04-05.json')], {
      fromTariffDay: '2026-03-24',
      toTariffDay: '2026-03-27',
    });
    expect((await priceIfSupported(observed, session, spiedLedger))?.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  // A native tariff has no ResolvedSchedule, so estimateProjected cannot
  // guard it: this test calls the unguarded estimate() on purpose.
  test('a native OCPI tariff (no schedule, unguarded estimate) is priced', async () => {
    const imported = importNativeOcpiTariff221(
      readFixture('ocpi', 'native-charging-tariff.v221.json'),
    );
    const exported = exportNativeOcpiTariff221(imported.data!);
    expect(exported.status).toBe('LOSSLESS');

    // Wednesday 2026-06-10 10:00-11:00 local, 3.7 kWh at 3.7 kW.
    const priced = await ledger.estimate({
      tariff: exported.data!,
      timeZone,
      currency: 'EUR',
      startDateTimeUtc: '2026-06-10T08:00:00Z',
      chargeCurve: [{ duration_hours: 1, energy_kwh: 3.7, power_kw: 3.7 }],
    });

    // FLAT 0.50 (unrestricted session fee)
    // + ENERGY 3.7 kWh × 0.35 (weekday element: the 22:00-06:00 element does
    //   not match at 10:00, the weekend one not on a Wednesday; step_size
    //   100 Wh leaves 3.7 kWh unchanged)
    // + no TIME: 3.7 kW does not satisfy `min_power: 7.4`
    // + no PARKING_TIME (no parking period, and 1 h < min_duration 4 h)
    // = 0.50 + 1.295 = 1.795
    expect(priced.ok && priced.total?.exclVat).toBe('1.7950');
  });

  test('documents Ledger limitation: a curve without power matches min_power', async () => {
    const imported = importNativeOcpiTariff221(
      readFixture('ocpi', 'native-charging-tariff.v221.json'),
    );
    const priced = await ledger.estimate({
      tariff: exportNativeOcpiTariff221(imported.data!).data!,
      timeZone,
      currency: 'EUR',
      startDateTimeUtc: '2026-06-10T08:00:00Z',
      chargeCurve: [{ duration_hours: 1, energy_kwh: 3.7 }],
    });

    // Same session without `power_kw`: the Ledger treats `min_power: 7.4` as
    // matched and adds TIME 1 h × 1.20 = 1.795 + 1.20 = 2.995
    expect(priced.ok && priced.total?.exclVat).toBe('2.9950');
  });

  test('documents Ledger limitation: unsplit periods use the start restriction', async () => {
    const result = tempo();
    // The 21:00 → 07:00 night of the split test, sent as one 10 h interval.
    const priced = await ledger.estimate({
      tariff: result.data!,
      timeZone,
      currency: 'EUR',
      startDateTimeUtc: '2026-03-27T20:00:00Z',
      chargeCurve: [{ duration_hours: 10, energy_kwh: 10 }],
    });

    // 10 kWh × 0.5000 (RED peak, matched at 21:00) = 5.0000, instead of the
    // 1.6650 of the split session.
    expect(priced.ok && priced.total?.exclVat).toBe('5.0000');
  });

  test('documents Ledger behaviour: a session before start_date_time fails with pricing_failed', async () => {
    const result = tempo();
    // The tariff starts at 2026-03-27T05:00:00Z (06:00 local); one hour before.
    const priced = await ledger.estimate({
      tariff: result.data!,
      timeZone,
      currency: 'EUR',
      startDateTimeUtc: '2026-03-27T04:00:00Z',
      chargeCurve: [{ duration_hours: 1, energy_kwh: 1 }],
    });

    expect(priced).toMatchObject({ ok: false, status: 422, code: 'pricing_failed' });
  });

  test('documents Ledger limitation: periods after end_date_time cost 0', async () => {
    const result = tempo();
    const tariff = result.data!;
    // Tariff days 2026-03-27 to 2026-04-02 (WHITE); the period ends at
    // 2026-04-03 06:00 local (CEST), which is end_date_time 04:00Z.
    expect(tariff.end_date_time).toBe('2026-04-03T04:00:00Z');
    // 05:00 → 07:00 local on 2026-04-03, split by hand at 06:00: the session
    // starts inside the window, so splitConstantPowerSession would refuse it.
    const session = {
      timeZone,
      currency: 'EUR',
      startDateTimeUtc: '2026-04-03T03:00:00Z',
      chargeCurve: [
        { duration_hours: 1, energy_kwh: 1, power_kw: 1 },
        { duration_hours: 1, energy_kwh: 1, power_kw: 1 },
      ],
    };

    const priced = await ledger.estimate({ tariff, ...session });
    // 1 kWh × 0.1200 (WHITE off-peak of tariff day 2026-04-02, 05:00-06:00)
    // + 1 kWh × 0 (06:00-07:00, after the period: no element matches)
    // = 0.1200
    expect(priced.ok && priced.total?.exclVat).toBe('0.1200');

    // Control: the Ledger does not stop at end_date_time once the session has
    // started. With the WHITE peak element's end_date moved past 2026-04-03,
    // the same session also pays 1 kWh × 0.1542 = 0.1200 + 0.1542 = 0.2742.
    const widened = {
      ...tariff,
      elements: tariff.elements.map((element) =>
        element.restrictions?.end_date === '2026-04-03'
          ? { ...element, restrictions: { ...element.restrictions, end_date: '2026-04-05' } }
          : element,
      ),
    };
    const control = await ledger.estimate({ tariff: widened, ...session });
    expect(control.ok && control.total?.exclVat).toBe('0.2742');
  });

  describe('Ledger lint of the exported tariffs', () => {
    test.each([
      ['Tempo over the real calendar', () => tempo()],
      [
        'HP/HC with off-peak 22:00-06:00',
        () =>
          project('synthetic-peak-off-peak', [], june, {
            subscribedPowerKva: '6',
            offPeakWindows: [{ start: '22:00', end: '06:00' }],
          }),
      ],
      ['BASE', () => project('synthetic-base', [], june)],
    ])('%s: no warning', async (_name, exported) => {
      const linted = await ledger.validateTariff(exported().data!);
      if (linted.ok && linted.warnings.length > 0) console.info(linted.warnings);

      expect(linted).toEqual({ ok: true, warnings: [] });
    });

    test('control: the lint reports an out-of-range time and an unknown field', async () => {
      const base = project('synthetic-base', [], june).data!;
      const broken = {
        ...base,
        unknown_field: 1,
        elements: [{ ...base.elements[0]!, restrictions: { start_time: '25:00' } }],
      };

      const linted = await ledger.validateTariff(broken);

      expect(linted).toEqual({
        ok: true,
        warnings: [
          {
            code: 'schema_warning',
            message: 'field is not part of the schema',
            path: '$.unknown_field',
          },
          {
            code: 'lint_warning',
            message: 'The value is not valid: input is out of range',
            path: '$.elements[0].restrictions.start_time',
          },
        ],
      });
    });
  });
});
