import type { ObservationCache, SourceFailure } from '../calendar-sync/observation-cache.ts';
import {
  type CalendarObservationSnapshot,
  confirmedCalendarObservations,
  type ConfirmedProjection,
  type ExcludedObservation,
  type ExclusionReason,
  type ProjectionFreshness,
} from '../domain/calendar-observation.ts';
import type { TariffDayRange } from '../domain/calendar-observation-provider.ts';
import type { ConversionResult, ConversionStatus, UnmappedFeature } from '../domain/conversion.ts';
import type { ResolvedSchedule } from '../domain/schedule.ts';
import { contentHash } from '../domain/identity.ts';
import { latest } from '../domain/instants.ts';
import { tariffDaysOf } from '../domain/tariff-day-range.ts';
import type { LocalDate } from '../domain/pivot-common.ts';
import type { Tariff221 } from '../ocpi/v221/types.ts';
import { diffCalendarStates } from './diff.ts';
import { chained, lastEventIdOf } from './event-chain.ts';
import {
  projectionUpdatedEvent,
  type RefreshEvent,
  type RefreshEventSource,
  type RefreshEventType,
  tariffVersionPublishedEvent,
} from './events.ts';
import { affectedProjections, type RefreshSubscription } from './plan.ts';
import type {
  LastEventIds,
  ProjectionRecord,
  PublishedRevision,
  RefreshState,
  RefreshStateStore,
} from './refresh-state-store.ts';

/** OCPI 2.2.1 tariff `id` is a CiString(36). */
const MAX_TARIFF_ID_LENGTH = 36;
/** Room left by the default policy's `-<12 hex>` suffix. */
export const MAX_TARIFF_ID_BASE_LENGTH = MAX_TARIFF_ID_LENGTH - 13;
/** The OCPI exporter's schema pattern, bounded to CiString(36). */
const VALID_TARIFF_ID = /^[\x20-\x7E]{1,36}$/;

/** What a projection publishes: any document whose revisions differ by their `id`. */
export interface ProjectedTariff {
  readonly id: string;
}

/** Chooses the tariff id of a projection revision from its content hash. */
export type RevisionPolicy<S extends RefreshSubscription = RefreshSubscription> = (
  subscription: S,
  contentHash: string,
) => string;

/** Default revision policy: `<tariffIdBase>-<first 12 hex of the content hash>`. */
export const defaultRevisionPolicy: RevisionPolicy = (subscription, hash) =>
  `${subscription.tariffIdBase}-${hash.slice(0, 12)}`;

/**
 * Hash of what a projection is generated from: the subscription without its
 * `projectionId` and `definitionVersion`: its period, `tariffIdBase` and
 * whatever its projector reads (a plan, a contract, export options).
 */
export function subscriptionHash(subscription: RefreshSubscription): string {
  return contentHash({ ...subscription, projectionId: undefined, definitionVersion: undefined });
}

/**
 * Hash of the trust policy a projection is generated under: `acceptMirror`
 * and the freshness mode with its policy (`maxAgeSeconds`, `dayStartsAt`),
 * never `now`. A `historical-replay` hashes its freshness as `null` and a
 * `projection` as its policy alone, the shapes recorded before the mode was
 * explicit, so states written then keep their hash.
 */
export function trustPolicyHash(acceptMirror: boolean, freshness: ProjectionFreshness): string {
  return contentHash({
    acceptMirror,
    freshness:
      freshness.mode === 'historical-replay'
        ? null
        : { maxAgeSeconds: freshness.policy.maxAgeSeconds, dayStartsAt: freshness.dayStartsAt },
  });
}

/** Hash of a projected tariff without its `id`: what a tariff id stands for. */
export function tariffContentHash(tariff: ProjectedTariff): string {
  return contentHash({ ...tariff, id: undefined });
}

/** What a projection is generated from, besides its subscription. */
export interface ProjectionInputs {
  /**
   * The days of the subscription's period and no other, all `CONFIRMED` and
   * accepted as billing input. A correction outside the period does not
   * generate the projection again, so the projector never sees those days.
   * Nor does a change of `publishedAt`, `retrievedAt` or other metadata (see
   * `dayRevision`): the tariff must not depend on them.
   */
  readonly observations: CalendarObservationSnapshot;
  /** Latest `publishedAt` of the days of the period, never the clock. */
  readonly lastUpdated: string;
}

