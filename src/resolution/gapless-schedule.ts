import { refused, type ConversionResult } from '../domain/conversion.ts';
import type { ConversionFinding } from '../domain/conversion-report.ts';
import type { ResolvedScheduleDocument } from '../domain/resolved-schedule.ts';
import type { ResolvedSchedule } from '../domain/schedule.ts';
import {
  isNonEmptyPeriod,
  uncoveredSpans,
  type ScheduleSpan,
} from '../domain/schedule-coverage.ts';
import { gapWarning } from './gap-warning.ts';

/**
 * The schedule of a resolution as exporters take it, without its
 * `specVersion` and gaps. A schedule with any gap is refused: each gap is a
 * span without a price, and an exporter writes no default in its place. The
 * first warning sums up the first gap, then one warning per gap; each is a
 * `SCHEDULE_GAP` finding of category MISSING_DATA at its gap's JSON Pointer.
 * A span of the period in no interval and no gap (ETP-SEM-025) has no known
 * price either: it is refused after the gaps, one `SCHEDULE_UNCOVERED`
 * finding of category MISSING_DATA at `/period` per maximal span. An empty
 * or inverted period, or one whose coverage cannot be computed, is refused
 * as `PERIOD_INVALID`.
 * A resolution without a schedule is returned as is.
 */
export function gaplessSchedule(
  resolution: ConversionResult<ResolvedScheduleDocument>,
): ConversionResult<ResolvedSchedule> {
  const document = resolution.data;
  if (document === undefined) return resolution as ConversionResult<never>;
  const { specVersion: _, gaps, ...schedule } = document;
  const gap = (index: number, detail: string): ConversionFinding => ({
    code: 'SCHEDULE_GAP',
    category: 'MISSING_DATA',
    path: `/gaps/${index}`,
    detail,
  });
  const [first] = gaps;
  const findings: ConversionFinding[] =
    first === undefined
      ? []
      : [
          gap(0, gapWarning(first)),
          ...gaps.map((g, i) => gap(i, `${g.reason} at ${g.start}: ${g.detail}`)),
        ];
  findings.push(...coverageFindings(document));
  return findings.length === 0 ? { ...resolution, data: schedule } : refused(findings);
}

/**
 * One finding per span of the period that no interval and no gap covers, or
 * a single `PERIOD_INVALID` when the period is empty, inverted or unreadable.
 */
function coverageFindings(document: ResolvedScheduleDocument): ConversionFinding[] {
  const periodInvalid = (detail: string): ConversionFinding[] => [
    { code: 'PERIOD_INVALID', category: 'MISSING_DATA', path: '/period', detail },
  ];
  const { period } = document;
  let holes: ScheduleSpan[];
  try {
    if (!isNonEmptyPeriod(period))
      return periodInvalid(
        `Period start ${period.start} is not earlier than its end ${period.end}.`,
      );
    holes = uncoveredSpans(period, [...document.intervals, ...document.gaps]);
  } catch (error) {
    return periodInvalid(`Cannot check that the schedule covers its period: ${String(error)}`);
  }
  return holes.map((hole) => ({
    code: 'SCHEDULE_UNCOVERED',
    category: 'MISSING_DATA',
    path: '/period',
    detail: `No interval and no gap covers [${hole.start}, ${hole.end}): its price is unknown.`,
  }));
}
