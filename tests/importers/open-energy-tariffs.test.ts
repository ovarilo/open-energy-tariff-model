import { Decimal } from 'decimal.js';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { calendarFixtureSnapshot, type CalendarFixture } from '../../scripts/calendar-fixture.ts';
import {
  OPEN_ENERGY_TARIFFS_EXTENSION,
  OPEN_ENERGY_TARIFFS_V1_FORMAT,
  importOpenEnergyTariffsEntry,
  openEnergyTariffsIndexSnapshotIssues,
  openEnergyTariffsReportSource,
  planContentHash,
  resolvePlan,
  toConversionReport,
  validatePivotSemantics,
  versionContentHash,
  type ConversionResult,
  type PlanResolutionRequest,
  type PriceIndexSnapshot,
  type ResolvedScheduleDocument,
  type TariffPlan,
  type TariffPlanVersion,
} from '../../src/index.ts';
import { exampleDir, readFixture, readJson } from '../support/fixtures.ts';
import { consumer, edited, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

/** Upstream commit the fixtures mirror. */
const REVISION = '2c18d5bfc0e0cfdf7d0882b05e1f07e1265c42b7';

const upstream = (name: string) =>
  readFixture('sources', 'open-energy-tariffs', 'upstream', `${name}.json`);
const synthetic = (name: string) =>
  readFixture('sources', 'open-energy-tariffs', 'synthetic', `${name}.synthetic.json`);

const ontario = () => upstream('ca-on-ontario-oeb-rpp-time-of-use-winter');
const danish = () => synthetic('dk-network-tou');
const alabama = () => upstream('us-al-alabama-power-co-family-dwelling-service');

type Entry = { meta: Record<string, unknown>; tariff: Record<string, unknown> };

const importEntry = (entry: unknown) =>
  importOpenEnergyTariffsEntry(entry, { priceBasis: 'TAX_EXCLUDED', revision: REVISION });

function planOf(result: ConversionResult<TariffPlan>): TariffPlan {
  if (result.data === undefined) throw new Error(`no plan: ${result.warnings.join('; ')}`);
  return result.data;
}

/** The report of `result`, schema-valid, with the plan semantically valid. */
function checked(entry: unknown, result: ConversionResult<TariffPlan>) {
  const report = toConversionReport(result, openEnergyTariffsReportSource(entry, REVISION));
  schemaValid('conversion-report', report);
  if (result.data !== undefined) {
    schemaValid('tariff-plan', result.data);
    expect(validatePivotSemantics({ plan: result.data, report }, consumer)).toEqual([]);
  }
  return report;
}

const codes = (result: ConversionResult<unknown>) => [
  ...(result.classifiedWarnings ?? []).map((f) => `${f.category}:${f.code}`),
  ...result.unmappedFeatures.map((f) => `${f.category}:${f.code}`),
];

function resolvedData(plan: TariffPlan, from: string, to: string): ResolvedScheduleDocument {
  const result = resolvePlan({
    plan,
    observations: [],
    period: { fromTariffDay: from, toTariffDay: to },
  });
  if (result.data === undefined) throw new Error(`not resolved: ${result.warnings.join('; ')}`);
  return result.data;
}

/** `date start-end price` per interval, `date start-end reason` per gap. */
function resolved(plan: TariffPlan, from: string, to: string): string[] {
  const { intervals, gaps } = resolvedData(plan, from, to);
  return [
    ...intervals.map((i) => `${i.date} ${i.startTime}-${i.endTime} ${i.pricePerKwh}`),
    ...gaps.map((g) => `${g.start.slice(0, 16)}/${g.end.slice(11, 16)} ${g.reason}`),
  ];
}

const version = (plan: TariffPlan): TariffPlanVersion => plan.versions[0]!;

describe('a CC0 Canadian time-of-use entry (upstream file, CAD)', () => {
  const result = importEntry(ontario());
  const plan = planOf(result);

  test('maps identity, currency, zone and provider from meta', () => {
    expect(result.status).toBe('PARTIAL');
    expect(plan).toMatchObject({
      specVersion: '0.1',
      id: 'ca-on-ontario-oeb-rpp-time-of-use-winter',
      name: 'RPP Time-of-Use (winter)',
      provider: { name: 'Ontario OEB (RPP)' },
      currency: 'CAD',
      timeZone: 'America/Toronto',
      priceBasis: 'TAX_EXCLUDED',
      calendarReferences: [],
    });
    expect(plan.provenance).toMatchObject({
      format: OPEN_ENERGY_TARIFFS_V1_FORMAT,
      sourceId: 'ca-on-ontario-oeb-rpp-time-of-use-winter',
      licence: 'CC0-1.0',
    });
    expect(plan.provenance.attribution).toBeUndefined();
    checked(ontario(), result);
  });

  test('paints each band per day set into one EXCLUSIVE energy group', () => {
    expect(version(plan).componentGroups).toEqual([
      {
        id: 'energy-group',
        composition: 'EXCLUSIVE',
        elements: [
          {
            id: 'import-off-weekday',
            conditions: {
              daysOfWeek: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
              timeWindows: [
                { start: '00:00', end: '07:00' },
                { start: '19:00', end: '24:00' },
              ],
            },
            priceComponents: [{ dimension: 'ENERGY', price: '0.087' }],
          },
          {
            id: 'import-on-weekday',
            conditions: {
              daysOfWeek: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
              timeWindows: [
                { start: '07:00', end: '11:00' },
                { start: '17:00', end: '19:00' },
              ],
            },
            priceComponents: [{ dimension: 'ENERGY', price: '0.203' }],
          },
          {
            id: 'import-mid-weekday',
            conditions: {
              daysOfWeek: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
              timeWindows: [{ start: '11:00', end: '17:00' }],
            },
            priceComponents: [{ dimension: 'ENERGY', price: '0.122' }],
          },
          {
            id: 'import-off-weekend',
            conditions: {
              daysOfWeek: ['SATURDAY', 'SUNDAY'],
              timeWindows: [{ start: '00:00', end: '24:00' }],
            },
            priceComponents: [{ dimension: 'ENERGY', price: '0.087' }],
          },
        ],
      },
    ]);
  });

  test('reports that its winter-only schedule is applied all year', () => {
    // The entry is the Nov-Apr schedule; only its id, name and notes say so.
    expect(result.unmappedFeatures).toEqual([
      expect.objectContaining({
        code: 'PRICING_RESTRICTION',
        category: 'UNSUPPORTED_FEATURE',
        path: '/meta/id',
      }),
    ]);
    expect(result.unmappedFeatures[0]!.detail).toContain('winter');
  });

  test.each([
    ['ca-on-ontario-oeb-rpp-time-of-use-summer', true],
    ['winter-saver', true],
    ['ch-winterthur-standard', false],
    ['us-summerville-flat', false],
  ])('a season token in meta.id (%s) is reported: %s', (id, reported) => {
    const entry = edited(ontario() as Entry, (e) => {
      e.meta.id = id;
    });
    const found = importEntry(entry).unmappedFeatures.map((f) => f.code);
    expect(found.includes('PRICING_RESTRICTION')).toBe(reported);
  });

  test('assumes the version applies since always, as upstream reads a missing validFrom', () => {
    expect(version(plan)).toMatchObject({
      id: 'ca-on-ontario-oeb-rpp-time-of-use-winter@open',
      effective: {},
    });
    expect(codes(result).filter((code) => code.includes('VALID_FROM'))).toEqual([]);
    expect(codes(result)).toContain('ASSUMPTION:PRICE_BASIS_FROM_CALLER');
  });

  test('is LOSSLESS with the caller’s tax basis, an assumption that sets no price (ADR 0004)', () => {
    // The caller states the basis; the importer guesses nothing (ADR 0004, §12.3).
    const entry = edited(danish() as Entry, () => undefined);
    const result = importEntry(entry);
    expect(result.status).toBe('LOSSLESS');
    expect(result.unmappedFeatures).toEqual([]);
    expect(codes(result)).toEqual([
      'ASSUMPTION:PRICE_BASIS_FROM_CALLER',
      'ASSUMPTION:DECIMAL_FROM_JSON_NUMBER',
      'LICENSING:ATTRIBUTION_REQUIRED',
    ]);
    checked(entry, result);
  });

  test('resolves a weekday and a weekend day as the schedule states', () => {
    // 2026-12-11 is a Friday.
    expect(resolved(plan, '2026-12-11', '2026-12-13')).toEqual([
      '2026-12-11 00:00-07:00 0.087',
      '2026-12-11 07:00-11:00 0.203',
      '2026-12-11 11:00-17:00 0.122',
      '2026-12-11 17:00-19:00 0.203',
      '2026-12-11 19:00-24:00 0.087',
      '2026-12-12 00:00-24:00 0.087',
    ]);
  });

  test('carries band labels and the unmapped meta in a non-required extension', () => {
    expect(plan.requiredExtensions).toBeUndefined();
    const extension = plan.extensions?.[OPEN_ENERGY_TARIFFS_EXTENSION] as Record<string, unknown>;
    expect(extension).toMatchObject({
      meta: {
        country: 'CA',
        region: 'ON',
        source: 'manual',
        sourceUrl: 'https://www.oeb.ca/consumer-information-and-protection/electricity-rates',
        updated: '2026-06-21',
        verified: false,
        coverage: { national: true },
      },
      importBands: [
        { id: 'on', name: 'On-peak', role: 'peak', rate: 0.203 },
        { id: 'mid', name: 'Mid-peak', role: 'peak', rate: 0.122 },
        { id: 'off', name: 'Off-peak', role: 'offpeak', rate: 0.087 },
      ],
    });
    expect(plan.provenance.notes).toContain(`Upstream revision ${REVISION}.`);
    expect(plan.provenance.notes?.some((note) => note.includes('Rates APPROXIMATE'))).toBe(true);
  });
});

describe('a CC-BY-4.0 Danish network tariff (synthetic, mirrors the Cerius entry, DKK)', () => {
  const result = importEntry(danish());
  const plan = planOf(result);

  test('keeps validFrom as the version start and names the licence with its attribution', () => {
    expect(result.status).toBe('LOSSLESS');
    expect(plan.currency).toBe('DKK');
    expect(version(plan)).toMatchObject({
      id: 'dk-synthetic-net-nettarif-c@2026-10-01',
      effective: { from: '2026-10-01' },
    });
    expect(plan.provenance.licence).toBe('CC-BY-4.0');
    expect(plan.provenance.attribution).toContain('Synthetic Net');
    expect(plan.provenance.attribution).toContain('https://example.org/synthetic-net/nettarif-c');
    expect(codes(result)).toContain('LICENSING:ATTRIBUTION_REQUIRED');
    const report = checked(danish(), result);
    expect(report.source).toEqual({
      format: OPEN_ENERGY_TARIFFS_V1_FORMAT,
      sourceId: 'dk-synthetic-net-nettarif-c',
      revision: REVISION,
      licence: 'CC-BY-4.0',
    });
  });

  test('omits daysOfWeek when an interval applies to every day', () => {
    const [group] = version(plan).componentGroups;
    expect(group!.elements.map((e) => [e.id, e.conditions])).toEqual([
      ['import-b1-all', { timeWindows: [{ start: '00:00', end: '06:00' }] }],
      [
        'import-b2-all',
        {
          timeWindows: [
            { start: '06:00', end: '17:00' },
            { start: '21:00', end: '24:00' },
          ],
        },
      ],
      ['import-b3-all', { timeWindows: [{ start: '17:00', end: '21:00' }] }],
    ]);
  });

  test('resolves to the upstream rates, decimal for decimal', () => {
    expect(resolved(plan, '2026-12-08', '2026-12-09')).toEqual([
      '2026-12-08 00:00-06:00 0.12215',
      '2026-12-08 06:00-17:00 0.36452',
      '2026-12-08 17:00-21:00 1.09356',
      '2026-12-08 21:00-24:00 0.36452',
    ]);
  });
});

describe('a CC0 US URDB entry (upstream file, USD)', () => {
  const result = importEntry(alabama());
  const plan = planOf(result);

  test('prices the daily supply charge as a DAY subscription in its own group', () => {
    expect(result.status).toBe('LOSSLESS');
    expect(plan.currency).toBe('USD');
    expect(version(plan).componentGroups[1]).toEqual({
      id: 'supply-group',
      composition: 'EXCLUSIVE',
      elements: [
        {
          id: 'supply',
          priceComponents: [{ dimension: 'SUBSCRIPTION', price: '0.48127', period: 'DAY' }],
        },
      ],
    });
    checked(alabama(), result);
  });

  test('keeps a band that no interval uses in the extension, not as an element', () => {
    expect(version(plan).componentGroups[0]!.elements.map((e) => e.id)).toEqual(['import-p0-all']);
    const extension = plan.extensions?.[OPEN_ENERGY_TARIFFS_EXTENSION] as {
      importBands: unknown[];
    };
    expect(extension.importBands).toContainEqual({ id: 'p1', name: 'Period 2', rate: 0.10751 });
  });
});

describe('a French regulated tariff (synthetic, mirrors the EDF Tarif Bleu HP/HC entry)', () => {
  const entry = synthetic('fr-regulated-hp-hc-6-kva');
  const result = importEntry(entry);
  const plan = planOf(result);

  test('splits the 22:00-06:00 interval at midnight and reports the "other" licence', () => {
    expect(version(plan).componentGroups[0]!.elements[0]).toEqual({
      id: 'import-hc-all',
      conditions: {
        timeWindows: [
          { start: '00:00', end: '06:00' },
          { start: '22:00', end: '24:00' },
        ],
      },
      priceComponents: [{ dimension: 'ENERGY', price: '0.15' }],
    });
    expect(plan.provenance.licence).not.toBe('other');
    expect(plan.provenance.licence).toContain('notes');
    expect(codes(result)).toContain('LICENSING:LICENCE_NOT_OPEN');
    expect(result.status).toBe('LOSSLESS');
    checked(entry, result);
  });
});

describe('one band painted under several day sets (#144)', () => {
  const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
  const withSchedule = (schedule: Record<string, unknown>[]) =>
    edited(synthetic('fr-regulated-hp-hc-6-kva') as Entry, (e) => {
      (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule = schedule;
    });
  const elements = (plan: TariffPlan) =>
    version(plan).componentGroups[0]!.elements.map((e) => [e.id, e.conditions]);

  test('off-peak every night and all weekend is one price, not an overlap', () => {
    const entry = withSchedule([
      { days: 'all', from: '22:00', to: '06:00', band: 'hc' },
      { days: WEEKDAYS, from: '06:00', to: '22:00', band: 'hp' },
      { days: ['sat', 'sun'], from: '00:00', to: '24:00', band: 'hc' },
    ]);
    const result = importEntry(entry);
    expect(codes(result)).not.toContain('UNSUPPORTED_FEATURE:OVERLAPPING_INTERVALS');
    expect(result.status).toBe('LOSSLESS');
    const plan = planOf(result);
    expect(elements(plan)).toEqual([
      [
        'import-hc-weekday',
        {
          daysOfWeek: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
          timeWindows: [
            { start: '00:00', end: '06:00' },
            { start: '22:00', end: '24:00' },
          ],
        },
      ],
      [
        'import-hc-weekend',
        { daysOfWeek: ['SATURDAY', 'SUNDAY'], timeWindows: [{ start: '00:00', end: '24:00' }] },
      ],
      [
        'import-hp-weekday',
        {
          daysOfWeek: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'],
          timeWindows: [{ start: '06:00', end: '22:00' }],
        },
      ],
    ]);
    // 2026-12-11 is a Friday: weekday night and day, then a whole Saturday at the hc rate.
    expect(resolved(plan, '2026-12-11', '2026-12-13')).toEqual([
      '2026-12-11 00:00-06:00 0.15',
      '2026-12-11 06:00-22:00 0.2',
      '2026-12-11 22:00-24:00 0.15',
      '2026-12-12 00:00-24:00 0.15',
    ]);
    checked(entry, result);
  });

  test('windows of one band that touch or overlap merge into one', () => {
    for (const weekend of [
      { from: '06:00', to: '22:00' },
      { from: '05:00', to: '23:00' },
    ]) {
      const entry = withSchedule([
        { days: 'all', from: '22:00', to: '06:00', band: 'hc' },
        { days: WEEKDAYS, from: '06:00', to: '22:00', band: 'hp' },
        { days: ['sat', 'sun'], ...weekend, band: 'hc' },
      ]);
      const result = importEntry(entry);
      expect(codes(result)).not.toContain('UNSUPPORTED_FEATURE:OVERLAPPING_INTERVALS');
      expect(elements(planOf(result))[1]).toEqual([
        'import-hc-weekend',
        { daysOfWeek: ['SATURDAY', 'SUNDAY'], timeWindows: [{ start: '00:00', end: '24:00' }] },
      ]);
      checked(entry, result);
    }
  });

  test('days with the same windows of one band regroup into one element', () => {
    const entry = withSchedule([
      { days: WEEKDAYS, from: '22:00', to: '06:00', band: 'hc' },
      { days: 'all', from: '06:00', to: '22:00', band: 'hp' },
      { days: ['sat', 'sun'], from: '22:00', to: '06:00', band: 'hc' },
    ]);
    const result = importEntry(entry);
    expect(elements(planOf(result)).map(([id]) => id)).toEqual(['import-hc-all', 'import-hp-all']);
    checked(entry, result);
  });
});

describe('feed-in (export) rates', () => {
  const withExport = (structure: unknown) =>
    edited(synthetic('fr-regulated-hp-hc-6-kva') as Entry, (e) => {
      e.tariff.export = structure;
    });
  const feedIn = (entry: unknown) =>
    version(planOf(importEntry(entry))).componentGroups.find((g) => g.id === 'feed-in-group');

  test('a rate paid to the customer is a negative price, and zero has no sign', () => {
    for (const [flatRate, price] of [
      [0.04, '-0.04'],
      [0, '0'],
    ] as const) {
      const entry = withExport({ flatRate });
      checked(entry, importEntry(entry));
      expect(feedIn(entry)).toEqual({
        id: 'feed-in-group',
        composition: 'EXCLUSIVE',
        elements: [
          { id: 'export-flat', priceComponents: [{ dimension: 'FEED_IN_ENERGY', price }] },
        ],
      });
    }
  });

  test('a flat export beside a time-of-use import keeps the entry LOSSLESS', () => {
    expect(importEntry(withExport({ flatRate: 0.04 })).status).toBe('LOSSLESS');
  });

  test('bands resolve on their own windows, and their labels travel in the extension', () => {
    const bands = [
      { id: 'noon', name: 'Noon', rate: 0.01 },
      { id: 'rest', name: 'Rest', rate: 0.05 },
    ];
    const entry = withExport({
      bands,
      schedule: [
        { days: 'all', from: '11:00', to: '14:00', band: 'noon' },
        { days: 'all', from: '14:00', to: '11:00', band: 'rest' },
      ],
    });
    const result = importEntry(entry);
    checked(entry, result);
    const plan = planOf(result);
    const schedule = resolvePlan({
      plan,
      dimension: 'FEED_IN_ENERGY',
      observations: [],
      period: { fromTariffDay: '2026-12-11', toTariffDay: '2026-12-12' },
    }).data!;
    expect(schedule.intervals.map((i) => [i.startTime, i.pricePerKwh])).toEqual([
      ['00:00', '-0.05'],
      ['11:00', '-0.01'],
      ['14:00', '-0.05'],
    ]);
    expect(Object.values(plan.extensions!)[0]).toMatchObject({ exportBands: bands });
  });

  test.each([
    ['with no rate at all', {}],
    ['with tiers', { bands: [{ id: 'a', name: 'A', rate: 0.1, tiers: [{ rate: 0.1 }] }] }],
    ['with a negative rate', { flatRate: -0.1 }],
    [
      'that reads a calendar the entry does not declare',
      {
        bands: [{ id: 'a', name: 'A', rate: 0.1 }],
        schedule: [
          {
            days: 'all',
            from: '00:00',
            to: '24:00',
            band: 'a',
            dayType: { calendar: 'x', value: 'y' },
          },
        ],
      },
    ],
  ])('a structure %s is dropped with a finding, the import prices kept', (_name, structure) => {
    const entry = withExport(structure);
    const result = importEntry(entry);
    checked(entry, result);
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures).toEqual([
      expect.objectContaining({ code: 'OTHER', source: 'tariff.export' }),
    ]);
    expect(feedIn(entry)).toBeUndefined();
    expect(version(planOf(result)).componentGroups[0]!.id).toBe('energy-group');
  });

  const priceOn = (
    plan: TariffPlan,
    date: string,
    observations: PlanResolutionRequest['observations'] = [],
  ) =>
    resolvePlan({
      plan,
      dimension: 'FEED_IN_ENERGY',
      observations,
      period: {
        fromTariffDay: date,
        toTariffDay: Temporal.PlainDate.from(date).add({ days: 1 }).toString(),
      },
    }).data!.intervals.map((i) => i.pricePerKwh);
  const allDay = [{ days: 'all', from: '00:00', to: '24:00', band: 'a' }];
  const seasonal = (seasonRates: object) =>
    edited(
      withExport({
        bands: [{ id: 'a', name: 'A', rate: 0.05, seasonRates }],
        schedule: allDay,
      }) as Entry,
      (e) => {
        e.tariff.seasons = [
          { id: 'summer', name: 'Summer', from: 10, to: 2 },
          { id: 'march', name: 'March', from: 2, to: 2 },
        ];
      },
    );

  test('season rates are negated too, each in its months', () => {
    const entry = seasonal({ summer: 0.08 });
    const result = importEntry(entry);
    checked(entry, result);
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toContain('ASSUMPTION:SEASON_END_MONTH_INCLUDED');
    const plan = planOf(result);
    expect(feedIn(entry)!.elements.map((e) => e.id)).toEqual([
      'export-a-summer-all',
      'export-a-all',
    ]);
    expect(
      ['2026-10-31', '2026-11-01', '2027-03-31', '2027-04-01'].map((d) => priceOn(plan, d)),
    ).toEqual([['-0.05'], ['-0.08'], ['-0.08'], ['-0.05']]);
  });

  test.each([
    ['UNKNOWN_SEASON', { winter: 0.08 }],
    ['OVERLAPPING_SEASONS', { summer: 0.08, march: 0.07 }],
  ])('%s on the export side drops the export only', (code, rates) => {
    const entry = seasonal(rates);
    const result = importEntry(entry);
    checked(entry, result);
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures.map((f) => f.detail)).toEqual([expect.stringContaining(code)]);
    // The assumption on seasons speaks of a structure that is not in the plan.
    expect(codes(result)).not.toContain('ASSUMPTION:SEASON_END_MONTH_INCLUDED');
    expect(feedIn(entry)).toBeUndefined();
  });

  test('a calendar that the import reads also selects the feed-in price', () => {
    const colours = { BLUE: 0.01, WHITE: 0.02, RED: 0.03 };
    const entry = edited(synthetic('fr-tempo-6-kva') as Entry, (e) => {
      const [calendar] = e.tariff.calendars as { id: string; values: string[] }[];
      e.tariff.export = {
        bands: calendar!.values.map((id, i) => ({ id, name: id, rate: Object.values(colours)[i] })),
        schedule: calendar!.values.map((value) => ({
          days: 'all',
          from: '00:00',
          to: '24:00',
          band: value,
          dayType: { calendar: calendar!.id, values: [value] },
        })),
      };
    });
    const result = importEntry(entry);
    checked(entry, result);
    const plan = planOf(result);
    const values = feedIn(entry)!.elements.map((e) => [
      e.conditions!.calendarValue!.value,
      e.priceComponents[0]!.price,
    ]);
    expect(Object.fromEntries(values)).toEqual({ BLUE: '-0.01', WHITE: '-0.02', RED: '-0.03' });
    // 2026-03-23 is a RED day.
    const red = calendarFixtureSnapshot(
      readFixture('calendars', 'fr-tempo-2026-03-22_2026-04-05.json') as CalendarFixture,
      { retrievedAt: '2026-01-01T00:00:00+01:00' },
    );
    expect(new Set(priceOn(plan, '2026-03-23', [red]))).toEqual(new Set(['-0.03']));
    expect(priceOn(plan, '2026-03-23')).toEqual([]);
  });

  test('an export that is not an object refuses the entry', () => {
    expect(importEntry(withExport('none')).status).toBe('UNSUPPORTED');
  });
});

