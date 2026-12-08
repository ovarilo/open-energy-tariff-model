import type { PriceValue } from '../../domain/pivot-common.ts';
import type {
  ComponentGroup,
  SubscriptionPeriod,
  TariffElement,
} from '../../domain/tariff-plan.ts';
import {
  BO4E_ENVELOPE_FIELDS,
  MALFORMED,
  arrayAt,
  fail,
  isSet,
  optionalString,
  pointer,
  readDecimal,
  recordAt,
  reportUnread,
  shiftDecimal,
  type Findings,
} from './common.ts';

/**
 * Maps the `tarifpreise` of a BO4E `Tarifpreisblatt` (a list of
 * `Tarifpreisposition`) to component groups. Shared by the standard BO4E
 * reading, whose units are explicit, and by mako's productd reading, whose
 * units are implied by the `preistyp`; `unitOf` says which.
 */

/** Currency unit and reference quantity of a price (`Waehrungseinheit`, `Mengeneinheit`). */
export interface PositionUnit {
  readonly currency: string;
  readonly per: string;
}

/** The unit of a position, or `undefined` when the source defines none for its type. */
export type UnitOf = (
  position: Record<string, unknown>,
  preistyp: string,
  path: string,
) => PositionUnit | undefined;

/** Energy units and the power of ten that converts a price per unit into a price per kWh. */
const ENERGY_SHIFT: Readonly<Record<string, number>> = { KWH: 0, MWH: 3, WH: -3 };
const PERIODS: Readonly<Record<string, SubscriptionPeriod>> = {
  TAG: 'DAY',
  MONAT: 'MONTH',
  JAHR: 'YEAR',
};
const CURRENCY_SHIFT: Readonly<Record<string, number>> = { EUR: 0, CT: 2 };

/** Periodic charges carried as `SUBSCRIPTION`, each in its own group. */
const PERIODIC_TYPES = [
  'GRUNDPREIS',
  'MESSPREIS',
  'ENTGELT_ABLESUNG',
  'ENTGELT_ABRECHNUNG',
  'ENTGELT_MSB',
] as const;
const ENERGY_TYPES = ['ARBEITSPREIS_EINTARIF', 'ARBEITSPREIS_HT', 'ARBEITSPREIS_NT'] as const;

const POSITION_FIELDS = new Set<string>([
  ...BO4E_ENVELOPE_FIELDS,
  'preistyp',
  'einheit',
  'bezugseinheit',
  'preisstaffeln',
  'mengeneinheitstaffel',
]);
const STAFFEL_FIELDS = new Set<string>([
  ...BO4E_ENVELOPE_FIELDS,
  'preis',
  'staffelgrenzeVon',
  'staffelgrenzeBis',
  'sigmoidparameter',
]);

/**
 * The single, unbounded price of a position, or `null` when it has none or
 * depends on the consumption (tiers): a known-to-exist price is never
 * dropped nor guessed (§9.4).
 */
function staffelPrice(
  position: Record<string, unknown>,
  path: string,
  findings: Findings,
): string | null {
  const staffelnPath = pointer(path, 'preisstaffeln');
  const staffeln = arrayAt(position.preisstaffeln, staffelnPath);
  const [first, ...others] = staffeln;
  if (first === undefined) {
    findings.lose('OTHER', 'MISSING_DATA', staffelnPath, `${staffelnPath} holds no price.`);
    return null;
  }
  const staffel = recordAt(first, pointer(staffelnPath, 0));
  const from = staffel.staffelgrenzeVon;
  const bounded =
    others.length > 0 ||
    isSet(staffel.staffelgrenzeBis) ||
    isSet(staffel.sigmoidparameter) ||
    (isSet(from) && Number(from) !== 0);
  if (bounded) {
    findings.lose(
      'CONSUMPTION_TIERS',
      'UNSUPPORTED_FEATURE',
      staffelnPath,
      `${staffelnPath} prices by consumption tiers (Preisstaffeln); the price that applies ` +
        'depends on a quantity 0.1 cannot condition on, so it is carried as null.',
    );
    return null;
  }
  reportUnread(staffel, STAFFEL_FIELDS, pointer(staffelnPath, 0), findings);
  return readDecimal(staffel.preis, pointer(staffelnPath, 0, 'preis'), findings);
}

