import type { CalendarObservations } from './calendar.ts';
import type { LocalDate, Provenance } from './tariff.ts';

/**
 * Rich, per-day observations of an external calendar (Tempo colours), before
 * they are projected to the `CalendarObservations` the resolver reads.
 *
 * Pure domain code: no I/O and no clock; the current time is always passed in.
 * Only `CONFIRMED` days ever reach `CalendarObservations`, so a provisional,
 * unknown or conflicting value can never be billed.
 */

/** How far a source commits to a day's value. */
export type ObservationStatus = 'CONFIRMED' | 'PROVISIONAL' | 'UNKNOWN';

/** Whether a source publishes the calendar itself or republishes it. */
export type SourceAuthority = 'AUTHORITATIVE' | 'MIRROR';

export interface ObservationSource {
  /** Stable source identifier, for example `rte-tempo-like-day-pricing/v1`. */
  readonly id: string;
  readonly authority: SourceAuthority;
  readonly uri?: string;
  /** SPDX identifier or free text when no SPDX identifier exists. */
  readonly licence: string;
  readonly attribution: string;
}

export interface CalendarDayObservation {
  readonly calendar: string;
  /** Local date of the tariff day in the calendar's time zone. */
  readonly tariffDay: LocalDate;
  readonly status: ObservationStatus;
  /** Observed value; absent if and only if the status is `UNKNOWN`. */
  readonly value?: string;
  readonly source: ObservationSource;
  /** The source's own update or collection time, ISO 8601 with offset. */
  readonly publishedAt?: string;
  /** When this observation was retrieved, ISO 8601 with offset. */
  readonly retrievedAt: string;
  readonly sourceRevision?: string;
}

export type ObservationFindingCode =
  | 'SOURCE_CONFLICT'
  | 'UNEXPECTED_VALUE'
  | 'INCONSISTENT_DATE'
  | 'DUPLICATE_OBSERVATION'
  | 'STALE';

export interface ObservationFinding {
  readonly code: ObservationFindingCode;
  readonly tariffDay?: LocalDate;
  readonly detail: string;
}

export interface CalendarObservationSnapshot {
  readonly calendar: string;
  readonly timeZone: string;
  readonly source: ObservationSource;
  /** ISO 8601 instant with offset. */
  readonly retrievedAt: string;
  /** ISO 8601 instant with offset after which the snapshot is stale. */
  readonly expiresAt?: string;
  readonly days: readonly CalendarDayObservation[];
  readonly findings: readonly ObservationFinding[];
}

export type Freshness = 'FRESH' | 'STALE';

export interface FreshnessPolicy {
  readonly maxAgeSeconds: number;
}

/**
 * `STALE` when `now` is after `expiresAt`, or more than `maxAgeSeconds` after
 * `retrievedAt`. Staleness only asks for a refresh and a report: it never
 * changes a dated `CONFIRMED` value and never fills a gap.
 */
export function assessFreshness(
  snapshot: CalendarObservationSnapshot,
  now: string,
  policy: FreshnessPolicy,
): Freshness {
  const at = Temporal.Instant.from(now);
  if (
    snapshot.expiresAt !== undefined &&
    Temporal.Instant.compare(at, Temporal.Instant.from(snapshot.expiresAt)) > 0
  ) {
    return 'STALE';
  }
  const deadline = Temporal.Instant.from(snapshot.retrievedAt).add({
    seconds: policy.maxAgeSeconds,
  });
  return Temporal.Instant.compare(at, deadline) > 0 ? 'STALE' : 'FRESH';
}

const AUTHORITY_RANK: Readonly<Record<SourceAuthority, number>> = { AUTHORITATIVE: 0, MIRROR: 1 };
const STATUS_RANK: Readonly<Record<ObservationStatus, number>> = {
  CONFIRMED: 0,
  PROVISIONAL: 1,
  UNKNOWN: 2,
};

const hasValue = (o: CalendarDayObservation): o is CalendarDayObservation & { value: string } =>
  o.status !== 'UNKNOWN' && o.value !== undefined;

