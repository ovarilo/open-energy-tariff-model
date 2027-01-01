import type { ConversionResult } from '../../domain/conversion.ts';
import type { ComponentGroup, TariffPlan, TariffPlanVersion } from '../../domain/tariff-plan.ts';
import {
  BO4E_ENVELOPE_FIELDS,
  Findings,
  checkVersion,
  effectiveOf,
  exclusiveEnd,
  fail,
  guarded,
  isRecord,
  isSet,
  localDate,
  optionalString,
  ownKey,
  pointer,
  recordAt,
  reportUnread,
  type Bo4eImportOptions,
  type Effective,
} from './common.ts';
import { buildPlan, headerOf } from './plan.ts';
import { checkRegisters, mapTarifpreise, type UnitOf } from './price-sheet.ts';

/**
 * Importer for a product of hupe1980/mako's `productd` (the body of
 * `PUT /api/v1/products/{lf_mp_id}/{product_code}`): an envelope whose `data`
 * is a BO4E `Tarifpreisblatt` in mako's dialect. Prices there carry no unit;
 * mako fixes them by `preistyp` and writes them in cents
 * (`site/content/docs/services/productd.md:149-153`).
 */

/** mako release whose productd and billingd were read. */
export const MAKO_REVISION = 'v0.53.0 (8ddaf4f1c703b2074b300f0a9815a9dacbe08e04)';
export const MAKO_PRODUCT_FORMAT = 'mako-productd-product/v0.53';

const ENVELOPE_READ = new Set<string>([
  'category',
  'name',
  'sparte',
  'register_count',
  'valid_from',
  'valid_to',
  'product_status',
  'dyn_source',
  'abrechnung',
  'data',
  'product_code',
]);
const DATA_READ = new Set<string>([
  ...BO4E_ENVELOPE_FIELDS,
  'bezeichnung',
  'anbietername',
  'anbieter',
  'sparte',
  'zeitlicheGueltigkeit',
  'tarifpreise',
  'registeranzahl',
]);
const DATA_CODES = {
  kundentypen: 'PRICING_RESTRICTION',
  tarifeinschraenkung: 'PRICING_RESTRICTION',
  preisgarantie: 'PRICING_RESTRICTION',
  leistungspreis_strom_ct_per_kw_month: 'POWER_BASED_CHARGE',
  stromsteuer_ct_per_kwh_override: 'TAXES',
  mwst_rate_override: 'TAXES',
} as const;
const ENVELOPE_CODES = { kundentyp: 'PRICING_RESTRICTION' } as const;

/** `abrechnung` settings that replace the Arbeitspreis (`energy-billing/src/tariff.rs:215`). */
const ENERGY_PRICE_OVERRIDES = ['block_tiers', 'seasonal_prices', 'indexed_price'] as const;
const ABRECHNUNG_CODES = {
  block_tiers: 'CONSUMPTION_TIERS',
  stromsteuer_tarif: 'TAXES',
  steuerentlastungen: 'TAXES',
  preisgarantie_bis: 'PRICING_RESTRICTION',
} as const;

/** The unit mako implies for each preistyp of a STROM product (`billingd/src/clients.rs:214-224`). */
const IMPLIED_UNITS: Readonly<Record<string, { currency: string; per: string }>> = {
  GRUNDPREIS: { currency: 'CT', per: 'TAG' },
  ARBEITSPREIS_EINTARIF: { currency: 'CT', per: 'KWH' },
  ARBEITSPREIS_HT: { currency: 'CT', per: 'KWH' },
  ARBEITSPREIS_NT: { currency: 'CT', per: 'KWH' },
};

/**
 * mako ignores `einheit` and `bezugseinheit`: billingd reads the bare price in
 * the unit of its preistyp. A stated unit that disagrees is ambiguous, so the
 * product is refused rather than read either way.
 */
const impliedUnit: UnitOf = (position, preistyp, path) => {
  const implied = ownKey(IMPLIED_UNITS, preistyp);
  if (implied === undefined) return undefined;
  for (const [field, expected] of [
    ['einheit', implied.currency],
    ['bezugseinheit', implied.per],
  ] as const) {
    const stated = position[field];
    if (isSet(stated) && stated !== expected) {
      fail(
        ['CONFLICTING_PRICE_UNIT', 'UNSUPPORTED_FEATURE'],
        `${path}/${field} is ${JSON.stringify(stated)}, but mako bills ${preistyp} in ` +
          `${implied.currency} per ${implied.per} whatever the position states.`,
        `${path}/${field}`,
      );
    }
  }
  return implied;
};

