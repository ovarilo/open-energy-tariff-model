import type {
  CalendarObservationSnapshot,
  ObservationFindingCode,
  ObservationStatus,
  SourceAuthority,
} from './calendar-observation.ts';
import type { SpecVersion } from './pivot-common.ts';

/**
 * Calendar observation snapshot of the Open Energy Tariff Model 0.1
 * (`spec/schemas/0.1/calendar-observation-snapshot.schema.json`,
 * specification §6): the in-memory snapshot, whose shape the schema takes,
 * plus the document's `specVersion`.
 */
export interface CalendarObservationSnapshotDocument extends CalendarObservationSnapshot {
  readonly specVersion: SpecVersion;
}

export const OBSERVATION_STATUSES = [
  'CONFIRMED',
  'PROVISIONAL',
  'UNKNOWN',
] as const satisfies readonly ObservationStatus[];

export const SOURCE_AUTHORITIES = [
  'AUTHORITATIVE',
  'MIRROR',
] as const satisfies readonly SourceAuthority[];

export const OBSERVATION_FINDING_CODES = [
  'SOURCE_CONFLICT',
  'UNEXPECTED_VALUE',
  'INCONSISTENT_DATE',
  'DUPLICATE_OBSERVATION',
  'STALE',
] as const satisfies readonly ObservationFindingCode[];
