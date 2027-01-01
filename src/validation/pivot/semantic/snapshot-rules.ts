import type { TariffDayRange } from '../../../domain/calendar-observation-provider.ts';
import type { CalendarObservationSnapshotDocument } from '../../../domain/calendar-observation-snapshot.ts';
import { canonicalJson } from '../../../domain/identity.ts';
import type { DocumentRule, RuleViolation } from './finding.ts';
import { isUsed, violation } from './helpers.ts';

/** ETP-SEM-017: every day observes the snapshot's own calendar. */
export const observationCalendarRule: DocumentRule<CalendarObservationSnapshotDocument> = ({
  calendar,
  days,
}) =>
  days.flatMap((day, i) =>
    day.calendar === calendar
      ? []
      : [
          violation(
            'ETP-SEM-017',
            ['days', i, 'calendar'],
            `day ${day.tariffDay} observes calendar ${JSON.stringify(day.calendar)}, not the snapshot's ${JSON.stringify(calendar)}`,
          ),
        ],
  );

/**
 * ETP-SEM-018: entries of one tariff day with the same source, status and
 * value are one; entries that differ make the day UNKNOWN. Each entry that
 * brings a content not seen earlier for its day is reported; the first entry
 * of a day and repeats of a content already seen are not, nor is a day outside
 * the usage period.
 */
export const conflictingDayRule = (
  { days }: CalendarObservationSnapshotDocument,
  usagePeriod?: TariffDayRange,
): readonly RuleViolation[] => {
  const contents = new Map<string, Set<string>>();
  return days.flatMap((day, j) => {
    if (!isUsed(day.tariffDay, usagePeriod)) return [];
    const content = canonicalJson([day.source, day.status, day.value ?? null]);
    const seen = contents.get(day.tariffDay);
    if (seen === undefined) {
      contents.set(day.tariffDay, new Set([content]));
      return [];
    }
    if (seen.has(content)) return [];
    seen.add(content);
    return [
      violation(
        'ETP-SEM-018',
        ['days', j],
        `day ${day.tariffDay} has entries that differ in source, status or value: the day is UNKNOWN`,
      ),
    ];
  });
};