function envelopeEffective(product: Record<string, unknown>, findings: Findings): Effective {
  if (!isSet(product.valid_from)) {
    fail(['MISSING_VALIDITY_START', 'MISSING_DATA'], 'valid_from is missing.', '/valid_from');
  }
  const from = localDate(product.valid_from, '/valid_from');
  if (!isSet(product.valid_to)) return { from };
  // productd: `valid_to` is inclusive (migrations/0001_schema.sql:100-101).
  const end = localDate(product.valid_to, '/valid_to');
  if (Temporal.PlainDate.compare(end, from) < 0) {
    fail(['MALFORMED_FIELD', 'UNSUPPORTED_FEATURE'], 'valid_to is before valid_from.', '/valid_to');
  }
  const to = exclusiveEnd(end, '/valid_to', findings);
  return to === undefined ? { from } : { from, to };
}

/** Sets every energy price to `null`: mako bills the Arbeitspreis from another input. */
function withUnknownEnergy(groups: readonly ComponentGroup[]): ComponentGroup[] {
  return groups.map((group) =>
    group.id !== 'energy-group'
      ? group
      : {
          ...group,
          elements: group.elements.map((element) => ({
            ...element,
            priceComponents: element.priceComponents.map((c) =>
              c.dimension === 'ENERGY' ? { dimension: 'ENERGY', price: null } : c,
            ),
          })),
        },
  );
}

/**
 * Imports one mako productd product version (a STROM product) as a one-version
 * plan. Never throws on malformed input: it yields an `UNSUPPORTED` result.
 */
