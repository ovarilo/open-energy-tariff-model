import type { ScheduleGap } from '../domain/resolved-schedule.ts';

/** Conversion-report warning for the first gap that stops a resolution. */
export function gapWarning(gap: ScheduleGap): string {
  return (
    `Cannot resolve from ${gap.start} (${gap.reason}). ${gap.detail} ` +
    'Shrink the period to end before this tariff day.'
  );
}
