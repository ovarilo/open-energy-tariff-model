import type { Contract } from '../../../domain/contract.ts';
import type { SpecVersion } from '../../../domain/pivot-common.ts';
import type { TimeWindow } from '../../../domain/tariff.ts';
import { jsonPointer, type RuleViolation } from './finding.ts';

/** What the consumer running the validation implements (§10.2, §11). */
export interface PivotSemanticOptions {
  /** Newest specification version the consumer implements. */
  readonly implementedSpecVersion: SpecVersion;
  /** Extension namespace URIs the consumer implements. */
  readonly implementedExtensions: readonly string[];
}

/** A rule checked on one document alone. */
export type DocumentRule<T> = (
  document: T,
  options: PivotSemanticOptions,
) => readonly RuleViolation[];

const SPEC_VERSION_FORM = /^(\d+)\.(\d+)$/;

const parseSpecVersion = (value: unknown) => {
  const match = typeof value === 'string' ? SPEC_VERSION_FORM.exec(value) : null;
  return match === null ? undefined : { major: BigInt(match[1]!), minor: BigInt(match[2]!) };
};

/**
 * ETP-SEM-001: refuses a document whose major version the consumer does not
 * implement, or whose minor is newer than the newest it implements (§10.2).
 * `specVersion` is read as found, so the rule also holds for a document that
 * the 0.1 types cannot describe; a value that is not `MAJOR.MINOR` names no
 * implemented version.
 */
export const specVersionRule: DocumentRule<{ readonly specVersion: string }> = (
  { specVersion },
  { implementedSpecVersion },
) => {
  const found = parseSpecVersion(specVersion);
  const implemented = parseSpecVersion(implementedSpecVersion);
  if (implemented === undefined) {
    throw new Error(
      `Implemented specification version is not MAJOR.MINOR: ${implementedSpecVersion}`,
    );
  }
  if (
    found !== undefined &&
    found.major === implemented.major &&
    found.minor <= implemented.minor
  ) {
    return [];
  }
  return [
    {
      code: 'ETP-SEM-001',
      path: jsonPointer('specVersion'),
      detail: `specVersion ${JSON.stringify(specVersion)} is not supported by a consumer implementing ${implementedSpecVersion}`,
    },
  ];
};

const isKnownTimeZone = (timeZone: string): boolean => {
  try {
    // A fixed instant keeps the check pure; only the zone lookup can fail.
    // Temporal resolves names case-insensitively, but the IANA name is exact:
    // a link keeps its own identifier, a wrong letter case does not.
    return new Temporal.ZonedDateTime(0n, timeZone).timeZoneId === timeZone;
  } catch (error) {
    if (error instanceof RangeError) return false;
    throw error;
  }
};

/**
 * ETP-SEM-003: `timeZone` names a zone or a link of the IANA Time Zone
 * Database known to this runtime (§3.4).
 */
export const timeZoneRule: DocumentRule<{ readonly timeZone: string }> = ({ timeZone }) =>
  isKnownTimeZone(timeZone)
    ? []
    : [
        {
          code: 'ETP-SEM-003',
          path: jsonPointer('timeZone'),
          detail: `time zone ${JSON.stringify(timeZone)} is unknown to the validator`,
        },
      ];

/** Minutes since the start of the local date; `24:00` is its end (§3.3). */
export const minutesOf = (time: string) => {
  const [hours, minutes] = time.split(':');
  return Number(hours) * 60 + Number(minutes);
};

/**
 * ETP-SEM-012: in each window, `start` is earlier than `end`. Shared by plan
 * time windows and contract off-peak windows; `at` locates the window list.
 */
export const emptyTimeWindows = (
  windows: readonly TimeWindow[],
  at: readonly (string | number)[],
): RuleViolation[] =>
  windows.flatMap(({ start, end }, w) =>
    minutesOf(start) < minutesOf(end)
      ? []
      : [
          {
            code: 'ETP-SEM-012',
            path: jsonPointer(...at, w),
            detail: `time window ${start}–${end} is empty: its start is not earlier than its end`,
          } as const,
        ],
  );

/** ETP-SEM-012 on a contract's off-peak windows. */
export const contractTimeWindowRule: DocumentRule<Contract> = ({ parameters }) =>
  emptyTimeWindows(parameters.offPeakWindows ?? [], ['parameters', 'offPeakWindows']);

/** An identifier and where it was found. */
export interface Keyed {
  readonly key: string;
  readonly path: readonly (string | number)[];
}

/** The entries whose key an earlier entry already holds, in order. */
export const laterDuplicates = (entries: Iterable<Keyed>): Keyed[] => {
  const seen = new Set<string>();
  const duplicates: Keyed[] = [];
  for (const entry of entries) {
    if (seen.has(entry.key)) duplicates.push(entry);
    else seen.add(entry.key);
  }
  return duplicates;
};