/**
 * Generates the tariff of a subscription; `schedule` is the one it was
 * exported from. Must be a pure function of its arguments: whatever else
 * changes the tariff belongs in the subscription, whose hash tells when to
 * generate it again. The `id` it gives the tariff (`tariffIdBase` is a valid
 * one) is replaced by the one of the revision policy.
 */
export type Projector<S extends RefreshSubscription, T extends ProjectedTariff> = (
  subscription: S,
  inputs: ProjectionInputs,
) => ConversionResult<T> & { readonly schedule?: ResolvedSchedule };

export interface RefreshProjectionsInput<
  S extends RefreshSubscription = RefreshSubscription,
  T extends ProjectedTariff = Tariff221,
> {
  readonly cache: ObservationCache;
  /** Tariff days to refresh; must contain every subscription period. */
  readonly range: TariffDayRange;
  readonly subscriptions: readonly S[];
  /** Generates each tariff: the importer and exporter are its choice, not the refresh's. */
  readonly project: Projector<S, T>;
  /** Let `CONFIRMED` MIRROR days through as billing input. */
  readonly acceptMirror: boolean;
  /**
   * Required. `projection` for a projection billed from `now` on: the tariff
   * day holding `now` and later ones are billing input only while the
   * snapshot is `FRESH` (excluded as `STALE` otherwise). `historical-replay`
   * keeps every day whatever the snapshot's freshness.
   */
  readonly freshness: ProjectionFreshness;
  /** Defaults to {@link defaultRevisionPolicy}. */
  readonly revisionPolicy?: RevisionPolicy<S>;
  readonly state: RefreshStateStore;
  /** Producer of the projection events. */
  readonly eventSource: RefreshEventSource;
}

/**
 * Why a projection could not be published:
 * - an `ExclusionReason` of its first unresolved day, or `MISSING` when the
 *   day is not observed at all;
 * - `NO_OBSERVATION`: no source ever answered;
 * - `NO_PUBLISHED_AT`: no day used carries a `publishedAt`, so `last_updated`
 *   could only come from the clock, which is refused;
 * - `CONVERSION`: the projector returned `UNSUPPORTED` (see `conversion`);
 * - `INVALID_TARIFF_ID`: the revision policy chose an id that is not an OCPI
 *   CiString(36);
 * - `TARIFF_ID_CONFLICT`: the revision policy chose a tariff id already
 *   published with other content.
 */
export type UnresolvedReason =
  | ExclusionReason
  | 'MISSING'
  | 'NO_OBSERVATION'
  | 'NO_PUBLISHED_AT'
  | 'CONVERSION'
  | 'INVALID_TARIFF_ID'
  | 'TARIFF_ID_CONFLICT';

/**
 * - `PUBLISHED`: a new revision (new content, or a new tariff id after a
 *   `tariffIdBase` change);
 * - `UNCHANGED`: not regenerated, or regenerated to the recorded content;
 * - `UNSUPPORTED`: nothing published; the recorded revision stays current.
 */
export type ProjectionRefreshStatus = 'PUBLISHED' | 'UNCHANGED' | 'UNSUPPORTED';

export interface ProjectionRefresh<T extends ProjectedTariff = Tariff221> {
  readonly projectionId: string;
  readonly status: ProjectionRefreshStatus;
  /** Present when regenerated and resolved; its `id` is `tariffId`. */
  readonly tariff?: T;
  /** Present with `tariff`: the schedule it was exported from (for `estimateProjected`). */
  readonly schedule?: ResolvedSchedule;
  /** The revision in force after this refresh, if any was ever published. */
  readonly tariffId?: string;
  /** On `PUBLISHED`, the revision it replaces. */
  readonly previousTariffId?: string;
  readonly reason?: UnresolvedReason;
  readonly firstUnresolvedDay?: LocalDate;
  readonly detail?: string;
  /** Conversion report of the regeneration, when the projector ran. */
  readonly conversion?: {
    readonly status: ConversionStatus;
    readonly warnings: readonly string[];
    readonly unmappedFeatures: readonly UnmappedFeature[];
  };
}

export interface RefreshReport {
  readonly sourceFailures: readonly SourceFailure[];
  readonly skippedSources: readonly string[];
  /** Days of the range kept out of billing input, with their reason. */
  readonly excluded: readonly ExcludedObservation[];
}

