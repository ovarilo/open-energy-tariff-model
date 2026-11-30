import { describe, expect, test } from 'vite-plus/test';
import { basename } from 'node:path';
import { jsonFixturesIn, readJson, validateAgainst } from './support/fixtures.ts';

const minimalTariff = {
  id: 'example/6kVA',
  offer: 'example',
  currency: 'EUR',
  timeZone: 'Europe/Paris',
  priceBasis: 'TAX_INCLUDED',
  calendarDependencies: [],
  versions: [
    {
      id: 'example/6kVA@2026-08-01',
      effective: { from: '2026-08-01' },
      components: [
        {
          kind: 'ENERGY',
          id: 'energy-off-peak',
          pricePerKwh: '0.1356',
          applicability: { timeWindows: [{ start: '22:00', end: '24:00' }] },
        },
        { kind: 'FIXED', id: 'subscription', amount: '15.8317', period: 'MONTH' },
      ],
    },
  ],
  provenance: { format: 'synthetic', sourceId: 'example', licence: 'CC0-1.0' },
};

function withVersionComponent(component: object): object {
  const [version] = minimalTariff.versions;
  return { ...minimalTariff, versions: [{ ...version, components: [component] }] };
}

describe('tariff-definition schema', () => {
  test('accepts a minimal tariff definition', () => {
    const result = validateAgainst('tariff-definition', minimalTariff);
    expect(result.errors).toBe('No errors');
    expect(result.valid).toBe(true);
  });

  test.each([
    ['a price as a JSON number', { kind: 'FIXED', id: 'f', amount: 15.83, period: 'MONTH' }],
    ['a price with a decimal comma', { kind: 'FIXED', id: 'f', amount: '15,83', period: 'MONTH' }],
    [
      '24:00 as the start of a window',
      {
        kind: 'ENERGY',
        id: 'e',
        pricePerKwh: '0.1',
        applicability: { timeWindows: [{ start: '24:00', end: '24:00' }] },
      },
    ],
    [
      'an unknown applicability condition',
      { kind: 'ENERGY', id: 'e', pricePerKwh: '0.1', applicability: { weekdays: ['MONDAY'] } },
    ],
    ['an unknown component kind', { kind: 'POWER', id: 'p', amount: '1', period: 'MONTH' }],
  ])('rejects %s', (_label, component) => {
    expect(validateAgainst('tariff-definition', withVersionComponent(component)).valid).toBe(false);
  });

  test('rejects an unknown top-level property', () => {
    expect(validateAgainst('tariff-definition', { ...minimalTariff, taxes: [] }).valid).toBe(false);
  });

  test('rejects a version without components', () => {
    const [version] = minimalTariff.versions;
    const tariff = { ...minimalTariff, versions: [{ ...version, components: [] }] };
    expect(validateAgainst('tariff-definition', tariff).valid).toBe(false);
  });

  test('rejects a date that is not YYYY-MM-DD', () => {
    const [version] = minimalTariff.versions;
    const tariff = {
      ...minimalTariff,
      versions: [{ ...version, effective: { from: '01/08/2026' } }],
    };
    expect(validateAgainst('tariff-definition', tariff).valid).toBe(false);
  });

  const irFixtures = jsonFixturesIn('ir');

  test('finds the IR fixtures', () => {
    expect(irFixtures.length).toBe(6);
  });

  test.each(irFixtures.map((path) => [basename(path), path]))('accepts %s', (_name, path) => {
    const result = validateAgainst('tariff-definition', readJson(path));
    expect(result.errors).toBe('No errors');
    expect(result.valid).toBe(true);
  });
});

describe('calendar-observations schema', () => {
  const calendars = [...jsonFixturesIn('calendars'), ...jsonFixturesIn('calendars', 'synthetic')];

  test('finds the calendar fixtures', () => {
    expect(calendars.length).toBe(5);
  });

  test.each(calendars.map((path) => [basename(path), path]))('accepts %s', (_name, path) => {
    const result = validateAgainst('calendar-observations', readJson(path));
    expect(result.errors).toBe('No errors');
    expect(result.valid).toBe(true);
  });

  test('rejects a day key that is not a local date', () => {
    const observations = {
      calendar: 'FR_TEMPO',
      timeZone: 'Europe/Paris',
      days: { '2026-3-1': 'BLUE' },
      provenance: { format: 'synthetic', sourceId: 'x', licence: 'CC0-1.0' },
    };
    expect(validateAgainst('calendar-observations', observations).valid).toBe(false);
  });
});

describe('contract-parameters schema', () => {
  test('accepts off-peak windows that end at 24:00', () => {
    const parameters = {
      tariffId: 'synthetic-peak-off-peak/6kVA',
      subscribedPowerKva: '6',
      offPeakWindows: [
        { start: '00:00', end: '06:00' },
        { start: '22:00', end: '24:00' },
      ],
    };
    expect(validateAgainst('contract-parameters', parameters).valid).toBe(true);
  });

  test('rejects a window with an invalid time', () => {
    const parameters = { tariffId: 't', offPeakWindows: [{ start: '22:00', end: '25:00' }] };
    expect(validateAgainst('contract-parameters', parameters).valid).toBe(false);
  });
});

describe('research fixtures', () => {
  const research = jsonFixturesIn('research');

  test('finds the research fixtures', () => {
    expect(research.length).toBe(4);
  });

  test.each(research.map((path) => [basename(path), path]))(
    '%s is not a valid IR tariff definition',
    (_name, path) => {
      expect(validateAgainst('tariff-definition', readJson(path)).valid).toBe(false);
    },
  );
});