describe('an AU CDR entry (synthetic) with export, controlled load and a 07:00-07:00 interval', () => {
  const entry = synthetic('au-cdr-business-tou');
  const result = importEntry(entry);
  const plan = planOf(result);

  test('is PARTIAL: controlled load is reported, import and export prices are kept', () => {
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures).toEqual([
      expect.objectContaining({
        code: 'OTHER',
        category: 'UNSUPPORTED_FEATURE',
        path: '/tariff/controlledLoad',
      }),
    ]);
    checked(entry, result);
  });

  test('reads from == to as a whole day, as the upstream SDK does, and says so', () => {
    expect(codes(result)).toContain('ASSUMPTION:EQUAL_BOUNDS_WHOLE_DAY');
    const weekend = version(plan).componentGroups[0]!.elements.find(
      (e) => e.id === 'import-off-peak-weekend',
    );
    expect(weekend?.conditions?.timeWindows).toEqual([{ start: '00:00', end: '24:00' }]);
  });

  test('carries the AER attribution that the CDR terms require', () => {
    expect(plan.provenance.attribution).toContain('Australian Energy Regulator');
    expect(plan.provenance.licence).toContain('CDR');
    expect(codes(result)).toContain('LICENSING:ATTRIBUTION_REQUIRED');
  });

  test('resolves a weekday and a Saturday without gaps', () => {
    // 2026-12-11 is a Friday.
    expect(resolved(plan, '2026-12-11', '2026-12-13')).toEqual([
      '2026-12-11 00:00-07:00 0.25',
      '2026-12-11 07:00-17:00 0.4',
      '2026-12-11 17:00-22:00 0.3',
      '2026-12-11 22:00-24:00 0.25',
      '2026-12-12 00:00-24:00 0.25',
    ]);
  });
});

describe('an AU CDR entry (synthetic) whose intervals leave one-minute holes', () => {
  const entry = synthetic('au-cdr-minute-holes');
  const result = importEntry(entry);
  const plan = planOf(result);

  test('reports the uncovered minutes and leaves them as gaps, never as a default band', () => {
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toContain('MISSING_DATA:SCHEDULE_NOT_COVERED');
    const detail = result.classifiedWarnings?.find((f) => f.code === 'SCHEDULE_NOT_COVERED');
    expect(detail?.detail).toContain('06:29-06:30');
    checked(entry, result);
    expect(resolved(plan, '2026-12-08', '2026-12-09')).toContain(
      '2026-12-08T09:29/09:30 NO_APPLICABLE_COMPONENT',
    );
  });

  test('keeps every decimal of a rate with more than six decimals', () => {
    const shoulder = version(plan).componentGroups[0]!.elements.find(
      (e) => e.id === 'import-shoulder-all',
    );
    expect(shoulder?.priceComponents).toEqual([{ dimension: 'ENERGY', price: '0.39656364' }]);
  });
});

