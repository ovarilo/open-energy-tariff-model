import { jsonPointer } from '../../domain/json-pointer.ts';
import type { PriceIndexSnapshot } from '../../domain/price-index.ts';
import { isInstant } from '../../domain/provenance-options.ts';
import type { TariffPlan } from '../../domain/tariff-plan.ts';
import { catalogueIndexId, OPEN_ENERGY_TARIFFS_EXTENSION } from './import-entry.ts';

/** One reason why a snapshot is not one of the index that the catalogue declares. */
export interface OpenEnergyTariffsIndexSnapshotIssue {
  /** JSON pointer into the snapshot. */
  readonly path: string;
  readonly detail: string;
}

/** The period that starts at `start`, as its end, or undefined when none starts there. */
type PeriodEnd = (start: Temporal.ZonedDateTime) => Temporal.ZonedDateTime | undefined;

const months =
  (count: number): PeriodEnd =>
  (start) => {
    const first = start.toPlainDate().with({ day: 1 }).toZonedDateTime(start.timeZoneId);
    if (!start.equals(first) || (start.month - 1) % count !== 0) return undefined;
    // From the date, so that a clock change at midnight moves no bound.
    return start.toPlainDate().add({ months: count }).toZonedDateTime(start.timeZoneId);
  };

const minutesOfUtc =
  (count: number): PeriodEnd =>
  (start) =>
    start.epochNanoseconds % (BigInt(count) * 60_000_000_000n) === 0n
      ? start.add({ minutes: count })
      : undefined;

/** Upstream periods: a month or quarter is local, an hour or quarter-hour starts in UTC. */
const PERIOD_END: ReadonlyMap<unknown, PeriodEnd> = new Map([
  ['month', months(1)],
  ['quarter', months(3)],
  ['hour', minutesOfUtc(60)],
  ['quarter-hour', minutesOfUtc(15)],
]);

/**
 * Checks that `snapshot` gives the values of an index that `plan`, imported from
 * the catalogue, follows: its currency, unit and price basis, and one whole
 * period of the index per observation. An empty list means that it does.
 *
 * A resolver cannot tell: an OETM plan names an index by id only, and a value holds
 * for the bounds its observation states. A missing period is no issue, since it
 * leaves a gap. A bound that is no instant is an issue of its own. The values
 * themselves are not checked.
 */
export function openEnergyTariffsIndexSnapshotIssues(
  plan: TariffPlan,
  snapshot: PriceIndexSnapshot,
): readonly OpenEnergyTariffsIndexSnapshotIssue[] {
  const { id, currency, unit, priceBasis } = snapshot.index;
  const extension = plan.extensions?.[OPEN_ENERGY_TARIFFS_EXTENSION] as
    | { readonly indices?: readonly { id: string; unit: string; period: string }[] }
    | undefined;
  const declared = extension?.indices?.find((index) => catalogueIndexId(index.id) === id);
  const periodEnd = PERIOD_END.get(declared?.period);
  if (declared === undefined || periodEnd === undefined) {
    return [{ path: '/index/id', detail: `The plan ${plan.id} declares no index ${id}.` }];
  }
  const issues: OpenEnergyTariffsIndexSnapshotIssue[] = [];
  const expected = {
    currency: declared.unit.slice(0, 3),
    unit: declared.unit.endsWith('/MWh') ? 'MWH' : 'KWH',
    priceBasis: plan.priceBasis,
  };
  for (const [field, actual] of Object.entries({ currency, unit, priceBasis })) {
    const wanted = expected[field as keyof typeof expected];
    if (actual !== wanted) {
      issues.push({ path: `/index${jsonPointer(field)}`, detail: `${actual} is not ${wanted}.` });
    }
  }
  snapshot.observations.forEach((observation, position) => {
    const unreadable = (['start', 'end'] as const).filter(
      (bound) => !isInstant(observation[bound]),
    );
    if (unreadable.length > 0) {
      for (const bound of unreadable) {
        issues.push({
          path: `/observations/${position}/${bound}`,
          detail: `${String(observation[bound])} is not an instant with an offset.`,
        });
      }
      return;
    }
    const at = (instant: string) =>
      Temporal.Instant.from(instant).toZonedDateTimeISO(plan.timeZone);
    const end = periodEnd(at(observation.start));
    if (end === undefined || !end.equals(at(observation.end))) {
      issues.push({
        path: `/observations/${position}`,
        detail:
          `${observation.start} to ${observation.end} is not one ${declared.period} of ${id}` +
          `${end === undefined ? '' : `, which ends at ${end.toInstant().toString()}`}.`,
      });
    }
  });
  return issues;
}