export function importMakoProduct(
  document: unknown,
  options: Bo4eImportOptions = {},
): ConversionResult<TariffPlan> {
  return guarded(() => {
    const findings = new Findings();
    const product = recordAt(document, '');
    if (product.category !== 'STROM') {
      fail(
        ['NOT_AN_ELECTRICITY_TARIFF', 'UNSUPPORTED_FEATURE'],
        `category ${JSON.stringify(product.category)}: only STROM products are imported; the ` +
          'unit mako implies for a preistyp depends on the category.',
        '/category',
      );
    }
    if (isSet(product.sparte) && product.sparte !== 'STROM') {
      fail(['NOT_AN_ELECTRICITY_TARIFF', 'UNSUPPORTED_FEATURE'], 'sparte is not STROM.', '/sparte');
    }
    if (isSet(product.dyn_source)) {
      fail(
        ['DYNAMIC_TARIFF', 'UNSUPPORTED_FEATURE'],
        `dyn_source ${JSON.stringify(product.dyn_source)}: the energy price follows an exchange ` +
          'price series (§ 41a EnWG), which 0.1 cannot reference.',
        '/dyn_source',
      );
    }
    const status = optionalString(product.product_status, '/product_status');
    if (status === 'VERTRAG') {
      fail(
        ['CONTRACT_PRICE', 'UNSUPPORTED_FEATURE'],
        'product_status VERTRAG is one customer’s contract price; a tariff plan is public data.',
        '/product_status',
      );
    }
    if (status === 'DRAFT') {
      findings.warn(
        'DRAFT_PRODUCT',
        '/product_status',
        'The product is a DRAFT: productd does not sell it yet.',
      );
    }

    const data = recordAt(product.data, '/data');
    if (isSet(data._typ) && data._typ !== 'TARIFPREISBLATT') {
      fail(
        ['NOT_A_TARIFPREISBLATT', 'UNSUPPORTED_FEATURE'],
        `/data/_typ ${JSON.stringify(data._typ)} is not TARIFPREISBLATT.`,
        '/data/_typ',
      );
    }
    checkVersion(data, '/data');
    const planId =
      options.planId ?? optionalString(product.product_code, '/product_code') ?? undefined;
    const name = optionalString(product.name, '/name');
    const header = headerOf(
      data,
      '/data',
      planId === undefined ? options : { ...options, planId },
      name,
    );

    const effective = envelopeEffective(product, findings);
    if (isSet(data.zeitlicheGueltigkeit)) {
      const stated = effectiveOf(data.zeitlicheGueltigkeit, '/data/zeitlicheGueltigkeit', findings);
      if (stated.from !== effective.from || stated.to !== effective.to) {
        findings.warn(
          'ENVELOPE_VALIDITY_WINS',
          '/data/zeitlicheGueltigkeit',
          'The Tarifpreisblatt validity differs from valid_from/valid_to; productd sells the ' +
            'product over valid_from/valid_to, which is kept.',
        );
      }
    }

    let groups = mapTarifpreise(data.tarifpreise, '/data/tarifpreise', impliedUnit, findings);
    checkRegisters(product.register_count ?? data.registeranzahl, groups, '/register_count');

    const abrechnung = isSet(product.abrechnung) ? recordAt(product.abrechnung, '/abrechnung') : {};
    const overrides = ENERGY_PRICE_OVERRIDES.filter((key) => isSet(abrechnung[key]));
    for (const key of overrides) {
      findings.lose(
        key === 'block_tiers' ? 'CONSUMPTION_TIERS' : 'OTHER',
        'UNSUPPORTED_FEATURE',
        pointer('/abrechnung', key),
        `/abrechnung/${key} replaces the Arbeitspreis in mako's billing (by annual consumption, ` +
          'month or index); 0.1 cannot condition on it, so the energy price is carried as null.',
      );
    }
    if (overrides.length > 0) groups = withUnknownEnergy(groups);
    reportUnread(
      abrechnung,
      new Set<string>(ENERGY_PRICE_OVERRIDES),
      '/abrechnung',
      findings,
      ABRECHNUNG_CODES,
    );
    if (groups.length === 0) {
      fail(['NO_PRICES', 'MISSING_DATA'], 'The product carries no price 0.1 can hold.');
    }
    reportUnread(data, DATA_READ, '/data', findings, DATA_CODES);
    reportUnread(product, ENVELOPE_READ, '', findings, ENVELOPE_CODES);

    findings.warn(
      'MAKO_PRICES_IN_CENTS',
      '/data/tarifpreise',
      'mako prices carry no unit: GRUNDPREIS is read in ct per day and ARBEITSPREIS_* in ct per ' +
        'kWh, as billingd does, and converted to EUR without rounding.',
    );
    findings.warn(
      'MAKO_TIME_ZONE',
      '',
      'The product states no zone; productd dates its business days in Europe/Berlin ' +
        '(services/productd/migrations/0001_schema.sql:26).',
    );
    findings.warn(
      'MAKO_NET_PRICES',
      '',
      'mako bills product prices net and adds VAT when it settles the invoice ' +
        '(crates/energy-billing/README.md:12): the plan is TAX_EXCLUDED.',
    );
    findings.warn(
      'MAKO_SUPPLY_PRICES',
      '',
      'The product holds the supplier’s own prices only: billingd adds grid charges ' +
        '(Netznutzungsentgelt, Konzessionsabgabe) and electricity tax from other inputs ' +
        '(crates/energy-billing/src/providers.rs:484-505). The plan states it covers SUPPLY; a ' +
        'full price needs the plans of the other parts (RFC §7.6).',
    );

    const version: TariffPlanVersion = {
      id: `${header.id}@${effective.from}`,
      effective,
      componentGroups: groups,
    };
    const plan = buildPlan(
      header,
      { timeZone: 'Europe/Berlin', priceBasis: 'TAX_EXCLUDED', priceScope: ['SUPPLY'] },
      [version],
      {
        format: MAKO_PRODUCT_FORMAT,
        sourceId: header.id,
        notes: [
          `Read as hupe1980/mako ${MAKO_REVISION} productd and billingd read it.`,
          'productd valid_to is inclusive; effective.to is the day after it.',
        ],
      },
      options,
      [
        { path: '', record: product },
        { path: '/data', record: data },
      ],
      findings,
    );
    return findings.result(plan);
  });
}

/** Whether a document looks like a mako productd product envelope. */
export function isMakoProduct(document: unknown): boolean {
  return isRecord(document) && typeof document.category === 'string' && isRecord(document.data);
}