const summarize = (o: CalendarDayObservation) =>
  `${o.source.id} ${o.status}${o.value === undefined ? '' : ` ${o.value}`}`;

function unknownDay(from: CalendarDayObservation): CalendarDayObservation {
  return {
    calendar: from.calendar,
    tariffDay: from.tariffDay,
    status: 'UNKNOWN',
    source: from.source,
    retrievedAt: from.retrievedAt,
  };
}

const byPreference = (a: CalendarDayObservation, b: CalendarDayObservation) =>
  AUTHORITY_RANK[a.source.authority] - AUTHORITY_RANK[b.source.authority] ||
  STATUS_RANK[a.status] - STATUS_RANK[b.status];

const earliest = (instants: readonly string[]): string | undefined =>
  instants.reduce<string | undefined>(
    (min, candidate) =>
      min === undefined ||
      Temporal.Instant.compare(Temporal.Instant.from(candidate), Temporal.Instant.from(min)) < 0
        ? candidate
        : min,
    undefined,
  );

/**
 * Merges snapshots of one calendar, day by day:
 * - identical observations of one source collapse; differing ones make the day
 *   `UNKNOWN` with a `DUPLICATE_OBSERVATION` finding;
 * - observations carrying a value that disagree between sources make the day
 *   `UNKNOWN` with a `SOURCE_CONFLICT` finding: nothing is picked silently;
 * - otherwise the AUTHORITATIVE observation wins over the MIRROR one, and a
 *   MIRROR observation is kept (as MIRROR) only where no authoritative value
 *   exists.
 *
 * The merged snapshot keeps the first authoritative source, the earliest
 * `retrievedAt` and `expiresAt`, and every input finding.
 * @throws RangeError on an empty list or snapshots of different calendars or time zones.
 */
export function mergeObservationSnapshots(
  snapshots: readonly CalendarObservationSnapshot[],
): CalendarObservationSnapshot {
  const [first] = snapshots;
  if (first === undefined) throw new RangeError('no observation snapshot to merge.');
  for (const s of snapshots) {
    if (s.calendar !== first.calendar || s.timeZone !== first.timeZone) {
      throw new RangeError(
        `cannot merge ${s.calendar} (${s.timeZone}) with ${first.calendar} (${first.timeZone}).`,
      );
    }
    for (const d of s.days) {
      if (d.calendar !== first.calendar) {
        throw new RangeError(`a ${first.calendar} snapshot holds a ${d.calendar} observation.`);
      }
    }
  }

  const perDay = new Map<LocalDate, CalendarDayObservation[]>();
  for (const d of snapshots.flatMap((s) => s.days)) {
    perDay.set(d.tariffDay, [...(perDay.get(d.tariffDay) ?? []), d]);
  }

  const days: CalendarDayObservation[] = [];
  const findings: ObservationFinding[] = snapshots.flatMap((s) => s.findings);
  for (const tariffDay of [...perDay.keys()].sort()) {
    const observations = perDay.get(tariffDay)!;
    const fallback = [...observations].sort(byPreference)[0]!;

    const perSource = new Map<string, CalendarDayObservation>();
    let duplicate: string | undefined;
    for (const o of observations) {
      const kept = perSource.get(o.source.id);
      if (kept === undefined) perSource.set(o.source.id, o);
      else if (kept.status !== o.status || kept.value !== o.value) {
        duplicate = `${summarize(kept)} differs from ${summarize(o)} for ${tariffDay}.`;
      }
    }
    if (duplicate !== undefined) {
      days.push(unknownDay(fallback));
      findings.push({ code: 'DUPLICATE_OBSERVATION', tariffDay, detail: duplicate });
      continue;
    }

    const candidates = [...perSource.values()];
    const valued = candidates.filter(hasValue);
    if (new Set(valued.map((o) => o.value)).size > 1) {
      days.push(unknownDay(fallback));
      findings.push({
        code: 'SOURCE_CONFLICT',
        tariffDay,
        detail: `sources disagree for ${tariffDay}: ${valued.map(summarize).join(', ')}.`,
      });
      continue;
    }
    days.push((valued.length > 0 ? valued : candidates).sort(byPreference)[0]!);
  }

  const source =
    snapshots.find((s) => s.source.authority === 'AUTHORITATIVE')?.source ?? first.source;
  const expiresAt = earliest(
    snapshots.flatMap((s) => (s.expiresAt === undefined ? [] : [s.expiresAt])),
  );
  return {
    calendar: first.calendar,
    timeZone: first.timeZone,
    source,
    retrievedAt: earliest(snapshots.map((s) => s.retrievedAt))!,
    ...(expiresAt === undefined ? {} : { expiresAt }),
    days,
    findings,
  };
}

