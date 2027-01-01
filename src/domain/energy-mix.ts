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

/**
 * How far from 100 a list of shares may add up and still be complete, in
 * percentage points: what rounding each share to a whole number commonly does.
 */
export const SHARE_TOTAL_TOLERANCE = 1;

/** Shares are added without rounding, whatever their number of digits. */
const Unrounded = Decimal.clone({ precision: 1e9 });

export function totalShare(shares: NonNullable<EnergyMix['shares']>): Decimal {
  return ENERGY_SOURCES.reduce<Decimal>(
    (total, source) => total.plus(shares[source] ?? 0),
    new Unrounded(0),
  );
}

/**
 * Whether the stated figures settle that the electricity is wholly renewable,
 * emits no CO2 and leaves no nuclear waste (the OCPI `is_green_energy`), or
 * `undefined` when they do not:
 *
 * - `false` when a non-renewable share or an impact is above zero;
 * - `true` when the renewable shares reach 100 % and both impacts are stated
 *   as zero. An impact left out is unknown, so it is never taken as zero;
 * - never settled by shares that add up to more than 100 % beyond rounding.
 *
 * The publisher's own `greenDeclaration` is not read: it may say otherwise.
 */
export function isWhollyGreen(mix: EnergyMix): boolean | undefined {
  const shares = mix.shares ?? {};
  if (totalShare(shares).gt(100 + SHARE_TOTAL_TOLERANCE)) return undefined;
  const impacts = [mix.co2GramsPerKwh, mix.nuclearWasteGramsPerKwh].map((value) =>
    value === undefined ? undefined : new Unrounded(value),
  );
  if (impacts.some((impact) => impact?.gt(0))) return false;
  let renewable = new Unrounded(0);
  for (const source of ENERGY_SOURCES) {
    const share = new Unrounded(shares[source] ?? 0);
    if (RENEWABLE.has(source)) renewable = renewable.plus(share);
    else if (share.gt(0)) return false;
  }
  return renewable.gte(100) && impacts.every((impact) => impact !== undefined) ? true : undefined;
}
