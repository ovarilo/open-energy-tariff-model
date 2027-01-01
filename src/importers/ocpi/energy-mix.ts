import { Decimal } from 'decimal.js';
import type { ConversionFinding } from '../../domain/conversion-report.ts';
import { isWhollyGreen } from '../../domain/energy-mix.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import type { EnergyMix, EnergySource } from '../../domain/tariff-plan.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';
import { OCPI_PRICE_MAX_FRACTION_DIGITS, OCPI_PRICE_MAX_INTEGER_DIGITS } from './price.ts';

const IMPACTS = {
  CARBON_DIOXIDE: 'co2GramsPerKwh',
  NUCLEAR_WASTE: 'nuclearWasteGramsPerKwh',
} as const;

export interface ImportedEnergyMix {
  readonly mix?: EnergyMix;
  readonly findings: readonly ConversionFinding[];
  /** Pointer of the first figure read from a parsed number instead of its lexeme (RFC §9.1). */
  readonly parsedNumberAt?: string;
}

/**
 * The `energy_mix` of a tariff as the mix of its plan. OCPI states neither its
 * year nor its source. The supplier it names delivers the electricity of a
 * tariff that a charge point operator offers, so it stays in the mix and does
 * not become the plan's provider.
 */
export function importedEnergyMix(native: NativeOcpiTariff221): ImportedEnergyMix {
  const source = native.tariff.energy_mix;
  if (source === undefined) return { findings: [] };
  const findings: ConversionFinding[] = [];
  const display = (tokens: readonly (string | number)[], detail: string) =>
    findings.push({
      code: 'OTHER',
      category: 'DISPLAY_FIELD',
      path: jsonPointer('energy_mix', ...tokens),
      detail,
    });
  let parsedNumberAt: string | undefined;
  const decimal = (value: number, ...tokens: readonly (string | number)[]) => {
    const pointer = jsonPointer('energy_mix', ...tokens);
    const read = new Decimal(native.source?.numberLexemes.get(pointer) ?? String(value));
    // The exponent is bounded before any formatting, as for a price.
    if (
      read.decimalPlaces() > OCPI_PRICE_MAX_FRACTION_DIGITS ||
      read.e >= OCPI_PRICE_MAX_INTEGER_DIGITS
    ) {
      return undefined;
    }
    if (native.source === undefined) parsedNumberAt ??= pointer;
    return read.isZero() ? '0' : read.toFixed();
  };

  const shares = new Map<EnergySource, string>();
  let usable = true;
  (source.energy_sources ?? []).forEach((entry, i) => {
    const share = decimal(entry.percentage, 'energy_sources', i, 'percentage');
    if (share === undefined || new Decimal(share).gt(100) || shares.has(entry.source)) {
      usable = false;
    } else {
      shares.set(entry.source, share);
    }
  });
  if (!usable) {
    display(
      ['energy_sources'],
      'A source is listed twice or has a percentage out of range; no share is mapped',
    );
  }

  const impacts: { co2GramsPerKwh?: string; nuclearWasteGramsPerKwh?: string } = {};
  (source.environ_impact ?? []).forEach((entry, i) => {
    const member = IMPACTS[entry.category];
    const amount = decimal(entry.amount, 'environ_impact', i, 'amount');
    if (amount === undefined || impacts[member] !== undefined) {
      display(['environ_impact', i], `${entry.category} is listed twice or out of range`);
    } else {
      impacts[member] = amount;
    }
  });

  const names: { supplierName?: string; productName?: string } = {};
  for (const [field, member] of [
    ['supplier_name', 'supplierName'],
    ['energy_product_name', 'productName'],
  ] as const) {
    const name = source[field];
    if (name === '') display([field], `${field} is empty`);
    else if (name !== undefined) names[member] = name;
  }

  const mix: EnergyMix = {
    ...(usable && shares.size > 0 ? { shares: Object.fromEntries(shares) } : {}),
    greenDeclaration: source.is_green_energy ? 'GREEN' : 'NOT_GREEN',
    ...impacts,
    ...names,
  };
  const settled = isWhollyGreen(mix);
  if (settled !== undefined && settled !== source.is_green_energy) {
    findings.push({
      code: 'GREEN_DECLARATION_CONTRADICTED',
      category: 'DISPLAY_FIELD',
      path: jsonPointer('energy_mix', 'is_green_energy'),
      detail: `is_green_energy = ${source.is_green_energy} is kept as declared, although the stated figures contradict it`,
    });
  }
  return { mix, findings, ...(parsedNumberAt === undefined ? {} : { parsedNumberAt }) };
}
