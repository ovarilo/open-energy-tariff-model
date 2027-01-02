import {
  type ConversionReport,
  isFindingCategory,
  marksLoss,
} from '../../../domain/conversion-report.ts';
import type {
  ResolvedScheduleDocument,
  ScheduleIndexValue,
} from '../../../domain/resolved-schedule.ts';
import { isNonEmptyPeriod, uncoveredSpans } from '../../../domain/schedule-coverage.ts';
import type { SemanticRuleCode } from '../../../domain/semantic-rules.ts';
import { isKnownTimeZone } from '../../../domain/tariff-day-range.ts';
import type { DocumentRule, RuleViolation } from './finding.ts';
import { minutesOf, type Tokens, violation } from './helpers.ts';

/**
 * ETP-SEM-022: a LOSSLESS report holds no finding that marks a loss, as the
 * domain's `marksLoss` decides it. The detail names the distinct categories
 * of the losses, and only real ones: a finding without a known category is
 * counted, not named.
 */
export const losslessWithLossRule: DocumentRule<ConversionReport> = ({ status, findings }) => {
  const losses = findings.filter(marksLoss);
  if (status !== 'LOSSLESS' || losses.length === 0) return [];
  const categories = [...new Set(losses.map(({ category }) => category))].filter(isFindingCategory);
  const unknown = losses.filter(({ category }) => !isFindingCategory(category)).length;
  const named = [
    ...(categories.length > 0 ? [`findings of a loss category: ${categories.join(', ')}`] : []),
    ...(unknown > 0 ? [`${unknown} finding(s) without a known category`] : []),
  ];
  return [violation('ETP-SEM-022', ['status'], `a LOSSLESS report holds ${named.join('; ')}`)];
};

/** ETP-SEM-023: a PARTIAL or UNSUPPORTED report holds at least one finding. */
export const statusWithoutFindingRule: DocumentRule<ConversionReport> = ({ status, findings }) =>
  status !== 'LOSSLESS' && findings.length === 0
    ? [
        violation(
          'ETP-SEM-023',
          ['findings'],
          `a ${status} report holds no finding to explain its status`,
        ),
      ]
    : [];

/** A half-open span of instants. */
interface Span {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

/** An interval or a gap of the schedule, and where it lies in the document. */
interface Entry extends Span {
  readonly path: Tokens;
}

/** An interval with the fields its own checks read. */
interface IntervalEntry extends Entry {
  readonly startTime: string;
  readonly endTime: string;
  readonly versionId: string;
}

/** The first offending entry and why it offends. */
interface Defect {
  readonly entry: Entry;
  readonly reason: string;
}

const before = (a: Temporal.Instant, b: Temporal.Instant) => Temporal.Instant.compare(a, b) < 0;

const toEntry = (name: string, { start, end }: { start: string; end: string }, i: number) => ({
  path: [name, i],
  start: Temporal.Instant.from(start),
  end: Temporal.Instant.from(end),
});

const outside = ({ start, end }: Span, period: Span) =>
  before(start, period.start) || before(period.end, end);

const startsBefore = (entry: Entry, previous: Entry | undefined) =>
  previous !== undefined && before(entry.start, previous.start);

/** The first entry, in list order, for which `reasonOf` (given the entry before it) finds a reason. */
const firstDefect = <E extends Entry>(
  entries: readonly E[],
  reasonOf: (entry: E, previous: E | undefined) => string | undefined,
): Defect | undefined => {
  let previous: E | undefined;
  for (const entry of entries) {
    const reason = reasonOf(entry, previous);
    if (reason !== undefined) return { entry, reason };
    previous = entry;
  }
  return undefined;
};

/** Why an interval offends: times, period, version, then order. */
const intervalReason = (
  entry: IntervalEntry,
  previous: IntervalEntry | undefined,
  period: Span,
  versionIds: readonly string[],
): string | undefined => {
  const { startTime, endTime, versionId } = entry;
  if (minutesOf(startTime) >= minutesOf(endTime))
    return `start time ${startTime} is not earlier than end time ${endTime}`;
  if (outside(entry, period)) return 'it does not lie within the period';
  if (!versionIds.includes(versionId))
    return `version ${JSON.stringify(versionId)} is not in versionIds`;
  if (startsBefore(entry, previous)) return 'it starts before the previous interval';
  return undefined;
};

/** Why a gap offends: start and end, period, then order. */
const gapReason = (entry: Entry, previous: Entry | undefined, period: Span): string | undefined => {
  if (!before(entry.start, entry.end)) return 'its start is not earlier than its end';
  if (outside(entry, period)) return 'it does not lie within the period';
  if (startsBefore(entry, previous)) return 'it starts before the previous gap';
  return undefined;
};

/** The first entry, by start with intervals first on equal starts, that starts before an earlier one ends. */
const overlapDefect = (entries: readonly Entry[]): Defect | undefined => {
  const byStart = [...entries].sort((a, b) => Temporal.Instant.compare(a.start, b.start));
  let latestEnd: Temporal.Instant | undefined;
  for (const entry of byStart) {
    if (latestEnd !== undefined && before(entry.start, latestEnd))
      return { entry, reason: 'it overlaps an earlier interval or gap' };
    if (latestEnd === undefined || before(latestEnd, entry.end)) latestEnd = entry.end;
  }
  return undefined;
};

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
  const span: Span = {
    start: Temporal.Instant.from(period.start),
    end: Temporal.Instant.from(period.end),
  };
  const intervalEntries: IntervalEntry[] = intervals.map((interval, i) => ({
    ...toEntry('intervals', interval, i),
    startTime: interval.startTime,
    endTime: interval.endTime,
    versionId: interval.versionId,
  }));
  const gapEntries: Entry[] = gaps.map((gap, i) => toEntry('gaps', gap, i));
  const defect =
    firstDefect(intervalEntries, (entry, previous) =>
      intervalReason(entry, previous, span, versionIds),
    ) ??
    firstDefect(gapEntries, (entry, previous) => gapReason(entry, previous, span)) ??
    overlapDefect([...intervalEntries, ...gapEntries]);
  return defect === undefined
    ? []
    : [
        violation(
          'ETP-SEM-024',
          defect.entry.path,
          `${defect.entry.path.join(' ')}: ${defect.reason}`,
        ),
      ];
};

