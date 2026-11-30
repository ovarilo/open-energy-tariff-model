import { describe, expect, test } from 'vite-plus/test';
import type { CalendarObservations } from '../../src/domain/calendar.ts';
import { projectGladysTariffToOcpi221 } from '../../src/index.ts';
import { validateOcpiTariff221 } from '../../src/validation/ocpi/validate-tariff.ts';
import { readFixture } from '../support/fixtures.ts';

const gladysFile = readFixture('sources', 'gladys', 'contracts-v1.synthetic-6kva.json');
const calendar = (...segments: string[]) =>
  readFixture('calendars', ...segments) as CalendarObservations;
const tempoCalendar = calendar('fr-tempo-2026-03-22_2026-04-05.json');
const missingDayCalendar = calendar('synthetic', 'fr-tempo-missing-day-2026-03-25.json');

const ocpi = {
  countryCode: 'FR',
  partyId: 'OVA',
  tariffId: 'SYNTHETIC-PIPELINE',
  lastUpdated: '2026-11-30T00:00:00Z',
  vatRatePercent: '20',
};

/**
 * Tariff days 2026-03-27 to 2026-04-01 inclusive: RED, BLUE across the spring
 * DST change, RED, then WHITE on 2026-04-01.
 */
const tempoInput = {
  gladysFile,
  key: 'synthetic-tempo',
  kva: '6',
  calendars: [tempoCalendar],
  period: { fromTariffDay: '2026-03-27', toTariffDay: '2026-04-02' },
  ocpi,
};

const june = { fromTariffDay: '2026-06-10', toTariffDay: '2026-06-13' };

const codes = (result: { unmappedFeatures: readonly { code: string }[] }) =>
  [...new Set(result.unmappedFeatures.map((feature) => feature.code))].sort();

