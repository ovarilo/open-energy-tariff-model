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
import { readFixture } from '../support/fixtures.ts';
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

  test('is PARTIAL: grid charges and electricity tax come from other billingd inputs', () => {
    const result = importMakoProduct(strom, { planId: 'p' });
    expect(result.status).toBe('PARTIAL');
    expect(findings(result)).toEqual([
      'ASSUMPTION MAKO_PRICES_IN_CENTS',
      'ASSUMPTION MAKO_TIME_ZONE',
      'ASSUMPTION MAKO_NET_PRICES',
      'MISSING_DATA OTHER',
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
      'UNSUPPORTED_FEATURE OTHER',
      'UNMAPPED_FIELD PRICING_RESTRICTION',
      'MISSING_DATA OTHER',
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
      'ASSUMPTION CALLER_TIME_ZONE',
      'ASSUMPTION CALLER_PRICE_BASIS',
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
      'UNSUPPORTED_FEATURE POWER_BASED_CHARGE',
      'UNMAPPED_FIELD PRICING_RESTRICTION',
    ]);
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
      'ASSUMPTION CALLER_TIME_ZONE',
      'ASSUMPTION CALLER_PRICE_BASIS',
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

describe('importBo4e (format detection)', () => {
  test('dispatches a mako product, a Tarif and a Tarifpreisblatt', () => {
    expect(importBo4e(fixture('mako-product-strom.synthetic.json'), { planId: 'p' }).status).toBe(
      'PARTIAL',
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
