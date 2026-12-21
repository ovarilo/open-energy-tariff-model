// Repository fixtures and edge cases checked against the Open Energy Tariff Model
// 0.1 schemas (`spec/schemas/0.1`). The conformance cases of the specification
// run in tests/validation/pivot-validate-document.test.ts.
import { describe, expect, test } from 'vite-plus/test';
import { basename, join } from 'node:path';
import { calendarFixtureSnapshot, type CalendarFixture } from '../scripts/calendar-fixture.ts';
import { validatePivotDocument } from '../src/index.ts';
import { jsonFilesIn, jsonFixturesIn, readJson, repositoryRoot } from './support/fixtures.ts';

const minimalPlan = {
  specVersion: '0.1',
  id: 'example',
  name: 'example',
  currency: 'EUR',
  timeZone: 'Europe/Paris',
  priceBasis: 'TAX_INCLUDED',
  calendarReferences: [],
  versions: [
    {
      id: 'example@2026-08-01',
      effective: { from: '2026-08-01' },
      componentGroups: [
        {
          id: 'energy',
          composition: 'EXCLUSIVE',
          elements: [{ id: 'energy', priceComponents: [{ dimension: 'ENERGY', price: '0.1000' }] }],
        },
      ],
    },
  ],
  provenance: { format: 'synthetic', sourceId: 'example', licence: 'CC0-1.0' },
};

function withVersion(changes: object): object {
  const [version] = minimalPlan.versions;
  return { ...minimalPlan, versions: [{ ...version, ...changes }] };
}

describe('tariff-plan schema', () => {
  test('accepts the minimal plan these cases derive from', () => {
    expect(validatePivotDocument('tariff-plan', minimalPlan).ok).toBe(true);
  });

  test('rejects an unknown element condition', () => {
    const plan = withVersion({
      componentGroups: [
        {
          id: 'energy',
          composition: 'EXCLUSIVE',
          elements: [
            {
              id: 'energy',
              conditions: { weekdays: ['MONDAY'] },
              priceComponents: [{ dimension: 'ENERGY', price: '0.1000' }],
            },
          ],
        },
      ],
    });
    expect(validatePivotDocument('tariff-plan', plan).ok).toBe(false);
  });

  test('rejects an effective date that is not YYYY-MM-DD', () => {
    const plan = withVersion({ effective: { from: '01/08/2026' } });
    expect(validatePivotDocument('tariff-plan', plan).ok).toBe(false);
  });
});

describe('contract schema', () => {
  const withOffPeakEnd = (end: string) => ({
    specVersion: '0.1',
    tariffPlanId: 'example',
    parameters: { subscribedPowerKva: '6', offPeakWindows: [{ start: '22:00', end }] },
  });

  test('accepts an off-peak window that ends at 24:00', () => {
    expect(validatePivotDocument('contract', withOffPeakEnd('24:00')).ok).toBe(true);
  });

  test('rejects a window with an invalid time', () => {
    expect(validatePivotDocument('contract', withOffPeakEnd('25:00')).ok).toBe(false);
  });
});

describe('calendar fixtures as calendar observation snapshots', () => {
  const calendars = [...jsonFixturesIn('calendars'), ...jsonFixturesIn('calendars', 'synthetic')];
  const retrievedAt = '2026-12-01T00:00:00Z';
  const snapshotOf = (path: string) => ({
    specVersion: '0.1',
    ...calendarFixtureSnapshot(readJson(path) as CalendarFixture, { retrievedAt }),
  });

  test('finds the calendar fixtures', () => {
    expect(calendars.length).toBe(5);
  });

  test.each(calendars.map((path) => [basename(path), path]))('accepts %s', (_name, path) => {
    const result = validatePivotDocument('calendar-observation-snapshot', snapshotOf(path));
    expect(result.ok ? [] : result.errors).toEqual([]);
  });

  test('rejects a tariff day that is not a local date', () => {
    const [first] = calendars;
    const snapshot = snapshotOf(first!);
    const [day] = snapshot.days;
    const withTariffDay = (tariffDay: string) => ({ ...snapshot, days: [{ ...day, tariffDay }] });
    expect(
      validatePivotDocument('calendar-observation-snapshot', withTariffDay(day!.tariffDay)).ok,
    ).toBe(true);
    expect(
      validatePivotDocument('calendar-observation-snapshot', withTariffDay('2026-3-1')).ok,
    ).toBe(false);
  });
});

describe('research fixtures', () => {
  const research = jsonFixturesIn('research');

  test('finds the research fixtures', () => {
    expect(research.length).toBe(4);
  });

  test.each(research.map((path) => [basename(path), path]))(
    '%s is not a valid tariff plan',
    (_name, path) => {
      expect(validatePivotDocument('tariff-plan', readJson(path)).ok).toBe(false);
    },
  );
});

describe('schema patterns', () => {
  /** Every `pattern` string of a JSON value, with its JSON Pointer. */
  function patternsOf(value: unknown, path = ''): (readonly [string, string])[] {
    if (Array.isArray(value)) return value.flatMap((item, i) => patternsOf(item, `${path}/${i}`));
    if (typeof value !== 'object' || value === null) return [];
    return Object.entries(value).flatMap(([key, item]) =>
      key === 'pattern' && typeof item === 'string'
        ? [[`${path}/pattern`, item] as const]
        : patternsOf(item, `${path}/${key}`),
    );
  }

  const schemas = jsonFilesIn(join(repositoryRoot, 'spec', 'schemas', '0.1'));
  const patterns = schemas.flatMap((path) =>
    patternsOf(readJson(path)).map(([pointer, pattern]) => [
      `${basename(path)}#${pointer}`,
      pattern,
    ]),
  );

  test('finds the patterns of the 0.1 schemas', () => {
    expect(patterns.length).toBeGreaterThan(0);
  });

  // `\d` is ASCII in ECMA-262 but matches every Unicode digit in other
  // dialects (Python `re`, for one); `[0-9]` reads the same everywhere (§3.2).
  test.each(patterns)('%s spells digits as [0-9], never \\d', (_where, pattern) => {
    expect(pattern).not.toContain('\\d');
  });
});