/**
 * ETP-SEM-025: the period is not empty, and its intervals and gaps together
 * cover it. Reported at `/period`: once when its start is not earlier than
 * its end, otherwise once per maximal uncovered span. Overlaps and entries
 * beyond the period are ETP-SEM-024 defects; here each entry only covers
 * its part inside the period, and an inverted entry covers nothing.
 */
export const scheduleCoverageRule: DocumentRule<ResolvedScheduleDocument> = ({
  period,
  intervals,
  gaps,
}) => {
  if (!isNonEmptyPeriod(period))
    return [
      violation(
        'ETP-SEM-025',
        ['period'],
        `period: start ${period.start} is not earlier than end ${period.end}`,
      ),
    ];
  return uncoveredSpans(period, [...intervals, ...gaps]).map(({ start, end }) =>
    violation(
      'ETP-SEM-025',
      ['period'],
      `period: [${start}, ${end}) lies in no interval and no gap`,
    ),
  );
};

/**
 * Entries that hold over part of the period: each starts before it ends, lies
 * within the period, is not sorted before the previous one and is the only
 * one with its key, or with `mayComeBack` leaves time after the previous one
 * that has it. Two entries may also follow each other directly when one of
 * them satisfies `mayFollow`. Violations of `code` are reported at each offending entry.
 */
function spanEntryViolations<T extends { readonly start: string; readonly end: string }>(
  period: ResolvedScheduleDocument['period'],
  entries: readonly T[],
  {
    code,
    member,
    key,
    repeated,
    mayComeBack = false,
    mayFollow = () => false,
  }: {
    readonly code: SemanticRuleCode;
    readonly member: 'subscriptions' | 'powerCharges' | 'conditionalCredits';
    readonly key: (entry: T) => readonly string[];
    readonly repeated: string;
    readonly mayComeBack?: boolean;
    readonly mayFollow?: (entry: T) => boolean;
  },
): RuleViolation[] {
  const span: Span = {
    start: Temporal.Instant.from(period.start),
    end: Temporal.Instant.from(period.end),
  };
  const seen = new Map<string, { readonly end: Temporal.Instant; readonly follows: boolean }>();
  let previous: Entry | undefined;
  return entries.flatMap((item, i) => {
    const entry = toEntry(member, item, i);
    const id = JSON.stringify(key(item));
    const same = seen.get(id);
    const follows = mayFollow(item);
    const clashes =
      same !== undefined &&
      (follows || same.follows
        ? before(entry.start, same.end)
        : !mayComeBack || !before(same.end, entry.start));
    let reason: string | undefined;
    if (!before(entry.start, entry.end)) reason = 'its start is not earlier than its end';
    else if (outside(entry, span)) reason = 'it does not lie within the period';
    else if (startsBefore(entry, previous)) reason = 'it starts before the previous entry';
    else if (clashes) reason = repeated;
    seen.set(id, { end: entry.end, follows });
    previous = entry;
    return reason === undefined ? [] : [violation(code, entry.path, `${member} ${i}: ${reason}`)];
  });
}