export interface RefreshProjectionsResult<T extends ProjectedTariff = Tariff221> {
  /** `calendar.updated` by tariff day, then each projection's events in subscription order. */
  readonly events: readonly RefreshEvent[];
  /**
   * Saves the refresh state once the caller has handled `events` (an outbox
   * commit). Until then the state is untouched, so a crash before the commit
   * makes the next refresh emit the same event ids again: delivery is at
   * least once, and the content-derived ids let a consumer drop duplicates.
   * Calling it again after it saved is a no-op.
   * @throws Error when another refresh committed a different state since
   * this one loaded it: refresh again rather than overwrite newer revisions.
   */
  readonly commit: () => Promise<void>;
  /** One entry per subscription, in order. */
  readonly projections: readonly ProjectionRefresh<T>[];
  readonly report: RefreshReport;
}

/**
 * Refreshes the calendar observations of `range`, emits `calendar.updated`
 * for each day changed since the last refresh, and regenerates the
 * projections whose period holds a changed day, has no published revision
 * yet, failed last time, or whose `definitionVersion`, other subscription
 * fields (see `subscriptionHash`) or trust policy (`acceptMirror`, freshness
 * policy; see `trustPolicyHash`) changed.
 *
 * Driven by a calendar only: a projection that reads none, such as a flat
 * price, still needs every day of its period confirmed and a `publishedAt` on
 * one of them, or it is not published. Project such a plan directly instead.
 *
 * Revisions derive from content: a regenerated tariff is hashed without its
 * `id` (`last_updated` included, which is the latest `publishedAt` of the
 * days used, never the clock), and a new hash is a new revision with the
 * tariff id the revision policy gives it, announced by `projection.updated`
 * (without `previous` on a first publication). A tariff id already recorded
 * with other content is never emitted again. A period holding an unknown,
 * provisional, conflicting, missing, stale or not-accepted mirror day publishes
 * nothing and its recorded revision stays current. Replaying the same
 * observations emits nothing. Each event chains to the last one of its type
 * and subject, kept in the state, so a repeat transition gets a new id.
 *
 * Nothing is saved until the caller invokes the result's `commit()`, after
 * handling the events; a refresh where no source ever answered has nothing
 * to commit.
 * @throws RangeError before any call on a duplicate projection id, a
 * `tariffIdBase` longer than 23 characters, an invalid period or a period
 * not contained in `range`.
 * @throws TypeError or RangeError before any call on a subscription that
 * `subscriptionHash` cannot hash (see `canonicalJson`), such as one
 * holding a Date, a class instance, a function or an array hole.
 */
