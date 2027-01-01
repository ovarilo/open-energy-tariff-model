import { Decimal } from 'decimal.js';
import type { ConversionFinding } from '../../domain/conversion-report.ts';
import { isWhollyGreen, SHARE_TOTAL_TOLERANCE, totalShare } from '../../domain/energy-mix.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import {
  ENERGY_SOURCES,
  type EnergyMix,
  type EnergySource,
  type TariffPlan,
} from '../../domain/tariff-plan.ts';
import type {
  EnergyMix as OcpiEnergyMix,
  EnergySourceCategory,
  EnvironmentalImpact,
} from '../../ocpi/v221/types.ts';

/**
 * What a plan says of its offer beside prices: its name, its supplier, where
 * its electricity comes from and who may hold it. OCPI 2.2.1 holds part of it, in the
 * `energy_mix` of the tariff; the rest is reported and never lowers the status.
 */
export type OfferDescription = Pick<
  TariffPlan,
  'id' | 'name' | 'provider' | 'energyMixes' | 'applicability'
>;

export interface ExportedOfferDescription {
  readonly energyMix?: OcpiEnergyMix;
  /** `DISPLAY_FIELD` findings, whose paths point into the plan. */
  readonly findings: readonly ConversionFinding[];
}

/** The OCPI category of each source; the ones OCPI does not name join a general one. */
const OCPI_SOURCE = {
  NUCLEAR: 'NUCLEAR',
  COAL: 'COAL',
  GAS: 'GAS',
  OIL: 'GENERAL_FOSSIL',
  GENERAL_FOSSIL: 'GENERAL_FOSSIL',
  SOLAR: 'SOLAR',
  WIND: 'WIND',
  WATER: 'WATER',
  BIOMASS: 'GENERAL_GREEN',
  GEOTHERMAL: 'GENERAL_GREEN',
  GENERAL_GREEN: 'GENERAL_GREEN',
} as const satisfies Record<EnergySource, EnergySourceCategory>;

const OCPI_DECIMALS = 4;
const OCPI_NAME_LENGTH = 64;
/** Above it, a JSON number may not hold 4 decimals exactly. */
const MAX_AMOUNT = 1e9;

const Unrounded = Decimal.clone({ precision: 1e9, rounding: Decimal.ROUND_HALF_EVEN });

export interface OfferDescriptionOptions {
  /** See `OcpiTariffExportOptions.planIsElectricityOffer`. */
  readonly planIsElectricityOffer?: boolean | undefined;
  /** See `OcpiTariffExportOptions.energyMixYear`. */
  readonly energyMixYear?: string | undefined;
}