/**
 * ETP-SEM-028: the subscriptions, and the power charges, are ordered spans of
 * the period, one per plan, version, element and dimension; a subscription that
 * follows an index has one per value, one after the other, and a charge that
 * depends on the contract may stop and come back. An element id is unique
 * across groups (ETP-SEM-008).
 */
export const scheduleSubscriptionRule: DocumentRule<ResolvedScheduleDocument> = ({
  period,
  subscriptions,
  powerCharges = [],
}) => [
  ...spanEntryViolations(period, subscriptions, {
    code: 'ETP-SEM-028',
    member: 'subscriptions',
    key: ({ tariffId = '', versionId, elementId }) => [tariffId, versionId, elementId],
    repeated: 'its plan, version and element are already listed',
    mayComeBack: true,
    // A formula has one price per value of its index, unknown where there is none. A price is also
    // unknown while the contract does not state the customer's choice.
    mayFollow: ({ price, indexValues }) => indexValues !== undefined || price === null,
  }),
  ...spanEntryViolations(period, powerCharges, {
    code: 'ETP-SEM-028',
    member: 'powerCharges',
    key: ({ tariffId = '', versionId, elementId, dimension }) => [
      tariffId,
      versionId,
      elementId,
      dimension,
    ],
    repeated: 'its plan, version, element and dimension are already listed',
    mayComeBack: true,
    mayFollow: ({ price }) => price === null,
  }),
];

/** ETP-SEM-055: the conditional credits are ordered spans of the period, one per plan, version and credit. */
export const scheduleCreditRule: DocumentRule<ResolvedScheduleDocument> = ({
  period,
  conditionalCredits = [],
}) =>
  spanEntryViolations(period, conditionalCredits, {
    code: 'ETP-SEM-055',
    member: 'conditionalCredits',
    key: ({ tariffId = '', versionId, credit }) => [tariffId, versionId, credit.id],
    repeated: 'its plan, version and credit are already listed',
  });

/**
 * ETP-SEM-036: the plan that a contribution, a subscription, a power charge or a conditional credit names is one of
 * the schedule's complementary plans. Reported at the `tariffId`.
 */
export const schedulePlanRule: DocumentRule<ResolvedScheduleDocument> = ({
  complementaryPlanIds = [],
  intervals,
  subscriptions,
  powerCharges = [],
  conditionalCredits = [],
}) =>
  [
    ...intervals.flatMap(({ contributions }, i) =>
      contributions.map(({ tariffId }, c) => ({
        tariffId,
        at: ['intervals', i, 'contributions', c, 'tariffId'],
      })),
    ),
    ...subscriptions.map(({ tariffId }, i) => ({ tariffId, at: ['subscriptions', i, 'tariffId'] })),
    ...powerCharges.map(({ tariffId }, i) => ({ tariffId, at: ['powerCharges', i, 'tariffId'] })),
    ...conditionalCredits.map(({ tariffId }, i) => ({
      tariffId,
      at: ['conditionalCredits', i, 'tariffId'],
    })),
  ].flatMap(({ tariffId, at }) =>
    tariffId === undefined || complementaryPlanIds.includes(tariffId)
      ? []
      : [
          violation(
            'ETP-SEM-036',
            at,
            `plan ${JSON.stringify(tariffId)} is not in complementaryPlanIds`,
          ),
        ],
  );

/**
 * ETP-SEM-078: every snapshot a price was read from is listed, and a schedule
 * with an index without value says which snapshots it was resolved from.
 */