export async function refreshProjections<S extends RefreshSubscription, T extends ProjectedTariff>(
  input: RefreshProjectionsInput<S, T>,
): Promise<RefreshProjectionsResult<T>> {
  const { cache, range, subscriptions, acceptMirror, freshness, state: store } = input;
  const revisionPolicy = input.revisionPolicy ?? defaultRevisionPolicy;
  validate(subscriptions, range);

  const loaded = await store.load();
  const state: RefreshState = loaded ?? { version: 1, projections: {} };
  const refreshed = await cache.refresh(range);
  const report = {
    sourceFailures: refreshed.failures,
    skippedSources: refreshed.skipped,
  };
  const snapshot = refreshed.snapshot;
  if (snapshot === undefined) {
    return {
      events: [],
      commit: () => Promise.resolve(),
      projections: subscriptions.map((s) => ({
        projectionId: s.projectionId,
        status: 'UNSUPPORTED',
        reason: 'NO_OBSERVATION',
        ...currentOf(state.projections[s.projectionId]),
      })),
      report: { ...report, excluded: [] },
    };
  }

  const lastEventIds = state.lastEventIds ?? {};
  const calendarEvents = diffCalendarStates(
    state.calendar,
    snapshot,
    lastEventIds['calendar.updated'],
  );
  const affected = new Set(affectedProjections(subscriptions, calendarEvents));
  const confirmed = confirmedCalendarObservations(snapshot, {
    acceptMirror,
    freshness,
  });
  const excludedByDay = new Map(confirmed.excluded.map((e) => [e.tariffDay, e.reason]));
  const publishedAtByDay = new Map(
    snapshot.days.flatMap((d) =>
      d.publishedAt === undefined ? [] : [[d.tariffDay, d.publishedAt]],
    ),
  );
  const publishedIds = new Map(
    Object.values(state.projections).flatMap((r) =>
      [...r.history, r.current].map((rev) => [rev.tariffId, rev.contentHash] as const),
    ),
  );

  const events: RefreshEvent[] = [...calendarEvents];
  const projections: ProjectionRefresh<T>[] = [];
  const records: Record<string, ProjectionRecord> = { ...state.projections };

  const context: RegenerationContext<S, T> = {
    project: input.project,
    affected,
    trustPolicyHash: trustPolicyHash(acceptMirror, freshness),
    confirmed,
    excludedByDay,
    publishedAtByDay,
    publishedIds,
    lastEventIds,
    revisionPolicy,
    eventSource: input.eventSource,
  };
  for (const subscription of subscriptions) {
    const { projectionId } = subscription;
    const outcome = regenerate(subscription, records[projectionId], context);
    if (outcome.events !== undefined) events.push(...outcome.events);
    if (outcome.record !== undefined) records[projectionId] = outcome.record;
    if (outcome.published !== undefined) {
      publishedIds.set(outcome.published.tariffId, outcome.published.contentHash);
    }
    projections.push(outcome.projection);
  }

  const next: RefreshState = {
    version: 1,
    calendar: accumulate(state.calendar, snapshot),
    projections: records,
    lastEventIds: chainEnds(lastEventIds, events),
  };
  return {
    events,
    commit: () => commitState(store, loaded, next),
    projections,
    report: { ...report, excluded: confirmed.excluded },
  };
}

/**
 * Saves `next` unless the store moved on since `base` was loaded. Compared
 * as JSON, the form both stores keep, so a reloaded state equals its save.
 */
async function commitState(
  store: RefreshStateStore,
  base: RefreshState | undefined,
  next: RefreshState,
): Promise<void> {
  const current = stateHash(await store.load());
  if (current === stateHash(next)) return;
  if (current !== stateHash(base)) {
    throw new Error(
      'the refresh state changed since this refresh loaded it; refresh again before committing.',
    );
  }
  await store.save(next);
}

const stateHash = (state: RefreshState | undefined) =>
  state === undefined ? undefined : contentHash(JSON.parse(JSON.stringify(state)));

/** What every projection of one refresh is regenerated against. */
interface RegenerationContext<S extends RefreshSubscription, T extends ProjectedTariff> {
  readonly project: Projector<S, T>;
  /** Subscriptions whose period holds a changed calendar day. */
  readonly affected: ReadonlySet<S>;
  /** `trustPolicyHash` of this refresh's `acceptMirror` and freshness policy. */
  readonly trustPolicyHash: string;
  readonly confirmed: ConfirmedProjection;
  readonly excludedByDay: ReadonlyMap<LocalDate, ExclusionReason>;
  readonly publishedAtByDay: ReadonlyMap<LocalDate, string>;
  /** Tariff ids published so far, previous subscriptions of this refresh included. */
  readonly publishedIds: ReadonlyMap<string, string>;
  /** As loaded: each projection chains to its own subject only. */
  readonly lastEventIds: LastEventIds;
  readonly revisionPolicy: RevisionPolicy<S>;
  readonly eventSource: RefreshEventSource;
}

/** One subscription's outcome, applied by the caller in subscription order. */
interface Regeneration<T extends ProjectedTariff> {
  readonly projection: ProjectionRefresh<T>;
  /** Events of this projection, in emission order. */
  readonly events?: readonly RefreshEvent[];
  /** The projection's record after this refresh, when it changes. */
  readonly record?: ProjectionRecord;
  /** The revision published, to record its tariff id as taken. */
  readonly published?: PublishedRevision;
}

