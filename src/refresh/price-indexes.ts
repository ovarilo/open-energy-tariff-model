import type { ProviderFailure } from '../domain/calendar-observation-provider.ts';
import { jcsCanonicalJson, priceIndexSnapshotHash } from '../domain/identity.ts';
import type {
  PriceIndex,
  PriceIndexProvider,
  PriceIndexSnapshot,
  SelectedPrice,
} from '../domain/price-index.ts';
import { selectPriceObservations } from '../resolution/select-price-observations.ts';
import { validatePivotDocument } from '../validation/pivot/validate-document.ts';
import { chained, lastEventIdOf } from './event-chain.ts';
import { type PriceIndexUpdatedEvent, priceIndexUpdatedEvent } from './events.ts';
import { priceDates } from './price-dates.ts';
import { diffPrices, retainedPricesRevision } from './price-index-diff.ts';
import type { PriceIndexSnapshotStore } from './price-index-store.ts';

/** The price indexes a refresh keeps current. */
export interface PriceIndexRefresh {
  /**
   * The source of each index, called once per refresh. One per index: the
   * archive, the dates of prices and the events do not read a ranking of
   * several (§6.5.6) yet. Empty to work from the archive
   * alone, for example to replay a past refresh.
   */
  readonly sources: readonly {
    readonly index: PriceIndex;
    readonly provider: PriceIndexProvider;
  }[];
  /** Half-open period to ask the sources for, RFC 3339 instants. */
  readonly period: { readonly start: string; readonly end: string };
  readonly archive: PriceIndexSnapshotStore;
  /**
   * The instant the prices are used at, read once the sources have answered:
   * it judges the freshness of a price, and leaves out what was retrieved
   * later. For a replay, the instant replayed.
   */
  readonly now: () => string;
}

/**
 * Why an answer was not archived: the source failed, or gave a snapshot that
 * is invalid, is of another index or source than asked, or contradicts the
 * archive (`detail` says how). The prices known before stay.
 */
export interface PriceIndexFailure {
  readonly indexId: string;
  readonly sourceId: string;
  readonly reason: 'SOURCE_FAILURE' | 'INVALID_SNAPSHOT';
  readonly failure?: ProviderFailure;
  readonly detail: string;
}

/** What a refresh knows of its price indexes once the sources have answered. */
export interface ObservedPriceIndexes {
  /** Archived snapshots retrieved at or before `usedAt`, per index. */
  readonly snapshots: ReadonlyMap<string, readonly PriceIndexSnapshot[]>;
  readonly usedAt: string;
  readonly events: readonly PriceIndexUpdatedEvent[];
  readonly failures: readonly PriceIndexFailure[];
  /** Ids of `snapshots`, sorted: what the next refresh is compared with. */
  readonly snapshotIds: Readonly<Record<string, readonly string[]>>;
}

/** @throws RangeError when an index has several sources. */
export function validatePriceIndexes({ sources }: PriceIndexRefresh): void {
  const seen = new Set<string>();
  for (const { index } of sources) {
    if (seen.has(index.id)) throw new RangeError(`index ${index.id} has several sources.`);
    seen.add(index.id);
  }
}

/**
 * Asks the sources, archives what they answer, and compares the prices retained
 * now with those of the snapshots `reported` by the last committed refresh.
 * Archiving comes first and is not undone: a snapshot is a fact, whether its
 * events are handled or not.
 * @throws RangeError when `now` is before a snapshot already reported.
 * @throws Error when the archive lost a reported snapshot, or cannot be read.
 */