export const scheduleSnapshotRule: DocumentRule<ResolvedScheduleDocument> = ({
  priceIndexSnapshotIds,
  priceIndexConflicts = [],
  intervals,
  subscriptions,
  gaps,
}) => {
  const listed = new Set(priceIndexSnapshotIds);
  const unlisted = (
    values: readonly Pick<ScheduleIndexValue, 'snapshotId'>[] = [],
    path: readonly (string | number)[],
    member = 'indexValues',
  ) =>
    values.flatMap(({ snapshotId }, i) =>
      listed.has(snapshotId)
        ? []
        : [
            violation(
              'ETP-SEM-078',
              [...path, member, i, 'snapshotId'],
              `snapshot ${snapshotId} is not in priceIndexSnapshotIds`,
            ),
          ],
    );
  return [
    ...intervals.flatMap(({ contributions }, i) =>
      contributions.flatMap((c, j) =>
        unlisted(c.indexValues, ['intervals', i, 'contributions', j]),
      ),
    ),
    ...subscriptions.flatMap((s, i) => unlisted(s.indexValues, ['subscriptions', i])),
    ...priceIndexConflicts.flatMap((c, i) =>
      unlisted(c.statements, ['priceIndexConflicts', i], 'statements'),
    ),
    ...(priceIndexSnapshotIds === undefined
      ? gaps.flatMap(({ reason }, i) =>
          reason === 'MISSING_INDEX_VALUE'
            ? [violation('ETP-SEM-078', ['gaps', i], 'priceIndexSnapshotIds is absent')]
            : [],
        )
      : []),
  ];
};

/** The offset and the zone name that end a zoned date-time (§3.3). */
const offsetAndZone = (text: string) => text.slice(text.search(/[+-]\d{2}:\d{2}\[/));

/** A bound of the schedule as written, and where it lies. */
interface WrittenBound {
  readonly text: string;
  readonly path: Tokens;
}

const boundsOf = (
  { start, end }: { readonly start: string; readonly end: string },
  path: Tokens,
): WrittenBound[] => [
  { text: start, path: [...path, 'start'] },
  { text: end, path: [...path, 'end'] },
];

/** Minutes from midnight to the local time that the last minute before `end` leads to (§7.5). */
const endMinuteOf = (lastMinute: Temporal.ZonedDateTime) =>
  lastMinute.hour * 60 + lastMinute.minute + 1;

/**
 * ETP-SEM-080: every zoned date-time of the schedule is written in its
 * `timeZone`, with the offset of that zone at that instant, and the local
 * fields of an interval are those of its bounds. Reported at each bound and at
 * each field that disagrees. A zone unknown to the validator is ETP-SEM-003, and
 * nothing can be compared with it.
 */
export const scheduleLocalTimeRule: DocumentRule<ResolvedScheduleDocument> = ({
  timeZone,
  period,
  intervals,
  subscriptions,
  powerCharges = [],
  conditionalCredits = [],
  gaps,
}) => {
  if (!isKnownTimeZone(timeZone)) return [];
  const local = (instant: Temporal.Instant) => instant.toZonedDateTimeISO(timeZone);
  const members = { intervals, subscriptions, powerCharges, conditionalCredits, gaps };
  const bounds = [
    ...boundsOf(period, ['period']),
    ...Object.entries(members).flatMap(([name, entries]) =>
      entries.flatMap((entry, i) => boundsOf(entry, [name, i])),
    ),
  ];
  return [
    ...bounds.flatMap(({ text, path }) => {
      const expected = local(Temporal.Instant.from(text)).toString();
      return offsetAndZone(text) === offsetAndZone(expected)
        ? []
        : [violation('ETP-SEM-080', path, `${text} is ${expected} in the schedule's time zone`)];
    }),
    ...intervals.flatMap((interval, i) => {
      const start = local(Temporal.Instant.from(interval.start));
      const lastMinute = local(Temporal.Instant.from(interval.end).subtract({ minutes: 1 }));
      const at = (field: 'date' | 'startTime' | 'endTime', reason: string) =>
        violation('ETP-SEM-080', ['intervals', i, field], `interval ${i}: ${reason}`);
      const date = start.toPlainDate().toString();
      const endDate = lastMinute.toPlainDate().toString();
      return [
        ...(interval.date === date
          ? []
          : [at('date', `date ${interval.date}, but it starts on ${date}`)]),
        ...(minutesOf(interval.startTime) === start.hour * 60 + start.minute
          ? []
          : [at('startTime', `start time ${interval.startTime}, but start is ${interval.start}`)]),
        ...(endDate === date && minutesOf(interval.endTime) === endMinuteOf(lastMinute)
          ? []
          : [at('endTime', `end time ${interval.endTime} on ${date}, but end is ${interval.end}`)]),
      ];
    }),
  ];
};
