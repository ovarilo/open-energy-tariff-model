import { refused, type ConversionResult } from '../domain/conversion.ts';
import type { ConversionFinding } from '../domain/conversion-report.ts';
import type { ResolvedScheduleDocument } from '../domain/resolved-schedule.ts';
import type { ResolvedSchedule } from '../domain/schedule.ts';
import { gapWarning } from './gap-warning.ts';

/**
 * The schedule of a resolution as exporters take it, without its
 * `specVersion` and gaps. A schedule with any gap is refused: each gap is a
 * span without a price, and an exporter writes no default in its place. The
 * first warning sums up the first gap, then one warning per gap; each is a
 * `SCHEDULE_GAP` finding of category MISSING_DATA at its gap's JSON Pointer.
 * A resolution without a schedule is returned as is.
 */
export function gaplessSchedule(
  resolution: ConversionResult<ResolvedScheduleDocument>,
): ConversionResult<ResolvedSchedule> {
  const document = resolution.data;
  if (document === undefined) return resolution as ConversionResult<never>;
  const { specVersion: _, gaps, ...schedule } = document;
  const [first] = gaps;
  if (first === undefined) return { ...resolution, data: schedule };
  const gap = (index: number, detail: string): ConversionFinding => ({
    code: 'SCHEDULE_GAP',
    category: 'MISSING_DATA',
    path: `/gaps/${index}`,
    detail,
  });
  return refused([
    gap(0, gapWarning(first)),
    ...gaps.map((g, i) => gap(i, `${g.reason} at ${g.start}: ${g.detail}`)),
  ]);
}
