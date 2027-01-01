import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import type { Contract } from '../../src/domain/contract.ts';
import { toConversionReport } from '../../src/domain/conversion-report.ts';
import type { ConversionResult } from '../../src/domain/conversion.ts';
import type { TariffPlan, TariffPlanVersion } from '../../src/domain/tariff-plan.ts';
import {
  MAKO_REVISION,
  importBo4e,
  importBo4eTarif,
  importBo4eTarifpreisblatt,
  importMakoProduct,
  type Bo4eImportOptions,
} from '../../src/importers/bo4e/index.ts';
import { resolvePlan } from '../../src/resolution/resolve-tariff.ts';
import { validatePivotSemantics } from '../../src/validation/pivot/semantic.ts';
import { fixturePath, readFixture } from '../support/fixtures.ts';
import { consumer, edited, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const fixture = (...path: string[]) => readFixture('sources', 'bo4e', ...path);
const STANDARD: Bo4eImportOptions = { timeZone: 'Europe/Berlin', priceBasis: 'TAX_INCLUDED' };

/** The plan of a usable result, checked against the 0.1 schema and semantic rules. */
function planOf(result: ConversionResult<TariffPlan>, contract?: Contract): TariffPlan {
  if (result.data === undefined) throw new Error(`no data: ${result.warnings.join('; ')}`);
  const plan = schemaValid('tariff-plan', result.data);
  expect(
    validatePivotSemantics({ plan, ...(contract === undefined ? {} : { contract }) }, consumer),
  ).toEqual([]);
  return plan;
}

/** The finding codes of a result, by category, as its 0.1 conversion report lists them. */
function findings(result: ConversionResult<unknown>): string[] {
  const report = schemaValid(
    'conversion-report',
    toConversionReport(result, {
      format: 'test',
      sourceId: 'test',
      revision: MAKO_REVISION,
      licence: 'CC0-1.0',
    }),
  );
  expect(validatePivotSemantics({ report }, consumer)).toEqual([]);
  return report.findings.map((f) => `${f.category} ${f.code}`);
}

const components = (version: TariffPlanVersion) =>
  version.componentGroups.map((group) => ({
    group: group.id,
    elements: group.elements.map((e) => [e.id, e.conditions ?? {}, ...e.priceComponents]),
  }));

/** One local day resolved: `start-end price` per interval, `start-end reason` per gap. */
function day(plan: TariffPlan, date: string, contract?: Contract): string[] {
  const to = Temporal.PlainDate.from(date).add({ days: 1 }).toString();
  const result = resolvePlan({
    plan,
    ...(contract === undefined ? {} : { contract }),
    observations: [],
    period: { fromTariffDay: date, toTariffDay: to },
  });
  if (result.data === undefined) throw new Error(result.warnings.join('; '));
  return [
    ...result.data.intervals.map((i) => `${i.startTime}-${i.endTime} ${i.pricePerKwh}`),
    ...result.data.gaps.map((g) => `${g.start.slice(11, 16)} ${g.reason}`),
  ];
}

describe('importMakoProduct (hupe1980/mako productd product)', () => {
  const strom = fixture('mako-product-strom.synthetic.json');

  test('reads cent prices by preistyp: the productd example 20 ct/day and 32 ct/kWh', () => {
    // mako site/content/docs/services/productd.md:149-152 at v0.53.0.
    const plan = planOf(importMakoProduct(strom, { planId: 'STROM-H0-2026' }));
    expect(plan).toMatchObject({
      id: 'STROM-H0-2026',
      name: 'Synthetic Strom Zuhause 2026',
      currency: 'EUR',
      timeZone: 'Europe/Berlin',
      priceBasis: 'TAX_EXCLUDED',
    });
    expect(plan.versions.map((v) => [v.id, v.effective])).toEqual([
      ['STROM-H0-2026@2026-01-01', { from: '2026-01-01', to: '2027-01-01' }],
    ]);
    expect(components(plan.versions[0]!)).toEqual([
      { group: 'energy-group', elements: [['energy', {}, { dimension: 'ENERGY', price: '0.32' }]] },
      {
        group: 'grundpreis-group',
        elements: [['grundpreis', {}, { dimension: 'SUBSCRIPTION', price: '0.20', period: 'DAY' }]],
      },
    ]);
    expect(day(plan, '2026-03-02')).toEqual(['00:00-24:00 0.32']);
  });

  test('states that it covers the supply only: billingd adds grid charges and electricity tax', () => {
    const result = importMakoProduct(strom, { planId: 'p' });
    expect(result.status).toBe('LOSSLESS');
    expect(planOf(result).priceScope).toEqual(['SUPPLY']);
    expect(findings(result)).toEqual([
      'ASSUMPTION MAKO_PRICES_IN_CENTS',
      'ASSUMPTION MAKO_TIME_ZONE',
      'ASSUMPTION MAKO_NET_PRICES',
      'ASSUMPTION MAKO_SUPPLY_PRICES',
    ]);
  });

  test('keeps the fractional digits of a cent price, shifted, without rounding', () => {
    const plan = planOf(
      importMakoProduct(fixture('mako-product-zweitarif.synthetic.json'), { planId: 'z' }),
    );
    expect(plan.name).toBe('Synthetic Strom Zweitarif 2026');
    expect(components(plan.versions[0]!)).toEqual([
      {
        group: 'energy-group',
        elements: [
          ['energy-peak', { contractTimeBand: 'PEAK' }, { dimension: 'ENERGY', price: '0.341234' }],
          [
            'energy-off-peak',
            { contractTimeBand: 'OFF_PEAK' },
            { dimension: 'ENERGY', price: '0.2790' },
          ],
        ],
      },
      {
        group: 'grundpreis-group',
        elements: [
          ['grundpreis', {}, { dimension: 'SUBSCRIPTION', price: '0.215', period: 'DAY' }],
        ],
      },
    ]);
  });

  test('carries HT/NT as contract time bands, resolved with the delivery point windows', () => {
    const result = importMakoProduct(fixture('mako-product-zweitarif.synthetic.json'), {
      planId: 'zweitarif',
    });
    const contract: Contract = {
      specVersion: '0.1',
      tariffPlanId: 'zweitarif',
      parameters: {
        offPeakWindows: [
          { start: '00:00', end: '06:00' },
          { start: '22:00', end: '24:00' },
        ],
      },
    };
    const plan = planOf(result, contract);
    expect(day(plan, '2026-04-01', contract)).toEqual([
      '00:00-06:00 0.2790',
      '06:00-22:00 0.341234',
      '22:00-24:00 0.2790',
    ]);
    expect(day(plan, '2026-04-01')).toEqual(['00:00 MISSING_CONTRACT_PARAMETER']);
    expect(findings(result)).toEqual([
      'ASSUMPTION REGISTER_BANDS_AS_CONTRACT_TIME_BANDS',
      'ASSUMPTION MAKO_PRICES_IN_CENTS',
      'ASSUMPTION MAKO_TIME_ZONE',
      'ASSUMPTION MAKO_NET_PRICES',
      'ASSUMPTION MAKO_SUPPLY_PRICES',
      'DISPLAY_FIELD APPLICABILITY_AS_TEXT',
      'UNSUPPORTED_FEATURE OTHER',
      'UNMAPPED_FIELD PRICING_RESTRICTION',
    ]);
  });

  test('carries a tiered Arbeitspreis as null: the tier depends on the annual consumption', () => {
    const result = importMakoProduct(fixture('gaps', 'mako-product-block-tiers.json'), {
      planId: 'tiers',
    });
    const plan = planOf(result);
    expect(plan.versions[0]!.componentGroups[0]!.elements[0]!.priceComponents).toEqual([
      { dimension: 'ENERGY', price: null },
    ]);
    expect(day(plan, '2026-03-02')).toEqual(['00:00 UNKNOWN_PRICE']);
    expect(findings(result)).toContain('UNSUPPORTED_FEATURE CONSUMPTION_TIERS');
  });

  test('carries the Arbeitspreis as null when abrechnung replaces it (block_tiers)', () => {
    const product = edited(strom as Record<string, unknown>, (draft) => {
      draft.abrechnung = { block_tiers: [{ bis_kwh: '2500', preis_ct_per_kwh: '30' }] };
    });
    const result = importMakoProduct(product, { planId: 'p' });
    expect(planOf(result).versions[0]!.componentGroups[0]!.elements[0]!.priceComponents).toEqual([
      { dimension: 'ENERGY', price: null },
    ]);
    expect(findings(result)).toContain('UNSUPPORTED_FEATURE CONSUMPTION_TIERS');
  });

  test.each([
    ['a GAS product', { category: 'GAS' }, 'NOT_AN_ELECTRICITY_TARIFF'],
    ['a dynamic EPEX product', { dyn_source: 'epex-spot-day-ahead' }, 'DYNAMIC_TARIFF'],
    ['a contract price', { product_status: 'VERTRAG' }, 'CONTRACT_PRICE'],
    ['a product without valid_from', { valid_from: null }, 'MISSING_VALIDITY_START'],
    ['valid_to before valid_from', { valid_to: '2025-12-31' }, 'MALFORMED_FIELD'],
    [
      'another BO4E series',
      { data: { _typ: 'TARIFPREISBLATT', _version: '202501.0.0' } },
      'UNSUPPORTED_BO4E_VERSION',
    ],
  ])('refuses %s', (_, override, code) => {
    const result = importMakoProduct({ ...(strom as object), ...override }, { planId: 'p' });
    expect(result.status).toBe('UNSUPPORTED');
    expect(findings(result)).toEqual([expect.stringContaining(code)]);
  });

  test('refuses a stated unit that contradicts the unit mako bills in', () => {
    const product = edited(strom as { data: { tarifpreise: Record<string, unknown>[] } }, (d) => {
      d.data.tarifpreise[1]!.einheit = 'EUR';
    });
    const result = importMakoProduct(product, { planId: 'p' });
    expect(findings(result)).toEqual(['UNSUPPORTED_FEATURE CONFLICTING_PRICE_UNIT']);
  });

  test('refuses one HT/NT band priced alone, as billingd does', () => {
    const product = edited(strom as { data: { tarifpreise: Record<string, unknown>[] } }, (d) => {
      d.data.tarifpreise[1]!.preistyp = 'ARBEITSPREIS_HT';
    });
    expect(findings(importMakoProduct(product, { planId: 'p' }))).toEqual([
      'UNSUPPORTED_FEATURE INCONSISTENT_REGISTER_PRICES',
    ]);
  });

  test('refuses a product without an identity: BO4E mandates no tariff id', () => {
    const product = edited(strom as { data: Record<string, unknown> }, (d) => {
      delete d.data.bezeichnung;
      delete (d as Record<string, unknown>).name;
    });
    expect(findings(importMakoProduct(product))).toEqual(['MISSING_DATA MISSING_PLAN_ID']);
  });
});

describe('importBo4eTarifpreisblatt (standard BO4E v202607)', () => {
  const sheet = fixture('tarifpreisblatt-eintarif.synthetic.json');

  test('refuses a document without a time zone or a price basis: BO4E states neither', () => {
    expect(findings(importBo4eTarifpreisblatt(sheet))).toEqual([
      'MISSING_DATA TIME_ZONE_NOT_STATED',
    ]);
    expect(findings(importBo4eTarifpreisblatt(sheet, { timeZone: 'Europe/Berlin' }))).toEqual([
      'MISSING_DATA PRICE_BASIS_NOT_STATED',
    ]);
  });

  test('imports explicit units LOSSLESS, each periodic fee in its own group', () => {
    const result = importBo4eTarifpreisblatt(sheet, STANDARD);
    expect(result.status).toBe('LOSSLESS');
    const plan = planOf(result);
    expect(plan.provider).toEqual({ name: 'Synthetic Stadtwerke' });
    expect(plan.versions[0]!.effective).toEqual({ from: '2026-01-01', to: '2026-07-01' });
    expect(components(plan.versions[0]!)).toEqual([
      {
        group: 'energy-group',
        elements: [['energy', {}, { dimension: 'ENERGY', price: '0.3187' }]],
      },
      {
        group: 'grundpreis-group',
        elements: [
          ['grundpreis', {}, { dimension: 'SUBSCRIPTION', price: '120.5', period: 'YEAR' }],
        ],
      },
      {
        group: 'messpreis-group',
        elements: [['messpreis', {}, { dimension: 'SUBSCRIPTION', price: '20', period: 'YEAR' }]],
      },
    ]);
    expect(findings(result)).toEqual([
      'ASSUMPTION TIME_ZONE_FROM_CALLER',
      'ASSUMPTION PRICE_BASIS_FROM_CALLER',
      'ASSUMPTION DECIMAL_FROM_JSON_NUMBER',
      'ASSUMPTION PERIODIC_FEE_AS_SUBSCRIPTION',
    ]);
  });

  test('converts a price per MWh into an exact price per kWh', () => {
    const perMwh = edited(sheet as { tarifpreise: Record<string, unknown>[] }, (d) => {
      Object.assign(d.tarifpreise[1]!, {
        einheit: 'EUR',
        bezugseinheit: 'MWH',
        preisstaffeln: [{ preis: 318.7 }],
      });
    });
    const plan = planOf(importBo4eTarifpreisblatt(perMwh, STANDARD));
    expect(plan.versions[0]!.componentGroups[0]!.elements[0]!.priceComponents[0]!.price).toBe(
      '0.3187',
    );
  });

  test('reports a demand charge and an unmapped field as losses (PARTIAL)', () => {
    const withDemand = edited(sheet as Record<string, unknown>, (d) => {
      (d.tarifpreise as unknown[]).push({
        preistyp: 'LEISTUNGSPREIS',
        einheit: 'EUR',
        bezugseinheit: 'KW',
        preisstaffeln: [{ preis: 90 }],
      });
      d.kundentypen = ['GEWERBE'];
    });
    const result = importBo4eTarifpreisblatt(withDemand, STANDARD);
    expect(result.status).toBe('PARTIAL');
    expect(findings(result).filter((f) => !f.startsWith('ASSUMPTION'))).toEqual([
      'DISPLAY_FIELD APPLICABILITY_AS_TEXT',
      'UNSUPPORTED_FEATURE POWER_BASED_CHARGE',
      'UNMAPPED_FIELD PRICING_RESTRICTION',
    ]);
  });

  test('keeps the value of each restriction, so that two of them stay distinct (§4.10)', () => {
    const applicabilityOf = (fields: Record<string, unknown>) => {
      const result = importBo4eTarifpreisblatt(
        edited(sheet as Record<string, unknown>, (d) => void Object.assign(d, fields)),
        STANDARD,
      );
      expect(findings(result)).toContain('DISPLAY_FIELD APPLICABILITY_AS_TEXT');
      return planOf(result).applicability;
    };
    const other = (description: string) => ({ requires: [{ type: 'OTHER', description }] });
    expect(applicabilityOf({ kundentypen: ['GEWERBE'] })).toEqual(
      other('As the source states in /kundentypen: ["GEWERBE"]'),
    );
    expect(applicabilityOf({ kundentypen: ['PRIVAT'] })).toEqual(
      other('As the source states in /kundentypen: ["PRIVAT"]'),
    );
    // The order of the members in the source does not change the text.
    const expected = other(
      'As the source states in /tarifeinschraenkung: {"einschraenkungleistung":[{"wert":30}],"zusatzprodukte":["Solar"]}',
    );
    const zusatzprodukte = ['Solar'];
    const einschraenkungleistung = [{ wert: 30 }];
    for (const tarifeinschraenkung of [
      { zusatzprodukte, einschraenkungleistung },
      { einschraenkungleistung, zusatzprodukte },
    ])
      expect(applicabilityOf({ tarifeinschraenkung })).toEqual(expected);
  });

  test('refuses a position without its unit', () => {
    const unitless = edited(sheet as { tarifpreise: Record<string, unknown>[] }, (d) => {
      delete d.tarifpreise[1]!.einheit;
    });
    expect(findings(importBo4eTarifpreisblatt(unitless, STANDARD))).toEqual([
      'MISSING_DATA MISSING_PRICE_UNIT',
    ]);
  });
});

describe('importBo4eTarif (standard BO4E v202607)', () => {
  const tarif = fixture('tarif-time-of-use.synthetic.json');

  test('imports one version per Tarifpreiszeitscheibe', () => {
    const plan = planOf(importBo4eTarif(tarif, STANDARD));
    expect(plan.versions.map((v) => [v.id, v.effective])).toEqual([
      ['synthetic-strom-doppeltarif@2026-01-01', { from: '2026-01-01', to: '2026-04-01' }],
      ['synthetic-strom-doppeltarif@2026-04-01', { from: '2026-04-01' }],
    ]);
    expect(components(plan.versions[0]!)).toEqual([
      {
        group: 'energy-unit-0',
        elements: [['energy-unit-0', {}, { dimension: 'ENERGY', price: '0.305' }]],
      },
      {
        group: 'subscription-1',
        elements: [
          ['subscription-1', {}, { dimension: 'SUBSCRIPTION', price: '11.9', period: 'MONTH' }],
        ],
      },
    ]);
  });

  test('maps the Zaehlzeitdefinition to weekday and time-window conditions', () => {
    const plan = planOf(importBo4eTarif(tarif, STANDARD));
    expect(components(plan.versions[1]!)[0]).toEqual({
      group: 'energy-time-of-use',
      elements: [
        [
          'energy-nt-montags',
          {
            daysOfWeek: ['MONDAY'],
            timeWindows: [
              { start: '00:00', end: '06:00' },
              { start: '22:00', end: '24:00' },
            ],
          },
          { dimension: 'ENERGY', price: '0.251' },
        ],
        [
          'energy-ht-montags',
          { daysOfWeek: ['MONDAY'], timeWindows: [{ start: '06:00', end: '22:00' }] },
          { dimension: 'ENERGY', price: '0.3325' },
        ],
        [
          'energy-nt-wochenende',
          { daysOfWeek: ['SATURDAY', 'SUNDAY'] },
          { dimension: 'ENERGY', price: '0.251' },
        ],
      ],
    });
    // 2026-04-06 is a Monday, 2026-04-11 a Saturday, 2026-04-07 a Tuesday.
    expect(day(plan, '2026-04-06')).toEqual([
      '00:00-06:00 0.251',
      '06:00-22:00 0.3325',
      '22:00-24:00 0.251',
    ]);
    expect(day(plan, '2026-04-11')).toEqual(['00:00-24:00 0.251']);
    expect(day(plan, '2026-04-07')).toEqual(['00:00 NO_APPLICABLE_COMPONENT']);
  });

  test('is PARTIAL: offset switch times read as wall clock, days without a scheme', () => {
    const result = importBo4eTarif(tarif, STANDARD);
    expect(result.status).toBe('PARTIAL');
    expect(findings(result)).toEqual([
      'ASSUMPTION TIME_ZONE_FROM_CALLER',
      'ASSUMPTION PRICE_BASIS_FROM_CALLER',
      'ASSUMPTION DECIMAL_FROM_JSON_NUMBER',
      'ASSUMPTION SWITCH_TIME_OFFSET_AS_WALL_CLOCK',
      'MISSING_DATA OTHER',
    ]);
  });

  test.each([
    ['tarif-werktags.json', 'UNSUPPORTED_FEATURE AMBIGUOUS_WORKING_DAYS'],
    ['tarif-feiertage.json', 'UNSUPPORTED_FEATURE PUBLIC_HOLIDAY_DAY_TYPE'],
  ])('refuses the gap fixture %s', (file, finding) => {
    expect(findings(importBo4eTarif(fixture('gaps', file), STANDARD))).toEqual([finding]);
  });

  test.each([
    ['a dynamic tariff', { dynamischePreispositionQuelle: 'EPEX' }, 'DYNAMIC_TARIFF'],
    ['two regions', { regionspreise: [{}, {}] }, 'MULTIPLE_REGIONS'],
    ['a gas tariff', { sparte: 'GAS' }, 'NOT_AN_ELECTRICITY_TARIFF'],
  ])('refuses %s', (_, override, code) => {
    const result = importBo4eTarif({ ...(tarif as object), ...override }, STANDARD);
    expect(findings(result)).toEqual([expect.stringContaining(code)]);
  });

  test('restricts the slices to the Tarif zeitlicheGueltigkeit, dropping one outside it', () => {
    const bounded = edited(tarif as Record<string, unknown>, (d) => {
      d.zeitlicheGueltigkeit = { startdatum: '2026-02-01', enddatum: '2026-03-31' };
      d.registeranzahl = null;
    });
    const result = importBo4eTarif(bounded, STANDARD);
    expect(planOf(result).versions.map((v) => [v.id, v.effective])).toEqual([
      ['synthetic-strom-doppeltarif@2026-02-01', { from: '2026-02-01', to: '2026-04-01' }],
    ]);
    expect(
      result.classifiedWarnings?.filter((f) => f.code === 'TARIFF_VALIDITY_CLIPS_SLICE'),
    ).toHaveLength(2);
  });

  test('refuses a registeranzahl that contradicts the time-of-use prices', () => {
    const single = { ...(tarif as object), registeranzahl: 'EINTARIF' };
    expect(findings(importBo4eTarif(single, STANDARD))).toEqual([
      'UNSUPPORTED_FEATURE INCONSISTENT_REGISTER_PRICES',
    ]);
  });

  test('carries a LastvariablePreisposition as a null energy price', () => {
    const tiered = edited(tarif as Record<string, unknown>, (d) => {
      const slices = (
        d.regionspreise as { tarifpreiszeitscheiben: Record<string, unknown>[] }[]
      )[0]!.tarifpreiszeitscheiben;
      slices[0]!.lastvariablePreispositionen = [{ preisstaffeln: [{ preis: 30 }] }];
    });
    const result = importBo4eTarif(tiered, STANDARD);
    const groups = planOf(result).versions[0]!.componentGroups.map((g) => g.id);
    expect(groups).toEqual(['energy-unit-0', 'energy-tiered-0', 'subscription-1']);
    expect(findings(result)).toContain('UNSUPPORTED_FEATURE CONSUMPTION_TIERS');
  });
});

/**
 * Experimental gap fixtures: source documents that show an open spec issue.
 * Each test pins today's behaviour so the fixture keeps demonstrating its gap;
 * none of them is a conformance case.
 */
describe('BO4E gap fixtures (current behaviour, not conformance)', () => {
  test('preis-trailing-zero.json: 31.870 loses its trailing zero on parsing (#134)', () => {
    const file = fixturePath('sources', 'bo4e', 'gaps', 'preis-trailing-zero.json');
    expect(readFileSync(file, 'utf8')).toContain('"wert": 31.870,');
    const result = importBo4e(fixture('gaps', 'preis-trailing-zero.json'), STANDARD);
    expect(result.status).toBe('LOSSLESS');
    expect(planOf(result).versions[0]!.componentGroups[0]!.elements[0]!.priceComponents).toEqual([
      { dimension: 'ENERGY', price: '0.3187' },
    ]);
    expect(findings(result)).toContain('ASSUMPTION DECIMAL_FROM_JSON_NUMBER');
  });

  test('tarif-two-regions.json: a Tarif with two regions is refused (#138)', () => {
    const result = importBo4e(fixture('gaps', 'tarif-two-regions.json'), STANDARD);
    expect(result.status).toBe('UNSUPPORTED');
    expect(findings(result)).toEqual(['UNSUPPORTED_FEATURE MULTIPLE_REGIONS']);
  });
});

describe('fees per quarter and half-year (#136)', () => {
  const sheet = fixture('tarifpreisblatt-messpreis-quartal.synthetic.json');

  test.each([
    ['QUARTAL', 'QUARTER'],
    ['HALBJAHR', 'HALF_YEAR'],
  ])('a Messpreis per %s keeps its amount as a %s subscription', (bezugseinheit, period) => {
    const changed = edited(sheet as Record<string, unknown>, (d) => {
      (d.tarifpreise as Record<string, unknown>[])[2]!.bezugseinheit = bezugseinheit;
    });
    const result = importBo4e(changed, STANDARD);
    expect(result.status).toBe('LOSSLESS');
    expect(planOf(result).versions[0]!.componentGroups.at(-1)).toEqual({
      id: 'messpreis-group',
      composition: 'EXCLUSIVE',
      elements: [
        {
          id: 'messpreis',
          priceComponents: [{ dimension: 'SUBSCRIPTION', price: '6.5', period }],
        },
      ],
    });
  });
});

describe('caller provenance options (#146)', () => {
  const sheet = fixture('tarifpreisblatt-eintarif.synthetic.json');

  // common.schema.json#/$defs/provenance: licence (nonEmptyString, not NONE or
  // NOASSERTION), retrievedAt (instant), uri (format uri). Each value below is
  // one the schema rejects.
  test.each([
    ['licence', '', 'INVALID_LICENCE_OPTION'],
    ['licence', 'NONE', 'INVALID_LICENCE_OPTION'],
    ['licence', 'NOASSERTION', 'INVALID_LICENCE_OPTION'],
    ['retrievedAt', '', 'INVALID_RETRIEVED_AT_OPTION'],
    ['retrievedAt', '2026-11-30', 'INVALID_RETRIEVED_AT_OPTION'],
    ['uri', '', 'INVALID_URI_OPTION'],
    ['uri', 'not a uri', 'INVALID_URI_OPTION'],
  ])('refuses the schema-invalid option %s %j', (option, value, code) => {
    for (const result of [
      importBo4eTarifpreisblatt(sheet, { ...STANDARD, [option]: value }),
      importBo4e(sheet, { ...STANDARD, [option]: value }),
    ]) {
      expect(result.status).toBe('UNSUPPORTED');
      expect(result.classifiedWarnings?.map((f) => f.code)).toEqual([code]);
    }
  });

  test('carries valid options into a schema-valid plan', () => {
    const plan = planOf(
      importBo4eTarifpreisblatt(sheet, {
        ...STANDARD,
        licence: 'CC0-1.0',
        retrievedAt: '2026-11-30T08:00:00Z',
        uri: 'https://example.test/sheet.json',
      }),
    );
    expect(plan.provenance).toMatchObject({
      licence: 'CC0-1.0',
      retrievedAt: '2026-11-30T08:00:00Z',
      uri: 'https://example.test/sheet.json',
    });
  });
});

describe('importBo4e (format detection)', () => {
  test('dispatches a mako product, a Tarif and a Tarifpreisblatt', () => {
    expect(importBo4e(fixture('mako-product-strom.synthetic.json'), { planId: 'p' }).status).toBe(
      'LOSSLESS',
    );
    expect(importBo4e(fixture('tarif-time-of-use.synthetic.json'), STANDARD).status).toBe(
      'PARTIAL',
    );
    expect(importBo4e(fixture('tarifpreisblatt-eintarif.synthetic.json'), STANDARD).status).toBe(
      'LOSSLESS',
    );
  });

  test.each([
    ['a grid price sheet', { _typ: 'PREISBLATTNETZNUTZUNG' }, 'BO4E_OBJECT_NOT_IMPORTED'],
    [
      'a grid price sheet in a data envelope (mako marktd)',
      { data: { _typ: 'PREISBLATTNETZNUTZUNG' } },
      'BO4E_OBJECT_NOT_IMPORTED',
    ],
    ['a contract', { _typ: 'VERTRAG' }, 'BO4E_OBJECT_NOT_IMPORTED'],
    [
      'an energy-billing Product',
      { category: 'STROM', arbeitspreis_ct_per_kwh: '28.5' },
      'ENERGY_BILLING_PRODUCT',
    ],
    ['an unknown document', { foo: 1 }, 'NOT_A_BO4E_DOCUMENT'],
  ])('refuses %s with a precise finding', (_, document, code) => {
    expect(findings(importBo4e(document))).toEqual([`UNSUPPORTED_FEATURE ${code}`]);
  });
});

describe('lookups keyed by input (prototype keys)', () => {
  const sheet = fixture('tarifpreisblatt-eintarif.synthetic.json') as {
    tarifpreise: Record<string, unknown>[];
  };
  const tarif = fixture('tarif-time-of-use.synthetic.json');
  type Slices = { tarifpreiszeitscheiben: Record<string, unknown>[] }[];
  const firstUnitPreis = (d: Record<string, unknown>) =>
    (
      (d.regionspreise as Slices)[0]!.tarifpreiszeitscheiben[0]!.einheitsPreispositionen as {
        preis: Record<string, unknown>;
      }[]
    )[0]!.preis;

  test.each(['constructor', '__proto__', 'toString', 'hasOwnProperty'])(
    'refuses a Tarifpreisblatt einheit or energy bezugseinheit %s',
    (key) => {
      for (const field of ['einheit', 'bezugseinheit']) {
        const hostile = edited(sheet, (d) => {
          d.tarifpreise[1]![field] = key;
        });
        expect(findings(importBo4eTarifpreisblatt(hostile, STANDARD))).toEqual([
          'UNSUPPORTED_FEATURE MALFORMED_FIELD',
        ]);
      }
    },
  );

  test('does not carry a periodic position priced per "constructor" as a subscription', () => {
    const hostile = edited(sheet, (d) => {
      d.tarifpreise[0]!.bezugseinheit = 'constructor';
    });
    const result = importBo4eTarifpreisblatt(hostile, STANDARD);
    expect(result.status).toBe('PARTIAL');
    expect(planOf(result).versions[0]!.componentGroups.map((g) => g.id)).toEqual([
      'energy-group',
      'messpreis-group',
    ]);
    expect(findings(result)).toContain('UNSUPPORTED_FEATURE FIXED_SUBSCRIPTION_CHARGE');
  });

  test('refuses a Tarif einheit "constructor" and reports a bezugswert "toString" as a loss', () => {
    const currency = edited(tarif as Record<string, unknown>, (d) => {
      firstUnitPreis(d).einheit = 'constructor';
    });
    expect(findings(importBo4eTarif(currency, STANDARD))).toEqual([
      'UNSUPPORTED_FEATURE MALFORMED_FIELD',
    ]);
    const per = edited(tarif as Record<string, unknown>, (d) => {
      firstUnitPreis(d).bezugswert = 'toString';
    });
    const result = importBo4eTarif(per, STANDARD);
    expect(result.status).toBe('PARTIAL');
    expect(planOf(result).versions[0]!.componentGroups.map((g) => g.id)).toEqual([
      'subscription-1',
    ]);
  });

  test('refuses a tagtyp "constructor"', () => {
    const hostile = edited(tarif as Record<string, unknown>, (d) => {
      const tou = (d.regionspreise as Slices)[0]!.tarifpreiszeitscheiben[1]!
        .zeitvariablePreispositionen as {
        zaehlzeitdefinition: { saisons: { tagtypen: Record<string, unknown>[] }[] };
      }[];
      for (const position of tou)
        position.zaehlzeitdefinition.saisons[0]!.tagtypen[0]!.tagtyp = 'constructor';
    });
    expect(findings(importBo4eTarif(hostile, STANDARD))).toEqual([
      'UNSUPPORTED_FEATURE MALFORMED_FIELD',
    ]);
  });

  test('reports an unread field named "constructor" with a valid finding code', () => {
    const hostile = { ...(sheet as object), constructor: 'x', toString: 'y' };
    const result = importBo4eTarifpreisblatt(hostile, STANDARD);
    expect(result.status).toBe('PARTIAL');
    expect(findings(result).filter((f) => !f.startsWith('ASSUMPTION'))).toEqual([
      'UNMAPPED_FIELD OTHER',
      'UNMAPPED_FIELD OTHER',
    ]);
  });

  test('refuses a _typ "constructor" as an unknown document', () => {
    expect(findings(importBo4e({ _typ: 'constructor' }))).toEqual([
      'UNSUPPORTED_FEATURE NOT_A_BO4E_DOCUMENT',
    ]);
  });

  test('turns an unexpected error into a refusal instead of throwing', () => {
    const throwing = {
      ...(sheet as object),
      get bezeichnung(): string {
        throw new Error('boom');
      },
    };
    const result = importBo4eTarifpreisblatt(throwing, STANDARD);
    expect(result.status).toBe('UNSUPPORTED');
    expect(findings(result)).toEqual(['UNSUPPORTED_FEATURE IMPORT_FAILED']);
  });
});

describe('validity ends and decimal precision', () => {
  test.each([
    ['a Tarifpreisblatt', 'tarifpreisblatt-eintarif.synthetic.json'],
    ['a Tarif', 'tarif-time-of-use.synthetic.json'],
  ])('reads enddatum 9999-12-31 of %s as an open end (ASSUMPTION)', (_, file) => {
    const doc = edited(fixture(file) as Record<string, unknown>, (d) => {
      d.zeitlicheGueltigkeit = { startdatum: '2026-01-01', enddatum: '9999-12-31' };
    });
    const result = importBo4e(doc, STANDARD);
    const plan = planOf(result);
    expect(plan.versions.at(-1)!.effective.to).toBeUndefined();
    expect(findings(result)).toContain('ASSUMPTION END_OF_TIME_AS_OPEN_END');
  });

  test('reads a mako valid_to 9999-12-31 as an open end', () => {
    const product = edited(
      fixture('mako-product-strom.synthetic.json') as Record<string, unknown>,
      (d) => {
        d.valid_to = '9999-12-31';
        delete (d.data as Record<string, unknown>).zeitlicheGueltigkeit;
      },
    );
    const result = importMakoProduct(product, { planId: 'p' });
    expect(planOf(result).versions[0]!.effective).toEqual({ from: '2026-01-01' });
    expect(findings(result)).toContain('ASSUMPTION END_OF_TIME_AS_OPEN_END');
  });

  test('shifts a 25-digit cent price to EUR without rounding', () => {
    const product = edited(
      fixture('mako-product-strom.synthetic.json') as Record<string, unknown>,
      (d) => {
        (
          d.data as { tarifpreise: { preisstaffeln: { preis: string }[] }[] }
        ).tarifpreise[1]!.preisstaffeln[0]!.preis = '0.1234567890123456789012345';
      },
    );
    const plan = planOf(importMakoProduct(product, { planId: 'p' }));
    expect(plan.versions[0]!.componentGroups[0]!.elements[0]!.priceComponents[0]!.price).toBe(
      '0.001234567890123456789012345',
    );
  });

  test.each([
    ['31 integer digits', '1'.repeat(31)],
    ['31 fractional digits', `0.${'1'.repeat(31)}`],
    ['a JSON number of 31 integer digits', 1e30],
    ['a JSON number of 31 fractional digits', 1e-31],
  ])('refuses a price with %s', (_, preis) => {
    const sheet = edited(
      fixture('tarifpreisblatt-eintarif.synthetic.json') as {
        tarifpreise: { preisstaffeln: { preis: unknown }[] }[];
      },
      (d) => {
        d.tarifpreise[1]!.preisstaffeln[0]!.preis = preis;
      },
    );
    expect(findings(importBo4eTarifpreisblatt(sheet, STANDARD))).toEqual([
      'UNSUPPORTED_FEATURE MALFORMED_FIELD',
    ]);
  });
});

describe('Tarif details', () => {
  const tarif = fixture('tarif-time-of-use.synthetic.json');
  type Slice = Record<string, unknown>;
  const slices = (d: Record<string, unknown>) =>
    (d.regionspreise as { tarifpreiszeitscheiben: Slice[] }[])[0]!.tarifpreiszeitscheiben;
  const unit = (wert: number, bezugswert: string, preisreferenz: string) => ({
    preisreferenz,
    preis: { wert, einheit: 'CT', bezugswert },
  });

  test('says a unit energy price adds up with time-of-use prices (PARTIAL)', () => {
    const both = edited(tarif as Record<string, unknown>, (d) => {
      (slices(d)[1]!.einheitsPreispositionen as unknown[]).push(unit(5, 'KWH', 'ENERGIEMENGE'));
    });
    const result = importBo4eTarif(both, STANDARD);
    expect(planOf(result).versions[1]!.componentGroups.map((g) => g.id)).toEqual([
      'energy-time-of-use',
      'energy-unit-1',
      'subscription-0',
    ]);
    expect(result.status).toBe('PARTIAL');
    expect(findings(result)).toContain('ASSUMPTION UNIT_PRICES_ADD_UP');
  });

  test.each([
    ['QUARTAL', 'QUARTER'],
    ['HALBJAHR', 'HALF_YEAR'],
  ])('carries a fee per %s as a %s subscription', (bezugswert, period) => {
    const changed = edited(tarif as Record<string, unknown>, (d) => {
      (slices(d)[0]!.einheitsPreispositionen as unknown[]).push(unit(500, bezugswert, 'ZEITRAUM'));
    });
    const result = importBo4eTarif(changed, STANDARD);
    expect(
      planOf(result).versions[0]!.componentGroups.at(-1)!.elements[0]!.priceComponents,
    ).toEqual([{ dimension: 'SUBSCRIPTION', price: '5.00', period }]);
    expect(findings(result)).not.toContain('UNSUPPORTED_FEATURE FIXED_SUBSCRIPTION_CHARGE');
  });

  test('carries a VORLAEUFIG price as final and reports it (PARTIAL)', () => {
    const provisional = edited(tarif as Record<string, unknown>, (d) => {
      const position = (slices(d)[0]!.einheitsPreispositionen as { preis: Slice }[])[0]!;
      position.preis.status = 'VORLAEUFIG';
    });
    const result = importBo4eTarif(provisional, STANDARD);
    expect(result.status).toBe('PARTIAL');
    expect(
      planOf(result).versions[0]!.componentGroups[0]!.elements[0]!.priceComponents[0]!.price,
    ).toBe('0.305');
    expect(result.unmappedFeatures).toContainEqual(
      expect.objectContaining({
        code: 'OTHER',
        category: 'UNMAPPED_FIELD',
        path: '/regionspreise/0/tarifpreiszeitscheiben/0/einheitsPreispositionen/0/preis/status',
      }),
    );
  });

  test.each(['06:00:00.5', '06:00:00.001+01:00'])(
    'refuses the fractional switch time %s',
    (time) => {
      const fractional = edited(tarif as Record<string, unknown>, (d) => {
        for (const position of slices(d)[1]!.zeitvariablePreispositionen as {
          zaehlzeitdefinition: {
            saisons: { tagtypen: { umschaltzeiten: { umschaltzeit: string }[] }[] }[];
          };
        }[]) {
          position.zaehlzeitdefinition.saisons[0]!.tagtypen[0]!.umschaltzeiten[1]!.umschaltzeit =
            time;
        }
      });
      expect(findings(importBo4eTarif(fractional, STANDARD))).toEqual([
        'UNSUPPORTED_FEATURE MALFORMED_FIELD',
      ]);
    },
  );

  test('reads registeranzahl case-insensitively, as for a price sheet, and refuses an unknown one', () => {
    expect(
      importBo4eTarif({ ...(tarif as object), registeranzahl: 'Zweitarif' }, STANDARD).status,
    ).toBe('PARTIAL');
    expect(
      findings(importBo4eTarif({ ...(tarif as object), registeranzahl: 'DREITARIF' }, STANDARD)),
    ).toEqual(['UNSUPPORTED_FEATURE MALFORMED_FIELD']);
    const sheet = {
      ...(fixture('tarifpreisblatt-eintarif.synthetic.json') as object),
      registeranzahl: 'DREITARIF',
    };
    expect(findings(importBo4eTarifpreisblatt(sheet, STANDARD))).toEqual([
      'UNSUPPORTED_FEATURE MALFORMED_FIELD',
    ]);
  });
});

describe('hostile input never throws', () => {
  const sheet = fixture('tarifpreisblatt-eintarif.synthetic.json') as Record<string, unknown>;
  const tarif = fixture('tarif-time-of-use.synthetic.json') as Record<string, unknown>;
  const product = fixture('mako-product-strom.synthetic.json') as Record<string, unknown>;
  const hostile: unknown[] = [
    undefined,
    null,
    42,
    'TARIF',
    [],
    {},
    { _typ: 'TARIF' },
    { _typ: 'TARIFPREISBLATT', tarifpreise: 'x' },
    { ...sheet, tarifpreise: [null, 1, 'x', [], { preistyp: 7 }] },
    {
      ...sheet,
      tarifpreise: [
        {
          preistyp: 'GRUNDPREIS',
          einheit: 'EUR',
          bezugseinheit: 'JAHR',
          preisstaffeln: [{ preis: Number.NaN }],
        },
      ],
    },
    {
      ...sheet,
      tarifpreise: [
        {
          preistyp: 'ARBEITSPREIS_EINTARIF',
          einheit: 'CT',
          bezugseinheit: 'KWH',
          preisstaffeln: [{ preis: '1e5' }],
        },
      ],
    },
    { ...sheet, zeitlicheGueltigkeit: { startdatum: '2026-02-30' } },
    { ...sheet, zeitlicheGueltigkeit: { startdatum: '+002026-01-01' } },
    { ...sheet, _version: 202607 },
    { ...tarif, regionspreise: [{ tarifpreiszeitscheiben: [{}] }] },
    {
      ...tarif,
      regionspreise: [
        {
          tarifpreiszeitscheiben: [
            {
              zeitscheibengueltigkeit: { startdatum: '2026-01-01' },
              zeitvariablePreispositionen: [
                {
                  zaehlzeitdefinition: {
                    saisons: [
                      {
                        tagtypen: [
                          {
                            tagtyp: 'TAEGLICH',
                            umschaltzeiten: [{ registercode: 'HT', umschaltzeit: '25:00' }],
                          },
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    { ...tarif, registeranzahl: { toString: 1 } },
    { ...product, data: null },
    { ...product, valid_from: 20260101 },
    { ...product, abrechnung: 'x' },
    { ...product, register_count: 'constructor' },
    {
      ...sheet,
      tarifpreise: [
        {
          preistyp: 'ARBEITSPREIS_EINTARIF',
          einheit: 'constructor',
          bezugseinheit: '__proto__',
          preisstaffeln: [{ preis: 1 }],
        },
      ],
    },
    { ...sheet, constructor: 1, hasOwnProperty: 2 },
    { _typ: 'toString' },
    { category: 'constructor', data: {} },
    { data: { data: { data: {} } } },
  ];
  const entryPoints = {
    importBo4e,
    importBo4eTarif,
    importBo4eTarifpreisblatt,
    importMakoProduct,
  } as const;

  test.each(Object.entries(entryPoints))('%s: UNSUPPORTED or a valid plan', (_, entryPoint) => {
    hostile.forEach((input) => {
      const result = entryPoint(input, { ...STANDARD, planId: 'p' });
      findings(result);
      if (result.status !== 'UNSUPPORTED') planOf(result);
    });
  });
});
