import type { TariffDayRange } from './calendar-observation-provider.ts';
import {
  type EpochRange,
  intersection,
  isEmpty,
  versionRanges,
  zoneOf,
} from './effective-range.ts';
import { firstInstantAt, minuteOfDay } from './local-clock.ts';
import { parseLocalDate } from './tariff-day-range.ts';
import type { TariffPlan, TariffPlanVersion } from './tariff-plan.ts';

/** A version, and the instants at which it is used. */
export interface UsedVersion {
  readonly version: TariffPlanVersion;
  readonly range: EpochRange;
}

/**
 * The instants of a period of tariff days (§7.1), which start at the
 * `dayStartsAt` of the calendar that the plans read, else at midnight. Plans used together
 * read one calendar (ETP-SEM-026); were they to read several, every one of their days counts.
 * @throws RangeError when the period is not a range of at least one valid date.
 */
export function periodRange(
  plans: readonly TariffPlan[],
  period: TariffDayRange,
  timeZone: string,
): EpochRange {
  const from = parseLocalDate(period.fromTariffDay);
  const to = parseLocalDate(period.toTariffDay);
  if (from === undefined || to === undefined || Temporal.PlainDate.compare(from, to) >= 0) {
    throw new RangeError(
      `Period [${period.fromTariffDay}, ${period.toTariffDay}) holds no valid tariff day.`,
    );
  }
  const references = plans.flatMap((plan) => plan.calendarReferences);
  const dayStarts = references.length === 0 ? ['00:00'] : references.map((r) => r.dayStartsAt);
  const startsOf = (date: Temporal.PlainDate) =>
    dayStarts.map(
      (time) =>
        firstInstantAt(date, minuteOfDay(Temporal.PlainTime.from(time)), timeZone)
          .epochMilliseconds,
    );
  return { start: Math.min(...startsOf(from)), end: Math.max(...startsOf(to)) };
}

/**
 * The versions of each of the plans used together that are effective at an
 * instant of the period, over the instants they share with it (§7.4); all of
 * them, over their whole range, without a period.
 * @throws RangeError when the period is not a range of at least one valid date.
 */
export function versionsUsedDuring(
  plans: readonly TariffPlan[],
  period: TariffDayRange | undefined,
): (readonly UsedVersion[])[] {
  return plans.map((plan) => {
    const ranges = versionRanges(plan);
    const all = plan.versions.map((version, v) => ({ version, range: ranges[v]! }));
    if (period === undefined) return all;
    const used = periodRange(plans, period, zoneOf(plan));
    return all
      .map(({ version, range }) => ({ version, range: intersection(range, used) }))
      .filter(({ range }) => !isEmpty(range));
  });
}