function regenerate<S extends RefreshSubscription, T extends ProjectedTariff>(
  subscription: S,
  record: ProjectionRecord | undefined,
  context: RegenerationContext<S, T>,
): Regeneration<T> {
  const { confirmed, excludedByDay, publishedAtByDay, publishedIds, lastEventIds } = context;
  const { projectionId } = subscription;
  const generatedFrom = subscriptionHash(subscription);
  const days = tariffDaysOf(subscription.period)!;
  const due =
    record === undefined ||
    record.pending === true ||
    record.current.definitionVersion !== subscription.definitionVersion ||
    record.subscriptionHash !== generatedFrom ||
    record.trustPolicyHash !== context.trustPolicyHash ||
    context.affected.has(subscription) ||
    // `now` is not in the trust policy hash: a day going STALE changes no
    // input above, yet it is no longer billing input.
    days.some((day) => excludedByDay.get(day) === 'STALE');
  if (!due) {
    return {
      projection: { projectionId, status: 'UNCHANGED', tariffId: record.current.tariffId },
    };
  }

  const unresolved = (
    reason: UnresolvedReason,
    extra: Partial<ProjectionRefresh<T>> = {},
  ): Regeneration<T> => ({
    projection: { projectionId, status: 'UNSUPPORTED', reason, ...extra, ...currentOf(record) },
    ...(record === undefined ? {} : { record: { ...record, pending: true } }),
  });

  // Every day of the period must be confirmed billing input.
  const confirmedDays = new Set(confirmed.snapshot.days.map((d) => d.tariffDay));
  const firstUnresolvedDay = days.find((day) => !confirmedDays.has(day));
  if (firstUnresolvedDay !== undefined) {
    return unresolved(excludedByDay.get(firstUnresolvedDay) ?? 'MISSING', { firstUnresolvedDay });
  }
  const lastUpdated = latest(days.flatMap((d) => publishedAtByDay.get(d) ?? []));
  if (lastUpdated === undefined) return unresolved('NO_PUBLISHED_AT');

  const inPeriod = new Set(days);
  const result = context.project(subscription, {
    observations: {
      ...confirmed.snapshot,
      days: confirmed.snapshot.days.filter((d) => inPeriod.has(d.tariffDay)),
    },
    lastUpdated,
  });
  const conversion = {
    status: result.status,
    warnings: result.warnings,
    unmappedFeatures: result.unmappedFeatures,
  };
  if (result.status === 'UNSUPPORTED' || result.data === undefined) {
    return unresolved('CONVERSION', { conversion });
  }

  // The id is chosen once the content is hashed without it.
  const hash = tariffContentHash(result.data);
  const tariffId = context.revisionPolicy(subscription, hash);
  if (!VALID_TARIFF_ID.test(tariffId)) {
    return unresolved('INVALID_TARIFF_ID', {
      conversion,
      detail: `tariff id "${tariffId}" is not 1 to ${MAX_TARIFF_ID_LENGTH} printable ASCII characters.`,
    });
  }
  const recordedHash = publishedIds.get(tariffId);
  if (recordedHash !== undefined && recordedHash !== hash) {
    return unresolved('TARIFF_ID_CONFLICT', {
      conversion,
      detail: `tariff id "${tariffId}" was already published with other content.`,
    });
  }

  const tariff: T = { ...result.data, id: tariffId };
  const revision: PublishedRevision = {
    tariffId,
    contentHash: hash,
    definitionVersion: subscription.definitionVersion,
    lastUpdated,
  };
  const previous = record?.current;
  // A new tariff id for the same content (a renamed base) is a new revision too.
  const contentChanged = previous?.contentHash !== hash || previous.tariffId !== tariffId;
  const chainedTo = (type: RefreshEventType) =>
    chained(lastEventIdOf(lastEventIds[type], projectionId));
  const events: RefreshEvent[] = [];
  if (contentChanged) {
    events.push(
      projectionUpdatedEvent({
        projectionId,
        ...chainedTo('projection.updated'),
        ...(previous === undefined ? {} : { previous }),
        current: revision,
        source: context.eventSource,
        occurredAt: lastUpdated,
      }),
    );
  }
  // Nothing in a calendar triggers a new definition version: only the caller
  // does, and never on a first publication (see #46).
  if (previous !== undefined && previous.definitionVersion !== subscription.definitionVersion) {
    events.push(
      tariffVersionPublishedEvent({
        projectionId,
        ...chainedTo('tariff.version.published'),
        previous,
        current: revision,
        source: context.eventSource,
        occurredAt: lastUpdated,
      }),
    );
  }
  const replaced = previous !== undefined && !sameRevision(previous, revision);
  return {
    projection: {
      projectionId,
      status: contentChanged ? 'PUBLISHED' : 'UNCHANGED',
      tariff,
      ...(result.schedule === undefined ? {} : { schedule: result.schedule }),
      tariffId,
      ...(contentChanged && previous !== undefined ? { previousTariffId: previous.tariffId } : {}),
      conversion,
    },
    events,
    record: {
      current: revision,
      history:
        record === undefined ? [] : replaced ? [...record.history, previous] : record.history,
      subscriptionHash: generatedFrom,
      trustPolicyHash: context.trustPolicyHash,
    },
    published: revision,
  };
}

