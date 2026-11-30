import { describe, expect, test } from 'vite-plus/test';
import type { CalendarObservations } from '../../src/domain/calendar.ts';
import { projectGladysTariffToOcpi221 } from '../../src/index.ts';
import { validateOcpiTariff221 } from '../../src/validation/ocpi/validate-tariff.ts';
import { readFixture } from '../support/fixtures.ts';

const gladysFile = readFixture('sources', 'gladys', 'contracts-v1.edf-6kva.json');
const calendar = (...segments: string[]) =>
  readFixture('calendars', ...segments) as CalendarObservations;
const tempoCalendar = calendar('fr-tempo-2026-03-22_2026-04-05.json');
const missingDayCalendar = calendar('synthetic', 'fr-tempo-missing-day-2026-03-25.json');

const ocpi = {
  countryCode: 'FR',
  partyId: 'OVA',
  tariffId: 'EDF-PIPELINE',
  lastUpdated: '2026-11-30T00:00:00Z',
  vatRatePercent: '20',
};

/** Tariff days 2026-03-27 to 2026-03-30 inclusive. */
const tempoInput = {
  gladysFile,
  key: 'edf-tempo',
  kva: '6',
  calendars: [tempoCalendar],
  period: { fromTariffDay: '2026-03-27', toTariffDay: '2026-03-31' },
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
    // RED peak 0.7060 TTC / 1.2 = 0.58833... -> 0.5883.
    expect(tariff.elements).toContainEqual({
      price_components: [{ type: 'ENERGY', price: 0.5883, vat: 20, step_size: 1 }],
      restrictions: {
        start_time: '06:00',
        end_time: '22:00',
        start_date: '2026-03-27',
        end_date: '2026-03-28',
      },
    });
    // RED off-peak 0.1575 TTC / 1.2 = 0.13125 -> 0.1312 (half-even), carried
    // into 00:00-06:00 of the next date.
    expect(tariff.elements).toContainEqual({
      price_components: [{ type: 'ENERGY', price: 0.1312, vat: 20, step_size: 1 }],
      restrictions: {
        start_time: '00:00',
        end_time: '06:00',
        start_date: '2026-03-28',
        end_date: '2026-03-29',
      },
    });
    expect(result.schedule?.tariffId).toBe('edf-tempo/6kVA');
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

    expect(result.warnings[0]).toContain('Gladys key "edf-tempo"');
  });

  test('rejects HP/HC without contract parameters', () => {
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'edf-peak-off-peak',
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
      key: 'edf-peak-off-peak',
      kva: '6',
      contract: { subscribedPowerKva: '6', offPeakWindows: [{ start: '22:00', end: '06:00' }] },
      calendars: [],
      period: june,
      ocpi,
    });

    expect(result.status).toBe('PARTIAL');
    expect(result.schedule?.tariffId).toBe('edf-peak-off-peak/6kVA');
    expect(validateOcpiTariff221(result.data!, { timeZone: 'Europe/Paris' }).valid).toBe(true);
  });

  test('projects BASE as single-price elements', () => {
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'edf-base',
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
      projectGladysTariffToOcpi221({ ...tempoInput, key: 'edf-base', calendars: [], period: june }),
    ];
    for (const result of results) {
      const types = result.data!.elements.flatMap((element) =>
        element.price_components.map((component) => component.type),
      );
      expect(types.length).toBeGreaterThan(0);
      expect(types).not.toContain('FLAT');
    }
  });

  test.each([null, 'not a file', {}, { 'edf-tempo': { '6': [{ price: 'x' }] } }])(
    'returns UNSUPPORTED on malformed Gladys input %j without throwing',
    (malformed) => {
      const result = projectGladysTariffToOcpi221({ ...tempoInput, gladysFile: malformed });

      expect(result.status).toBe('UNSUPPORTED');
      expect(result.data).toBeUndefined();
      expect(result.warnings.length).toBeGreaterThan(0);
    },
  );
});
