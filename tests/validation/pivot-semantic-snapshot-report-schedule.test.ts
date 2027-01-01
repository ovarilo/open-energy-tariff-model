// Semantic rules of the Open Energy Tariff Model 0.1 (§13) on a snapshot, a
// conversion report or a resolved schedule alone: ETP-SEM-017, -018, -022,
// -023, -024 and -025. Each negative case asserts the whole list of findings, so a
// rule that fires where the specification does not apply it fails too.
import { describe, expect, test } from 'vite-plus/test';
import { type FindingCategory, validatePivotSemantics } from '../../src/index.ts';
import {
  consumer,
  type Draft,
  edited,
  finding,
  report,
  schedule,
  snapshot,
} from './pivot-semantic-fixtures.ts';

describe('ETP-SEM-017 OBSERVATION_CALENDAR_MISMATCH', () => {
  test('days of the snapshot calendar are accepted', () => {
    expect(validatePivotSemantics({ snapshot: snapshot() }, consumer)).toEqual([]);
  });

  test('a day of another calendar is reported at its calendar', () => {
    const other = edited(snapshot(), (s) => {
      s.days[1]!.calendar = 'FR_EJP';
    });
    expect(validatePivotSemantics({ snapshot: other }, consumer)).toEqual([
      finding(
        'ETP-SEM-017',
        'OBSERVATION_CALENDAR_MISMATCH',
        'calendar-observation-snapshot',
        '/days/1/calendar',
      ),
    ]);
  });
});

describe('ETP-SEM-018 CONFLICTING_DAY_OBSERVATIONS', () => {
  const rule = (j: number) =>
    finding(
      'ETP-SEM-018',
      'CONFLICTING_DAY_OBSERVATIONS',
      'calendar-observation-snapshot',
      `/days/${j}`,
    );
  /** The snapshot with copies of its confirmed day appended, each edited. */
  const withCopies = (
    ...edits: ((day: ReturnType<typeof snapshot>['days'][number] & object) => object)[]
  ) =>
    edited(snapshot(), (s) => {
      const day = s.days[1]!;
      for (const edit of edits) s.days.push({ ...structuredClone(day), ...edit(day) } as never);
    });

  test('entries with the same source, status and value are one', () => {
    const same = withCopies(() => ({
      retrievedAt: '2026-07-31T12:00:00+02:00',
      publishedAt: '2026-07-31T10:00:00+02:00',
      sourceRevision: 'r2',
    }));
    expect(validatePivotSemantics({ snapshot: same }, consumer)).toEqual([]);
  });

  test('an entry with another value is reported', () => {
    expect(
      validatePivotSemantics({ snapshot: withCopies(() => ({ value: 'BLUE' })) }, consumer),
    ).toEqual([rule(2)]);
  });

  test('an entry with another status is reported', () => {
    expect(
      validatePivotSemantics({ snapshot: withCopies(() => ({ status: 'PROVISIONAL' })) }, consumer),
    ).toEqual([rule(2)]);
  });

  test('an entry with another source is reported', () => {
    const mirror = withCopies((day) => ({ source: { ...day.source, authority: 'MIRROR' } }));
    expect(validatePivotSemantics({ snapshot: mirror }, consumer)).toEqual([rule(2)]);
  });

  test('each new content of a day is reported once, a repeated one is not', () => {
    const conflicting = withCopies(
      () => ({ value: 'BLUE' }),
      () => ({}),
      () => ({ value: 'BLUE' }),
      () => ({ value: 'WHITE' }),
    );
    expect(validatePivotSemantics({ snapshot: conflicting }, consumer)).toEqual([rule(2), rule(5)]);
  });

  test('entries of different tariff days are not compared', () => {
    const next = withCopies(() => ({ tariffDay: '2026-08-02', value: 'BLUE' }));
    expect(validatePivotSemantics({ snapshot: next }, consumer)).toEqual([]);
  });
});

describe('ETP-SEM-022 LOSSLESS_WITH_LOSS', () => {
  const lossless = (...categories: FindingCategory[]) =>
    edited(report(), (r) => {
      r.status = 'LOSSLESS';
      r.findings = categories.map((category) => ({ code: 'EXAMPLE', category, detail: 'x' }));
    });

  test('a lossless report may hold assumptions and licensing findings', () => {
    expect(
      validatePivotSemantics({ report: lossless('ASSUMPTION', 'LICENSING') }, consumer),
    ).toEqual([]);
  });

  test.each(['UNSUPPORTED_FEATURE', 'UNMAPPED_FIELD', 'MISSING_DATA', 'PRECISION_LOSS'] as const)(
    'a lossless report holding a %s finding is reported at /status',
    (category) => {
      expect(
        validatePivotSemantics({ report: lossless('ASSUMPTION', category, category) }, consumer),
      ).toEqual([finding('ETP-SEM-022', 'LOSSLESS_WITH_LOSS', 'conversion-report', '/status')]);
    },
  );

  test('a partial report may hold losses', () => {
    expect(validatePivotSemantics({ report: report() }, consumer)).toEqual([]);
  });
});