function shifted(price: string | null, shift: number): PriceValue {
  return price === null ? null : shiftDecimal(price, shift);
}

function currencyShift(unit: PositionUnit, path: string): number {
  const shift = CURRENCY_SHIFT[unit.currency];
  if (shift === undefined) {
    fail(MALFORMED, `${path}: unknown Waehrungseinheit ${JSON.stringify(unit.currency)}.`, path);
  }
  return shift;
}

export function mapTarifpreise(
  tarifpreise: unknown,
  path: string,
  unitOf: UnitOf,
  findings: Findings,
): ComponentGroup[] {
  const energy = new Map<string, TariffElement['priceComponents'][number]>();
  const groups: ComponentGroup[] = [];
  const periodicSeen = new Set<string>();

  arrayAt(tarifpreise, path).forEach((value, index) => {
    const where = pointer(path, index);
    const position = recordAt(value, where);
    const preistyp = optionalString(position.preistyp, pointer(where, 'preistyp'));
    if (preistyp === undefined) {
      findings.lose(
        'OTHER',
        'UNSUPPORTED_FEATURE',
        where,
        `${where} has no BO4E preistyp (mako keeps its own types in the mako:preistyp ` +
          'ZusatzAttribut); the position is not carried.',
      );
      return;
    }
    if (preistyp === 'LEISTUNGSPREIS') {
      findings.lose(
        'POWER_BASED_CHARGE',
        'UNSUPPORTED_FEATURE',
        where,
        `${where} is a demand charge (Leistungspreis); 0.1 has no power dimension.`,
      );
      return;
    }
    const isEnergy = (ENERGY_TYPES as readonly string[]).includes(preistyp);
    const isPeriodic = (PERIODIC_TYPES as readonly string[]).includes(preistyp);
    if (!isEnergy && !isPeriodic) {
      findings.lose(
        'OTHER',
        'UNSUPPORTED_FEATURE',
        where,
        `${where} has preistyp ${preistyp}, which 0.1 cannot price; the position is not carried.`,
      );
      return;
    }
    const unit = unitOf(position, preistyp, where);
    if (unit === undefined) {
      findings.lose(
        isPeriodic ? 'FIXED_SUBSCRIPTION_CHARGE' : 'OTHER',
        'UNSUPPORTED_FEATURE',
        where,
        `${where} (${preistyp}) has no unit in this source format; the position is not carried.`,
      );
      return;
    }
    reportUnread(position, POSITION_FIELDS, where, findings);
    const price = staffelPrice(position, where, findings);
    const currency = currencyShift(unit, where);

    if (isEnergy) {
      const energyShift = ENERGY_SHIFT[unit.per];
      if (energyShift === undefined) {
        fail(MALFORMED, `${where}: ${preistyp} is priced per ${unit.per}, not per energy.`, where);
      }
      if (energy.has(preistyp)) fail(MALFORMED, `${where}: ${preistyp} appears twice.`, where);
      energy.set(preistyp, {
        dimension: 'ENERGY',
        price: shifted(price, currency + energyShift),
      });
      return;
    }

    const period = PERIODS[unit.per];
    if (period === undefined) {
      findings.lose(
        'FIXED_SUBSCRIPTION_CHARGE',
        'UNSUPPORTED_FEATURE',
        where,
        `${where} (${preistyp}) is priced per ${unit.per}; 0.1 subscriptions are per DAY, ` +
          'MONTH or YEAR.',
      );
      return;
    }
    if (periodicSeen.has(preistyp)) fail(MALFORMED, `${where}: ${preistyp} appears twice.`, where);
    periodicSeen.add(preistyp);
    if (preistyp !== 'GRUNDPREIS') {
      findings.warn(
        'PERIODIC_FEE_AS_SUBSCRIPTION',
        where,
        `${where} (${preistyp}) is a fixed fee per ${unit.per}; it is carried as a separate ` +
          'SUBSCRIPTION group that adds to the Grundpreis.',
      );
    }
    const slug = preistyp.toLowerCase().replaceAll('_', '-');
    groups.push({
      id: `${slug}-group`,
      composition: 'EXCLUSIVE',
      elements: [
        {
          id: slug,
          priceComponents: [{ dimension: 'SUBSCRIPTION', price: shifted(price, currency), period }],
        },
      ],
    });
  });

  const energyGroup = energyGroupOf(energy, path, findings);
  return energyGroup === undefined ? groups : [energyGroup, ...groups];
}