function validate(subscriptions: readonly RefreshSubscription[], range: TariffDayRange): void {
  const seen = new Set<string>();
  for (const { projectionId, tariffIdBase } of subscriptions) {
    if (seen.has(projectionId)) throw new RangeError(`duplicate projection id ${projectionId}.`);
    seen.add(projectionId);
    if (tariffIdBase.length === 0 || tariffIdBase.length > MAX_TARIFF_ID_BASE_LENGTH) {
      throw new RangeError(
        `tariffIdBase of ${projectionId} must hold 1 to ${MAX_TARIFF_ID_BASE_LENGTH} characters: ` +
          `the OCPI tariff id (CiString(36)) appends "-<12 hex>".`,
      );
    }
  }
  // Hashes every subscription now: a value canonicalJson refuses would
  // otherwise throw after the state is loaded and the cache refreshed.
  for (const subscription of subscriptions) subscriptionHash(subscription);
  // Validates every period.
  affectedProjections(subscriptions, []);
  // Regeneration reads only the range's observations: a day outside it
  // would stay MISSING and the projection pending forever.
  for (const { projectionId, period } of subscriptions) {
    // Strict YYYY-MM-DD dates order like strings.
    if (period.fromTariffDay < range.fromTariffDay || period.toTariffDay > range.toTariffDay) {
      throw new RangeError(
        `period [${period.fromTariffDay}, ${period.toTariffDay}) of ${projectionId} is not ` +
          `contained in the refresh range [${range.fromTariffDay}, ${range.toTariffDay}).`,
      );
    }
  }
}

/** `lastEventIds` moved to the last of `events` per type and subject. */
function chainEnds(lastEventIds: LastEventIds, events: readonly RefreshEvent[]): LastEventIds {
  const next: Partial<Record<RefreshEventType, Record<string, string>>> = {};
  for (const [type, ids] of Object.entries(lastEventIds)) {
    next[type as RefreshEventType] = { ...ids };
  }
  for (const event of events) {
    (next[event.type] ??= {})[event.subject] = event.id;
  }
  return next;
}

function currentOf(record: ProjectionRecord | undefined): { tariffId?: string } {
  return record === undefined ? {} : { tariffId: record.current.tariffId };
}

const sameRevision = (a: PublishedRevision, b: PublishedRevision) =>
  a.tariffId === b.tariffId &&
  a.contentHash === b.contentHash &&
  a.definitionVersion === b.definitionVersion;

/**
 * The snapshot to diff the next refresh against: the previous days and
 * findings that `next` does not observe again, plus everything of `next`.
 * A day leaving a sliding range and coming back is then not re-published.
 */
function accumulate(
  previous: CalendarObservationSnapshot | undefined,
  snapshot: CalendarObservationSnapshot,
): CalendarObservationSnapshot {
  // A day's expiresAt is transient: the observation cache stamps it from the
  // source's expiry for this run only, so the refresh state never keeps it.
  const next = {
    ...snapshot,
    days: snapshot.days.map(({ expiresAt: _transient, ...observation }) => observation),
  };
  if (
    previous === undefined ||
    previous.calendar !== next.calendar ||
    previous.timeZone !== next.timeZone
  ) {
    return next;
  }
  const observed = new Set(next.days.map((d) => d.tariffDay));
  return {
    ...next,
    days: [...previous.days.filter((d) => !observed.has(d.tariffDay)), ...next.days].sort((a, b) =>
      a.tariffDay < b.tariffDay ? -1 : a.tariffDay > b.tariffDay ? 1 : 0,
    ),
    findings: [
      ...previous.findings.filter((f) => f.tariffDay !== undefined && !observed.has(f.tariffDay)),
      ...next.findings,
    ],
  };
}
