import type { Contract } from '../domain/contract.ts';
import { SPEC_VERSION } from '../domain/pivot-common.ts';
import type {
  ComponentGroup,
  TariffElement,
  TariffPlan,
  TariffPlanVersion,
} from '../domain/tariff-plan.ts';
import type { TimeWindow } from '../domain/pivot-common.ts';
import type { ContractParameters, TariffDefinition, TariffVersion } from '../domain/tariff.ts';
import { MINUTES_PER_DAY, parseTime } from './time-of-day.ts';

/** A legacy definition and its contract parameters, as Energy Tariff Pivot 0.1 documents. */
export interface LegacyPivotDocuments {
  readonly plan: TariffPlan;
  readonly contract?: Contract;
}

/**
 * TEMPORARY: maps a legacy `TariffDefinition` (and its `ContractParameters`)
 * to a pivot 0.1 `TariffPlan` (and `Contract`), so that the legacy importers
 * keep feeding the pivot resolver. Removed in PR 5 of #58, when the importers
 * emit the pivot model directly.
 *
 * Each version gets an `EXCLUSIVE` group `energy` (one element per energy
 * charge, ids and conditions kept) and a `SUM` group `subscription` (one
 * condition-free element per fixed charge, ids kept); a group is emitted only
 * when it has an element. `supplier` becomes `provider.name` and `offer` the
 * plan `name`. A fixed charge's `notes` have no field in 0.1 and are dropped:
 * the resolver never read them.
 */
export function legacyToPivotPlan(
  definition: TariffDefinition,
  contractParameters?: ContractParameters,
): LegacyPivotDocuments {
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id: definition.id,
    ...(definition.supplier === undefined ? {} : { provider: { name: definition.supplier } }),
    name: definition.offer,
    currency: definition.currency,
    timeZone: definition.timeZone,
    priceBasis: definition.priceBasis,
    calendarReferences: definition.calendarDependencies.map((d) => ({
      calendarId: d.calendar,
      dayStartsAt: d.dayStartsAt,
      values: d.values,
    })),
    versions: definition.versions.map(toPlanVersion),
    provenance: definition.provenance,
  };
  if (contractParameters === undefined) return { plan };
  return { plan, contract: legacyToPivotContract(contractParameters) };
}

/**
 * TEMPORARY: maps legacy `ContractParameters` to a pivot 0.1 `Contract`,
 * splitting off-peak windows across midnight. Also used by the Gladys to
 * OCPI pipeline until its input takes a `Contract` (#58).
 */
export function legacyToPivotContract(contractParameters: ContractParameters): Contract {
  const { subscribedPowerKva, offPeakWindows } = contractParameters;
  return {
    specVersion: SPEC_VERSION,
    tariffPlanId: contractParameters.tariffId,
    parameters: {
      ...(subscribedPowerKva === undefined ? {} : { subscribedPowerKva }),
      ...(offPeakWindows === undefined ? {} : { offPeakWindows: splitAtMidnight(offPeakWindows) }),
    },
  };
}

/**
 * Writes each legacy window that wraps midnight (`22:00`–`06:00`) as the two
 * windows 0.1 requires (`22:00`–`24:00`, `00:00`–`06:00`; ETP-SEM-012); they
 * cover the same minutes. Any other window, malformed ones included (`24:00`–`06:00`,
 * `22:75`–`06:00`), is kept whole for the resolver to refuse: no half of it may apply.
 */
function splitAtMidnight(windows: readonly TimeWindow[]): TimeWindow[] {
  return windows.flatMap((w) => {
    const start = parseTime(w.start);
    const end = parseTime(w.end);
    if (start === undefined || end === undefined || start >= MINUTES_PER_DAY || start <= end) {
      return [w];
    }
    return [
      { start: w.start, end: '24:00' },
      ...(end === 0 ? [] : [{ start: '00:00', end: w.end }]),
    ];
  });
}

function toPlanVersion(version: TariffVersion): TariffPlanVersion {
  const energy: TariffElement[] = [];
  const subscription: TariffElement[] = [];
  for (const component of version.components) {
    if (component.kind === 'ENERGY') {
      const { calendarValue, timeWindows, contractTimeBand } = component.applicability;
      energy.push({
        id: component.id,
        conditions: {
          ...(calendarValue === undefined
            ? {}
            : {
                calendarValue: { calendarId: calendarValue.calendar, value: calendarValue.value },
              }),
          ...(timeWindows === undefined ? {} : { timeWindows: splitAtMidnight(timeWindows) }),
          ...(contractTimeBand === undefined ? {} : { contractTimeBand }),
        },
        priceComponents: [{ dimension: 'ENERGY', price: component.pricePerKwh }],
      });
    } else {
      subscription.push({
        id: component.id,
        priceComponents: [
          { dimension: 'SUBSCRIPTION', price: component.amount, period: component.period },
        ],
      });
    }
  }
  const groups: ComponentGroup[] = [
    ...(energy.length === 0
      ? []
      : [{ id: 'energy', composition: 'EXCLUSIVE' as const, elements: energy }]),
    ...(subscription.length === 0
      ? []
      : [{ id: 'subscription', composition: 'SUM' as const, elements: subscription }]),
  ];
  return {
    id: version.id,
    effective: version.effective,
    ...(version.subscribedPowerKva === undefined
      ? {}
      : { parameters: { subscribedPowerKva: version.subscribedPowerKva } }),
    componentGroups: groups,
  };
}
