import type { TariffDayRange } from './calendar-observation-provider.ts';
import type { LocalDate } from './pivot-common.ts';
import { parseLocalDate } from './tariff-day-range.ts';
import type { TariffPlan, TariffPlanVersion } from './tariff-plan.ts';

/** Whether a version applies to a local date of its plan (§8.1). */
export const isEffectiveOn = (
  { effective: { from, to } }: TariffPlanVersion,
  date: Temporal.PlainDate | LocalDate,
): boolean =>
  Temporal.PlainDate.compare(from, date) <= 0 &&
  (to === undefined || Temporal.PlainDate.compare(date, to) < 0);

/**
 * The versions of each of the plans used together that are effective on a
 * local date the period covers, even in part (§7.4). The period holds tariff
 * days: when they start after midnight, its last one ends on the date
 * `toTariffDay`, whose version then counts.
 * @throws RangeError when the period is not a range of at least one valid date.
 */
export function versionsEffectiveDuring(
  plans: readonly TariffPlan[],
  period: TariffDayRange,
): (readonly TariffPlanVersion[])[] {
  const from = parseLocalDate(period.fromTariffDay);
  const to = parseLocalDate(period.toTariffDay);
  if (from === undefined || to === undefined || Temporal.PlainDate.compare(from, to) >= 0) {
    throw new RangeError(
      `Period [${period.fromTariffDay}, ${period.toTariffDay}) holds no valid tariff day.`,
    );
  }
  const endsAfterMidnight = plans.some((plan) =>
    plan.calendarReferences.some(({ dayStartsAt }) => dayStartsAt !== '00:00'),
  );
  const last = endsAfterMidnight ? to : to.subtract({ days: 1 });
  return plans.map(({ versions }) =>
    versions.filter(
      ({ effective }) =>
        Temporal.PlainDate.compare(effective.from, last) <= 0 &&
        (effective.to === undefined || Temporal.PlainDate.compare(from, effective.to) < 0),
    ),
  );
}