describe('projectGladysTariffToOcpi221', () => {
  test('projects Tempo over real observations as a valid PARTIAL tariff', () => {
    const result = projectGladysTariffToOcpi221(tempoInput);

    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual([
      'EXTERNAL_CALENDAR_DEPENDENCY',
      'FIXED_SUBSCRIPTION_CHARGE',
      'PRICE_PRECISION',
      'TAXES',
    ]);
    const tariff = result.data!;
    expect(validateOcpiTariff221(tariff, { timeZone: 'Europe/Paris' })).toEqual(
      expect.objectContaining({ valid: true }),
    );
    const components = tariff.elements.flatMap((element) => element.price_components);
    expect(components.every((component) => component.vat === 20)).toBe(true);
    // RED peak 0.6000 TTC / 1.2 = 0.5000.
    expect(tariff.elements).toContainEqual({
      price_components: [{ type: 'ENERGY', price: 0.5, vat: 20, step_size: 1 }],
      restrictions: {
        start_time: '06:00',
        end_time: '22:00',
        start_date: '2026-03-27',
        end_date: '2026-03-28',
      },
    });
    // RED off-peak 0.1560 TTC / 1.2 = 0.1300, carried into 00:00-06:00 of the
    // next date.
    expect(tariff.elements).toContainEqual({
      price_components: [{ type: 'ENERGY', price: 0.13, vat: 20, step_size: 1 }],
      restrictions: {
        start_time: '00:00',
        end_time: '06:00',
        start_date: '2026-03-28',
        end_date: '2026-03-29',
      },
    });
    // WHITE peak 0.1850 TTC / 1.2 = 0.154166... -> 0.1542 (PRICE_PRECISION).
    expect(tariff.elements).toContainEqual({
      price_components: [{ type: 'ENERGY', price: 0.1542, vat: 20, step_size: 1 }],
      restrictions: {
        start_time: '06:00',
        end_time: '22:00',
        start_date: '2026-04-01',
        end_date: '2026-04-02',
      },
    });
    expect(result.unmappedFeatures).toContainEqual(
      expect.objectContaining({
        code: 'PRICE_PRECISION',
        detail: expect.stringContaining('0.1850 / 1.2'),
      }),
    );
    expect(result.schedule?.tariffId).toBe('synthetic-tempo/6kVA');
    expect(result.schedule?.intervals.length).toBeGreaterThan(0);
  });

  test('stops with UNSUPPORTED on a missing Tempo colour and names the tariff day', () => {
    const result = projectGladysTariffToOcpi221({
      ...tempoInput,
      calendars: [missingDayCalendar],
      period: { fromTariffDay: '2026-03-24', toTariffDay: '2026-03-27' },
    });

    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.schedule).toBeUndefined();
    expect(result.warnings.some((warning) => warning.includes('Tariff day 2026-03-25'))).toBe(true);
    // Every resolution gap is reported, not only the first one.
    expect(result.warnings).toContainEqual(
      expect.stringMatching(/^MISSING_CALENDAR_VALUE at 2026-03-25T06:00.*Tariff day 2026-03-25/),
    );
  });

  test('keeps the import warnings when a later step is UNSUPPORTED', () => {
    const result = projectGladysTariffToOcpi221({
      ...tempoInput,
      calendars: [missingDayCalendar],
      period: { fromTariffDay: '2026-03-24', toTariffDay: '2026-03-27' },
    });

    expect(result.warnings[0]).toContain('Gladys key "synthetic-tempo"');
  });

  test('rejects HP/HC without contract parameters', () => {
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'synthetic-peak-off-peak',
      kva: '6',
      calendars: [],
      period: june,
      ocpi,
    });

    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(result.warnings.some((warning) => warning.includes('MISSING_CONTRACT_PARAMETER'))).toBe(
      true,
    );
  });

  test('projects HP/HC with contract off-peak windows as a valid PARTIAL tariff', () => {
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'synthetic-peak-off-peak',
      kva: '6',
      contract: { subscribedPowerKva: '6', offPeakWindows: [{ start: '22:00', end: '06:00' }] },
      calendars: [],
      period: june,
      ocpi,
    });

    expect(result.status).toBe('PARTIAL');
    expect(result.schedule?.tariffId).toBe('synthetic-peak-off-peak/6kVA');
    expect(validateOcpiTariff221(result.data!, { timeZone: 'Europe/Paris' }).valid).toBe(true);
  });

  test('projects BASE as single-price elements', () => {
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'synthetic-base',
      kva: '6',
      calendars: [],
      period: june,
      ocpi,
    });

    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toEqual(expect.arrayContaining(['FIXED_SUBSCRIPTION_CHARGE', 'TAXES']));
    expect(codes(result)).not.toContain('EXTERNAL_CALENDAR_DEPENDENCY');
    const prices = new Set(
      result.data!.elements.flatMap((element) =>
        element.price_components.map((component) => component.price),
      ),
    );
    expect(prices.size).toBe(1);
    expect(result.data!.elements.every((element) => element.price_components.length === 1)).toBe(
      true,
    );
  });

  test('is deterministic', () => {
    expect(JSON.stringify(projectGladysTariffToOcpi221(tempoInput))).toBe(
      JSON.stringify(projectGladysTariffToOcpi221(tempoInput)),
    );
  });

  test('never emits a FLAT component: the subscription is not a per-session fee', () => {
    const results = [
      projectGladysTariffToOcpi221(tempoInput),
      projectGladysTariffToOcpi221({
        ...tempoInput,
        key: 'synthetic-base',
        calendars: [],
        period: june,
      }),
    ];
    for (const result of results) {
      const types = result.data!.elements.flatMap((element) =>
        element.price_components.map((component) => component.type),
      );
      expect(types.length).toBeGreaterThan(0);
      expect(types).not.toContain('FLAT');
    }
  });

  test.each([null, 'not a file', {}, { 'synthetic-tempo': { '6': [{ price: 'x' }] } }])(
    'returns UNSUPPORTED on malformed Gladys input %j without throwing',
    (malformed) => {
      const result = projectGladysTariffToOcpi221({ ...tempoInput, gladysFile: malformed });

      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings.length).toBeGreaterThan(0);
    },
  );
});