function energyGroupOf(
  energy: ReadonlyMap<string, TariffElement['priceComponents'][number]>,
  path: string,
  findings: Findings,
): ComponentGroup | undefined {
  const single = energy.get('ARBEITSPREIS_EINTARIF');
  const peak = energy.get('ARBEITSPREIS_HT');
  const offPeak = energy.get('ARBEITSPREIS_NT');
  if (single !== undefined && peak === undefined && offPeak === undefined) {
    return {
      id: 'energy-group',
      composition: 'EXCLUSIVE',
      elements: [{ id: 'energy', priceComponents: [single] }],
    };
  }
  if (single === undefined && peak !== undefined && offPeak !== undefined) {
    findings.warn(
      'REGISTER_BANDS_AS_CONTRACT_TIME_BANDS',
      path,
      'ARBEITSPREIS_HT and ARBEITSPREIS_NT are billed per meter register; they are carried as ' +
        'PEAK and OFF_PEAK contract time bands, whose windows the contract must supply ' +
        '(Contract.parameters.offPeakWindows).',
    );
    return {
      id: 'energy-group',
      composition: 'EXCLUSIVE',
      elements: [
        { id: 'energy-peak', conditions: { contractTimeBand: 'PEAK' }, priceComponents: [peak] },
        {
          id: 'energy-off-peak',
          conditions: { contractTimeBand: 'OFF_PEAK' },
          priceComponents: [offPeak],
        },
      ],
    };
  }
  if (single === undefined && peak === undefined && offPeak === undefined) {
    findings.lose('OTHER', 'MISSING_DATA', path, `${path} holds no energy price (Arbeitspreis).`);
    return undefined;
  }
  fail(
    ['INCONSISTENT_REGISTER_PRICES', 'UNSUPPORTED_FEATURE'],
    `${path} must price either ARBEITSPREIS_EINTARIF alone or both ARBEITSPREIS_HT and ` +
      `ARBEITSPREIS_NT; it prices ${[...energy.keys()].join(', ')}.`,
    path,
  );
}

/** Checks `registeranzahl` against the energy prices the groups carry. */
export function checkRegisters(
  registeranzahl: unknown,
  groups: readonly ComponentGroup[],
  path: string,
): void {
  const value = optionalString(registeranzahl, path);
  if (value === undefined) return;
  const bands = groups
    .find((group) => group.id === 'energy-group')
    ?.elements.some((element) => element.conditions?.contractTimeBand !== undefined);
  const expected = { EINTARIF: false, ZWEITARIF: true } as Readonly<Record<string, boolean>>;
  const normalised = value.toUpperCase();
  if (normalised === 'MEHRTARIF') {
    fail(
      ['MULTI_REGISTER_TARIFF', 'UNSUPPORTED_FEATURE'],
      `${path} is MEHRTARIF; a price sheet without a Zaehlzeitdefinition cannot say when each ` +
        'register applies.',
      path,
    );
  }
  if (bands !== undefined && expected[normalised] !== undefined && expected[normalised] !== bands) {
    fail(
      ['INCONSISTENT_REGISTER_PRICES', 'UNSUPPORTED_FEATURE'],
      `${path} is ${value} but the energy prices are ${bands ? 'HT/NT' : 'single-rate'}.`,
      path,
    );
  }
}
