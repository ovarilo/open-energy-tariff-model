import { createHash } from 'node:crypto';
import type {
  CalendarDayObservation,
  ObservationFindingCode,
  ObservationSource,
  ObservationStatus,
  SourceAuthority,
} from '../domain/calendar-observation.ts';
import type { LocalDate } from '../domain/tariff.ts';

/**
 * Refresh events (#31). Every id and revision derives from content (sha256 of
 * a canonical JSON), never from the clock or randomness, so replaying the same
 * inputs against the same state yields the same ids. `occurredAt` is metadata
 * outside the id: a day's `publishedAt`, else its `retrievedAt` (the retrieval
 * time, for a source such as Jour Tempo's history that carries no
 * `publishedAt`).
 */

export type RefreshEventType =
  | 'calendar.updated'
  | 'projection.updated'
  | 'tariff.version.published';

/**
 * JSON with object keys sorted at every depth; `undefined` properties are
 * dropped, as `JSON.stringify` does. Array order is kept.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  );
}

/** Hex sha256 of the canonical JSON of `value`. */
export function contentHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/**
 * Revision of a day observation: its source, status and value only, like the
 * observation cache. A `publishedAt`, `retrievedAt` or `sourceRevision` that
 * moves on every collection (Jour Tempo) is not a new revision.
 */
export function dayRevision(observation: CalendarDayObservation): string {
  return contentHash({
    sourceId: observation.source.id,
    status: observation.status,
    value: observation.value,
  });
}

/**
 * `evt_` plus the hash of the type, subject, both revisions and the id of the
 * previous event of the same type and subject (absent for the first one), so
 * a repeat transition (A to B, back to A, then A to B again) gets a new id.
 */
export function eventId(
  type: RefreshEventType,
  subject: string,
  previousRevision: string | undefined,
  currentRevision: string,
  previousEventId?: string,
): string {
  return `evt_${contentHash({
    type,
    subject,
    previousRevision: previousRevision ?? null,
    currentRevision,
    previousEventId,
  })}`;
}

/**
 * How a tariff day's effective observation changed:
 * - `PUBLISHED`: a first `CONFIRMED` value (the day was absent or `UNKNOWN`);
 * - `CORRECTED`: a value or source change at the same status;
 * - `STATUS_CHANGED`: any other status change, for example `PROVISIONAL` to `CONFIRMED`;
 * - `WITHDRAWN`: a `CONFIRMED` day that no longer is (unknown, provisional or in conflict).
 */
export type CalendarChange = 'PUBLISHED' | 'CORRECTED' | 'STATUS_CHANGED' | 'WITHDRAWN';

export interface DayRevisionMetadata {
  readonly revision: string;
  readonly sourceId: string;
  readonly authority: SourceAuthority;
  readonly status: ObservationStatus;
  readonly value?: string;
  readonly publishedAt?: string;
  /** Set when the day is `UNKNOWN` because its sources disagree. */
  readonly conflict?: ObservationFindingCode;
}

export interface CalendarUpdatedEvent {
  readonly id: string;
  readonly type: 'calendar.updated';
  /** `<calendar>/<tariffDay>`. */
  readonly subject: string;
  /** Id of the previous event of the same type and subject, if any. */
  readonly previousEventId?: string;
  readonly calendar: string;
  readonly tariffDay: LocalDate;
  readonly change: CalendarChange;
  readonly previous?: DayRevisionMetadata;
  readonly current: DayRevisionMetadata;
  /** Source of the current observation. */
  readonly source: ObservationSource;
  /** The current observation's `publishedAt`, else its `retrievedAt`. */
  readonly occurredAt: string;
}

/** Producer of a projection event, chosen by the caller. */
export interface RefreshEventSource {
  readonly id: string;
}

export interface ProjectionRevisionMetadata {
  /** Content hash of the projected tariff. */
  readonly revision: string;
  readonly tariffId: string;
}

export interface ProjectionUpdatedEvent {
  readonly id: string;
  readonly type: 'projection.updated';
  /** The projection id. */
  readonly subject: string;
  /** Id of the previous event of the same type and subject, if any. */
  readonly previousEventId?: string;
  readonly previous?: ProjectionRevisionMetadata;
  readonly current: ProjectionRevisionMetadata;
  readonly source: RefreshEventSource;
  readonly occurredAt: string;
}

export interface DefinitionRevisionMetadata {
  /** The caller-supplied definition version. */
  readonly revision: string;
  readonly tariffId: string;
}

export interface TariffVersionPublishedEvent {
  readonly id: string;
  readonly type: 'tariff.version.published';
  /** The projection id. */
  readonly subject: string;
  /** Id of the previous event of the same type and subject, if any. */
  readonly previousEventId?: string;
  readonly previous?: DefinitionRevisionMetadata;
  readonly current: DefinitionRevisionMetadata;
  readonly source: RefreshEventSource;
  readonly occurredAt: string;
}

