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
 * year nor its source. The supplier it names delivers the energy of the
 * tariff, which a charge point operator offers: it is not the plan's provider.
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
      'A source is listed twice or has a percentage out of range; no energy mix is mapped',
    );
  } else if (shares.size === 0 && source.is_green_energy) {
    shares.set('GENERAL_GREEN', '100');
    findings.push({
      code: 'GREEN_FLAG_AS_SHARE',
      category: 'ASSUMPTION',
      path: jsonPointer('energy_mix', 'is_green_energy'),
      detail: 'is_green_energy without energy_sources is read as 100 % of GENERAL_GREEN',
    });
  }

  const impacts: { co2GramsPerKwh?: string; nuclearWasteGramsPerKwh?: string } = {};
  const mapped = usable && shares.size > 0;
  (source.environ_impact ?? []).forEach((entry, i) => {
    const member = IMPACTS[entry.category];
    const amount = decimal(entry.amount, 'environ_impact', i, 'amount');
    if (!mapped || amount === undefined || impacts[member] !== undefined) {
      display(
        ['environ_impact', i],
        mapped
          ? `${entry.category} is listed twice or out of range`
          : `${entry.category} is not mapped without the shares of the sources`,
      );
    } else {
      impacts[member] = amount;
    }
  });

  const mix: EnergyMix | undefined = mapped
    ? { shares: Object.fromEntries(shares), ...impacts }
    : undefined;
  if (mix === undefined || isWhollyGreen(mix) !== source.is_green_energy) {
    display(
      ['is_green_energy'],
      `is_green_energy = ${source.is_green_energy} does not follow from the mapped energy mix`,
    );
  }
  for (const field of ['supplier_name', 'energy_product_name'] as const) {
    if (source[field] !== undefined) {
      display(
        [field],
        `${field} describes the energy the operator buys, not the offer of the plan`,
      );
    }
  }
  return {
    findings,
    ...(mix === undefined ? {} : { mix }),
    ...(mix === undefined || parsedNumberAt === undefined ? {} : { parsedNumberAt }),
  };
}
