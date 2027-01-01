import { Decimal } from 'decimal.js';
import type { ConversionFinding } from '../../domain/conversion-report.ts';
import { isWhollyGreen } from '../../domain/energy-mix.ts';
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
 * What a plan says of its offer beside prices: its name, its supplier and
 * where its electricity comes from. OCPI 2.2.1 holds part of it, in the
 * `energy_mix` of the tariff; the rest is reported and never lowers the status.
 */
export type OfferDescription = Pick<TariffPlan, 'id' | 'name' | 'provider' | 'energyMixes'>;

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

/** Projects the description of a plan onto the `energy_mix` of its OCPI tariff. */
export function exportOfferDescription(plan: OfferDescription): ExportedOfferDescription {
  const findings: ConversionFinding[] = [];
  const report = (code: string, tokens: readonly (string | number)[], detail: string) =>
    findings.push({ code, category: 'DISPLAY_FIELD', path: jsonPointer(...tokens), detail });

  const mixes = plan.energyMixes ?? [];
  // The most recent year; a mix without one only when no mix states a year.
  const chosen = mixes.reduce<number | undefined>(
    (best, mix, i) =>
      best === undefined || (mix.year ?? '') > (mixes[best]!.year ?? '') ? i : best,
    undefined,
  );
  let energyMix: OcpiEnergyMix | undefined;
  mixes.forEach((mix, i) => {
    const at = ['energyMixes', i] as const;
    if (i !== chosen) {
      report('ENERGY_MIX', at, 'An OCPI tariff holds one energy mix: the most recent is exported');
      return;
    }
    const exported = exportMix(mix);
    if (typeof exported === 'string') {
      report('ENERGY_MIX', at, exported);
      return;
    }
    energyMix = exported.energyMix;
    for (const { member, detail } of exported.notes)
      report('ENERGY_MIX', [...at, ...member], detail);
  });
  plan.provider?.energyMixes?.forEach((_, i) =>
    report(
      'ENERGY_MIX',
      ['provider', 'energyMixes', i],
      'The mix of everything a supplier sells is not that of this offer, which is what an OCPI tariff states',
    ),
  );

  const nameOf = (value: string, tokens: readonly string[], field: string) => {
    if (energyMix === undefined) {
      report(
        'OFFER_FIELD',
        tokens,
        `OCPI only names it in an energy_mix (${field}), and none is exported`,
      );
      return {};
    }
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
  const names = {
    ...(plan.provider === undefined
      ? {}
      : nameOf(plan.provider.name, ['provider', 'name'], 'supplier_name')),
    ...nameOf(plan.name, ['name'], 'energy_product_name'),
  };
  for (const [member, value] of Object.entries(plan.provider ?? {})) {
    if (member === 'name' || member === 'energyMixes' || value === undefined) continue;
    report(
      'OFFER_FIELD',
      ['provider', member],
      `An OCPI tariff has no field for the ${member} of a supplier`,
    );
  }
  return energyMix === undefined
    ? { findings }
    : { energyMix: { ...energyMix, ...names }, findings };
}

interface MixNote {
  readonly member: readonly string[];
  readonly detail: string;
}

/** The mix in OCPI terms and what it loses, or why OCPI cannot state it. */
function exportMix(
  mix: EnergyMix,
): { readonly energyMix: OcpiEnergyMix; readonly notes: readonly MixNote[] } | string {
  const green = isWhollyGreen(mix);
  if (green === undefined) {
    return 'OCPI requires is_green_energy, which the stated shares do not settle';
  }
  const notes: MixNote[] = [];
  const shares = new Map<EnergySourceCategory, Decimal>();
  for (const source of ENERGY_SOURCES) {
    const share = mix.shares[source];
    if (share === undefined) continue;
    const category = OCPI_SOURCE[source];
    shares.set(category, new Unrounded(share).plus(shares.get(category) ?? 0));
    if (category !== source) {
      notes.push({
        member: ['shares', source],
        detail: `OCPI has no category for ${source}: its share is added to ${category}`,
      });
    }
  }
  if ([...shares.values()].some((share) => share.gt(100))) {
    return 'The shares add up to more than 100 % in one OCPI category';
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
      energy_sources: energySources,
      ...(impacts.length === 0 ? {} : { environ_impact: impacts }),
    },
    notes,
  };
}
