import { Decimal } from 'decimal.js';
import { ENERGY_SOURCES, type EnergyMix, type EnergySource } from './tariff-plan.ts';

/** Sources a mix counts as renewable (§4.8). */
const RENEWABLE: ReadonlySet<EnergySource> = new Set([
  'SOLAR',
  'WIND',
  'WATER',
  'BIOMASS',
  'GEOTHERMAL',
  'GENERAL_GREEN',
]);

/** Shares are added without rounding, whatever their number of digits. */
const Unrounded = Decimal.clone({ precision: 1e9 });

/**
 * Whether the electricity is wholly renewable, emits no CO2 and leaves no
 * nuclear waste: `false` as soon as one stated figure rules it out, `true`
 * when the renewable shares reach 100 %, and `undefined` when the mix does not
 * settle it. An impact the mix leaves out does not prevent `true`: it is
 * unknown, and nothing stated contradicts the shares.
 */
export function isWhollyGreen(mix: EnergyMix): boolean | undefined {
  const isPositive = (value: string | undefined) =>
    value !== undefined && new Unrounded(value).gt(0);
  if (isPositive(mix.co2GramsPerKwh) || isPositive(mix.nuclearWasteGramsPerKwh)) return false;
  let renewable = new Unrounded(0);
  for (const source of ENERGY_SOURCES) {
    const share = mix.shares[source];
    if (share === undefined) continue;
    if (RENEWABLE.has(source)) renewable = renewable.plus(share);
    else if (isPositive(share)) return false;
  }
  return renewable.gte(100) ? true : undefined;
}