export async function observePriceIndexes(
  { sources, period, archive, now }: PriceIndexRefresh,
  indexIds: readonly string[],
  reported: Readonly<Record<string, readonly string[]>>,
  previousEventIds: Readonly<Record<string, string>> | undefined,
): Promise<ObservedPriceIndexes> {
  const failures: PriceIndexFailure[] = [];
  for (const { index, provider } of sources) {
    const failed = (rest: Omit<PriceIndexFailure, 'indexId' | 'sourceId'>) =>
      failures.push({ indexId: index.id, sourceId: provider.source.id, ...rest });
    const answer = await provider.fetchSnapshot(index, period);
    if (!answer.ok) {
      const { failure } = answer;
      failed({ reason: 'SOURCE_FAILURE', failure, detail: failure.message });
      continue;
    }
    const archived = await archive.list(index.id);
    const detail = refusalOf(answer.snapshot, index, provider, archived);
    if (detail !== undefined) failed({ reason: 'INVALID_SNAPSHOT', detail });
    else await archive.add(answer.snapshot);
  }

  const usedAt = Temporal.Instant.from(now());
  const snapshots = new Map<string, readonly PriceIndexSnapshot[]>();
  const snapshotIds: Record<string, readonly string[]> = { ...reported };
  const events: PriceIndexUpdatedEvent[] = [];
  const ids = new Set([...sources.map(({ index }) => index.id), ...indexIds]);
  for (const indexId of [...ids].sort()) {
    const all = new Map((await archive.list(indexId)).map((s) => [priceIndexSnapshotHash(s), s]));
    const isKnown = ({ retrievedAt }: PriceIndexSnapshot) =>
      Temporal.Instant.compare(retrievedAt, usedAt) <= 0;
    const before = (Object.hasOwn(reported, indexId) ? reported[indexId]! : []).map((id) => {
      const snapshot = all.get(id);
      if (snapshot === undefined) {
        throw new Error(`the archive no longer holds the snapshot ${id} of ${indexId}.`);
      }
      if (!isKnown(snapshot)) {
        throw new RangeError(
          `${usedAt} is before a snapshot of ${indexId} already reported: replay with another refresh state.`,
        );
      }
      return snapshot;
    });
    const known = [...all].filter(([, snapshot]) => isKnown(snapshot));
    const current = known.map(([, snapshot]) => snapshot);
    snapshots.set(indexId, current);
    if (known.length > 0) snapshotIds[indexId] = known.map(([id]) => id).sort();

    const previousPrices = retained(before);
    const prices = retained(current);
    // An archive filled by other means may hold snapshots that cannot be
    // combined: resolution refuses them and says why.
    if (previousPrices === undefined || prices === undefined) continue;
    const changes = diffPrices(previousPrices, prices);
    if (changes.length === 0) continue;
    const dates = priceDates(prices, current);
    const occurredAt = changes
      .flatMap((change) => dates.within(change))
      .reduce((a, b) => (Temporal.Instant.compare(a, b) >= 0 ? a : b));
    events.push(
      priceIndexUpdatedEvent({
        indexId,
        ...(before.length === 0
          ? {}
          : { previousRevision: retainedPricesRevision(previousPrices) }),
        revision: retainedPricesRevision(prices),
        changes,
        source: current[0]!.source,
        occurredAt,
        ...chained(lastEventIdOf(previousEventIds, indexId)),
      }),
    );
  }
  return { snapshots, usedAt: usedAt.toString(), events, failures, snapshotIds };
}

const sourcesOf = (snapshots: readonly PriceIndexSnapshot[]) =>
  new Set(snapshots.map(({ source }) => source.id));

function retained(snapshots: readonly PriceIndexSnapshot[]): readonly SelectedPrice[] | undefined {
  if (sourcesOf(snapshots).size > 1) return undefined;
  const selection = selectPriceObservations(snapshots);
  return selection.ok ? selection.prices : undefined;
}

/** Why `snapshot` may not join the archive, which would make the index unusable for good. */
function refusalOf(
  snapshot: PriceIndexSnapshot,
  index: PriceIndex,
  provider: PriceIndexProvider,
  archived: readonly PriceIndexSnapshot[],
): string | undefined {
  const document = validatePivotDocument('price-index-snapshot', snapshot);
  if (!document.ok) {
    const [first] = document.errors;
    return `it does not follow the schema: ${first?.instancePath} ${first?.message}.`;
  }
  if (jcsCanonicalJson(snapshot.index) !== jcsCanonicalJson(index)) {
    return `it does not hold the definition asked for of ${index.id}.`;
  }
  if (snapshot.source.id !== provider.source.id) {
    return `it comes from ${snapshot.source.id}, not from ${provider.source.id}.`;
  }
  // Its authority decides whether its prices are published: the caller's word, not the answer's.
  if (jcsCanonicalJson(snapshot.source) !== jcsCanonicalJson(provider.source)) {
    return `it does not describe its source ${provider.source.id} as the provider does.`;
  }
  const sources = sourcesOf([...archived, snapshot]);
  if (sources.size > 1) {
    return `the archive of ${index.id} would have several sources: ${[...sources].sort().join(', ')}.`;
  }
  const selection = selectPriceObservations([...archived, snapshot]);
  return selection.ok
    ? contradictionOf(snapshot, archived)
    : `${selection.rule}: ${selection.detail}`;
}

/**
 * Why `snapshot` contradicts one retrieved at the same instant. The prices known
 * now may hide it, behind a later retrieval or a published price, but a replay or
 * a withdrawal would meet it. Two statements clash only within one of these
 * kinds, so without a clash here there is none at any instant.
 */
function contradictionOf(
  snapshot: PriceIndexSnapshot,
  archived: readonly PriceIndexSnapshot[],
): string | undefined {
  const simultaneous = [...archived, snapshot].filter(
    ({ retrievedAt }) => Temporal.Instant.compare(retrievedAt, snapshot.retrievedAt) === 0,
  );
  for (const isForecast of [true, false]) {
    const selection = selectPriceObservations(
      simultaneous.map((s) => ({
        ...s,
        observations: s.observations.filter((o) => (o.status === 'FORECAST') === isForecast),
      })),
    );
    if (!selection.ok) return `${selection.rule}: ${selection.detail}`;
  }
  return undefined;
}
