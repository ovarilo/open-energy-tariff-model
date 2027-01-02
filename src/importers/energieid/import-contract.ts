import type { Contract } from '../../domain/contract.ts';
import type { ConversionFinding } from '../../domain/conversion-report.ts';
import { contextConflict, contextNotStated } from '../../domain/stated-context.ts';
import { refused, type ConversionResult } from '../../domain/conversion.ts';
import { type EffectiveRange, SPEC_VERSION } from '../../domain/pivot-common.ts';
import type { TariffPlan } from '../../domain/tariff-plan.ts';
import { isObject } from './formula.ts';
import {
  guarded,
  importOrRefuse,
  refuse,
  sourceMoment,
  type EnergieIdTariffImportOptions,
} from './import-tariff.ts';

/**
 * Importer for an EnergieID `Contract` (`contract.py:24-58`) restricted to
 * what a single tariff plan and its contract can carry: an inline `supplier`
 * tariff, the contract's `timezone`, and the `start` and `end` between which it
 * applies. Nothing upstream is counted from `start`, so it is the first instant of
 * `effective` and never read as a commencement (§5.1). A contract that also bills a distributor, fees or
 * taxes, or names registry keys, is refused: one plan of the supplier part
 * alone would understate the contract's price. Such a contract needs one plan
 * per party (RFC §7.6), which this importer does not produce.
 */

/** Members a contract may carry for the import to proceed. */
const SUPPORTED = new Set(['supplier', 'timezone', 'start', 'end']);

const WHY: Readonly<Record<string, string>> = {
  distributor:
    'a distributor tariff billed with the supplier (this importer makes one plan, not one per party)',
  fees: 'fees billed with the supplier (this importer makes one plan, not one per party)',
  taxes: 'tax rates applied on the bill (this importer reads none)',
  capacity_rule: 'a capacity measurement rule (not mapped by this importer yet)',
  region: 'a registry key resolved by energy-cost against its bundled data',
  connection_type: 'a registry key resolved by energy-cost against its bundled data',
  customer_type: 'a registry key resolved by energy-cost against its bundled data',
  distributor_key: 'a registry key resolved by energy-cost against its bundled data',
  supplier_key: 'a registry key resolved by energy-cost against a user-filled catalogue',
  product_key: 'a registry key resolved by energy-cost against a user-filled catalogue',
};

/** The default `Contract.start` (1970-01-01 UTC), which bounds nothing. */
const EPOCH = /^1970-01-01[T ]00:00(:00(\.0+)?)?(Z|[+-]00:?00)?$/;

export type EnergieIdContractImportOptions = Omit<EnergieIdTariffImportOptions, 'timeZone'> & {
  /**
   * IANA zone used when the contract states no `timezone`: upstream then
   * defaults to UTC, which this importer never does (ADR 0004).
   */
  readonly timeZone?: string;
};

export interface EnergieIdContractImport {
  readonly plan: TariffPlan;
  /** Private (§5): never publish it with the plan. */
  readonly contract: Contract;
}

/**
 * Imports the supplier tariff of an EnergieID contract, in the contract's
 * zone, and the dates between which the contract applies. Never throws.
 */
export function importEnergieIdContract(
  contract: unknown,
  options: EnergieIdContractImportOptions,
): ConversionResult<EnergieIdContractImport> {
  if (!isObject(contract)) {
    return refused([
      {
        code: 'NOT_AN_ENERGIEID_CONTRACT',
        category: 'UNSUPPORTED_FEATURE',
        path: '',
        detail: 'An EnergieID contract is an object.',
      },
    ]);
  }
  const present = Object.entries(contract).filter(([, value]) => value !== null);
  const blockers: ConversionFinding[] = present
    .filter(([key]) => !SUPPORTED.has(key))
    .map(([key]) => ({
      code: 'UNSUPPORTED_CONTRACT_MEMBER',
      category: 'UNSUPPORTED_FEATURE',
      path: `/${key}`,
      detail: `The contract carries ${Object.hasOwn(WHY, key) ? WHY[key] : `an unknown member "${key}"`}.`,
    }));
  const supplier = contract['supplier'];
  if (supplier === undefined || supplier === null) {
    blockers.push({
      code: 'NO_INLINE_SUPPLIER',
      category: 'MISSING_DATA',
      path: '/supplier',
      detail: 'The contract has no inline supplier tariff to import.',
    });
  } else if (Array.isArray(supplier) && supplier.some((v) => Array.isArray(v))) {
    blockers.push({
      code: 'SEVERAL_SUPPLIER_TARIFFS',
      category: 'UNSUPPORTED_FEATURE',
      path: '/supplier',
      detail:
        'The contract sums several supplier tariffs (this importer makes one plan, not one per party).',
    });
  }
  const declared = contract['timezone'];
  if (declared !== undefined && declared !== null && typeof declared !== 'string') {
    blockers.push({
      code: 'MALFORMED_TIME_ZONE',
      category: 'UNSUPPORTED_FEATURE',
      path: '/timezone',
      detail:
        `The contract timezone is a ${Array.isArray(declared) ? 'list' : typeof declared}, not ` +
        'an IANA zone name.',
    });
  }
  const supplied = isObject(options) ? (options as { timeZone?: unknown }).timeZone : undefined;
  const stated = typeof declared === 'string';
  if (stated && supplied !== undefined && supplied !== declared) {
    blockers.push(contextConflict('timeZone', declared, String(supplied), '/timezone'));
  }
  if ((declared === undefined || declared === null) && supplied === undefined) {
    // Upstream's UTC default (contract.py:57) is not a stated zone (ADR 0004, RFC §3.4).
    blockers.push(
      contextNotStated(
        'timeZone',
        'The contract states no timezone and the caller supplies none; energy-cost would ' +
          'default to UTC, which this importer never does.',
        '/timezone',
      ),
    );
  }
  if (blockers.length > 0) return refused(blockers);

  const timeZone = stated ? declared : (supplied as string);
  return guarded(() => {
    const { data: plan, ...result } = importOrRefuse(
      supplier,
      { ...options, timeZone },
      '/supplier',
      stated,
    );
    if (plan === undefined) return result;
    const effective = contractRange(contract['start'], contract['end'], timeZone);
    return {
      ...result,
      data: {
        plan,
        contract: {
          specVersion: SPEC_VERSION,
          tariffPlanId: plan.id,
          ...(effective === undefined ? {} : { effective }),
          parameters: {},
        },
      },
    };
  });
}

/** When the contract applies; `undefined` when neither bound is stated. */
function contractRange(start: unknown, end: unknown, timeZone: string): EffectiveRange | undefined {
  const moment = (value: unknown, path: string) =>
    value === undefined || value === null
      ? undefined
      : sourceMoment(value, path, timeZone, 'MALFORMED_CONTRACT_DATE');
  const isDefault = typeof start === 'string' && EPOCH.test(start);
  const from = isDefault ? undefined : moment(start, '/start');
  const to = moment(end, '/end');
  if (from !== undefined && to !== undefined) {
    if (Temporal.Instant.compare(from.instant, to.instant) >= 0) {
      refuse(
        'CONTRACT_NEVER_APPLIES',
        '/end',
        `The contract ends at ${to.bound}, not after its start.`,
      );
    }
  }
  if (from === undefined && to === undefined) return undefined;
  return {
    ...(from === undefined ? {} : { from: from.bound }),
    ...(to === undefined ? {} : { to: to.bound }),
  };
}