describe('a daytype entry: French Tempo (synthetic, mirrors the EDF Tarif Bleu Tempo entries)', () => {
  type DayType = { calendar: string; values: string[] };
  type Interval = { days: unknown; from: string; to: string; band: string; dayType?: DayType };
  type DayTypeTariff = {
    kind: string;
    seasons?: unknown;
    calendars?: Record<string, unknown>[];
    import: { bands: Record<string, unknown>[]; schedule: Interval[] };
  };
  const tempo = () => synthetic('fr-tempo-6-kva');
  const SCOPED_ID = 'open-energy-tariffs/fr-national-synthetic-tempo-6-kva/tempo';
  const importTempo = (edit: (tariff: DayTypeTariff, meta: Entry['meta']) => void) => {
    const entry = edited(tempo() as Entry, (e) => {
      edit(e.tariff as unknown as DayTypeTariff, e.meta);
    });
    const result = importEntry(entry);
    checked(entry, result);
    return result;
  };
  const result = importEntry(tempo());
  const plan = planOf(result);

  test('is LOSSLESS, with its calendar read as FR_TEMPO', () => {
    expect(result.status).toBe('LOSSLESS');
    expect(codes(result)).toEqual([
      'ASSUMPTION:PRICE_BASIS_FROM_CALLER',
      'ASSUMPTION:DECIMAL_FROM_JSON_NUMBER',
      'ASSUMPTION:CALENDAR_IDENTIFIED',
    ]);
    expect(plan.calendarReferences).toEqual([
      { calendarId: 'FR_TEMPO', dayStartsAt: '06:00', values: ['BLUE', 'WHITE', 'RED'] },
    ]);
    const elements = version(plan).componentGroups[0]!.elements;
    expect(elements.map((e) => e.id)).toEqual([
      'import-blue-hc-blue-all',
      'import-blue-hp-blue-all',
      'import-white-hc-white-all',
      'import-white-hp-white-all',
      'import-red-hc-red-all',
      'import-red-hp-red-all',
    ]);
    expect(elements[4]).toEqual({
      id: 'import-red-hc-red-all',
      conditions: {
        calendarValue: { calendarId: 'FR_TEMPO', value: 'RED' },
        timeWindows: [
          { start: '00:00', end: '06:00' },
          { start: '22:00', end: '24:00' },
        ],
      },
      priceComponents: [{ dimension: 'ENERGY', price: '0.156' }],
    });
    checked(tempo(), result);
  });

  test('keeps the calendar declaration, with its source URL, in the extension', () => {
    const { tariff } = tempo() as { tariff: DayTypeTariff };
    expect(plan.extensions?.[OPEN_ENERGY_TARIFFS_EXTENSION]).toMatchObject({
      calendars: tariff.calendars,
    });
  });

  // The Gladys example holds the same tariff until 2026-08-01, read by another importer.
  test.each([
    ['fr-tempo-2026-03-22_2026-04-05', '2026-03-23', '2026-04-04'],
    ['synthetic/fr-tempo-missing-day-2026-03-25', '2026-03-23', '2026-03-28'],
  ])('resolves like the Gladys Tempo plan over %s', (calendar, from, to) => {
    const snapshot = readFixture('calendars', `${calendar}.json`);
    const observations = [
      calendarFixtureSnapshot(snapshot as CalendarFixture, {
        retrievedAt: '2026-01-01T00:00:00+01:00',
      }),
    ];
    const prices = (p: TariffPlan) => {
      const { data } = resolvePlan({
        plan: p,
        observations,
        period: { fromTariffDay: from, toTariffDay: to },
      });
      return {
        intervals: data!.intervals.map((i) => [
          i.start,
          i.end,
          new Decimal(i.pricePerKwh).toFixed(),
        ]),
        gaps: data!.gaps.map((g) => [g.start, g.end, g.reason]),
      };
    };
    const gladys = readJson(
      join(exampleDir, 'tariff-plan.gladys-synthetic-tempo-6kva.json'),
    ) as TariffPlan;
    const actual = prices(plan);
    expect(actual).toEqual(prices(gladys));
    expect(actual.intervals.length).toBeGreaterThan(0);
    expect(actual.gaps.length > 0).toBe(calendar.includes('missing'));
  });

  test('a calendar that is not the Tempo one keeps its values, under an id scoped to the entry', () => {
    for (const edit of [
      (c: Record<string, unknown>) => (c.dayStartsAt = '00:00'),
      (c: Record<string, unknown>) => (c.values = ['blue', 'white', 'red', 'green']),
      // The same shape from another publisher, or from none, is not RTE's signal.
      (c: Record<string, unknown>) => (c.sourceUrl = 'https://example.org/tempo'),
      (c: Record<string, unknown>) => (c.sourceUrl = 'https://services-rte.com.example.org/'),
      (c: Record<string, unknown>) => (c.sourceUrl = 'not a url'),
      (c: Record<string, unknown>) => delete c.sourceUrl,
    ]) {
      const result = importTempo((t) => {
        edit(t.calendars![0]!);
      });
      const [reference] = planOf(result).calendarReferences;
      expect(reference).toMatchObject({ calendarId: SCOPED_ID });
      expect(reference!.values).toContain('blue');
      expect(codes(result)).toContain('ASSUMPTION:CALENDAR_ID_SCOPED');
      expect(codes(result)).not.toContain('ASSUMPTION:CALENDAR_IDENTIFIED');
    }
    const abroad = importTempo((_, meta) => {
      meta.country = 'BE';
    });
    expect(planOf(abroad).calendarReferences[0]!.calendarId).toBe(SCOPED_ID);
  });

  test('observations of one entry never price another that uses the same local calendar id', () => {
    const from = (id: string, sourceUrl: string) =>
      planOf(
        importTempo((t, meta) => {
          meta.id = id;
          t.calendars![0]!.sourceUrl = sourceUrl;
        }),
      );
    const first = from('fr-supplier-a', 'https://a.example.org/colours');
    const second = from('fr-supplier-b', 'https://b.example.org/colours');
    const calendarId = first.calendarReferences[0]!.calendarId;
    const priced = (p: TariffPlan) =>
      resolvePlan({
        plan: p,
        observations: [
          calendarFixtureSnapshot(
            {
              ...(readFixture('calendars', tempoSample) as CalendarFixture),
              calendar: calendarId,
              days: { '2026-03-23': 'blue' },
            },
            { retrievedAt: '2026-01-01T00:00:00+01:00' },
          ),
        ],
        period: { fromTariffDay: '2026-03-23', toTariffDay: '2026-03-24' },
      }).data!;
    const noon = '2026-03-23T12:00:00+01:00';
    expect(spanAt(priced(first), noon)).toEqual(['0.15']);
    expect(spanAt(priced(second), noon)).toEqual(['MISSING_CALENDAR_VALUE']);
    expect(priced(second).intervals).toEqual([]);
  });

  test('the RTE data portal identifies Tempo too', () => {
    const result = importTempo((t) => {
      t.calendars![0]!.sourceUrl = 'https://data.rte-france.com/catalog';
    });
    expect(planOf(result).calendarReferences[0]!.calendarId).toBe('FR_TEMPO');
  });

  type Vector = {
    name: string;
    observations: { tempo: Record<string, string> };
    expect: { at: string; rate?: number; gap?: { reason: string } }[];
  };
  const vectors = (synthetic('fr-tempo-6-kva.cases') as { cases: Vector[] }).cases;
  const GAP_REASONS = new Map([
    ['missing-value', 'MISSING_CALENDAR_VALUE'],
    ['undeclared-value', 'MISSING_CALENDAR_VALUE'],
    ['before-valid-from', 'NO_EFFECTIVE_VERSION'],
  ]);
  /** Upstream values under their pivot names; one the calendar does not declare stays undeclared. */
  const COLOURS = new Map([
    ['blue', 'BLUE'],
    ['white', 'WHITE'],
    ['red', 'RED'],
  ]);
  const resolveWith = (p: TariffPlan, days: Record<string, string>, from: string, to: string) =>
    resolvePlan({
      plan: p,
      observations: [
        calendarFixtureSnapshot(
          { ...(readFixture('calendars', tempoSample) as CalendarFixture), days },
          { retrievedAt: '2026-01-01T00:00:00+01:00' },
        ),
      ],
      period: { fromTariffDay: from, toTariffDay: to },
    }).data!;
  const tempoSample = 'fr-tempo-2026-03-22_2026-04-05.json';
  /** The price, or the gap reason, of the one span holding `at`. */
  const spanAt = ({ intervals, gaps }: ResolvedScheduleDocument, at: string) => {
    const instant = Temporal.Instant.from(at);
    const holds = ({ start, end }: { start: string; end: string }) =>
      Temporal.Instant.compare(Temporal.Instant.from(start), instant) <= 0 &&
      Temporal.Instant.compare(instant, Temporal.Instant.from(end)) < 0;
    return [
      ...intervals.filter(holds).map((i) => i.pricePerKwh),
      ...gaps.filter(holds).map((g) => g.reason),
    ];
  };

  test.each(vectors.map((v) => [v.name, v] as const))('upstream vector: %s', (_, vector) => {
    const days = Object.fromEntries(
      Object.entries(vector.observations.tempo).map(([day, v]) => [
        day,
        COLOURS.get(v) ?? `UNDECLARED_${v}`,
      ]),
    );
    const dates = vector.expect
      .map(({ at }) => Temporal.Instant.from(at).toZonedDateTimeISO('Europe/Paris').toPlainDate())
      .sort((a, b) => Temporal.PlainDate.compare(a, b));
    const schedule = resolveWith(
      plan,
      days,
      dates[0]!.subtract({ days: 1 }).toString(),
      dates.at(-1)!.add({ days: 1 }).toString(),
    );
    for (const { at, rate, gap } of vector.expect) {
      const expected = gap === undefined ? String(rate) : GAP_REASONS.get(gap.reason);
      expect(spanAt(schedule, at), at).toEqual([expected]);
    }
  });

  test('an interval may list several values', () => {
    const result = importTempo((t) => {
      t.import.schedule[0]!.dayType!.values = ['blue', 'white'];
      t.import.schedule = t.import.schedule.filter((i) => i.band !== 'white-hc');
    });
    expect(result.status).toBe('LOSSLESS');
    const elements = version(planOf(result)).componentGroups[0]!.elements;
    expect(elements.slice(0, 2).map((e) => [e.id, e.conditions?.calendarValue?.value])).toEqual([
      ['import-blue-hc-blue-all', 'BLUE'],
      ['import-blue-hc-white-all', 'WHITE'],
    ]);
  });

  test('intervals without dayType beside others: PARTIAL, their price is lost with the colour', () => {
    const result = importTempo((t) => {
      t.import.schedule = [
        { days: 'all', from: '22:00', to: '06:00', band: 'blue-hc' },
        {
          days: 'all',
          from: '06:00',
          to: '22:00',
          band: 'blue-hp',
          dayType: { calendar: 'tempo', values: ['blue', 'white'] },
        },
        {
          days: 'all',
          from: '06:00',
          to: '22:00',
          band: 'red-hp',
          dayType: { calendar: 'tempo', values: ['red'] },
        },
      ];
    });
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toContain('UNSUPPORTED_FEATURE:UNCONDITIONAL_PRICE_NEEDS_CALENDAR');
    const elements = version(planOf(result)).componentGroups[0]!.elements;
    expect(elements.map((e) => [e.id, e.conditions?.calendarValue?.value])).toEqual([
      ['import-blue-hc-all', undefined],
      ['import-blue-hp-blue-all', 'BLUE'],
      ['import-blue-hp-white-all', 'WHITE'],
      ['import-red-hp-red-all', 'RED'],
    ]);
    // Upstream (bandAt) prices the nights at 0.12 here; §7.2 makes the whole day a gap.
    const at = (days: Record<string, string>) => {
      const schedule = resolveWith(planOf(result), days, '2026-03-23', '2026-03-24');
      return ['2026-03-23T12:00:00+01:00', '2026-03-23T23:00:00+01:00'].flatMap((instant) =>
        spanAt(schedule, instant),
      );
    };
    expect(at({ '2026-03-23': 'BLUE' })).toEqual(['0.15', '0.12']);
    expect(at({})).toEqual(['MISSING_CALENDAR_VALUE', 'MISSING_CALENDAR_VALUE']);
    expect(at({ '2026-03-23': 'GREEN' })).toEqual([
      'MISSING_CALENDAR_VALUE',
      'MISSING_CALENDAR_VALUE',
    ]);
  });

  test('a value the schedule leaves unpriced is a hole, named with its value', () => {
    const result = importTempo((t) => {
      t.import.schedule = t.import.schedule.filter((i) => i.band !== 'red-hp');
    });
    expect(result.status).toBe('PARTIAL');
    const hole = result.classifiedWarnings?.find((f) => f.code === 'SCHEDULE_NOT_COVERED');
    expect(hole?.detail).toContain('tempo=red mon,tue,wed,thu,fri,sat,sun: 06:00-22:00');
    expect(hole?.detail).not.toContain('tempo=blue');
  });

  test('two bands claiming a minute of the same value overlap', () => {
    const result = importTempo((t) => {
      t.import.schedule[0]!.to = '07:00';
    });
    expect(result.status).toBe('PARTIAL');
    const overlap = result.classifiedWarnings?.find((f) => f.code === 'OVERLAPPING_INTERVALS');
    expect(overlap?.detail).toContain('tempo=blue mon 06:00');
  });

  const second = { id: 'ejp', name: 'EJP', values: ['normal', 'peak'], dayStartsAt: '01:00' };

  test('a calendar no interval reads is not referenced', () => {
    const result = importTempo((t) => {
      t.calendars!.push(second);
    });
    expect(result.status).toBe('LOSSLESS');
    expect(planOf(result).calendarReferences.map((r) => r.calendarId)).toEqual(['FR_TEMPO']);
  });

  test.each<[string, (t: DayTypeTariff) => void, string, string]>([
    [
      'intervals reading two calendars',
      (t) => {
        t.calendars!.push(second);
        t.import.schedule[0]!.dayType = { calendar: 'ejp', values: ['peak'] };
      },
      'UNSUPPORTED_FEATURE:MULTIPLE_CALENDARS',
      '/tariff/import/schedule',
    ],
    [
      'an undeclared calendar',
      (t) => (t.import.schedule[0]!.dayType!.calendar = '__proto__'),
      'MISSING_DATA:UNKNOWN_CALENDAR',
      '/tariff/import/schedule/0/dayType/calendar',
    ],
    [
      'an undeclared value',
      (t) => (t.import.schedule[0]!.dayType!.values = ['green']),
      'MISSING_DATA:UNKNOWN_CALENDAR_VALUE',
      '/tariff/import/schedule/0/dayType/values/0',
    ],
    [
      'an empty value list',
      (t) => (t.import.schedule[0]!.dayType!.values = []),
      'UNMAPPED_FIELD:MALFORMED_FIELD',
      '/tariff/import/schedule/0/dayType/values',
    ],
    [
      'no calendar',
      (t) => delete t.calendars,
      'UNMAPPED_FIELD:MALFORMED_FIELD',
      '/tariff/calendars',
    ],
    [
      'a repeated calendar id',
      (t) => t.calendars!.push(t.calendars![0]!),
      'UNMAPPED_FIELD:MALFORMED_FIELD',
      '/tariff/calendars/1/id',
    ],
    [
      'repeated calendar values',
      (t) => (t.calendars![0]!.values = ['blue', 'blue']),
      'UNMAPPED_FIELD:MALFORMED_FIELD',
      '/tariff/calendars/0/values',
    ],
    [
      'a day start past midnight',
      (t) => (t.calendars![0]!.dayStartsAt = '24:00'),
      'UNMAPPED_FIELD:MALFORMED_FIELD',
      '/tariff/calendars/0/dayStartsAt',
    ],
    [
      'an unknown calendar member',
      (t) => (t.calendars![0]!.observed = {}),
      'UNSUPPORTED_FEATURE:UNKNOWN_MEMBER',
      '/tariff/calendars/0/observed',
    ],
    [
      'no interval that reads a calendar',
      (t) => t.import.schedule.forEach((i) => delete i.dayType),
      'UNSUPPORTED_FEATURE:INCONSISTENT_KIND',
      '/tariff/import/schedule',
    ],
    [
      'calendars on a tou entry',
      (t) => (t.kind = 'tou'),
      'UNSUPPORTED_FEATURE:INCONSISTENT_KIND',
      '/tariff/calendars',
    ],
    [
      'a dayType on a tou entry',
      (t) => {
        t.kind = 'tou';
        delete t.calendars;
      },
      'UNSUPPORTED_FEATURE:INCONSISTENT_KIND',
      '/tariff/import/schedule/0/dayType',
    ],
  ])('%s: UNSUPPORTED', (_, edit, code, path) => {
    const result = importTempo((t) => void edit(t));
    expect(result.status).toBe('UNSUPPORTED');
    expect(codes(result)).toEqual([code]);
    expect(result.classifiedWarnings?.[0]?.path).toBe(path);
  });
});

describe('upstream SDK test vector (packages/sdk-js/cost.test.mjs:25-31)', () => {
  test('resolves to the hourly rates the SDK test expects', () => {
    const plan = planOf(importEntry(synthetic('sdk-cost-test-tou')));
    const { intervals } = resolvedData(plan, '2026-12-08', '2026-12-09');
    const at = (hour: number) =>
      intervals.find((i) => Number(i.startTime.slice(0, 2)) <= hour && endHour(i) > hour)
        ?.pricePerKwh;
    // SDK: weekday[0] 0.1, [6] 0.1, [7] 0.4, [21] 0.4, [22] 0.1.
    expect([0, 6, 7, 21, 22].map(at)).toEqual(['0.1', '0.1', '0.4', '0.4', '0.1']);
  });
});

const endHour = (i: { endTime: string }) => Number(i.endTime.slice(0, 2));

describe('season rates (synthetic, shaped like the Taipower entries)', () => {
  type SeasonTariff = {
    kind: string;
    seasons: unknown[];
    import: { bands: { rate: number; seasonRates?: Record<string, number> }[] };
  };
  const importSeasonal = (edit: (tariff: SeasonTariff) => void = () => {}) => {
    const entry = edited(synthetic('tw-seasonal-tou') as Entry, (e) => {
      edit(e.tariff as unknown as SeasonTariff);
    });
    const result = importEntry(entry);
    checked(entry, result);
    return result;
  };
  const noon = (plan: TariffPlan, date: string) =>
    resolvedData(
      plan,
      date,
      Temporal.PlainDate.from(date).add({ days: 1 }).toString(),
    ).intervals.find((i) => i.startTime <= '12:00' && '12:00' < i.endTime)?.pricePerKwh;

  test('each rate holds in its months, the default one in the others', () => {
    const result = importSeasonal();
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toContain('ASSUMPTION:SEASON_END_MONTH_INCLUDED');
    const plan = planOf(result);
    const peak = version(plan).componentGroups[0]!.elements.filter((e) => e.id.includes('-peak-'));
    expect(peak.map((e) => [e.id, e.conditions?.yearlyPeriods])).toEqual([
      ['import-peak-summer-weekday', [{ from: '06-01', to: '10-01' }]],
      ['import-peak-weekday', [{ from: '10-01', to: '06-01' }]],
    ]);
    // Friday 29 May, Monday 1 June, Wednesday 30 September and Thursday 1 October 2026.
    expect(
      ['2026-05-29', '2026-06-01', '2026-09-30', '2026-10-01'].map((d) => noon(plan, d)),
    ).toEqual(['4.9', '5.2', '5.2', '4.9']);
  });

  test('a southern summer runs over the new year, and seasons may fill the year', () => {
    const plan = planOf(
      importSeasonal((t) => {
        t.seasons = [
          { id: 'summer', name: 'Summer', from: 10, to: 2 },
          { id: 'rest', name: 'Rest', from: 3, to: 9 },
        ];
        t.import.bands[0]!.seasonRates = { summer: 5.2, rest: 4.5 };
      }),
    );
    const { elements } = version(plan).componentGroups[0]!;
    const periods = Object.fromEntries(elements.map((e) => [e.id, e.conditions?.yearlyPeriods]));
    expect(periods).toMatchObject({
      'import-peak-summer-weekday': [{ from: '11-01', to: '04-01' }],
      'import-peak-rest-weekday': [{ from: '04-01', to: '11-01' }],
    });
    expect(periods).not.toHaveProperty('import-peak-weekday');
    expect(
      ['2026-12-31', '2027-01-01', '2027-03-31', '2027-04-01'].map((d) => noon(plan, d)),
    ).toEqual(['5.2', '5.2', '5.2', '4.5']);
  });

  test('the default rate may hold in several runs of months, or a season all year', () => {
    const plan = planOf(
      importSeasonal((t) => {
        t.seasons = [
          { id: 'january', name: 'January', from: 0, to: 0 },
          { id: 'july', name: 'July', from: 6, to: 6 },
          { id: 'always', name: 'Always', from: 3, to: 2 },
        ];
        t.import.bands[0]!.seasonRates = { january: 6, july: 7 };
        t.import.bands[1]!.seasonRates = { always: 3 };
      }),
    );
    const { elements } = version(plan).componentGroups[0]!;
    expect(elements.find((e) => e.id === 'import-peak-weekday')?.conditions?.yearlyPeriods).toEqual(
      [
        { from: '02-01', to: '07-01' },
        { from: '08-01', to: '01-01' },
      ],
    );
    const offPeak = elements.filter((e) => e.id.startsWith('import-offpeak'));
    expect(offPeak.every((e) => e.conditions?.yearlyPeriods === undefined)).toBe(true);
    expect(offPeak.every((e) => e.id.includes('-always-'))).toBe(true);
  });

  test.each<[string, (t: SeasonTariff) => void, string]>([
    [
      'an unknown season',
      (t) => (t.import.bands[0]!.seasonRates = { winter: 1 }),
      'MISSING_DATA:UNKNOWN_SEASON',
    ],
    [
      'seasons that share a month',
      (t) => {
        t.seasons.push({ id: 'autumn', name: 'Autumn', from: 8, to: 10 });
        t.import.bands[0]!.seasonRates = { summer: 5.2, autumn: 5 };
      },
      'UNSUPPORTED_FEATURE:OVERLAPPING_SEASONS',
    ],
    [
      'a repeated season id',
      (t) => t.seasons.push({ id: 'summer', name: 'Summer', from: 0, to: 1 }),
      'UNMAPPED_FIELD:MALFORMED_FIELD',
    ],
  ])('%s is refused', (_, edit, code) => {
    const result = importSeasonal(edit);
    expect(result.status).toBe('UNSUPPORTED');
    expect(codes(result)).toEqual([code]);
  });

  test('a daytype entry with season rates is refused', () => {
    const entry = edited(synthetic('fr-tempo-6-kva') as Entry, (e) => {
      const tariff = e.tariff as unknown as SeasonTariff;
      tariff.seasons = [{ id: 'summer', name: 'Summer', from: 5, to: 8 }];
      tariff.import.bands[0]!.seasonRates = { summer: 1 };
    });
    expect(codes(importEntry(entry))).toEqual(['UNSUPPORTED_FEATURE:INCONSISTENT_KIND']);
  });
});