export type RefreshEvent =
  | CalendarUpdatedEvent
  | ProjectionUpdatedEvent
  | TariffVersionPublishedEvent;

const chained = (previousEventId: string | undefined) =>
  previousEventId === undefined ? {} : { previousEventId };

function dayMetadata(
  observation: CalendarDayObservation,
  conflict?: ObservationFindingCode,
): DayRevisionMetadata {
  return {
    revision: dayRevision(observation),
    sourceId: observation.source.id,
    authority: observation.source.authority,
    status: observation.status,
    ...(observation.value === undefined ? {} : { value: observation.value }),
    ...(observation.publishedAt === undefined ? {} : { publishedAt: observation.publishedAt }),
    ...(conflict === undefined ? {} : { conflict }),
  };
}

export interface CalendarUpdatedInput {
  readonly change: CalendarChange;
  readonly previous?: CalendarDayObservation;
  readonly current: CalendarDayObservation;
  readonly previousConflict?: ObservationFindingCode;
  readonly conflict?: ObservationFindingCode;
  /** Id of the previous event of the same type and subject, if any. */
  readonly previousEventId?: string;
}

export function calendarUpdatedEvent(input: CalendarUpdatedInput): CalendarUpdatedEvent {
  const { change, previous, current } = input;
  const subject = `${current.calendar}/${current.tariffDay}`;
  const currentMeta = dayMetadata(current, input.conflict);
  const previousMeta =
    previous === undefined ? undefined : dayMetadata(previous, input.previousConflict);
  return {
    id: eventId(
      'calendar.updated',
      subject,
      previousMeta?.revision,
      currentMeta.revision,
      input.previousEventId,
    ),
    type: 'calendar.updated',
    subject,
    ...chained(input.previousEventId),
    calendar: current.calendar,
    tariffDay: current.tariffDay,
    change,
    ...(previousMeta === undefined ? {} : { previous: previousMeta }),
    current: currentMeta,
    source: current.source,
    occurredAt: current.publishedAt ?? current.retrievedAt,
  };
}

export interface ProjectionUpdatedInput {
  readonly projectionId: string;
  readonly previous?: { readonly tariffId: string; readonly contentHash: string };
  readonly current: { readonly tariffId: string; readonly contentHash: string };
  readonly source: RefreshEventSource;
  /** Taken from the data, for example the tariff's `last_updated`. */
  readonly occurredAt: string;
  /** Id of the previous event of the same type and subject, if any. */
  readonly previousEventId?: string;
}

export function projectionUpdatedEvent(input: ProjectionUpdatedInput): ProjectionUpdatedEvent {
  const meta = (r: { readonly tariffId: string; readonly contentHash: string }) => ({
    revision: r.contentHash,
    tariffId: r.tariffId,
  });
  const previous = input.previous === undefined ? undefined : meta(input.previous);
  const current = meta(input.current);
  return {
    id: eventId(
      'projection.updated',
      input.projectionId,
      previous?.revision,
      current.revision,
      input.previousEventId,
    ),
    type: 'projection.updated',
    subject: input.projectionId,
    ...chained(input.previousEventId),
    ...(previous === undefined ? {} : { previous }),
    current,
    source: input.source,
    occurredAt: input.occurredAt,
  };
}

export interface TariffVersionPublishedInput {
  readonly projectionId: string;
  readonly previous?: { readonly definitionVersion: string; readonly tariffId: string };
  readonly current: { readonly definitionVersion: string; readonly tariffId: string };
  readonly source: RefreshEventSource;
  /** Taken from the data, for example the tariff's `last_updated`. */
  readonly occurredAt: string;
  /** Id of the previous event of the same type and subject, if any. */
  readonly previousEventId?: string;
}

export function tariffVersionPublishedEvent(
  input: TariffVersionPublishedInput,
): TariffVersionPublishedEvent {
  const meta = (r: { readonly definitionVersion: string; readonly tariffId: string }) => ({
    revision: r.definitionVersion,
    tariffId: r.tariffId,
  });
  const previous = input.previous === undefined ? undefined : meta(input.previous);
  const current = meta(input.current);
  return {
    id: eventId(
      'tariff.version.published',
      input.projectionId,
      previous?.revision,
      current.revision,
      input.previousEventId,
    ),
    type: 'tariff.version.published',
    subject: input.projectionId,
    ...chained(input.previousEventId),
    ...(previous === undefined ? {} : { previous }),
    current,
    source: input.source,
    occurredAt: input.occurredAt,
  };
}