/** Projects the description of a plan onto the `energy_mix` of its OCPI tariff. */
export function exportOfferDescription(
  plan: OfferDescription,
  { planIsElectricityOffer = false, energyMixYear }: OfferDescriptionOptions = {},
): ExportedOfferDescription {
  const findings: ConversionFinding[] = [];
  const report = (code: string, tokens: readonly (string | number)[], detail: string) =>
    findings.push({ code, category: 'DISPLAY_FIELD', path: jsonPointer(...tokens), detail });

  const mixes = plan.energyMixes ?? [];
  const chosen = chosenMix(mixes, energyMixYear);
  let energyMix: OcpiEnergyMix | undefined;
  mixes.forEach((mix, i) => {
    const at = ['energyMixes', i] as const;
    if (i !== chosen) {
      report(
        'ENERGY_MIX',
        at,
        energyMixYear === undefined
          ? 'An OCPI tariff holds one energy mix: the most recent is exported'
          : `An OCPI tariff holds one energy mix: that of ${energyMixYear} is asked for`,
      );
      return;
    }
    const exported = exportMix(mix);
    if (exported === undefined) {
      report(
        'ENERGY_MIX',
        at,
        'OCPI requires is_green_energy, which the mix neither declares nor settles',
      );
      return;
    }
    energyMix = exported.energyMix;
    for (const { code = 'ENERGY_MIX', member, detail } of exported.notes)
      report(code, [...at, ...member], detail);
  });
  plan.provider?.energyMixes?.forEach((_, i) =>
    report(
      'ENERGY_MIX',
      ['provider', 'energyMixes', i],
      'The mix of everything a supplier sells is not that of this offer, which is what an OCPI tariff states',
    ),
  );

  const supply = chosen === undefined ? undefined : mixes[chosen];
  const supplyIsNamed = supply?.supplierName !== undefined || supply?.productName !== undefined;
  const nameOf = (
    value: string | undefined,
    tokens: readonly (string | number)[],
    field: 'supplier_name' | 'energy_product_name',
  ) => {
    if (value === undefined) return {};
    // JSON Schema counts code points, and so does the spread of a string.
    if ([...value].length > OCPI_NAME_LENGTH) {
      report(
        'OFFER_FIELD',
        tokens,
        `Longer than the ${OCPI_NAME_LENGTH} characters of energy_mix.${field}`,
      );
      return {};
    }
    return { [field]: value };
  };
  const planNameOf = (
    value: string | undefined,
    tokens: readonly string[],
    field: 'supplier_name' | 'energy_product_name',
  ) => {
    if (value === undefined) return {};
    if (energyMix !== undefined && !supplyIsNamed && planIsElectricityOffer) {
      return nameOf(value, tokens, field);
    }
    report(
      'OFFER_FIELD',
      tokens,
      energyMix === undefined
        ? `OCPI only names it in an energy_mix (${field}), and none is exported`
        : supplyIsNamed
          ? `energy_mix.${field} names the electricity supplied, which the energy mix names itself`
          : `energy_mix.${field} names the electricity supplied, and the plan is not said to be an electricity offer`,
    );
    return {};
  };
  const names = {
    ...(energyMix === undefined || chosen === undefined
      ? {}
      : {
          ...nameOf(supply?.supplierName, ['energyMixes', chosen, 'supplierName'], 'supplier_name'),
          ...nameOf(
            supply?.productName,
            ['energyMixes', chosen, 'productName'],
            'energy_product_name',
          ),
        }),
    ...planNameOf(plan.provider?.name, ['provider', 'name'], 'supplier_name'),
    ...planNameOf(plan.name, ['name'], 'energy_product_name'),
  };
  for (const [member, value] of Object.entries(plan.provider ?? {})) {
    if (member === 'name' || member === 'energyMixes' || value === undefined) continue;
    report(
      'OFFER_FIELD',
      ['provider', member],
      `An OCPI tariff has no field for the ${member} of a supplier`,
    );
  }
  for (const [member, value] of Object.entries(plan.applicability ?? {})) {
    if (value === undefined) continue;
    report(
      'OFFER_FIELD',
      ['applicability', member],
      'An OCPI tariff applies where a location refers to it, and does not say who may hold it',
    );
  }
  return energyMix === undefined
    ? { findings }
    : { energyMix: { ...energyMix, ...names }, findings };
}

/**
 * The mix of the year asked for, or the latest one: a mix without a year is
 * chosen only when none states one, since its age is unknown.
 */
function chosenMix(mixes: readonly EnergyMix[], year: string | undefined): number | undefined {
  if (year !== undefined) {
    const index = mixes.findIndex((mix) => mix.year === year);
    return index === -1 ? undefined : index;
  }
  return mixes.reduce<number | undefined>(
    (best, mix, i) =>
      best === undefined || (mix.year ?? '') > (mixes[best]!.year ?? '') ? i : best,
    undefined,
  );
}

interface MixNote {
  /** `ENERGY_MIX` by default. */
  readonly code?: 'ENERGY_MIX_TOTAL';
  readonly member: readonly string[];
  readonly detail: string;
}

const isWithinTolerance = (total: Decimal): boolean =>
  total.minus(100).abs().lte(SHARE_TOTAL_TOLERANCE);

