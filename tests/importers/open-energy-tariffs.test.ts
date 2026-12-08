import { describe, expect, test } from 'vite-plus/test';
import {
  OPEN_ENERGY_TARIFFS_EXTENSION,
  OPEN_ENERGY_TARIFFS_V1_FORMAT,
  importOpenEnergyTariffsEntry,
  openEnergyTariffsReportSource,
  planContentHash,
  resolvePlan,
  toConversionReport,
  validatePivotSemantics,
  versionContentHash,
  type ConversionResult,
  type ResolvedScheduleDocument,
  type TariffPlan,
  type TariffPlanVersion,
} from '../../src/index.ts';
import { readFixture } from '../support/fixtures.ts';
import { consumer, edited, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

/** Upstream commit the fixtures mirror. */
const REVISION = '2c18d5bfc0e0cfdf7d0882b05e1f07e1265c42b7';

const upstream = (name: string) =>
  readFixture('sources', 'open-energy-tariffs', 'upstream', `${name}.json`);
const synthetic = (name: string) =>
  readFixture('sources', 'open-energy-tariffs', 'synthetic', `${name}.synthetic.json`);

const ontario = () => upstream('ca-on-ontario-oeb-rpp-time-of-use-winter');
const cerius = () => upstream('dk-cerius-nettarif-c');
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

  test('assumes the version applies since always, as upstream reads a missing validFrom', () => {
    expect(version(plan)).toMatchObject({
      id: 'ca-on-ontario-oeb-rpp-time-of-use-winter@0001-01-01',
      effective: { from: '0001-01-01' },
    });
    expect(codes(result)).toContain('ASSUMPTION:VALID_FROM_NOT_STATED');
    expect(codes(result)).toContain('ASSUMPTION:PRICE_BASIS_FROM_CALLER');
  });

  test('is PARTIAL because the tax basis is the caller’s, a price-setting assumption (§12.3)', () => {
    // Without the caller's basis the entry is refused, so the basis sets every price.
    const entry = edited(cerius() as Entry, () => undefined);
    const result = importEntry(entry);
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures).toEqual([]);
    expect(codes(result)).toEqual([
      'ASSUMPTION:PRICE_BASIS_FROM_CALLER',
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

describe('a CC-BY-4.0 Danish network tariff (upstream file, DKK)', () => {
  const result = importEntry(cerius());
  const plan = planOf(result);

  test('keeps validFrom as the version start and names the licence with its attribution', () => {
    expect(result.status).toBe('PARTIAL');
    expect(plan.currency).toBe('DKK');
    expect(version(plan)).toMatchObject({
      id: 'dk-cerius-nettarif-c@2026-10-01',
      effective: { from: '2026-10-01' },
    });
    expect(plan.provenance.licence).toBe('CC-BY-4.0');
    expect(plan.provenance.attribution).toContain('Cerius');
    expect(plan.provenance.attribution).toContain(
      'https://www.energidataservice.dk/tso-electricity/DatahubPricelist',
    );
    expect(codes(result)).toContain('LICENSING:ATTRIBUTION_REQUIRED');
    expect(codes(result)).not.toContain('ASSUMPTION:VALID_FROM_NOT_STATED');
    const report = checked(cerius(), result);
    expect(report.source).toEqual({
      format: OPEN_ENERGY_TARIFFS_V1_FORMAT,
      sourceId: 'dk-cerius-nettarif-c',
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
      '2026-12-08 00:00-06:00 0.11534',
      '2026-12-08 06:00-17:00 0.34601',
      '2026-12-08 17:00-21:00 1.03803',
      '2026-12-08 21:00-24:00 0.34601',
    ]);
  });
});

describe('a CC0 US URDB entry (upstream file, USD)', () => {
  const result = importEntry(alabama());
  const plan = planOf(result);

  test('prices the daily supply charge as a DAY subscription in its own group', () => {
    expect(result.status).toBe('PARTIAL');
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
    expect(result.status).toBe('PARTIAL');
    checked(entry, result);
  });
});

describe('an AU CDR entry (synthetic) with export, controlled load and a 07:00-07:00 interval', () => {
  const entry = synthetic('au-cdr-business-tou');
  const result = importEntry(entry);
  const plan = planOf(result);

  test('is PARTIAL: export and controlled load are reported, import prices are kept', () => {
    expect(result.status).toBe('PARTIAL');
    expect(result.unmappedFeatures).toEqual([
      expect.objectContaining({
        code: 'NON_ENERGY_DIMENSION',
        category: 'UNSUPPORTED_FEATURE',
        path: '/tariff/export',
      }),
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

describe('features that would misprice are refused', () => {
  test('seasonal rates: UNSUPPORTED, the default rate is never used all year', () => {
    const result = importEntry(synthetic('tw-seasonal-tou'));
    expect(result.status).toBe('UNSUPPORTED');
    expect(result.data).toBeUndefined();
    expect(codes(result)).toEqual(['UNSUPPORTED_FEATURE:SEASONAL_RATES']);
    expect(result.classifiedWarnings?.[0]?.path).toBe('/tariff/import/bands/0/seasonRates');
  });

  test('consumption tiers (reserved for v1.1): UNSUPPORTED', () => {
    const entry = edited(cerius() as Entry, (e) => {
      (e.tariff.import as { bands: Record<string, unknown>[] }).bands[0]!.tiers = [
        { upTo: 100, rate: 0.1 },
        { upTo: null, rate: 0.2 },
      ];
    });
    expect(codes(importEntry(entry))).toEqual(['UNSUPPORTED_FEATURE:CONSUMPTION_TIERS']);
  });

  test('a missing time zone: UNSUPPORTED, never inferred from the country', () => {
    const entry = edited(cerius() as Entry, (e) => {
      delete e.meta.timezone;
    });
    expect(codes(importEntry(entry))).toEqual(['MISSING_DATA:TIME_ZONE_NOT_STATED']);
  });

  test('an unknown time zone: UNSUPPORTED', () => {
    const entry = edited(cerius() as Entry, (e) => {
      e.meta.timezone = 'Europe/Atlantis';
    });
    expect(codes(importEntry(entry))).toEqual(['MISSING_DATA:TIME_ZONE_UNKNOWN']);
  });

  test('no price basis from the caller: UNSUPPORTED, the source states no tax basis', () => {
    const result = importOpenEnergyTariffsEntry(cerius(), {});
    expect(codes(result)).toEqual(['MISSING_DATA:PRICE_BASIS_NOT_STATED']);
  });

  test('a unit other than kWh: UNSUPPORTED', () => {
    const entry = edited(cerius() as Entry, (e) => {
      e.meta.unit = 'MWh';
    });
    expect(codes(importEntry(entry))).toEqual(['UNSUPPORTED_FEATURE:UNSUPPORTED_UNIT']);
  });

  test('a time past 24:00: UNSUPPORTED', () => {
    const entry = edited(cerius() as Entry, (e) => {
      (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule[3]!.to = '24:30';
    });
    expect(codes(importEntry(entry))).toEqual(['UNMAPPED_FIELD:MALFORMED_FIELD']);
  });

  test.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'a day set named like an Object.prototype member (%s) is malformed, never a throw',
    (days) => {
      const entry = edited(cerius() as Entry, (e) => {
        (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule[0]!.days = days;
      });
      const result = importEntry(entry);
      expect(codes(result)).toEqual(['UNMAPPED_FIELD:MALFORMED_FIELD']);
      expect(result.classifiedWarnings?.[0]?.path).toBe('/tariff/import/schedule/0/days');
    },
  );

  test('a band id named like an Object.prototype member is an unknown band', () => {
    const entry = edited(cerius() as Entry, (e) => {
      (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule[0]!.band = '__proto__';
    });
    expect(codes(importEntry(entry))).toEqual(['MISSING_DATA:UNKNOWN_BAND']);
  });

  test('an interval naming an unknown band: UNSUPPORTED', () => {
    const entry = edited(cerius() as Entry, (e) => {
      (e.tariff.import as { schedule: Record<string, unknown>[] }).schedule[0]!.band = 'b9';
    });
    expect(codes(importEntry(entry))).toEqual(['MISSING_DATA:UNKNOWN_BAND']);
  });

  test('a member outside the closed v1 schema, such as history[], is refused', () => {
    const entry = readFixture(
      'sources',
      'open-energy-tariffs',
      'gaps',
      'history-snapshots.experimental.json',
    );
    const result = importEntry(entry);
    expect(codes(result)).toEqual(['UNSUPPORTED_FEATURE:UNKNOWN_MEMBER']);
    expect(result.classifiedWarnings?.[0]?.path).toBe('/history');
  });

  test('a schemaVersion other than "1" is refused', () => {
    const entry = edited(cerius() as Entry, (e) => {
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

describe('features dropped without changing an import price', () => {
  test('demand charges (reserved for v1.1) are reported as POWER_BASED_CHARGE', () => {
    const entry = edited(cerius() as Entry, (e) => {
      e.tariff.demand = [{ name: 'Peak demand', rate: 10 }];
    });
    const result = importEntry(entry);
    expect(result.status).toBe('PARTIAL');
    expect(codes(result)).toContain('UNSUPPORTED_FEATURE:POWER_BASED_CHARGE');
    checked(entry, result);
  });

  test('overlapping intervals of different bands are reported, not ordered', () => {
    // Upstream's SDK lets the last interval win; the EXCLUSIVE group makes the overlap a gap.
    const entry = edited(cerius() as Entry, (e) => {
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
    const entry = edited(cerius() as Entry, (e) => {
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
    const first = planOf(importEntry(cerius()));
    const second = planOf(importEntry(structuredClone(cerius())));
    expect(planContentHash(second)).toBe(planContentHash(first));
  });

  test('the order of the days in an interval does not change the version', () => {
    const listed = (days: string[]) =>
      edited(cerius() as Entry, (e) => {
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
    const before = planOf(importEntry(cerius()));
    const after = planOf(
      importEntry(
        edited(cerius() as Entry, (e) => {
          e.tariff.validFrom = '2027-01-01';
          (e.tariff.import as { bands: { rate: number }[] }).bands[2]!.rate = 1.2;
        }),
      ),
    );
    expect(after.id).toBe(before.id);
    expect(version(after).id).toBe('dk-cerius-nettarif-c@2027-01-01');
    expect(version(after).id).not.toBe(version(before).id);
    expect(versionContentHash(version(after))).not.toBe(versionContentHash(version(before)));
  });

  test('a rate overwritten in place keeps the version id but changes its content hash', () => {
    // Upstream overwrites one file per plan; a correction keeps validFrom (§8.2).
    const before = version(planOf(importEntry(cerius())));
    const corrected = version(
      planOf(
        importEntry(
          edited(cerius() as Entry, (e) => {
            (e.tariff.import as { bands: { rate: number }[] }).bands[0]!.rate = 0.12;
          }),
        ),
      ),
    );
    expect(corrected.id).toBe(before.id);
    expect(versionContentHash(corrected)).not.toBe(versionContentHash(before));
  });

  test('a re-verification (meta.updated only) changes the plan revision, not the version', () => {
    const before = planOf(importEntry(cerius()));
    const reverified = planOf(
      importEntry(
        edited(cerius() as Entry, (e) => {
          e.meta.updated = '2026-12-08';
        }),
      ),
    );
    expect(versionContentHash(version(reverified))).toBe(versionContentHash(version(before)));
    expect(planContentHash(reverified)).not.toBe(planContentHash(before));
  });
});