describe('prices by season, by step, and after discounts', () => {
  const flat = (tariff: Record<string, unknown>, meta: Record<string, unknown> = {}) =>
    edited(danish() as Entry, (e) => {
      Object.assign(e.meta, meta);
      e.tariff = {
        kind: 'flat',
        supply: { daily: 1 },
        import: { flatRate: 0.3 },
        validFrom: '2026-01-01',
        ...tariff,
      };
    });
  const steps = [
    { upTo: 10, rate: 0.3 },
    { upTo: null, rate: 0.4 },
  ];
  const part = (from: string, to: string, flatRate = 0.2) => ({ from, to, import: { flatRate } });
  const group = (entry: unknown, id: string) =>
    planOf(importEntry(entry)).versions[0]!.componentGroups.find((g) => g.id === id);
  const periods = (...seasonal: unknown[]) =>
    group(flat({ seasonal }), 'energy-group')!.elements.map((e) => [
      e.id,
      e.conditions?.yearlyPeriods?.map((p) => `${p.from}..${p.to}`).join(),
    ]);
  const tou = (bands: unknown[], tierPeriod: string, weekend = 'all') => ({
    kind: 'tou',
    import: {
      bands,
      tierPeriod,
      schedule:
        weekend === 'all'
          ? [{ days: 'all', from: '00:00', to: '24:00', band: 'a' }]
          : [
              { days: 'weekday', from: '00:00', to: '12:00', band: 'a' },
              { days: 'weekday', from: '12:00', to: '24:00', band: 'b' },
              { days: 'weekend', from: '00:00', to: '24:00', band: 'a' },
            ],
    },
  });
  const stepped = { id: 'a', name: 'A', rate: 0.3, tiers: steps };
  const plain = { id: 'b', name: 'B', rate: 0.5 };

  test('a part of the year holds both its days, and the other prices hold on the others', () => {
    const entry = flat({ seasonal: [part('04-01', '10-31')] });
    const result = importEntry(entry);
    expect(result.status).toBe('LOSSLESS');
    checked(entry, result);
    const prices = (from: string, to: string) =>
      resolvedData(planOf(result), from, to).intervals.map((i) => i.pricePerKwh);
    expect(prices('2026-03-31', '2026-04-02')).toEqual(['0.3', '0.2']);
    expect(prices('2026-10-31', '2026-11-02')).toEqual(['0.2', '0.3']);
  });

  test.each<[string, unknown[], unknown[]]>([
    [
      'over the end of the year',
      [part('10-04', '04-04')],
      [
        ['import-10-04-04-04-flat', '10-04..04-05'],
        ['import-flat', '04-05..10-04'],
      ],
    ],
    [
      'two parts with days between them',
      [part('02-01', '02-29'), part('06-01', '12-31')],
      [
        ['import-02-01-02-29-flat', '02-01..03-01'],
        ['import-06-01-12-31-flat', '06-01..01-01'],
        ['import-flat', '01-01..02-01,03-01..06-01'],
      ],
    ],
    [
      'parts that leave no day to the other prices',
      [part('01-01', '06-30'), part('07-01', '12-31')],
      [
        ['import-01-01-06-30-flat', '01-01..07-01'],
        ['import-07-01-12-31-flat', '07-01..01-01'],
      ],
    ],
    [
      'one part for the whole year',
      [part('01-01', '12-31')],
      [['import-01-01-12-31-flat', undefined]],
    ],
  ])('%s', (_, seasonal, expected) => expect(periods(...seasonal)).toEqual(expected));

  test('a daily charge that changes with the season is a loss, not one of the two', () => {
    const entry = flat({ seasonal: [{ ...part('04-01', '10-31'), supply: { daily: 0.9 } }] });
    const result = importEntry(entry);
    checked(entry, result);
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toContain('UNSUPPORTED_FEATURE:FIXED_SUBSCRIPTION_CHARGE');
    expect(group(entry, 'supply-group')).toBeUndefined();
    const same = flat({ seasonal: [{ ...part('04-01', '10-31'), supply: { daily: 1 } }] });
    expect(importEntry(same).status).toBe('LOSSLESS');
    expect(group(same, 'supply-group')).toBeDefined();
  });

  test.each([
    [undefined, 'DAY'],
    ['day', 'DAY'],
    ['month', 'MONTH'],
    ['quarter', 'QUARTER'],
    ['year', 'YEAR'],
  ])('steps counted per %s', (tierPeriod, period) => {
    const entry = flat({
      import: { flatRate: 0.3, tiers: steps, ...(tierPeriod === undefined ? {} : { tierPeriod }) },
    });
    const result = importEntry(entry);
    checked(entry, result);
    expect(result.status).toBe('LOSSLESS');
    expect(group(entry, 'energy-group')!.elements[0]!.priceComponents).toEqual([
      {
        dimension: 'ENERGY',
        consumptionTiers: {
          selection: 'PROGRESSIVE',
          period,
          counts: 'ELEMENT_ENERGY',
          steps: [{ upToKwh: '10', price: '0.3' }, { price: '0.4' }],
        },
      },
    ]);
    // The price of a kWh depends on the metered consumption, never that of the first step.
    expect(
      resolvedData(planOf(result), '2026-03-02', '2026-03-03').gaps.map((g) => g.reason),
    ).toEqual(['PRICE_DEPENDS_ON_CONSUMPTION']);
  });

  test('a band with other hours on some days counts its kWh per day, not over longer', () => {
    const entry = (period: string) => flat(tou([stepped, plain], period, 'weekend'));
    expect(importEntry(entry('day')).status).toBe('LOSSLESS');
    expect(codes(importEntry(entry('month')))).toEqual(['UNSUPPORTED_FEATURE:CONSUMPTION_TIERS']);
    expect(importEntry(flat(tou([stepped], 'month'))).status).toBe('LOSSLESS');
  });

  test('discounts add up, apply to what they name, and never to a fee or the feed-in price', () => {
    const entry = flat({
      import: { flatRate: 0.3, tiers: steps },
      export: { flatRate: 0.05 },
      discounts: [
        { name: 'Online', percent: 7.5, on: 'bill' },
        { percent: 12.5, on: 'usage' },
        { percent: 50, on: 'supply' },
      ],
      fees: [
        { name: 'Membership', perYear: 39 },
        { name: 'Meter', perYear: 12.5 },
      ],
    });
    const result = importEntry(entry);
    checked(entry, result);
    expect(result.status).toBe('LOSSLESS');
    expect(codes(result).filter((c) => c === 'DISPLAY_FIELD:DISCOUNT_IN_PRICES')).toHaveLength(3);
    const components = (id: string) =>
      group(entry, id)!.elements.flatMap((e) =>
        e.priceComponents.map((c) =>
          c.dimension === 'ENERGY' && c.consumptionTiers !== undefined
            ? c.consumptionTiers.steps.map((s) => s.price)
            : c.price,
        ),
      );
    expect(components('energy-group')).toEqual([['0.24', '0.32']]);
    expect(components('supply-group')).toEqual(['0.425']);
    expect(components('feed-in-group')).toEqual(['-0.05']);
    expect(components('fees-group')).toEqual(['39', '12.5']);
    expect(group(entry, 'fees-group')!.elements[0]!.priceComponents[0]).toMatchObject({
      dimension: 'SUBSCRIPTION',
      period: 'YEAR',
    });
  });

  test('a discounted price is the exact product', () => {
    const entry = flat({
      import: { flatRate: 0.30000000000000004 },
      discounts: [{ percent: 33.3333, on: 'usage' }],
    });
    expect(group(entry, 'energy-group')!.elements[0]!.priceComponents[0]!.price).toBe(
      '0.20000010000000002666668',
    );
  });

  test('the last day to sign up ends the subscription period, not the prices', () => {
    const plan = planOf(importEntry(flat({}, { availableUntil: '2026-12-31' })));
    expect(plan.applicability?.subscriptionPeriod).toEqual({ to: '2027-01-01' });
    expect(plan.versions[0]!.effective).toEqual({ from: '2026-01-01' });
  });

  test('steps of the feed-in price drop it, with the reason', () => {
    const entry = flat({ export: { flatRate: 0.3, tiers: steps } });
    const result = importEntry(entry);
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures[0]!.detail).toContain('CONSUMPTION_TIERS');
    expect(group(entry, 'feed-in-group')).toBeUndefined();
  });

  const indexedKind = {
    kind: 'indexed',
    indices: [{ id: 'm', name: 'M', unit: 'DKK/MWh', period: 'month' }],
    import: { bands: [{ id: 'a', name: 'A', formula: { index: 'm', factor: 1, constant: 0 } }] },
  };
  const tiersOf = (...tiers: unknown[]) => ({ import: { flatRate: 0.3, tiers } });
  test.each<[string, Record<string, unknown>, string]>([
    [
      'parts that share a day',
      { seasonal: [part('04-01', '10-31'), part('10-31', '12-31')] },
      'OVERLAPPING_SEASONS',
    ],
    [
      'a part from a day that does not exist',
      { seasonal: [part('02-30', '04-01')] },
      'MALFORMED_FIELD',
    ],
    ['a part without prices', { seasonal: [{ from: '04-01', to: '10-31' }] }, 'MALFORMED_FIELD'],
    [
      'seasons beside parts of the year',
      { seasons: [], seasonal: [part('04-01', '10-31')] },
      'INCONSISTENT_KIND',
    ],
    [
      'parts of the year of an indexed entry',
      { ...indexedKind, seasonal: [part('04-01', '10-31')] },
      'INCONSISTENT_KIND',
    ],
    [
      'monthly steps beside a part of the year',
      {
        import: { flatRate: 0.3, tiers: steps, tierPeriod: 'month' },
        seasonal: [part('04-01', '10-31')],
      },
      'CONSUMPTION_TIERS',
    ],
    [
      'an unknown step period',
      { import: { flatRate: 0.3, tiers: steps, tierPeriod: 'week' } },
      'MALFORMED_FIELD',
    ],
    ['a single step', tiersOf({ rate: 0.3 }), 'MALFORMED_FIELD'],
    [
      'a step without bound before the last',
      tiersOf({ rate: 0.3 }, { rate: 0.4 }),
      'MALFORMED_FIELD',
    ],
    [
      'a bound on the last step',
      tiersOf({ upTo: 1, rate: 0.3 }, { upTo: 2, rate: 0.4 }),
      'MALFORMED_FIELD',
    ],
    [
      'bounds that do not increase',
      tiersOf({ upTo: 5, rate: 0.3 }, { upTo: 5, rate: 0.4 }, { rate: 0.5 }),
      'MALFORMED_FIELD',
    ],
    [
      'a first step at another rate',
      tiersOf({ upTo: 5, rate: 0.2 }, { rate: 0.4 }),
      'MALFORMED_FIELD',
    ],
    [
      'steps beside bands',
      { kind: 'tou', import: { ...tou([plain], 'day').import, tiers: steps } },
      'INCONSISTENT_KIND',
    ],
    ['steps and season rates', tou([{ ...stepped, seasonRates: {} }], 'day'), 'INCONSISTENT_KIND'],
    [
      'a discount on another base',
      { discounts: [{ percent: 5, on: 'demand' }] },
      'MALFORMED_FIELD',
    ],
    [
      'discounts above 100%',
      {
        discounts: [
          { percent: 60, on: 'bill' },
          { percent: 41, on: 'usage' },
        ],
      },
      'MALFORMED_FIELD',
    ],
    [
      'a conditional discount',
      { discounts: [{ percent: 5, on: 'bill', condition: 'x' }] },
      'UNKNOWN_MEMBER',
    ],
    ['a fee without name', { fees: [{ perYear: 5 }] }, 'MALFORMED_FIELD'],
  ])('%s: UNSUPPORTED', (_, tariff, code) => {
    const entry = flat(tariff);
    const result = importEntry(entry);
    checked(entry, result);
    expect(result.status).toBe('UNSUPPORTED');
    expect(codes(result)[0]).toMatch(new RegExp(`:${code}$`));
  });

  test.each(['2026-02-30', '9999-12-31', 'soon'])('last day to sign up %s: UNSUPPORTED', (day) =>
    expect(codes(importEntry(flat({}, { availableUntil: day })))).toEqual([
      'UNMAPPED_FIELD:MALFORMED_FIELD',
    ]),
  );
});