describe('ETP-SEM-023 STATUS_WITHOUT_FINDING', () => {
  const withoutFindings = (status: 'LOSSLESS' | 'PARTIAL' | 'UNSUPPORTED') =>
    edited(report(), (r) => {
      r.status = status;
      r.findings = [];
    });

  test('a lossless report needs no finding', () => {
    expect(validatePivotSemantics({ report: withoutFindings('LOSSLESS') }, consumer)).toEqual([]);
  });

  test.each(['PARTIAL', 'UNSUPPORTED'] as const)(
    'a %s report without finding is reported at /findings',
    (status) => {
      expect(validatePivotSemantics({ report: withoutFindings(status) }, consumer)).toEqual([
        finding('ETP-SEM-023', 'STATUS_WITHOUT_FINDING', 'conversion-report', '/findings'),
      ]);
    },
  );
});

const localTime = (path: string) =>
  finding('ETP-SEM-080', 'SCHEDULE_LOCAL_TIME_MISMATCH', 'resolved-schedule', path);

describe('ETP-SEM-024 SCHEDULE_INTERVAL_ORDER', () => {
  const at = (path: string) =>
    finding('ETP-SEM-024', 'SCHEDULE_INTERVAL_ORDER', 'resolved-schedule', path);
  // A defect that leaves part of the period uncovered also breaks ETP-SEM-025.
  const uncovered = finding('ETP-SEM-025', 'SCHEDULE_COVERAGE', 'resolved-schedule', '/period');
  const zoned = (date: string, time: string) => `${date}T${time}:00+02:00[Europe/Paris]`;
  const check = (edit: Parameters<typeof edited<ReturnType<typeof schedule>>>[1]) =>
    validatePivotSemantics({ schedule: edited(schedule(), edit) }, consumer);

  test('ordered, disjoint entries within the period are accepted, up to 24:00', () => {
    expect(validatePivotSemantics({ schedule: schedule() }, consumer)).toEqual([]);
    expect(
      check((s) => {
        const interval = s.intervals[0]!;
        s.gaps = [{ ...s.gaps[0]!, end: zoned('2026-08-01', '18:00') }];
        s.intervals.push({
          ...structuredClone(interval),
          startTime: '18:00',
          endTime: '24:00',
          start: zoned('2026-08-01', '18:00'),
          end: '2026-08-02T00:00:00+02:00[Europe/Paris]',
        });
      }),
    ).toEqual([]);
  });

  test('an interval whose start time is not earlier than its end time', () => {
    expect(check((s) => void (s.intervals[0]!.endTime = '00:00'))).toEqual([
      at('/intervals/0'),
      localTime('/intervals/0/endTime'),
    ]);
  });

  test('a gap whose start is not earlier than its end', () => {
    expect(check((s) => void (s.gaps[0]!.end = s.gaps[0]!.start))).toEqual([
      at('/gaps/0'),
      uncovered,
    ]);
  });

  test('intervals out of order', () => {
    expect(
      check((s) => {
        const first = s.intervals[0]!;
        const second = {
          ...structuredClone(first),
          startTime: '12:00',
          endTime: '24:00',
          start: zoned('2026-08-01', '12:00'),
          end: '2026-08-02T00:00:00+02:00[Europe/Paris]',
        };
        s.gaps = [];
        s.intervals = [second, first];
      }),
    ).toEqual([at('/intervals/1')]);
  });

  test('gaps out of order', () => {
    expect(
      check((s) => {
        const gap = s.gaps[0]!;
        s.gaps = [
          { ...gap, start: zoned('2026-08-01', '18:00') },
          { ...gap, end: zoned('2026-08-01', '18:00') },
        ];
      }),
    ).toEqual([at('/gaps/1')]);
  });

  test('two overlapping intervals, at the later one', () => {
    expect(
      check((s) => {
        s.gaps = [];
        s.intervals.push({
          ...structuredClone(s.intervals[0]!),
          startTime: '11:00',
          start: zoned('2026-08-01', '11:00'),
        });
      }),
    ).toEqual([at('/intervals/1'), uncovered]);
  });

  test('two overlapping gaps, at the later one, without a coverage finding', () => {
    expect(
      check((s) => {
        const gap = s.gaps[0]!;
        s.gaps = [
          { ...gap, end: zoned('2026-08-01', '20:00') },
          { ...gap, start: zoned('2026-08-01', '18:00') },
        ];
      }),
    ).toEqual([at('/gaps/1')]);
  });

  test('an interval and a gap that overlap, at the later of the two', () => {
    expect(check((s) => void (s.gaps[0]!.start = zoned('2026-08-01', '11:00')))).toEqual([
      at('/gaps/0'),
    ]);
    expect(
      check((s) => {
        s.intervals[0]!.startTime = '00:30';
        s.intervals[0]!.start = zoned('2026-08-01', '00:30');
        s.gaps[0]!.start = zoned('2026-08-01', '00:00');
        s.gaps[0]!.end = zoned('2026-08-01', '01:00');
      }),
    ).toEqual([at('/intervals/0'), uncovered]);
  });

  test('entries are compared as instants, whatever their offset', () => {
    // The offset is not that of the zone, which ETP-SEM-080 reports on its own.
    const gapFrom = (start: string) => check((s) => void (s.gaps[0]!.start = start));
    expect(gapFrom('2026-08-01T11:00:00+01:00[Europe/Paris]')).toEqual([
      localTime('/gaps/0/start'),
    ]);
    expect(gapFrom('2026-08-01T10:59:00+01:00[Europe/Paris]')).toEqual([
      at('/gaps/0'),
      localTime('/gaps/0/start'),
    ]);
  });

  test('an interval or a gap outside the period', () => {
    expect(check((s) => void (s.period.start = zoned('2026-08-01', '01:00')))).toEqual([
      at('/intervals/0'),
    ]);
    expect(check((s) => void (s.period.end = zoned('2026-08-01', '23:00')))).toEqual([
      at('/gaps/0'),
    ]);
  });

  test('an interval whose version is not listed in versionIds', () => {
    expect(check((s) => void (s.versionIds = ['other']))).toEqual([at('/intervals/0')]);
  });

  test('only the first offending entry is reported', () => {
    expect(
      check((s) => {
        s.intervals[0]!.endTime = '00:00';
        s.gaps[0]!.end = s.gaps[0]!.start;
      }),
    ).toEqual([at('/intervals/0'), uncovered, localTime('/intervals/0/endTime')]);
  });
});

