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
import type { PriceIndexSnapshot } from '../domain/price-index.ts';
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
import {
  type ObservedPriceIndexes,
  observePriceIndexes,
  type PriceIndexFailure,
  type PriceIndexRefresh,
  validatePriceIndexes,
} from './price-indexes.ts';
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
 * explicit, so states written then keep their hash. Without a calendar there
 * is no freshness, hashed as `null` too.
 */
export function trustPolicyHash(acceptMirror: boolean, freshness?: ProjectionFreshness): string {
  return contentHash({
    acceptMirror,
    freshness:
      freshness === undefined || freshness.mode === 'historical-replay'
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
   * One snapshot, or none for a projection that reads no calendar. It holds
   * the days of the subscription's period and no other, all `CONFIRMED` and
   * accepted as billing input. A correction outside the period does not
   * generate the projection again, so the projector never sees those days.
   * Nor does a change of `publishedAt`, `retrievedAt` or other metadata (see
   * `dayRevision`): the tariff must not depend on them.
   */
  readonly observations: readonly CalendarObservationSnapshot[];
  /**
   * Latest `publishedAt` of the days of the period, never the clock; absent
   * for a projection that reads no calendar.
   */
  readonly lastUpdated?: string;
  /** What is known at `pricesUsedAt` of the price indexes the projection reads. */
  readonly priceIndexSnapshots: readonly PriceIndexSnapshot[];
  /** Present when the projection reads price indexes: the instant their prices are used at. */
  readonly pricesUsedAt?: string;
  /**
   * When present, the date to give the tariff whatever the prices used say:
   * that of the revision in force, to tell whether anything else changed.
   */
  readonly recordedLastUpdated?: string;
}

/** What a projection reads. */
export interface ProjectionReads {
  /** Every calendar day of its period. */
  readonly calendar: boolean;
  /** Ids of the price indexes. */
  readonly priceIndexIds: readonly string[];
}

/** A generated tariff, or why there is none. */
export type Projected<T extends ProjectedTariff> = ConversionResult<T> & {
  /** The schedule it was exported from. */
  readonly schedule?: ResolvedSchedule;
  /**
   * Date of the tariff when it is not `ProjectionInputs.lastUpdated`, as with
   * price indexes, whose prices are dated by those really used.
   */
  readonly lastUpdated?: string;
};

/**
 * Generates the tariff of a subscription. Must be a pure function of its arguments: whatever else
 * changes the tariff belongs in the subscription, whose hash tells when to
 * generate it again. The `id` it gives the tariff (`tariffIdBase` is a valid
 * one) is replaced by the one of the revision policy.
 */
export type Projector<S extends RefreshSubscription, T extends ProjectedTariff> = (
  subscription: S,
  inputs: ProjectionInputs,
) => Projected<T>;

/** The calendar a refresh keeps current. */
export interface CalendarRefresh {
  readonly cache: ObservationCache;
  /** Tariff days to refresh; must contain the period of every subscription that reads them. */
  readonly range: TariffDayRange;
  /**
   * Required. `projection` for a projection billed from `now` on: the tariff
   * day holding `now` and later ones are billing input only while the
   * snapshot is `FRESH` (excluded as `STALE` otherwise). `historical-replay`
   * keeps every day whatever the snapshot's freshness.
   */
  readonly freshness: ProjectionFreshness;
}

export interface RefreshProjectionsInput<
  S extends RefreshSubscription = RefreshSubscription,
  T extends ProjectedTariff = Tariff221,
> {
  /** Required when a subscription reads a calendar. */
  readonly calendar?: CalendarRefresh;
  /** Required when a subscription reads price indexes. */
  readonly priceIndexes?: PriceIndexRefresh;
  readonly subscriptions: readonly S[];
  /** What a subscription reads; defaults to the calendar and no price index. */
  readonly reads?: (subscription: S) => ProjectionReads;
  /** Generates each tariff: the importer and exporter are its choice, not the refresh's. */
  readonly project: Projector<S, T>;
  /** Let `CONFIRMED` days and prices of a MIRROR source through as billing input. */
  readonly acceptMirror: boolean;
  /** Defaults to {@link defaultRevisionPolicy}. */
  readonly revisionPolicy?: RevisionPolicy<S>;
  readonly state: RefreshStateStore;
  /** Producer of the projection events. */
  readonly eventSource: RefreshEventSource;
}

/**
 * Why a projection could not be published:
 * - an `ExclusionReason` of its first unresolved day, or `MISSING` when the
 *   day is not observed at all; `MIRROR_NOT_ACCEPTED` also for a price index;
 * - `NO_OBSERVATION`: no source of the calendar ever answered;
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
  /** Present with price indexes: the answers that were not archived. */
  readonly priceIndexFailures?: readonly PriceIndexFailure[];
}

export interface RefreshProjectionsResult<T extends ProjectedTariff = Tariff221> {
  /**
   * `calendar.updated` by tariff day, `price-index.updated` by index id, then
   * each projection's events in subscription order.
   */
  readonly events: readonly RefreshEvent[];
  /**
   * Saves the refresh state once the caller has handled `events` (an outbox
   * commit). Until then the state is untouched, so a crash before the commit
   * makes the next refresh emit the same event ids again, as long as the
   * sources still state the same values and no older price index snapshot
   * was archived late, which can date a price earlier: delivery is at least once, and the
   * content-derived ids let a consumer drop duplicates. When a value changed in
   * between, the events go from the last committed state to the new one, and
   * never name the revision whose commit was lost: a caller that must account
   * for it keeps what it delivered.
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
 * With price indexes, it also asks their sources, archives the snapshots
 * and emits `price-index.updated` for each index whose retained prices changed
 * (see `observePriceIndexes`). A projection that reads an index is generated
 * again every time, since prices also expire: its content says whether it
 * changed. Prices that only got another date, because a source stated them
 * again, are no new revision. A revision records the snapshots it was
 * generated from and when they were used.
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
 * Neither events nor revisions are saved until the caller invokes the result's
 * `commit()`, after handling the events; a refresh where no source ever
 * answered has nothing to commit. Price index snapshots are archived at once.
 * @throws RangeError before any call on a duplicate projection id, a
 * `tariffIdBase` longer than 23 characters, an invalid period, a period
 * not contained in `range`, an index with several sources, or a subscription
 * that reads a calendar or price indexes the input does not give.
 * @throws TypeError or RangeError before any call on a subscription that
 * `subscriptionHash` cannot hash (see `canonicalJson`), such as one
 * holding a Date, a class instance, a function or an array hole.
 */
export async function refreshProjections<S extends RefreshSubscription, T extends ProjectedTariff>(
  input: RefreshProjectionsInput<S, T>,
): Promise<RefreshProjectionsResult<T>> {
  const { calendar, priceIndexes, subscriptions, acceptMirror, state: store } = input;
  const revisionPolicy = input.revisionPolicy ?? defaultRevisionPolicy;
  const reads = new Map(
    subscriptions.map((s) => [s, input.reads?.(s) ?? { calendar: true, priceIndexIds: [] }]),
  );
  validate(subscriptions, reads, calendar?.range, priceIndexes);

  const loaded = await store.load();
  const state: RefreshState = loaded ?? { version: 1, projections: {} };
  const refreshed = await calendar?.cache.refresh(calendar.range);
  const report = {
    sourceFailures: refreshed?.failures ?? [],
    skippedSources: refreshed?.skipped ?? [],
  };
  const snapshot = refreshed?.snapshot;
  if (snapshot === undefined && priceIndexes === undefined) {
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
  const prices =
    priceIndexes === undefined
      ? undefined
      : await observePriceIndexes(
          priceIndexes,
          [...reads.values()].flatMap(({ priceIndexIds }) => priceIndexIds),
          state.priceIndexSnapshotIds ?? {},
          lastEventIds['price-index.updated'],
        );
  const calendarEvents =
    snapshot === undefined
      ? []
      : diffCalendarStates(state.calendar, snapshot, lastEventIds['calendar.updated']);
  const affected = new Set(affectedProjections(subscriptions, calendarEvents));
  const confirmed =
    snapshot === undefined
      ? undefined
      : confirmedCalendarObservations(snapshot, { acceptMirror, freshness: calendar!.freshness });
  const excluded = confirmed?.excluded ?? [];
  const excludedByDay = new Map(excluded.map((e) => [e.tariffDay, e.reason]));
  const publishedAtByDay = new Map(
    snapshot?.days.flatMap((d) =>
      d.publishedAt === undefined ? [] : [[d.tariffDay, d.publishedAt]],
    ),
  );
  const publishedIds = new Map(
    Object.values(state.projections).flatMap((r) =>
      [...r.history, r.current].map((rev) => [rev.tariffId, rev.contentHash] as const),
    ),
  );

  const events: RefreshEvent[] = [...calendarEvents, ...(prices?.events ?? [])];
  const projections: ProjectionRefresh<T>[] = [];
  const records: Record<string, ProjectionRecord> = { ...state.projections };

  const context: RegenerationContext<S, T> = {
    project: input.project,
    reads,
    affected,
    acceptMirror,
    trustPolicyHash: trustPolicyHash(acceptMirror, calendar?.freshness),
    confirmed,
    prices,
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

  const diffed = snapshot === undefined ? state.calendar : accumulate(state.calendar, snapshot);
  const priceIndexSnapshotIds = prices?.snapshotIds ?? state.priceIndexSnapshotIds;
  const next: RefreshState = {
    version: 1,
    ...(diffed === undefined ? {} : { calendar: diffed }),
    ...(priceIndexSnapshotIds === undefined ? {} : { priceIndexSnapshotIds }),
    projections: records,
    lastEventIds: chainEnds(lastEventIds, events),
  };
  return {
    events,
    commit: () => commitState(store, loaded, next),
    projections,
    report: {
      ...report,
      excluded,
      ...(prices === undefined ? {} : { priceIndexFailures: prices.failures }),
    },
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
  readonly reads: ReadonlyMap<S, ProjectionReads>;
  readonly acceptMirror: boolean;
  /** Subscriptions whose period holds a changed calendar day. */
  readonly affected: ReadonlySet<S>;
  /** `trustPolicyHash` of this refresh's `acceptMirror` and freshness policy. */
  readonly trustPolicyHash: string;
  /** Absent when no source of the calendar ever answered, or without a calendar. */
  readonly confirmed: ConfirmedProjection | undefined;
  readonly prices: ObservedPriceIndexes | undefined;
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
  const reads = context.reads.get(subscription)!;
  if (reads.calendar && confirmed === undefined) {
    return {
      projection: {
        projectionId,
        status: 'UNSUPPORTED',
        reason: 'NO_OBSERVATION',
        ...currentOf(record),
      },
    };
  }
  const generatedFrom = subscriptionHash(subscription);
  const days = reads.calendar ? tariffDaysOf(subscription.period)! : [];
  const due =
    record === undefined ||
    record.pending === true ||
    record.current.definitionVersion !== subscription.definitionVersion ||
    record.subscriptionHash !== generatedFrom ||
    record.trustPolicyHash !== context.trustPolicyHash ||
    (reads.calendar && context.affected.has(subscription)) ||
    // Prices expire too, and the content tells a change from a restatement.
    reads.priceIndexIds.length > 0 ||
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
  const confirmedDays = new Set(confirmed?.snapshot.days.map((d) => d.tariffDay));
  const firstUnresolvedDay = days.find((day) => !confirmedDays.has(day));
  if (firstUnresolvedDay !== undefined) {
    return unresolved(excludedByDay.get(firstUnresolvedDay) ?? 'MISSING', { firstUnresolvedDay });
  }
  const publishedAt = latest(days.flatMap((d) => publishedAtByDay.get(d) ?? []));
  if (reads.calendar && publishedAt === undefined) return unresolved('NO_PUBLISHED_AT');

  const priceIndexSnapshots = reads.priceIndexIds.flatMap(
    (id) => context.prices?.snapshots.get(id) ?? [],
  );
  const mirror = priceIndexSnapshots.find((s) => s.source.authority === 'MIRROR');
  if (mirror !== undefined && !context.acceptMirror) {
    return unresolved('MIRROR_NOT_ACCEPTED', {
      detail: `${mirror.source.id} republishes the prices of ${mirror.index.id}.`,
    });
  }

  const inPeriod = new Set(days);
  const inputs: ProjectionInputs = {
    observations:
      !reads.calendar || confirmed === undefined
        ? []
        : [
            {
              ...confirmed.snapshot,
              days: confirmed.snapshot.days.filter((d) => inPeriod.has(d.tariffDay)),
            },
          ],
    ...(publishedAt === undefined ? {} : { lastUpdated: publishedAt }),
    priceIndexSnapshots,
    ...(reads.priceIndexIds.length === 0 ? {} : { pricesUsedAt: context.prices!.usedAt }),
  };
  const result = project(subscription, inputs, record?.current, context.project);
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
  const lastUpdated = result.lastUpdated ?? publishedAt;
  if (lastUpdated === undefined) return unresolved('NO_PUBLISHED_AT', { conversion });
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
  const previous = record?.current;
  const revision: PublishedRevision = {
    tariffId,
    contentHash: hash,
    definitionVersion: subscription.definitionVersion,
    lastUpdated,
    // The same content keeps the prices that first gave it, its date included.
    ...pricesOf(previous?.contentHash === hash ? previous : result.schedule),
  };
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

/**
 * Projects, and once more with the date of the revision in force when a
 * projection of price indexes differs from it: the first result is kept unless
 * the date was all that changed.
 */
function project<S extends RefreshSubscription, T extends ProjectedTariff>(
  subscription: S,
  inputs: ProjectionInputs,
  current: PublishedRevision | undefined,
  projector: Projector<S, T>,
): Projected<T> {
  const result = projector(subscription, inputs);
  if (current === undefined || inputs.pricesUsedAt === undefined || result.data === undefined) {
    return result;
  }
  if (tariffContentHash(result.data) === current.contentHash) return result;
  const redated = projector(subscription, { ...inputs, recordedLastUpdated: current.lastUpdated });
  return redated.data !== undefined && tariffContentHash(redated.data) === current.contentHash
    ? redated
    : result;
}

const pricesOf = (
  from: Pick<PublishedRevision, 'priceIndexSnapshotIds' | 'pricesUsedAt'> | undefined,
): Pick<PublishedRevision, 'priceIndexSnapshotIds' | 'pricesUsedAt'> => ({
  ...(from?.priceIndexSnapshotIds === undefined
    ? {}
    : { priceIndexSnapshotIds: from.priceIndexSnapshotIds }),
  ...(from?.pricesUsedAt === undefined ? {} : { pricesUsedAt: from.pricesUsedAt }),
});

function validate(
  subscriptions: readonly RefreshSubscription[],
  readsOf: ReadonlyMap<RefreshSubscription, ProjectionReads>,
  range: TariffDayRange | undefined,
  priceIndexes: PriceIndexRefresh | undefined,
): void {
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
  for (const [{ projectionId, period }, reads] of readsOf) {
    if (reads.priceIndexIds.length > 0 && priceIndexes === undefined) {
      throw new RangeError(
        `${projectionId} reads the price indexes ${reads.priceIndexIds.join(', ')}, and the refresh has none.`,
      );
    }
    if (!reads.calendar) continue;
    if (range === undefined) {
      throw new RangeError(`${projectionId} reads a calendar, and the refresh has none.`);
    }
    // Strict YYYY-MM-DD dates order like strings.
    if (period.fromTariffDay < range.fromTariffDay || period.toTariffDay > range.toTariffDay) {
      throw new RangeError(
        `period [${period.fromTariffDay}, ${period.toTariffDay}) of ${projectionId} is not ` +
          `contained in the refresh range [${range.fromTariffDay}, ${range.toTariffDay}).`,
      );
    }
  }
  if (priceIndexes !== undefined) validatePriceIndexes(priceIndexes);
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