describe('features that would misprice are refused', () => {
  test('a missing time zone: UNSUPPORTED, never inferred from the country', () => {
    const entry = edited(danish() as Entry, (e) => {
      delete e.meta.timezone;
    });
    expect(codes(importEntry(entry))).toEqual(['MISSING_DATA:TIME_ZONE_NOT_STATED']);
  });

  test('an unknown time zone: UNSUPPORTED', () => {
    const entry = edited(danish() as Entry, (e) => {
      e.meta.timezone = 'Europe/Atlantis';
    });
    expect(codes(importEntry(entry))).toEqual(['MISSING_DATA:TIME_ZONE_UNKNOWN']);
  });

  test('no price basis from the caller: UNSUPPORTED, the source states no tax basis', () => {
    const result = importOpenEnergyTariffsEntry(danish(), {});
    expect(codes(result)).toEqual(['MISSING_DATA:PRICE_BASIS_NOT_STATED']);
  });

  describe('caller metadata outside the provenance schema: UNSUPPORTED', () => {
    const withOption = (option: Record<string, unknown>) =>
      importOpenEnergyTariffsEntry(danish(), { priceBasis: 'TAX_EXCLUDED', ...option });

    test.each([
      ['uri', ''],
      ['uri', 'not a uri'],
      ['uri', '/tariffs/DK/entry.json'],
      ['uri', 'https://example.org/a b'],
      ['uri', 42],
      ['retrievedAt', ''],
      ['retrievedAt', '2026-12-08'],
      ['retrievedAt', '2026-12-08T10:00Z'],
      ['retrievedAt', '2026-12-08T10:00:00'],
      ['retrievedAt', '2026-02-30T10:00:00Z'],
      ['retrievedAt', '2026-12-08T10:00:00+01:00[Europe/Paris]'],
      ['retrievedAt', 0],
      ['revision', ''],
      ['revision', 7],
    ])('%s %j', (option, value) => {
      const result = withOption({ [option]: value });
      expect(result.status).toBe('UNSUPPORTED');
      expect(codes(result)).toEqual(['UNMAPPED_FIELD:INVALID_IMPORT_OPTION']);
      expect(result.warnings.join()).toContain(`options.${option}`);
    });

    test('values at the edge of each rule are kept', () => {
      const entry = danish();
      const result = withOption({
        uri: 'urn:x',
        retrievedAt: '2026-12-08t10:00:00.5-01:00',
        revision: 'a',
      });
      expect(result.status).toBe('LOSSLESS');
      expect(planOf(result).provenance).toMatchObject({
        uri: 'urn:x',
        retrievedAt: '2026-12-08t10:00:00.5-01:00',
      });
      checked(entry, result);
    });
  });

  test('a unit other than kWh: UNSUPPORTED', () => {
    const entry = edited(danish() as Entry, (e) => {
      e.meta.unit = 'MWh';
    });
    expect(codes(importEntry(entry))).toEqual(['UNSUPPORTED_FEATURE:UNSUPPORTED_UNIT']);
  });

  test('a time past 24:00: UNSUPPORTED', () => {
    const entry = edited(danish() as Entry, (e) => {
      (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule[3]!.to = '24:30';
    });
    expect(codes(importEntry(entry))).toEqual(['UNMAPPED_FIELD:MALFORMED_FIELD']);
  });

  test.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'a day set named like an Object.prototype member (%s) is malformed, never a throw',
    (days) => {
      const entry = edited(danish() as Entry, (e) => {
        (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule[0]!.days = days;
      });
      const result = importEntry(entry);
      expect(codes(result)).toEqual(['UNMAPPED_FIELD:MALFORMED_FIELD']);
      expect(result.classifiedWarnings?.[0]?.path).toBe('/tariff/import/schedule/0/days');
    },
  );

  test('a band id named like an Object.prototype member is an unknown band', () => {
    const entry = edited(danish() as Entry, (e) => {
      (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule[0]!.band = '__proto__';
    });
    expect(codes(importEntry(entry))).toEqual(['MISSING_DATA:UNKNOWN_BAND']);
  });

  test('an interval naming an unknown band: UNSUPPORTED', () => {
    const entry = edited(danish() as Entry, (e) => {
      (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule[0]!.band = 'b9';
    });
    expect(codes(importEntry(entry))).toEqual(['MISSING_DATA:UNKNOWN_BAND']);
  });

  test('a member outside the closed v1 schema is refused', () => {
    const result = importEntry({ ...(danish() as Entry), archive: [] });
    expect(codes(result)).toEqual(['UNSUPPORTED_FEATURE:UNKNOWN_MEMBER']);
    expect(result.classifiedWarnings?.[0]?.path).toBe('/archive');
  });

  test('a schemaVersion other than "1" is refused', () => {
    const entry = edited(danish() as Entry, (e) => {
      e.meta.schemaVersion = '2';
    });
    expect(codes(importEntry(entry))).toEqual(['UNSUPPORTED_FEATURE:UNSUPPORTED_SCHEMA_VERSION']);
  });

  test('a value that is not an entry is refused without throwing', () => {
    expect(codes(importEntry('not an entry'))).toEqual(['UNSUPPORTED_FEATURE:NOT_AN_ENTRY']);
    const report = toConversionReport(
      importEntry(null),
      openEnergyTariffsReportSource(null, REVISION),
    );
    expect(report.source.sourceId).toBe('unknown');
    schemaValid('conversion-report', report);
  });
});

describe('malformed optional members are refused, never dropped as absent', () => {
  test.each([
    ['controlledLoad', { rate: 1 }],
    ['controlledLoad', ['x']],
    ['demand', 'x'],
    ['demand', [null]],
    ['export', 'x'],
    ['seasons', { id: 'summer' }],
    ['seasons', [{ id: 'summer', name: 'Summer', from: 5, to: 12 }]],
    ['seasons', [{ id: 'summer', name: 'Summer', from: 5.5, to: 8 }]],
    ['seasons', [{ name: 'Summer', from: 5, to: 8 }]],
  ])('tariff.%s %j: UNSUPPORTED, MALFORMED_FIELD', (member, value) => {
    const entry = edited(danish() as Entry, (e) => {
      e.tariff[member] = value;
    });
    const result = importEntry(entry);
    expect(result.status).toBe('UNSUPPORTED');
    expect(codes(result)).toEqual(['UNMAPPED_FIELD:MALFORMED_FIELD']);
    expect(result.classifiedWarnings?.[0]?.path).toMatch(new RegExp(`^/tariff/${member}`));
  });

  test('a season with a member outside the closed v1 shape is refused', () => {
    const entry = edited(danish() as Entry, (e) => {
      e.tariff.seasons = [{ id: 'summer', name: 'Summer', from: 5, to: 8, rate: 1 }];
    });
    const result = importEntry(entry);
    expect(codes(result)).toEqual(['UNSUPPORTED_FEATURE:UNKNOWN_MEMBER']);
    expect(result.classifiedWarnings?.[0]?.path).toBe('/tariff/seasons/0/rate');
  });

  test('empty controlledLoad and demand lists drop nothing', () => {
    const entry = edited(danish() as Entry, (e) => {
      e.tariff.controlledLoad = [];
      e.tariff.demand = [];
    });
    expect(importEntry(entry).unmappedFeatures).toEqual([]);
  });

  test('well-formed seasons without season rates travel in the extension', () => {
    const seasons = [{ id: 'summer', name: 'Summer', from: 5, to: 8 }];
    const entry = edited(danish() as Entry, (e) => {
      e.tariff.seasons = seasons;
    });
    const plan = planOf(importEntry(entry));
    expect(plan.extensions?.[OPEN_ENERGY_TARIFFS_EXTENSION]).toMatchObject({ seasons });
  });

  test.each([1e31, 1e300, 1e-31, 5e-324])('a rate of %s, outside 1e±30, is refused', (value) => {
    const entry = edited(danish() as Entry, (e) => {
      (e.tariff.import as { bands: { rate: number }[] }).bands[0]!.rate = value;
    });
    const result = importEntry(entry);
    expect(codes(result)).toEqual(['UNMAPPED_FIELD:MALFORMED_FIELD']);
    expect(result.classifiedWarnings?.[0]?.path).toBe('/tariff/import/bands/0/rate');
  });

  test('rates at the bound are kept exactly', () => {
    const entry = edited(danish() as Entry, (e) => {
      e.tariff.kind = 'flat';
      e.tariff.import = { flatRate: 1e-30 };
      e.tariff.supply = { daily: 1e30 };
    });
    const groups = version(planOf(importEntry(entry))).componentGroups;
    expect(groups[0]!.elements[0]!.priceComponents[0]!.price).toBe(`0.${'0'.repeat(29)}1`);
    expect(groups[1]!.elements[0]!.priceComponents[0]!.price).toBe(`1${'0'.repeat(30)}`);
  });

  test('a time zone written in another case is emitted in its IANA case', () => {
    const entry = edited(danish() as Entry, (e) => {
      e.meta.timezone = 'europe/copenhagen';
    });
    const result = importEntry(entry);
    expect(planOf(result).timeZone).toBe('Europe/Copenhagen');
    checked(entry, result);
  });
});

/** Every row: the importer never throws and gives either a refusal or a valid plan. */
describe('hostile input', () => {
  const at = (mutate: (e: Entry) => void) => edited(danish() as Entry, mutate);
  const band = (e: Entry) => (e.tariff.import as { bands: Record<string, unknown>[] }).bands[0]!;
  const interval = (e: Entry) =>
    (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule[0]!;
  const rows: [string, unknown][] = [
    ['undefined', undefined],
    ['an array', []],
    ['a number', 42],
    ['meta as an array', { meta: [], tariff: {} }],
    ['rate -0', at((e) => (band(e).rate = -0))],
    ['rate negative', at((e) => (band(e).rate = -0.1))],
    ['rate as a string', at((e) => (band(e).rate = '0.1'))],
    ['rate NaN', at((e) => (band(e).rate = Number.NaN))],
    ['rate Infinity', at((e) => (band(e).rate = Number.POSITIVE_INFINITY))],
    ['rate 5e-324', at((e) => (band(e).rate = 5e-324))],
    ['rate 1e300', at((e) => (band(e).rate = 1e300))],
    ['bands as an object', at((e) => ((e.tariff.import as Entry['meta']).bands = { 0: {} }))],
    ['band id __proto__', at((e) => (band(e).id = '__proto__'))],
    ['band id constructor', at((e) => (band(e).id = 'constructor'))],
    ['seasonRates as an array', at((e) => (band(e).seasonRates = []))],
    [
      'seasonRates keyed __proto__',
      at((e) => (band(e).seasonRates = JSON.parse('{"__proto__":1}'))),
    ],
    ['tiers as a string', at((e) => (band(e).tiers = 'x'))],
    ['days as a number', at((e) => (interval(e).days = 1))],
    ['days [constructor]', at((e) => (interval(e).days = ['constructor']))],
    ['from as a number', at((e) => (interval(e).from = 600))],
    ['schedule as an object', at((e) => ((e.tariff.import as Entry['meta']).schedule = {}))],
    ['import as a string', at((e) => (e.tariff.import = 'x'))],
    ['supply as a number', at((e) => (e.tariff.supply = 1))],
    ['supply.daily 1e300', at((e) => (e.tariff.supply = { daily: 1e300 }))],
    ['validFrom 2026-02-30', at((e) => (e.tariff.validFrom = '2026-02-30'))],
    ['timezone as an object', at((e) => (e.meta.timezone = {}))],
    ['timezone +01:00', at((e) => (e.meta.timezone = '+01:00'))],
    ['timezone constructor', at((e) => (e.meta.timezone = 'constructor'))],
    ['id toString', at((e) => (e.meta.id = 'toString'))],
    ['license toString', at((e) => (e.meta.license = 'toString'))],
    [
      'member __proto__',
      at((e) => Object.defineProperty(e.tariff, '__proto__', { value: 1, enumerable: true })),
    ],
  ];

  test.each(rows)('%s', (_, entry) => {
    const result = importEntry(entry);
    if (result.status !== 'UNSUPPORTED') checked(entry, result);
    else expect(result.data).toBeUndefined();
    schemaValid(
      'conversion-report',
      toConversionReport(result, openEnergyTariffsReportSource(entry, REVISION)),
    );
  });

  test.each([null, 'x', 1, { priceBasis: 'GROSS' }])(
    'options %j: refused, never a throw',
    (options) => {
      const result = importOpenEnergyTariffsEntry(
        danish(),
        options as Parameters<typeof importOpenEnergyTariffsEntry>[1],
      );
      expect(codes(result)).toEqual(['MISSING_DATA:PRICE_BASIS_NOT_STATED']);
    },
  );
});

describe('features dropped without changing an import price', () => {
  test('demand charges (reserved for v1.1) are reported as POWER_BASED_CHARGE', () => {
    const entry = edited(danish() as Entry, (e) => {
      e.tariff.demand = [{ name: 'Peak demand', rate: 10 }];
    });
    const result = importEntry(entry);
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toContain('UNSUPPORTED_FEATURE:POWER_BASED_CHARGE');
    checked(entry, result);
  });

  test('overlapping intervals of different bands are reported, not ordered', () => {
    // Upstream's SDK lets the last interval win; the EXCLUSIVE group makes the overlap a gap.
    const entry = edited(danish() as Entry, (e) => {
      (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule[0]!.to = '07:00';
    });
    const result = importEntry(entry);
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toContain('UNSUPPORTED_FEATURE:OVERLAPPING_INTERVALS');
    expect(resolved(planOf(result), '2026-12-08', '2026-12-09')).toContain(
      '2026-12-08T06:00/07:00 AMBIGUOUS_COMPONENTS',
    );
  });

  test('a flat entry maps to one unconditioned energy element', () => {
    const entry = edited(danish() as Entry, (e) => {
      e.tariff.kind = 'flat';
      e.tariff.import = { flatRate: 1e-8 };
    });
    const result = importEntry(entry);
    expect(version(planOf(result)).componentGroups[0]!.elements).toEqual([
      { id: 'import-flat', priceComponents: [{ dimension: 'ENERGY', price: '0.00000001' }] },
    ]);
  });
});

describe('stable identifiers and version changes', () => {
  test('re-importing the same entry yields the same plan, byte for byte', () => {
    const first = planOf(importEntry(danish()));
    const second = planOf(importEntry(structuredClone(danish())));
    expect(planContentHash(second)).toBe(planContentHash(first));
  });

  test('the order of the days in an interval does not change the version', () => {
    const listed = (days: string[]) =>
      edited(danish() as Entry, (e) => {
        for (const interval of (e.tariff.import as { schedule: Record<string, unknown>[] })
          .schedule) {
          interval.days = days;
        }
      });
    const a = version(planOf(importEntry(listed(['sun', 'mon', 'sat']))));
    const b = version(planOf(importEntry(listed(['mon', 'sat', 'sun']))));
    expect(versionContentHash(a)).toBe(versionContentHash(b));
    expect(a.componentGroups[0]!.elements[0]!.id).toBe('import-b1-mon-sat-sun');
  });

  test('a new validFrom with new rates: same plan id, new version id and content hash', () => {
    const before = planOf(importEntry(danish()));
    const after = planOf(
      importEntry(
        edited(danish() as Entry, (e) => {
          e.tariff.validFrom = '2027-01-01';
          (e.tariff.import as { bands: { rate: number }[] }).bands[2]!.rate = 1.2;
        }),
      ),
    );
    expect(after.id).toBe(before.id);
    expect(version(after).id).toBe('dk-synthetic-net-nettarif-c@2027-01-01');
    expect(version(after).id).not.toBe(version(before).id);
    expect(versionContentHash(version(after))).not.toBe(versionContentHash(version(before)));
  });

  test('a rate overwritten in place keeps the version id but changes its content hash', () => {
    // Upstream overwrites one file per plan; a correction keeps validFrom (§8.2).
    const before = version(planOf(importEntry(danish())));
    const corrected = version(
      planOf(
        importEntry(
          edited(danish() as Entry, (e) => {
            (e.tariff.import as { bands: { rate: number }[] }).bands[0]!.rate = 0.12;
          }),
        ),
      ),
    );
    expect(corrected.id).toBe(before.id);
    expect(versionContentHash(corrected)).not.toBe(versionContentHash(before));
  });

  test('a re-verification (meta.updated only) changes the plan revision, not the version', () => {
    const before = planOf(importEntry(danish()));
    const reverified = planOf(
      importEntry(
        edited(danish() as Entry, (e) => {
          e.meta.updated = '2026-12-08';
        }),
      ),
    );
    expect(versionContentHash(version(reverified))).toBe(versionContentHash(version(before)));
    expect(planContentHash(reverified)).not.toBe(planContentHash(before));
  });
});

describe('applicability (§4.10)', () => {
  const importMeta = (meta: Record<string, unknown>) => {
    const entry = structuredClone(ontario()) as { meta: Record<string, unknown> };
    Object.assign(entry.meta, { region: undefined, coverage: undefined }, meta);
    const result = importEntry(entry);
    return { report: checked(entry, result), applicability: planOf(result).applicability };
  };
  const AS_TEXT = 'APPLICABILITY_AS_TEXT';

  test.each<[string, Record<string, unknown>, unknown]>([
    ['a country', {}, { country: 'CA' }],
    ['a state code', { region: 'ON' }, { country: 'CA', subdivisions: ['CA-ON'] }],
    [
      'every region of a plan that spans several',
      { region: 'ON', regions: ['ON', 'QC'] },
      { country: 'CA', subdivisions: ['CA-ON', 'CA-QC'] },
    ],
    [
      'whole postal codes, once each, and a network',
      {
        coverage: { postcodes: ['K1A 0B1', 'K1A 0B2', 'K1A 0B1'], exclude: ['K1A 0B2'] },
        distributor: 'Grid',
      },
      {
        country: 'CA',
        postalCodes: ['K1A 0B1', 'K1A 0B2'],
        excludedPostalCodes: ['K1A 0B2'],
        networkOperators: [{ name: 'Grid' }],
      },
    ],
    [
      'a grid supply point group',
      { country: 'GB', coverage: { gsp: '_B' } },
      { country: 'GB', gridAreas: [{ scheme: 'GB-GSP', value: '_B' }] },
    ],
    [
      'the territory of a utility',
      { country: 'US', region: 'AL', coverage: { utilityId: '195' } },
      {
        country: 'US',
        subdivisions: ['US-AL'],
        gridAreas: [{ scheme: 'US-EIA', value: '195' }],
      },
    ],
  ])('maps %s', (_, meta, area) => {
    const { report, applicability } = importMeta(meta);
    expect(applicability).toEqual({ areas: [area] });
    expect(report.findings.map((f) => f.code)).not.toContain(AS_TEXT);
  });

  // Each would pass for an offer of the whole country if it were left out.
  test.each<[string, Record<string, unknown>, readonly string[]]>([
    ['a region that is no ISO 3166-2 code', { region: 'East' }, ['/meta/region']],
    [
      'a region of a country whose codes are not known here',
      { country: 'BR', region: 'SP' },
      ['/meta/region'],
    ],
    [
      'regions that name a network',
      { region: 'ON', regions: ['ON', 'Grid East'] },
      ['/meta/regions', '/meta/region'],
    ],
    [
      'the network of one of several regions',
      { regions: ['ON', 'QC'], distributor: 'Grid' },
      ['/meta/distributor'],
    ],
    [
      'postal code prefixes',
      { coverage: { postcodes: ['K1A', 'K1B'] } },
      ['/meta/coverage/postcodes'],
    ],
    [
      'a list with one unreadable code',
      { coverage: { exclude: ['K1A 0B1', 7] } },
      ['/meta/coverage/exclude'],
    ],
    ['a grid area of another country', { coverage: { gsp: '_B' } }, ['/meta/coverage/gsp']],
    ['a region without a country', { country: undefined, region: 'ON' }, ['/meta/region']],
  ])('keeps %s as a criterion no program can decide', (_, meta, paths) => {
    const { report, applicability } = importMeta(meta);
    expect(applicability?.requires?.map((c) => c.type)).toEqual(paths.map(() => 'OTHER'));
    expect(report.findings.filter((f) => f.code === AS_TEXT).map((f) => f.path)).toEqual(paths);
  });
});

describe('restrictions (§4.10)', () => {
  const entryWith = (restrictions: unknown): Entry =>
    edited(danish() as Entry, (e) => {
      delete e.meta.distributor;
      Object.assign(e.meta, { restrictions });
    });
  const importRestrictions = (restrictions: unknown) => {
    const entry = entryWith(restrictions);
    const result = importEntry(entry);
    const { areas: _, ...applicability } = planOf(result).applicability ?? {};
    return { applicability, findings: checked(entry, result).findings };
  };
  const asText = (findings: readonly { code: string; path?: string }[]) =>
    findings.filter((f) => f.code === 'APPLICABILITY_AS_TEXT').map((f) => f.path);
  const kwh = (type: string, value: number) => ({ type, value, unit: 'kWh/year' });

  test('each type with a counterpart becomes that criterion', () => {
    const { applicability, findings } = importRestrictions([
      { type: 'new-customer' },
      { type: 'existing-customer', description: 'For two years' },
      { type: 'new-connection' },
      { type: 'membership', description: 'Group purchase' },
      { type: 'other-purchase', description: 'A gas contract' },
      { type: 'main-home' },
      { type: 'second-home' },
      { type: 'other', description: 'Employees only' },
    ]);
    expect(applicability).toEqual({
      requires: [
        { type: 'NEW_CUSTOMER' },
        { type: 'EXISTING_CUSTOMER', description: 'For two years' },
        { type: 'NEW_CONNECTION' },
        { type: 'MEMBERSHIP', description: 'Group purchase' },
        { type: 'OTHER_PURCHASE', description: 'A gas contract' },
        { type: 'MAIN_HOME' },
        { type: 'SECOND_HOME' },
        { type: 'OTHER', description: 'Employees only' },
      ],
    });
    expect(asText(findings)).toEqual([]);
  });

  test.each<[string, readonly unknown[], unknown]>([
    [
      'both limits, included',
      [kwh('min-consumption', 1000), kwh('max-consumption', 5000.5)],
      { min: '1000', minIncluded: true, max: '5000.5', maxIncluded: true },
    ],
    [
      'the narrowest of several limits',
      [
        kwh('min-consumption', 1000),
        kwh('min-consumption', 2000),
        kwh('max-consumption', 9000),
        kwh('max-consumption', 10000),
      ],
      { min: '2000', minIncluded: true, max: '9000', maxIncluded: true },
    ],
    [
      'one exact consumption',
      [kwh('min-consumption', 0), kwh('max-consumption', 0)],
      { max: '0', maxIncluded: true },
    ],
    ['nothing from a least consumption of zero', [kwh('min-consumption', 0)], undefined],
  ])('the yearly consumption: %s', (_, restrictions, range) => {
    const { applicability, findings } = importRestrictions(restrictions);
    expect(applicability).toEqual(range === undefined ? {} : { annualConsumptionKwh: range });
    expect(asText(findings)).toEqual([]);
  });

  test('what no member holds stays as a criterion no program can decide', () => {
    const { applicability, findings } = importRestrictions([
      { type: 'min-power', value: 3, unit: 'kW' },
      { type: 'max-power', value: 36, unit: 'kVA', description: 'Single-phase' },
      { type: 'equipment', description: 'Solar panels' },
      { ...kwh('max-consumption', 5000), description: 'At off-peak hours' },
    ]);
    expect(applicability).toEqual({
      requires: [
        { type: 'OTHER', description: 'Subscribed power of at least 3 kW' },
        { type: 'OTHER', description: 'Subscribed power of at most 36 kVA: Single-phase' },
        { type: 'OTHER', description: 'Equipment: Solar panels' },
        { type: 'OTHER', description: 'Consumption of at most 5000 kWh/year: At off-peak hours' },
      ],
    });
    expect(asText(findings)).toEqual([0, 1, 2, 3].map((i) => `/meta/restrictions/${i}`));
  });

  test('a described limit does not narrow the one on the whole consumption', () => {
    const { applicability, findings } = importRestrictions([
      kwh('max-consumption', 9000),
      { ...kwh('max-consumption', 5000), description: 'At off-peak hours' },
    ]);
    expect(applicability).toEqual({
      annualConsumptionKwh: { max: '9000', maxIncluded: true },
      requires: [
        { type: 'OTHER', description: 'Consumption of at most 5000 kWh/year: At off-peak hours' },
      ],
    });
    expect(asText(findings)).toEqual(['/meta/restrictions/1']);
  });

  test('joins the restrictions of the area, each criterion once', () => {
    const entry = entryWith([{ type: 'main-home' }, { type: 'main-home' }]);
    entry.meta.region = 'East';
    expect(planOf(importEntry(entry)).applicability?.requires?.map((c) => c.type)).toEqual([
      'OTHER',
      'MAIN_HOME',
    ]);
  });

  test.each<[string, unknown, string]>([
    ['no list', 'new-customer', ''],
    ['an empty list', [], ''],
    ['an item that is no object', ['new-customer'], '/0'],
    ['an unknown type', [{ type: 'constructor' }], '/0/type'],
    ['a membership without words', [{ type: 'membership' }], '/0/description'],
    ['a blank description', [{ type: 'other', description: ' ' }], '/0/description'],
    ['a limit without a value', [{ type: 'max-power', unit: 'kW' }], '/0/value'],
    ['a limit in another unit', [{ type: 'max-consumption', value: 1, unit: 'kW' }], '/0/unit'],
    ['a value that limits nothing', [{ type: 'main-home', value: 1 }], '/0/value'],
    [
      'limits that no consumption meets',
      [kwh('min-consumption', 5000), kwh('max-consumption', 1000)],
      '',
    ],
  ])('refuses %s', (_, restrictions, path) => {
    const entry = entryWith(restrictions);
    const result = importEntry(entry);
    expect(result.status).toBe('UNSUPPORTED');
    expect(checked(entry, result).findings).toMatchObject([
      { code: 'MALFORMED_FIELD', path: `/meta/restrictions${path}` },
    ]);
  });
});

describe('price scope (§9.6)', () => {
  const withScope = (priceScope: unknown): Entry =>
    edited(danish() as Entry, (e) => void Object.assign(e.meta, { priceScope }));

  test("the retailer's part is the supply", () => {
    const result = importEntry(withScope('energy'));
    expect(result.status).toBe('LOSSLESS');
    expect(planOf(result).priceScope).toEqual(['SUPPLY']);
  });

  test('network charges name no part: reported, not guessed', () => {
    const entry = withScope('network');
    const result = importEntry(entry);
    expect(result.status).toBe('PARTIAL');
    expect(planOf(result)).not.toHaveProperty('priceScope');
    expect(checked(entry, result).findings).toContainEqual(
      expect.objectContaining({ code: 'PRICE_SCOPE', path: '/meta/priceScope' }),
    );
  });

  test('an unknown scope is refused', () => {
    expect(codes(importEntry(withScope('taxes')))).toEqual(['UNMAPPED_FIELD:MALFORMED_FIELD']);
  });
});

describe('indexed prices (§4.7.3)', () => {
  const all = (id: string, formula: unknown) => ({
    bands: [{ id, name: id, formula }],
    schedule: [{ days: 'all', from: '00:00', to: '24:00', band: id }],
  });
  const month = { id: 'market-month', name: 'Market, month', unit: 'EUR/MWh', period: 'month' };
  const quarter = { ...month, id: 'market-quarter', unit: 'EUR/kWh', period: 'quarter' };
  const buy = { index: 'market-month', factor: 1.2, constant: 0.03 };
  const sell = { index: 'market-month', factor: 0.8, constant: -0.02 };
  const indexed = (tariff: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) =>
    edited(danish() as Entry, (e) => {
      Object.assign(e.meta, { currency: 'EUR', timezone: 'Europe/Brussels', ...meta });
      e.tariff = {
        kind: 'indexed',
        validFrom: '2026-12-01',
        indices: [month],
        import: all('all', buy),
        ...tariff,
      };
    });
  const components = (entry: unknown) =>
    version(planOf(importEntry(entry))).componentGroups.flatMap((g) =>
      g.elements.flatMap((e) => e.priceComponents),
    );

  test('a formula keeps its numbers, and changes its two signs for what the customer sells', () => {
    const entry = indexed({ export: all('all', sell) });
    const result = importEntry(entry);
    checked(entry, result);
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toContain('ASSUMPTION:INDEX_ID_SCOPED');
    const indexId = 'open-energy-tariffs/market-month';
    expect(components(entry)).toEqual([
      {
        dimension: 'ENERGY',
        priceFormula: { constant: '0.03', terms: [{ indexId, factor: '1.2' }] },
      },
      {
        dimension: 'FEED_IN_ENERGY',
        priceFormula: { constant: '0.02', terms: [{ indexId, factor: '-0.8' }] },
      },
    ]);
    expect(planOf(result).extensions![OPEN_ENERGY_TARIFFS_EXTENSION]).toMatchObject({
      indices: [month],
    });
  });

  /** Snapshot of an index of the catalogue: `[start, end, value]`, instants or local dates. */
  const snapshot = (
    id: string,
    unit: 'KWH' | 'MWH',
    values: readonly (readonly [string, string, string])[],
  ): PriceIndexSnapshot => {
    const instant = (at: string) =>
      (at.length > 10
        ? Temporal.Instant.from(at)
        : Temporal.PlainDate.from(at).toZonedDateTime('Europe/Brussels').toInstant()
      ).toString();
    return {
      specVersion: '0.1',
      index: {
        id: `open-energy-tariffs/${id}`,
        currency: 'EUR',
        unit,
        priceBasis: 'TAX_EXCLUDED',
      },
      source: {
        id: 'synthetic',
        authority: 'AUTHORITATIVE',
        licence: 'CC0-1.0',
        attribution: 'Invented values',
      },
      retrievedAt: '2027-02-01T00:00:00Z',
      observations: values.map(([start, end, value]) => ({
        start: instant(start),
        end: instant(end),
        status: 'CONFIRMED',
        value,
      })),
      findings: [],
    };
  };
  /** Prices, then gaps, as `date start-end`, with the offset where the clock changes. */
  const resolved = (
    plan: TariffPlan,
    snapshots: readonly PriceIndexSnapshot[],
    [from, to]: readonly [string, string],
    rest: Partial<PlanResolutionRequest> = {},
  ) => {
    const { intervals, gaps } = resolvePlan({
      plan,
      observations: [],
      priceIndexSnapshots: snapshots,
      period: { fromTariffDay: from, toTariffDay: to },
      ...rest,
    }).data!;
    const span = (i: { start: string; end: string }) =>
      [i.start, i.end].map((at) => at.slice(5, 16) + at.slice(19, 22)).join('/');
    return {
      prices: intervals.map((i) => `${span(i)} ${Number(i.pricePerKwh)}`),
      gaps: gaps.map((g) => `${span(g)} ${g.reason}`),
    };
  };
  const planWith = (period: string, tariff: Record<string, unknown> = {}) =>
    planOf(
      importEntry(
        indexed({
          validFrom: '2026-10-01',
          indices: [{ ...month, period }],
          export: all('all', sell),
          ...tariff,
        }),
      ),
    );

  describe('resolution, buying at 1.2 x index + 0.03 and selling at 0.8 x index - 0.02', () => {
    const NEW_YEAR = ['2026-12-31', '2027-01-02'] as const;
    const cases: {
      name: string;
      period: string;
      values: readonly (readonly [string, string, string])[];
      on: readonly [string, string];
      buying: { prices: string[]; gaps: string[] };
      selling: { prices: string[]; gaps: string[] };
    }[] = [
      {
        name: 'a month ends with the local year, and the next one has no value',
        period: 'month',
        values: [['2026-12-01', '2027-01-01', '100']],
        on: NEW_YEAR,
        buying: {
          prices: ['12-31T00:00+01/01-01T00:00+01 0.15'],
          gaps: ['01-01T00:00+01/01-02T00:00+01 MISSING_INDEX_VALUE'],
        },
        selling: {
          prices: ['12-31T00:00+01/01-01T00:00+01 -0.06'],
          gaps: ['01-01T00:00+01/01-02T00:00+01 MISSING_INDEX_VALUE'],
        },
      },
      {
        name: 'a quarter follows another, with a negative value',
        period: 'quarter',
        values: [
          ['2026-10-01', '2027-01-01', '100'],
          ['2027-01-01', '2027-04-01', '-50'],
        ],
        on: NEW_YEAR,
        buying: {
          prices: ['12-31T00:00+01/01-01T00:00+01 0.15', '01-01T00:00+01/01-02T00:00+01 -0.03'],
          gaps: [],
        },
        // Below 25 EUR/MWh, the customer pays to inject.
        selling: {
          prices: ['12-31T00:00+01/01-01T00:00+01 -0.06', '01-01T00:00+01/01-02T00:00+01 0.06'],
          gaps: [],
        },
      },
      {
        name: 'the hour that the clock repeats has two values, and a missing hour stays a gap',
        period: 'hour',
        values: [
          ['2026-10-24T22:00:00Z', '2026-10-24T23:00:00Z', '10'],
          ['2026-10-25T00:00:00Z', '2026-10-25T01:00:00Z', '100'],
          ['2026-10-25T01:00:00Z', '2026-10-25T02:00:00Z', '-50'],
        ],
        on: ['2026-10-25', '2026-10-26'],
        buying: {
          prices: [
            '10-25T00:00+02/10-25T01:00+02 0.042',
            '10-25T02:00+02/10-25T02:00+01 0.15',
            '10-25T02:00+01/10-25T03:00+01 -0.03',
          ],
          gaps: [
            '10-25T01:00+02/10-25T02:00+02 MISSING_INDEX_VALUE',
            '10-25T03:00+01/10-26T00:00+01 MISSING_INDEX_VALUE',
          ],
        },
        selling: {
          prices: [
            '10-25T00:00+02/10-25T01:00+02 0.012',
            '10-25T02:00+02/10-25T02:00+01 -0.06',
            '10-25T02:00+01/10-25T03:00+01 0.06',
          ],
          gaps: [
            '10-25T01:00+02/10-25T02:00+02 MISSING_INDEX_VALUE',
            '10-25T03:00+01/10-26T00:00+01 MISSING_INDEX_VALUE',
          ],
        },
      },
      {
        name: 'a quarter-hour between two values stays a gap',
        period: 'quarter-hour',
        values: [
          ['2027-01-01T11:00:00Z', '2027-01-01T11:15:00Z', '100'],
          ['2027-01-01T11:30:00Z', '2027-01-01T11:45:00Z', '-50'],
        ],
        on: ['2027-01-01', '2027-01-02'],
        buying: {
          prices: ['01-01T12:00+01/01-01T12:15+01 0.15', '01-01T12:30+01/01-01T12:45+01 -0.03'],
          gaps: [
            '01-01T00:00+01/01-01T12:00+01 MISSING_INDEX_VALUE',
            '01-01T12:15+01/01-01T12:30+01 MISSING_INDEX_VALUE',
            '01-01T12:45+01/01-02T00:00+01 MISSING_INDEX_VALUE',
          ],
        },
        selling: {
          prices: ['01-01T12:00+01/01-01T12:15+01 -0.06', '01-01T12:30+01/01-01T12:45+01 0.06'],
          gaps: [
            '01-01T00:00+01/01-01T12:00+01 MISSING_INDEX_VALUE',
            '01-01T12:15+01/01-01T12:30+01 MISSING_INDEX_VALUE',
            '01-01T12:45+01/01-02T00:00+01 MISSING_INDEX_VALUE',
          ],
        },
      },
    ];

    test.each(cases)('$name', ({ period, values, on, buying, selling }) => {
      const plan = planWith(period);
      const snapshots = [snapshot('market-month', 'MWH', values)];
      expect(openEnergyTariffsIndexSnapshotIssues(plan, snapshots[0]!)).toEqual([]);
      expect(resolved(plan, snapshots, on)).toEqual(buying);
      expect(resolved(plan, snapshots, on, { dimension: 'FEED_IN_ENERGY' })).toEqual(selling);
    });

    test('without any value, every hour is a gap', () => {
      for (const dimension of ['ENERGY', 'FEED_IN_ENERGY'] as const) {
        const { prices, gaps } = resolved(planWith('month'), [], NEW_YEAR, { dimension });
        expect(prices).toEqual([]);
        expect(new Set(gaps.map((g) => g.split(' ')[1]))).toEqual(new Set(['MISSING_INDEX_VALUE']));
      }
    });

    test('default hours: the contract gives those of Friday, and Saturday needs none', () => {
      const night = { ...buy, factor: 1 };
      const plan = planWith('month', {
        import: {
          bands: [
            { id: 'day', name: 'Day', role: 'peak', formula: buy },
            { id: 'night', name: 'Night', role: 'offpeak', formula: night },
          ],
          schedule: [
            { days: 'weekday', from: '07:00', to: '22:00', band: 'day' },
            { days: 'weekday', from: '22:00', to: '07:00', band: 'night' },
            { days: 'weekend', from: '00:00', to: '24:00', band: 'night' },
          ],
          scheduleIsDefault: true,
        },
      });
      const values = [snapshot('market-month', 'MWH', [['2027-01-01', '2027-02-01', '100']])];
      const friday = ['2027-01-08', '2027-01-10'] as const;
      const contract = {
        specVersion: '0.1' as const,
        tariffPlanId: plan.id,
        parameters: {
          offPeakWindows: [
            { start: '00:00', end: '06:00' },
            { start: '21:00', end: '24:00' },
          ],
        },
      };
      expect(resolved(plan, values, friday, { contract })).toEqual({
        prices: [
          '01-08T00:00+01/01-08T06:00+01 0.13',
          '01-08T06:00+01/01-08T21:00+01 0.15',
          '01-08T21:00+01/01-09T00:00+01 0.13',
          '01-09T00:00+01/01-10T00:00+01 0.13',
        ],
        gaps: [],
      });
      expect(resolved(plan, values, friday)).toEqual({
        prices: ['01-09T00:00+01/01-10T00:00+01 0.13'],
        gaps: ['01-08T00:00+01/01-09T00:00+01 MISSING_CONTRACT_PARAMETER'],
      });
    });
  });

  test('which contracts have the formulas is a reported loss, since nothing in the plan says it', () => {
    const note = 'Formulas are for contracts signed in the month concerned.';
    const entry = indexed({}, { notes: note });
    const result = importEntry(entry);
    expect(checked(entry, result)).toMatchObject({
      status: 'PARTIAL',
      findings: expect.arrayContaining([
        expect.objectContaining({
          code: 'PRICING_RESTRICTION',
          category: 'UNSUPPORTED_FEATURE',
          path: '/tariff/validFrom',
        }),
      ]),
    });
    const plan = planOf(result);
    expect(plan.applicability).not.toHaveProperty('subscriptionPeriod');
    // Two customers consume on one day, and only the second signed under this offer. They get
    // one price: the finding is all that tells the first one apart.
    const values = [snapshot('market-month', 'MWH', [['2026-12-01', '2027-01-01', '100']])];
    const [earlier, later] = ['2026-06-01', '2026-12-10'].map((commencement) =>
      resolved(plan, values, ['2026-12-15', '2026-12-16'], {
        contract: {
          specVersion: '0.1',
          tariffPlanId: plan.id,
          commencement,
          parameters: {},
        },
      }),
    );
    expect(later!.prices).toHaveLength(1);
    expect(earlier).toEqual(later);
  });

  test('the same loss is reported for fixed prices whose notes state it', () => {
    const fixed = (notes: string) =>
      edited(danish() as Entry, (e) => void Object.assign(e.meta, { notes }));
    const signed = importEntry(
      fixed('Energy part only. Prices are for contracts signed in the month concerned. More.'),
    );
    expect(signed.status).toBe('PARTIAL');
    expect(codes(signed)).toContain('UNSUPPORTED_FEATURE:PRICING_RESTRICTION');
    expect(importEntry(fixed('Prices of January.')).status).toBe('LOSSLESS');
  });

  describe('a snapshot is checked against the index that the entry declares', () => {
    const issues = (period: string, values: readonly (readonly [string, string, string])[]) =>
      openEnergyTariffsIndexSnapshotIssues(
        planWith(period),
        snapshot('market-month', 'MWH', values),
      ).map((i) => i.path);

    test.each<[string, string, string, string]>([
      ['two months', 'month', '2026-12-01', '2027-02-01'],
      ['a month in UTC', 'month', '2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z'],
      ['a quarter that starts in February', 'quarter', '2027-02-01', '2027-05-01'],
      ['one hour of a quarter', 'quarter', '2027-01-01T00:00:00Z', '2027-01-01T01:00:00Z'],
      ['a quarter of an hour', 'hour', '2027-01-01T00:00:00Z', '2027-01-01T00:15:00Z'],
      ['an hour', 'quarter-hour', '2027-01-01T00:00:00Z', '2027-01-01T01:00:00Z'],
      ['a shifted hour', 'hour', '2027-01-01T00:30:00Z', '2027-01-01T01:30:00Z'],
    ])('%s is not one %s', (_, period, start, end) =>
      expect(issues(period, [[start, end, '1']])).toEqual(['/observations/0']),
    );

    test('a bound that is no instant is reported, and the next observations are still checked', () => {
      const good = { start: '2027-01-01T00:00:00Z', end: '2027-01-01T01:00:00Z' };
      const [observation] = snapshot('market-month', 'MWH', [
        [good.start, good.end, '1'],
      ]).observations;
      const paths = (...bounds: readonly Partial<typeof good>[]) =>
        openEnergyTariffsIndexSnapshotIssues(planWith('hour'), {
          ...snapshot('market-month', 'MWH', []),
          observations: bounds.map((b) => ({ ...observation!, ...b })),
        }).map((i) => i.path);
      expect(paths({ start: '2026-02-30T00:00:00Z' })).toEqual(['/observations/0/start']);
      // The start is on no whole hour, and the end is still read.
      expect(paths({ start: '2027-01-01T00:30:00Z', end: '2027-01-01T01:00:00' })).toEqual([
        '/observations/0/end',
      ]);
      expect(
        paths({ start: '2027-01-01T00:00:00', end: 'soon' }, {}, { end: '2027-01-01T02:00:00Z' }),
      ).toEqual(['/observations/0/start', '/observations/0/end', '/observations/2']);
    });

    test('so are its unit, its taxes and its id', () => {
      const plan = planWith('month');
      const good = snapshot('market-month', 'MWH', []);
      const paths = (index: Partial<PriceIndexSnapshot['index']>) =>
        openEnergyTariffsIndexSnapshotIssues(plan, {
          ...good,
          index: { ...good.index, ...index },
        }).map((i) => i.path);
      expect(paths({})).toEqual([]);
      expect(paths({ currency: 'SEK', unit: 'KWH', priceBasis: 'TAX_INCLUDED' })).toEqual([
        '/index/currency',
        '/index/unit',
        '/index/priceBasis',
      ]);
      expect(paths({ id: 'market-month' })).toEqual(['/index/id']);
    });
  });

  test('bands may follow different indices, or none', () => {
    const entry = indexed({
      indices: [month, quarter],
      import: {
        bands: [
          { id: 'day', name: 'Day', formula: buy },
          { id: 'night', name: 'Night', formula: { ...buy, index: 'market-quarter' } },
          { id: 'weekend', name: 'Weekend', rate: 0.11 },
        ],
        schedule: [
          { days: 'weekday', from: '07:00', to: '22:00', band: 'day' },
          { days: 'weekday', from: '22:00', to: '07:00', band: 'night' },
          { days: 'weekend', from: '00:00', to: '24:00', band: 'weekend' },
        ],
      },
      export: { flatRate: 0.02 },
    });
    checked(entry, importEntry(entry));
    expect(
      components(entry).map((c) => c.price ?? c.priceFormula!.terms.map((t) => t.indexId).join()),
    ).toEqual([
      'open-energy-tariffs/market-month',
      'open-energy-tariffs/market-quarter',
      '0.11',
      '-0.02',
    ]);
  });

  test.each(['hour', 'quarter-hour'])('the value of an index may hold for one %s', (period) =>
    expect(importEntry(indexed({ indices: [{ ...month, period }] })).data).toBeDefined(),
  );

  test.each<[string, Record<string, unknown>, string]>([
    [
      'an undeclared index',
      { import: all('all', { ...buy, index: 'other' }), export: all('all', sell) },
      'MISSING_DATA:UNKNOWN_INDEX',
    ],
    ['no index', { indices: undefined }, 'UNMAPPED_FIELD:MALFORMED_FIELD'],
    ['an index declared twice', { indices: [month, month] }, 'UNMAPPED_FIELD:MALFORMED_FIELD'],
    [
      'a yearly index',
      { indices: [{ ...month, period: 'year' }] },
      'UNMAPPED_FIELD:MALFORMED_FIELD',
    ],
    [
      'an index per kW',
      { indices: [{ ...month, unit: 'EUR/kW' }] },
      'UNMAPPED_FIELD:MALFORMED_FIELD',
    ],
    [
      'an index in another currency',
      { indices: [{ ...month, unit: 'SEK/MWh' }] },
      'UNSUPPORTED_FEATURE:INDEX_CURRENCY_MISMATCH',
    ],
    [
      'a factor of zero',
      { import: all('all', { ...buy, factor: 0 }) },
      'UNMAPPED_FIELD:MALFORMED_FIELD',
    ],
    [
      'no constant',
      { import: all('all', { ...buy, constant: undefined }) },
      'UNMAPPED_FIELD:MALFORMED_FIELD',
    ],
    [
      'another term',
      { import: all('all', { ...buy, maximum: 1 }) },
      'UNSUPPORTED_FEATURE:UNKNOWN_MEMBER',
    ],
    [
      'no formula',
      {
        import: {
          bands: [{ id: 'all', name: 'All', rate: 0.1 }],
          schedule: all('all', buy).schedule,
        },
      },
      'UNSUPPORTED_FEATURE:INCONSISTENT_KIND',
    ],
    [
      'an index that no formula follows',
      { indices: [month, quarter] },
      'UNSUPPORTED_FEATURE:UNUSED_INDEX',
    ],
    ['a flat rate', { import: { flatRate: 0.1 } }, 'UNSUPPORTED_FEATURE:INCONSISTENT_KIND'],
    ['another kind', { kind: 'tou' }, 'UNSUPPORTED_FEATURE:INCONSISTENT_KIND'],
    ['another kind, no index', { kind: 'tou', indices: undefined }, 'MISSING_DATA:UNKNOWN_INDEX'],
  ])('refuses %s', (_, tariff, code) => {
    expect(codes(importEntry(JSON.parse(JSON.stringify(indexed(tariff)))))).toEqual([code]);
  });

  test('an index that only a dropped export side follows does not refuse the import side', () => {
    const entry = indexed({
      indices: [month, quarter],
      export: all('all', { ...sell, index: 'market-quarter', factor: 0 }),
    });
    const result = importEntry(entry);
    checked(entry, result);
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures.map((f) => f.source)).toContain('tariff.export');
    expect(components(entry).map((c) => c.dimension)).toEqual(['ENERGY']);
  });

  test('refuses a rate beside a formula, and season rates', () => {
    const withBand = (extra: Record<string, unknown>, tariff = {}) => {
      const structure = all('all', buy);
      Object.assign(structure.bands[0]!, extra);
      return codes(importEntry(indexed({ import: structure, ...tariff })));
    };
    expect(withBand({ rate: 0.1 })).toEqual(['UNMAPPED_FIELD:MALFORMED_FIELD']);
    expect(
      withBand(
        { seasonRates: { summer: 0.1 } },
        { seasons: [{ id: 'summer', name: 'Summer', from: 5, to: 8 }] },
      ),
    ).toEqual(['UNSUPPORTED_FEATURE:INCONSISTENT_KIND']);
  });

  test('refuses prices with taxes: the formulas apply before them', () => {
    expect(codes(importOpenEnergyTariffsEntry(indexed({}, { taxBasis: 'included' })))).toContain(
      'UNSUPPORTED_FEATURE:INDEXED_PRICES_WITH_TAXES',
    );
  });
});

describe('fields upstream added on 2026-12-30 and 2027-01-01', () => {
  const withMeta = (meta: Record<string, unknown>): Entry =>
    edited(danish() as Entry, (e) => void Object.assign(e.meta, meta));
  const MALFORMED = ['UNMAPPED_FIELD:MALFORMED_FIELD'];
  const wind = { source: 'wind', percentage: 60.5 };
  const green = { source: 'other-green', percentage: 39.5 };
  const mix = {
    year: 2025,
    sources: [
      { source: 'nuclear', percentage: 75.19 },
      { source: 'other-fossil', percentage: 0 },
    ],
    co2GramsPerKwh: 14.99,
    nuclearWasteGramsPerKwh: 0.00203,
    sourceUrl: 'https://example.org/mix',
  };
  const record = {
    id: 'dk-synthetic',
    name: 'Synthetic brand',
    legalName: 'Synthetic A/S',
    country: 'DK',
    website: 'https://example.org',
    logo: 'https://example.org/logo.svg',
    identifiers: [{ scheme: 'DK-CVR', value: '12345678' }],
    energyMixes: [mix],
  };
  const withRecord = (entry: unknown, providerRecord: unknown) =>
    importOpenEnergyTariffsEntry(entry, { priceBasis: 'TAX_EXCLUDED', providerRecord });

  test('the mix of the plan stays apart from that of its supplier', () => {
    const entry = withMeta({
      providerId: 'dk-synthetic',
      sourceUrl: 'https://example.org/plan',
      energyMixes: [
        { sources: [wind, green] },
        { year: 2025, sources: [wind], sourceUrl: 'https://example.org/2025' },
      ],
    });
    const result = withRecord(entry, record);
    const plan = planOf(result);
    checked(entry, result);
    expect(result.status).toBe('LOSSLESS');
    expect(plan.energyMixes).toEqual([
      // Upstream leaves the address out when it is that of the entry.
      { shares: { WIND: '60.5', GENERAL_GREEN: '39.5' }, uri: 'https://example.org/plan' },
      { year: '2025', shares: { WIND: '60.5' }, uri: 'https://example.org/2025' },
    ]);
    // The licence is that of the entry, and the plan says so.
    expect(plan.provenance.notes?.join()).toContain('record dk-synthetic');
    expect(plan.provider).toEqual({
      id: 'dk-synthetic',
      // The name of the entry, not that of the record.
      name: (entry.meta as { provider: string }).provider,
      legalName: 'Synthetic A/S',
      country: 'DK',
      website: 'https://example.org',
      logo: 'https://example.org/logo.svg',
      identifiers: [{ scheme: 'DK-CVR', value: '12345678' }],
      energyMixes: [
        {
          year: '2025',
          shares: { NUCLEAR: '75.19', GENERAL_FOSSIL: '0' },
          co2GramsPerKwh: '14.99',
          nuclearWasteGramsPerKwh: '0.00203',
          uri: 'https://example.org/mix',
        },
      ],
    });
  });

  test('a mix is never read as a green declaration, and its absence says nothing', () => {
    const all = importEntry(
      withMeta({ energyMixes: [{ sources: [{ source: 'other-green', percentage: 100 }] }] }),
    );
    expect(planOf(all).energyMixes?.[0]).not.toHaveProperty('greenDeclaration');
    expect(planOf(importEntry(danish()))).not.toHaveProperty('energyMixes');
  });

  test('without its record, a provider keeps its id', () => {
    const entry = withMeta({ providerId: 'dk-synthetic' });
    expect(planOf(importEntry(entry)).provider).toEqual({
      id: 'dk-synthetic',
      name: entry.meta.provider,
    });
  });

  test.each<[string, unknown]>([
    ['an empty list', []],
    ['no source', [{ sources: [] }]],
    ['an unknown source', [{ sources: [{ source: 'green', percentage: 1 }] }]],
    [
      'a source named like a prototype member',
      [{ sources: [{ source: '__proto__', percentage: 1 }] }],
    ],
    ['a source listed twice', [{ sources: [wind, wind] }]],
    ['a share above 100', [{ sources: [{ source: 'wind', percentage: 100.1 }] }]],
    [
      'a year listed twice',
      [
        { year: 2025, sources: [wind] },
        { year: 2025, sources: [green] },
      ],
    ],
    ['two mixes without a year', [{ sources: [wind] }, { sources: [green] }]],
    ['a year before 2000', [{ year: 1999, sources: [wind] }]],
    ['a year after 2100', [{ year: 2101, sources: [wind] }]],
    ['a year that is not a whole number', [{ year: 2025.5, sources: [wind] }]],
    ['an address that is not a web one', [{ sources: [wind], sourceUrl: 'mix.pdf' }]],
  ])('refuses a mix with %s', (_, energyMixes) => {
    expect(codes(importEntry(withMeta({ energyMixes })))).toEqual(MALFORMED);
  });

  test.each<[string, unknown]>([
    ['of another provider', { ...record, id: 'dk-other' }],
    ['with a broken mix', { ...record, energyMixes: [{ year: 2025, sources: [] }] }],
    ['with a mix without a year', { ...record, energyMixes: [{ ...mix, year: undefined }] }],
    ['with a mix without a source', { ...record, energyMixes: [{ ...mix, sourceUrl: undefined }] }],
    ['with a mix before 2000', { ...record, energyMixes: [{ ...mix, year: 1999 }] }],
    ['with a mix after 2100', { ...record, energyMixes: [{ ...mix, year: 2101 }] }],
    ['with an unknown member', { ...record, siren: '1' }],
    [
      'with a number its register cannot have',
      { ...record, identifiers: [{ scheme: 'DK-CVR', value: '123' }] },
    ],
    [
      'with an identifier that has spaces',
      { ...record, identifiers: [{ scheme: 'X', value: '1 2' }] },
    ],
    ['with an empty list of identifiers', { ...record, identifiers: [] }],
    ['with a logo that is not a web address', { ...record, logo: 'logo.svg' }],
    ['with a country that is not a code', { ...record, country: 'Denmark' }],
    ['that is not an object', 'dk-synthetic'],
  ])('refuses a provider record %s', (_, providerRecord) => {
    const result = withRecord(withMeta({ providerId: 'dk-synthetic' }), providerRecord);
    expect(codes(result)).toEqual(['UNMAPPED_FIELD:INVALID_IMPORT_OPTION']);
    expect(result.warnings.join()).toContain('options.providerRecord');
  });

  test('refuses a provider record for an entry that names none', () => {
    expect(codes(withRecord(danish(), record))).toEqual(['UNMAPPED_FIELD:INVALID_IMPORT_OPTION']);
  });

  test.each([
    ['included', 'TAX_INCLUDED'],
    ['excluded', 'TAX_EXCLUDED'],
  ] as const)(
    'the tax basis of the entry (%s): agreed, contradicted or alone',
    (taxBasis, stated) => {
      const entry = withMeta({ taxBasis });
      const other = stated === 'TAX_INCLUDED' ? 'TAX_EXCLUDED' : 'TAX_INCLUDED';
      for (const options of [{}, { priceBasis: stated }]) {
        const result = importOpenEnergyTariffsEntry(entry, options);
        expect(planOf(result).priceBasis).toBe(stated);
        expect(codes(result)).not.toContain('ASSUMPTION:PRICE_BASIS_FROM_CALLER');
      }
      const conflict = importOpenEnergyTariffsEntry(entry, { priceBasis: other });
      expect(conflict.data).toBeUndefined();
      expect(codes(conflict)).toEqual(['MISSING_DATA:PRICE_BASIS_CONFLICT']);
    },
  );

  test('without a tax basis in the entry, the option is an assumption', () => {
    const result = importEntry(danish());
    expect(planOf(result).priceBasis).toBe('TAX_EXCLUDED');
    expect(codes(result)).toContain('ASSUMPTION:PRICE_BASIS_FROM_CALLER');
    expect(codes(importOpenEnergyTariffsEntry(danish()))).toEqual([
      'MISSING_DATA:PRICE_BASIS_NOT_STATED',
    ]);
  });

  test('a mixed tax basis is refused, whatever the caller says', () => {
    expect(codes(importEntry(withMeta({ taxBasis: 'mixed' })))).toEqual([
      'UNSUPPORTED_FEATURE:PRICE_BASIS_MIXED',
    ]);
  });

  test('says to whom the plan is sold', () => {
    const plan = planOf(importEntry(withMeta({ customerType: 'business' })));
    expect(plan.applicability).toMatchObject({ customerTypes: ['BUSINESS'] });
  });

  test.each([{ customerType: 'industry' }, { taxBasis: 'net' }, { providerId: 'EDF' }])(
    'refuses %j',
    (meta) => expect(codes(importEntry(withMeta(meta)))).toEqual(MALFORMED),
  );

  describe('hours that are a default, not those of the customer', () => {
    const PEAK_HOURS = { days: 'all', from: '06:00', to: '22:00', band: 'hp' };
    const OFF_PEAK_HOURS = { days: 'all', from: '22:00', to: '06:00', band: 'hc' };
    const bands = [
      { id: 'hp', name: 'Peak', role: 'peak', rate: 0.25 },
      { id: 'hc', name: 'Off-peak', role: 'offpeak', rate: 0.18 },
    ];
    const structure = {
      bands,
      schedule: [OFF_PEAK_HOURS, PEAK_HOURS],
      scheduleIsDefault: true as unknown,
    };
    const french = (rates: Record<string, unknown>, tariff: Record<string, unknown> = {}) =>
      edited(danish() as Entry, (e) => {
        e.meta.timezone = 'Europe/Paris';
        e.tariff = { kind: 'tou', validFrom: '2026-09-01', import: rates, ...tariff };
      });
    /** Prices of one day, from a plan stored as JSON and read again. */
    const day = (
      entry: unknown,
      offPeakWindows?: { start: string; end: string }[],
      on = '2026-10-05',
    ) => {
      const plan = JSON.parse(JSON.stringify(planOf(importEntry(entry)))) as TariffPlan;
      const { intervals, gaps } = resolvePlan({
        plan,
        observations: [],
        period: {
          fromTariffDay: on,
          toTariffDay: Temporal.PlainDate.from(on).add({ days: 1 }).toString(),
        },
        ...(offPeakWindows === undefined
          ? {}
          : {
              contract: {
                specVersion: '0.1',
                tariffPlanId: plan.id,
                parameters: { offPeakWindows },
              },
            }),
      }).data!;
      return [
        ...intervals.map((i) => `${i.startTime}-${i.endTime} ${i.pricePerKwh}`),
        ...gaps.map((g) => g.reason),
      ];
    };

    test('price contract bands, and the default hours stay in the extension', () => {
      const entry = french(structure);
      const result = importEntry(entry);
      checked(entry, result);
      expect(result.status).toBe('LOSSLESS');
      expect(codes(result)).toContain('ASSUMPTION:CONTRACT_TIME_BANDS');
      const plan = planOf(result);
      expect(version(plan).componentGroups[0]!.elements.map((e) => [e.id, e.conditions])).toEqual([
        ['import-hc', { contractTimeBand: 'OFF_PEAK' }],
        ['import-hp', { contractTimeBand: 'PEAK' }],
      ]);
      expect(plan.extensions![OPEN_ENERGY_TARIFFS_EXTENSION]).toMatchObject({
        defaultImportSchedule: [OFF_PEAK_HOURS, PEAK_HOURS],
      });
    });

    test('never resolve without the hours of a contract, which replace them', () => {
      const entry = french(structure);
      expect(new Set(day(entry))).toEqual(new Set(['MISSING_CONTRACT_PARAMETER']));
      // The customer has the default hours.
      expect(
        day(entry, [
          { start: '22:00', end: '24:00' },
          { start: '00:00', end: '06:00' },
        ]),
      ).toEqual(['00:00-06:00 0.18', '06:00-22:00 0.25', '22:00-24:00 0.18']);
      // The customer has others.
      expect(
        day(entry, [
          { start: '01:30', end: '07:30' },
          { start: '12:30', end: '14:30' },
        ]),
      ).toEqual([
        '00:00-01:30 0.25',
        '01:30-07:30 0.18',
        '07:30-12:30 0.25',
        '12:30-14:30 0.18',
        '14:30-24:00 0.25',
      ]);
    });

    test('false, or nothing, keeps the hours of the entry', () => {
      for (const rest of [{ scheduleIsDefault: false }, { scheduleIsDefault: undefined }]) {
        const entry = french(JSON.parse(JSON.stringify({ ...structure, ...rest })));
        expect(day(entry)).toEqual(['00:00-06:00 0.18', '06:00-22:00 0.25', '22:00-24:00 0.18']);
      }
      expect(codes(importEntry(french({ ...structure, scheduleIsDefault: 'yes' })))).toEqual(
        MALFORMED,
      );
    });

    test.each<[string, Record<string, unknown>]>([
      ['a band without a role', { bands: [bands[0], { ...bands[1], role: undefined }] }],
      [
        'hours that differ by day',
        {
          schedule: [
            { ...OFF_PEAK_HOURS, days: 'weekday' },
            { ...OFF_PEAK_HOURS, days: 'weekend' },
            { ...PEAK_HOURS, days: 'weekday' },
            { days: 'weekend', from: '06:00', to: '12:00', band: 'hp' },
            { days: 'weekend', from: '12:00', to: '22:00', band: 'hc' },
          ],
        },
      ],
      ['a hole', { schedule: [OFF_PEAK_HOURS, { ...PEAK_HOURS, from: '07:00' }] }],
      ['one band only', { schedule: [{ ...PEAK_HOURS, from: '00:00', to: '24:00' }] }],
    ])('with %s, they are refused', (_, rest) => {
      const entry = french(JSON.parse(JSON.stringify({ ...structure, ...rest })));
      expect(codes(importEntry(entry))).toEqual([
        'UNSUPPORTED_FEATURE:DEFAULT_SCHEDULE_NOT_MAPPED',
      ]);
    });

    test('leave alone the days that one band prices whole, such as the weekend', () => {
      const entry = french({
        ...structure,
        schedule: [
          { ...OFF_PEAK_HOURS, days: 'weekday' },
          { ...PEAK_HOURS, days: 'weekday' },
          { days: 'weekend', from: '00:00', to: '24:00', band: 'hc' },
        ],
      });
      const result = importEntry(entry);
      checked(entry, result);
      // That the days hold for every customer is an assumption, and it sets a price.
      expect(result.status).toBe('PARTIAL');
      expect(codes(result)).toContain('ASSUMPTION:DEFAULT_HOURS_WHOLE_DAYS');
      const WEEKDAYS = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
      expect(
        version(planOf(result)).componentGroups[0]!.elements.map((e) => [e.id, e.conditions]),
      ).toEqual([
        ['import-hc-weekday', { daysOfWeek: WEEKDAYS, contractTimeBand: 'OFF_PEAK' }],
        ['import-hp-weekday', { daysOfWeek: WEEKDAYS, contractTimeBand: 'PEAK' }],
        ['import-hc-weekend', { daysOfWeek: ['SATURDAY', 'SUNDAY'] }],
      ]);
      const hours = [
        { start: '21:00', end: '24:00' },
        { start: '00:00', end: '06:00' },
      ];
      // A Monday, then a Saturday.
      expect(day(entry, hours)).toEqual([
        '00:00-06:00 0.18',
        '06:00-21:00 0.25',
        '21:00-24:00 0.18',
      ]);
      expect(day(entry, hours, '2026-10-10')).toEqual(['00:00-24:00 0.18']);
      expect(day(entry, undefined, '2026-10-10')).toEqual(['00:00-24:00 0.18']);
      expect(new Set(day(entry))).toEqual(new Set(['MISSING_CONTRACT_PARAMETER']));
    });

    test('with a day calendar, they are refused', () => {
      const entry = edited(
        synthetic('fr-tempo-6-kva') as Entry,
        (e) => void Object.assign(e.tariff.import!, { scheduleIsDefault: true }),
      );
      expect(codes(importEntry(entry))).toEqual([
        'UNSUPPORTED_FEATURE:DEFAULT_SCHEDULE_NOT_MAPPED',
      ]);
    });

    test('of the export side only, leave the import hours as they are', () => {
      const fixed = { bands, schedule: structure.schedule };
      const entry = french(fixed, { export: structure });
      const plan = planOf(importEntry(entry));
      const [imported, exported] = version(plan).componentGroups;
      expect(imported!.elements[0]!.conditions).toHaveProperty('timeWindows');
      expect(exported!.elements.map((e) => e.conditions)).toEqual([
        { contractTimeBand: 'OFF_PEAK' },
        { contractTimeBand: 'PEAK' },
      ]);
      const extension = plan.extensions![OPEN_ENERGY_TARIFFS_EXTENSION];
      expect(extension).toHaveProperty('defaultExportSchedule');
      expect(extension).not.toHaveProperty('defaultImportSchedule');
    });
  });

  test('earlier prices are reported, and never replaced by the current ones', () => {
    const entry = readFixture(
      'sources',
      'open-energy-tariffs',
      'gaps',
      'history-snapshots.experimental.json',
    ) as Entry;
    const result = importEntry(entry);
    checked(entry, result);
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures).toMatchObject([{ code: 'OTHER', path: '/history' }]);
    expect(version(planOf(result)).effective).toEqual({ from: '2026-10-01' });
    const undated = edited(entry, (e) => void delete e.tariff.validFrom);
    expect(codes(importEntry(undated))).toEqual(MALFORMED);
  });
});