describe('ETP-SEM-025 SCHEDULE_COVERAGE', () => {
  const zoned = (date: string, time: string) => `${date}T${time}:00+02:00[Europe/Paris]`;
  const check = (edit: Parameters<typeof edited<ReturnType<typeof schedule>>>[1]) =>
    validatePivotSemantics({ schedule: edited(schedule(), edit) }, consumer);
  const coverage = (detail: string) => ({
    ...finding('ETP-SEM-025', 'SCHEDULE_COVERAGE', 'resolved-schedule', '/period'),
    detail,
  });
  const hole = (start: string, end: string) =>
    coverage(`period: [${start}, ${end}) lies in no interval and no gap`);

  test('intervals and gaps that together cover the period are accepted', () => {
    expect(validatePivotSemantics({ schedule: schedule() }, consumer)).toEqual([]);
  });

  test('a schedule made only of gaps is valid', () => {
    expect(
      check((s) => {
        s.intervals = [];
        s.versionIds = [];
        s.gaps[0]!.start = s.period.start;
      }),
    ).toEqual([]);
  });

  test('an undeclared span is reported at /period with its bounds', () => {
    expect(check((s) => void (s.gaps = []))).toEqual([
      hole(zoned('2026-08-01', '12:00'), s0().period.end),
    ]);
  });

  test('each maximal uncovered span is reported once, in order', () => {
    expect(
      check((s) => {
        s.intervals[0]!.startTime = '06:00';
        s.intervals[0]!.start = zoned('2026-08-01', '06:00');
        s.gaps[0]!.start = zoned('2026-08-01', '18:00');
        s.gaps[0]!.end = zoned('2026-08-01', '20:00');
      }),
    ).toEqual([
      hole(s0().period.start, zoned('2026-08-01', '06:00')),
      hole(zoned('2026-08-01', '12:00'), zoned('2026-08-01', '18:00')),
      hole(zoned('2026-08-01', '20:00'), s0().period.end),
    ]);
  });

  test('a schedule without interval and without gap is one uncovered span', () => {
    expect(
      check((s) => {
        s.intervals = [];
        s.versionIds = [];
        s.gaps = [];
      }),
    ).toEqual([hole(s0().period.start, s0().period.end)]);
  });

  test('an empty or inverted period is reported once, coverage unchecked', () => {
    const empty = (s: Draft<ReturnType<typeof schedule>>) => {
      s.intervals = [];
      s.versionIds = [];
      s.gaps = [];
    };
    expect(
      check((s) => {
        empty(s);
        s.period.end = s.period.start;
      }),
    ).toEqual([
      coverage(`period: start ${s0().period.start} is not earlier than end ${s0().period.start}`),
    ]);
    expect(
      check((s) => {
        empty(s);
        [s.period.start, s.period.end] = [s.period.end, s.period.start];
      }),
    ).toEqual([
      coverage(`period: start ${s0().period.end} is not earlier than end ${s0().period.start}`),
    ]);
  });

  test('an overlap that leaves nothing uncovered is not a coverage defect', () => {
    expect(check((s) => void (s.gaps[0]!.start = zoned('2026-08-01', '11:00')))).toEqual([
      finding('ETP-SEM-024', 'SCHEDULE_INTERVAL_ORDER', 'resolved-schedule', '/gaps/0'),
    ]);
  });

  test('an entry beyond the period covers only its part inside the period', () => {
    expect(check((s) => void (s.gaps[0]!.end = '2026-08-02T06:00:00+02:00[Europe/Paris]'))).toEqual(
      [finding('ETP-SEM-024', 'SCHEDULE_INTERVAL_ORDER', 'resolved-schedule', '/gaps/0')],
    );
    expect(
      check((s) => {
        s.gaps[0]!.start = '2026-08-02T00:00:00+02:00[Europe/Paris]';
        s.gaps[0]!.end = '2026-08-02T06:00:00+02:00[Europe/Paris]';
      }),
    ).toEqual([
      finding('ETP-SEM-024', 'SCHEDULE_INTERVAL_ORDER', 'resolved-schedule', '/gaps/0'),
      hole(zoned('2026-08-01', '12:00'), s0().period.end),
    ]);
  });

  test('a 25-hour day starting at 06:00 is covered by entries met at local midnight', () => {
    const start = '2026-10-24T06:00:00+02:00[Europe/Paris]';
    const midnight = '2026-10-25T00:00:00+02:00[Europe/Paris]';
    const end = '2026-10-25T06:00:00+01:00[Europe/Paris]';
    const dst = (gapEnd: string) =>
      check((s) => {
        s.period = { start, end };
        const interval = s.intervals[0]!;
        Object.assign(interval, { date: '2026-10-24', startTime: '06:00', endTime: '24:00' });
        Object.assign(interval, { start, end: midnight });
        s.gaps[0]!.start = midnight;
        s.gaps[0]!.end = gapEnd;
      });
    expect(dst(end)).toEqual([]);
    expect(dst('2026-10-25T05:00:00+01:00[Europe/Paris]')).toEqual([
      hole('2026-10-25T05:00:00+01:00[Europe/Paris]', end),
    ]);
  });
});