/** Format recorded in the provenance of projected observations. */
export const CALENDAR_OBSERVATION_FORMAT = 'calendar-observation-snapshot/v1';

export type ExclusionReason = 'PROVISIONAL' | 'UNKNOWN' | 'MIRROR_NOT_ACCEPTED' | 'SOURCE_CONFLICT';

export interface ExcludedObservation {
  readonly tariffDay: LocalDate;
  readonly reason: ExclusionReason;
}

export interface ConfirmedProjectionOptions {
  /** Let `CONFIRMED` MIRROR days through. Off by default: only explicit opt-in. */
  readonly acceptMirror?: boolean;
}

export interface ConfirmedProjection {
  readonly observations: CalendarObservations;
  readonly excluded: readonly ExcludedObservation[];
}

/**
 * Projects a snapshot to the `CalendarObservations` the resolver reads,
 * keeping only `CONFIRMED` days (MIRROR ones only with `acceptMirror: true`).
 * Every other day is listed in `excluded` and stays absent, so the resolver
 * reports `MISSING_CALENDAR_VALUE` for it: nothing is ever defaulted.
 */
export function confirmedCalendarObservations(
  snapshot: CalendarObservationSnapshot,
  options: ConfirmedProjectionOptions = {},
): ConfirmedProjection {
  const merged = mergeObservationSnapshots([snapshot]);
  const conflicting = new Set(
    merged.findings
      .filter((f) => f.code === 'SOURCE_CONFLICT' || f.code === 'DUPLICATE_OBSERVATION')
      .flatMap((f) => (f.tariffDay === undefined ? [] : [f.tariffDay])),
  );

  const days: Record<LocalDate, string> = {};
  const excluded: ExcludedObservation[] = [];
  const otherSources = new Set<string>();
  for (const d of merged.days) {
    const reason: ExclusionReason | undefined = conflicting.has(d.tariffDay)
      ? 'SOURCE_CONFLICT'
      : d.status === 'PROVISIONAL'
        ? 'PROVISIONAL'
        : !hasValue(d)
          ? 'UNKNOWN'
          : d.source.authority === 'MIRROR' && options.acceptMirror !== true
            ? 'MIRROR_NOT_ACCEPTED'
            : undefined;
    if (reason !== undefined) {
      excluded.push({ tariffDay: d.tariffDay, reason });
      continue;
    }
    days[d.tariffDay] = d.value!;
    if (d.source.id !== snapshot.source.id) {
      const { id, authority, licence, attribution } = d.source;
      otherSources.add(`${id} (${authority}; licence ${licence}; ${attribution})`);
    }
  }

  const { source } = snapshot;
  const provenance: Provenance = {
    format: CALENDAR_OBSERVATION_FORMAT,
    sourceId: source.id,
    ...(source.uri === undefined ? {} : { uri: source.uri }),
    retrievedAt: snapshot.retrievedAt,
    licence: source.licence,
    attribution: source.attribution,
    ...(otherSources.size === 0
      ? {}
      : { notes: [...otherSources].map((s) => `Includes days observed by ${s}.`) }),
  };
  return {
    observations: { calendar: snapshot.calendar, timeZone: snapshot.timeZone, days, provenance },
    excluded,
  };
}