/** The mix in OCPI terms and what it loses; absent when nothing gives the green flag OCPI requires. */
function exportMix(
  mix: EnergyMix,
): { readonly energyMix: OcpiEnergyMix; readonly notes: readonly MixNote[] } | undefined {
  const settled = isWhollyGreen(mix);
  const declared =
    mix.greenDeclaration === undefined ? undefined : mix.greenDeclaration === 'GREEN';
  const green = declared ?? settled;
  if (green === undefined) return undefined;
  const notes: MixNote[] = [];
  if (declared !== undefined && settled !== undefined && declared !== settled) {
    notes.push({
      member: ['greenDeclaration'],
      detail: `${mix.greenDeclaration} is exported as declared, although the stated figures contradict it`,
    });
  }
  const stated = mix.shares ?? {};
  const shares = new Map<EnergySourceCategory, Decimal>();
  const merged: MixNote[] = [];
  for (const source of ENERGY_SOURCES) {
    const share = stated[source];
    if (share === undefined) continue;
    const category = OCPI_SOURCE[source];
    shares.set(category, new Unrounded(share).plus(shares.get(category) ?? 0));
    if (category !== source) {
      merged.push({
        member: ['shares', source],
        detail: `OCPI has no category for ${source}: its share is added to ${category}`,
      });
    }
  }
  // OCPI wants the whole list to total 100 %, and no category above it. The
  // stated shares are never scaled nor completed to get there. The tolerance is
  // on what the publisher states: a mix it accepts is not dropped because
  // rounding to OCPI decimals moves the written total just past the limit.
  const total = totalShare(stated);
  const isWhole = isWithinTolerance(total) && [...shares.values()].every((share) => share.lte(100));
  if (isWhole) {
    notes.push(...merged);
  } else if (mix.shares !== undefined) {
    shares.clear();
    notes.push({
      member: ['shares'],
      detail: `The shares add up to ${total.toFixed()} %, and the energy_sources of OCPI to 100 %`,
    });
  }
  const rounded = (value: Decimal, member: readonly string[]): number => {
    const ocpi = value.toDecimalPlaces(OCPI_DECIMALS);
    if (!ocpi.eq(value)) {
      notes.push({
        member,
        detail: `${value.toFixed()} is rounded to ${ocpi.toFixed()}: OCPI numbers have ${OCPI_DECIMALS} decimals`,
      });
    }
    return ocpi.toNumber();
  };
  const energySources = [...shares].map(([source, share]) => ({
    source,
    percentage: rounded(share, ['shares']),
  }));
  if (isWhole) {
    const written = energySources.reduce<Decimal>(
      (sum, { percentage }) => sum.plus(percentage),
      new Unrounded(0),
    );
    if (!total.eq(100) || !written.eq(100)) {
      notes.push({
        code: 'ENERGY_MIX_TOTAL',
        member: ['shares'],
        detail:
          `The stated shares add up to ${total.toFixed()} %` +
          (written.eq(total) ? '' : `, and to ${written.toFixed()} % once rounded`) +
          `; OCPI expects 100 %. They are exported without adjustment: the stated total is within ` +
          `the tolerance of ${SHARE_TOTAL_TOLERANCE} percentage point` +
          (isWithinTolerance(written) ? '' : ', the rounded one is not'),
      });
    }
  }
  const impacts: EnvironmentalImpact[] = [];
  for (const [member, category] of [
    ['co2GramsPerKwh', 'CARBON_DIOXIDE'],
    ['nuclearWasteGramsPerKwh', 'NUCLEAR_WASTE'],
  ] as const) {
    const value = mix[member];
    if (value === undefined) continue;
    const amount = new Unrounded(value);
    if (amount.gt(MAX_AMOUNT)) {
      notes.push({ member: [member], detail: 'Too large for an OCPI number' });
      continue;
    }
    impacts.push({ category, amount: rounded(amount, [member]) });
  }
  for (const member of ['year', 'uri'] as const) {
    if (mix[member] !== undefined) {
      notes.push({ member: [member], detail: `An OCPI energy mix does not state its ${member}` });
    }
  }
  return {
    energyMix: {
      is_green_energy: green,
      ...(energySources.length === 0 ? {} : { energy_sources: energySources }),
      ...(impacts.length === 0 ? {} : { environ_impact: impacts }),
    },
    notes,
  };
}