describe('ETP-SEM-080 SCHEDULE_LOCAL_TIME_MISMATCH', () => {
  type Edit = Parameters<typeof edited<ReturnType<typeof schedule>>>[1];
  const check = (edit: Edit) =>
    validatePivotSemantics({ schedule: edited(schedule(), edit) }, consumer);
  /** The schedule cut at an instant: an interval up to it, a gap after it. */
  const cutAt = (end: string, endTime: string) =>
    check((s) => {
      Object.assign(s.intervals[0]!, { end, endTime });
      s.gaps[0]!.start = end;
    });

  test('each bound and each local field that disagrees is reported', () => {
    expect(
      check((s) => {
        s.period.end = '2026-08-01T22:00:00+00:00[Etc/UTC]';
        Object.assign(s.intervals[0]!, { date: '2026-08-02', startTime: '00:01' });
        s.gaps[0]!.end = '2026-08-01T23:00:00+01:00[Europe/Paris]';
      }),
    ).toEqual(
      ['/period/end', '/gaps/0/end', '/intervals/0/date', '/intervals/0/startTime'].map(localTime),
    );
  });

  test('an interval may start and end at any time of the day', () => {
    expect(cutAt('2026-08-01T12:07:00+02:00[Europe/Paris]', '12:07')).toEqual([]);
    expect(
      check((s) => {
        s.period.start = '2026-08-01T10:17:00+02:00[Europe/Paris]';
        Object.assign(s.intervals[0]!, { start: s.period.start, startTime: '10:17' });
      }),
    ).toEqual([]);
  });

  test('a local time is the clock time to the minute', () => {
    expect(cutAt('2026-08-01T12:07:30+02:00[Europe/Paris]', '12:07')).toEqual([]);
    expect(cutAt('2026-08-01T12:07:30+02:00[Europe/Paris]', '12:08')).toEqual([
      localTime('/intervals/0/endTime'),
    ]);
  });

  test('nothing is compared with an unknown zone, which ETP-SEM-003 reports', () => {
    expect(check((s) => void (s.timeZone = 'Mars/Olympus_Mons')).map(({ code }) => code)).toEqual([
      'ETP-SEM-003',
    ]);
  });
});

/** The unedited schedule. */
const s0 = () => schedule();
