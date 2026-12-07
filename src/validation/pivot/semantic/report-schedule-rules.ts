import type { ConversionReport, FindingCategory } from '../../../domain/conversion-report.ts';
import type { ResolvedScheduleDocument } from '../../../domain/resolved-schedule.ts';
import { type DocumentRule, minutesOf } from './document-rules.ts';
import { jsonPointer, type RuleViolation } from './finding.ts';

/** Finding categories that mark a loss (§12.3). */
const LOSS_CATEGORIES: ReadonlySet<FindingCategory> = new Set([
  'UNSUPPORTED_FEATURE',
  'UNMAPPED_FIELD',
  'MISSING_DATA',
  'PRECISION_LOSS',
]);

/** ETP-SEM-022: a LOSSLESS report holds no finding of a loss category. */
export const losslessWithLossRule: DocumentRule<ConversionReport> = ({ status, findings }) => {
  const losses = findings.filter(({ category }) => LOSS_CATEGORIES.has(category));
  return status === 'LOSSLESS' && losses.length > 0
    ? [
        {
          code: 'ETP-SEM-022',
          path: jsonPointer('status'),
          detail: `a LOSSLESS report holds findings of a loss category: ${[...new Set(losses.map((f) => f.category))].join(', ')}`,
        },
      ]
    : [];
};

/** ETP-SEM-023: a PARTIAL or UNSUPPORTED report holds at least one finding. */
export const statusWithoutFindingRule: DocumentRule<ConversionReport> = ({ status, findings }) =>
  status !== 'LOSSLESS' && findings.length === 0
    ? [
        {
          code: 'ETP-SEM-023',
          path: jsonPointer('findings'),
          detail: `a ${status} report holds no finding to explain its status`,
        },
      ]
    : [];

interface Entry {
  readonly path: readonly (string | number)[];
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

const before = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b) < 0;

/**
 * ETP-SEM-024: intervals and gaps are well formed, ordered, disjoint and
 * within the period. Zoned date-times are compared as instants. Only the
 * first offending entry is reported; the specification fixes no traversal
 * order, and this one is the implementation's choice: each interval
 * in document order (start time before end time, within the period, version
 * listed, start not before the previous interval's), then each gap in
 * document order (start before end, within the period, start not before the
 * previous gap's), then intervals and gaps together by start, intervals
 * first on equal starts, where an entry starting before an earlier one ends
 * overlaps it and is reported.
 */
export const scheduleIntervalOrderRule: DocumentRule<ResolvedScheduleDocument> = ({
  period,
  intervals,
  versionIds,
  gaps,
}) => {
  const periodStart = Temporal.Instant.from(period.start);
  const periodEnd = Temporal.Instant.from(period.end);
  const entries = (list: readonly { start: string; end: string }[], name: string): Entry[] =>
    list.map(({ start, end }, i) => ({
      path: [name, i],
      start: Temporal.Instant.from(start),
      end: Temporal.Instant.from(end),
    }));
  const intervalEntries = entries(intervals, 'intervals');
  const gapEntries = entries(gaps, 'gaps');
  const outside = ({ start, end }: Entry) => before(start, periodStart) || before(periodEnd, end);
  const unsorted = (list: readonly Entry[], i: number) =>
    i > 0 && before(list[i]!.start, list[i - 1]!.start);

  const defect = (): { entry: Entry; reason: string } | undefined => {
    for (const [i, entry] of intervalEntries.entries()) {
      const { startTime, endTime, versionId } = intervals[i]!;
      if (minutesOf(startTime) >= minutesOf(endTime))
        return { entry, reason: `start time ${startTime} is not earlier than end time ${endTime}` };
      if (outside(entry)) return { entry, reason: 'it does not lie within the period' };
      if (!versionIds.includes(versionId))
        return { entry, reason: `version ${JSON.stringify(versionId)} is not in versionIds` };
      if (unsorted(intervalEntries, i))
        return { entry, reason: 'it starts before the previous interval' };
    }
    for (const [j, entry] of gapEntries.entries()) {
      if (!before(entry.start, entry.end))
        return { entry, reason: 'its start is not earlier than its end' };
      if (outside(entry)) return { entry, reason: 'it does not lie within the period' };
      if (unsorted(gapEntries, j)) return { entry, reason: 'it starts before the previous gap' };
    }
    const byStart = [...intervalEntries, ...gapEntries].sort((a, b) =>
      Temporal.Instant.compare(a.start, b.start),
    );
    let latestEnd: Temporal.Instant | undefined;
    for (const entry of byStart) {
      if (latestEnd !== undefined && before(entry.start, latestEnd))
        return { entry, reason: 'it overlaps an earlier interval or gap' };
      if (latestEnd === undefined || before(latestEnd, entry.end)) latestEnd = entry.end;
    }
    return undefined;
  };

  const found = defect();
  if (found === undefined) return [];
  const violation: RuleViolation = {
    code: 'ETP-SEM-024',
    path: jsonPointer(...found.entry.path),
    detail: `${found.entry.path.join(' ')}: ${found.reason}`,
  };
  return [violation];
};
