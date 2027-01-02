import { Decimal } from 'decimal.js';
import {
  PRICE_CONFLICT_POLICIES,
  type PriceConflict,
  type PriceConflictPolicy,
  type PriceConflictSettlement,
  type PriceIndexSnapshot,
  type PriceIndexSources,
  type PriceSourceRanking,
  type SelectedPrice,
} from '../domain/price-index.ts';
import { forecastAgeFault, staleAt } from './price-freshness.ts';
import {
  type PriceSelection,
  type PriceSelectionOptions,
  type RetainedStatement,
  instant,
  knownSnapshots,
  retainStatements,
} from './select-price-observations.ts';

export type PriceSourcesOptions = PriceSourceRanking &
  PriceSelectionOptions & {
    /**
     * The age limit of the planning view the prices are for (§6.5.5), judged at
     * `asOf`: a forecast past it gives way to another source's.
     */
    readonly maxForecastAgeSeconds?: number;
  };

export type PriceCombination =
  | {
      readonly ok: true;
      readonly prices: readonly SelectedPrice[];
      readonly conflicts: readonly PriceConflict[];
    }
  | Extract<PriceSelection, { ok: false }>;

interface Span {
  readonly chosen: RetainedStatement | undefined;
  /** The statements that confirm different prices; empty without a conflict. */
  readonly conflicting: readonly RetainedStatement[];
  readonly settledBy?: PriceConflictSettlement;
  /** Whether the statement chosen is stale over the span. */
  readonly stale: boolean;
}

/**
 * The prices that the snapshots of one index give when they come from several
 * ranked sources (specification §6.5.6), sorted and without overlap, each with
 * the source and the snapshot it comes from. Every source is first read on its
 * own, as `selectPriceObservations` does.
 *
 * Pure and deterministic: neither the order of `snapshots` nor the source that
 * answered first matters.
 *
 * @throws RangeError when the ranking is empty or names a source twice, or the
 *   policy is unknown, and when an age limit is invalid or comes without `asOf`.
 */
export function combinePriceSources(
  snapshots: readonly PriceIndexSnapshot[],
  options: PriceSourcesOptions,
): PriceCombination {
  const { ranking, onConflict, asOf, maxForecastAgeSeconds } = options;
  const fault =
    priceSourcesFault(options) ??
    forecastAgeFault(maxForecastAgeSeconds) ??
    (maxForecastAgeSeconds !== undefined && asOf === undefined
      ? 'maxForecastAgeSeconds needs asOf, the instant that gives the age'
      : undefined);
  if (fault !== undefined) throw new RangeError(`${fault}.`);
  const selected = knownSnapshots(snapshots, asOf);
  if (!selected.ok) return selected;
  const unranked = selected.known.find(({ source }) => !ranking.includes(source.id));
  if (unranked !== undefined) {
    return {
      ok: false,
      rule: 'ETP-SEM-063',
      detail: `the source ${unranked.source.id} of ${unranked.index.id} is not ranked.`,
    };
  }

  const bySource: (readonly RetainedStatement[])[] = [];
  for (const id of ranking) {
    const retained = retainStatements(selected.known.filter(({ source }) => source.id === id));
    if (!retained.ok) return retained;
    bySource.push(retained.statements);
  }

  const isStale =
    asOf === undefined
      ? undefined
      : staleAt({
          at: asOf,
          ...(maxForecastAgeSeconds === undefined ? {} : { maxForecastAgeSeconds }),
        });
  const bounds = [
    ...new Set(bySource.flatMap((list) => list.flatMap((s) => [s.start, s.end]))),
  ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const next = bySource.map(() => 0);
  const prices: { start: bigint; end: bigint; from: RetainedStatement; stale: boolean }[] = [];
  const conflicts: { start: bigint; end: bigint; span: Span }[] = [];
  for (const [i, start] of bounds.slice(0, -1).entries()) {
    const end = bounds[i + 1]!;
    const candidates = bySource.flatMap((list, rank) => {
      while (list[next[rank]!] !== undefined && list[next[rank]!]!.end <= start) next[rank]!++;
      const statement = list[next[rank]!];
      return statement !== undefined && statement.start <= start ? [statement] : [];
    });
    const span = choose(candidates, end, onConflict, isStale);
    if (span.chosen !== undefined) {
      const last = prices.at(-1);
      // Not merged across the end of history: a view judges an interval as a whole.
      const isSame = last?.from.observation === span.chosen.observation;
      if (isSame && last.end === start && last.stale === span.stale) {
        last.end = end;
      } else prices.push({ start, end, from: span.chosen, stale: span.stale });
    }
    if (span.conflicting.length > 0) {
      const last = conflicts.at(-1);
      if (last !== undefined && last.end === start && sameSpan(last.span, span)) last.end = end;
      else conflicts.push({ start, end, span });
    }
  }

  return {
    ok: true,
    prices: prices.map(({ start, end, from }) => ({
      ...from.price,
      start: instant(start),
      end: instant(end),
    })),
    conflicts: conflicts.map(({ start, end, span: { chosen, conflicting, settledBy } }) => ({
      start: instant(start),
      end: instant(end),
      ...(chosen === undefined || settledBy === undefined
        ? {}
        : { retainedSourceId: chosen.price.sourceId, settledBy }),
      statements: conflicting.map(({ price: { sourceId, snapshotId, value } }) => ({
        sourceId,
        snapshotId,
        value: value!,
      })),
    })),
  };
}

/**
 * Why `sources` does not say how to combine sources, if so. As for a view, the
 * type does not hold for an untyped caller, and a mistyped policy must not
 * decide which price is used.
 */
export function priceSourcesFault(sources: unknown): string | undefined {
  const { ranking, onConflict, byIndex } = Object(sources) as Record<string, unknown>;
  // Snapshots of one index have one ranking: taking the default would hide that
  // the caller meant another one for this index.
  if (byIndex !== undefined) return 'byIndex is for a resolution, which reads several indexes';
  if (
    !Array.isArray(ranking) ||
    ranking.length === 0 ||
    !ranking.every((id) => typeof id === 'string' && id !== '')
  ) {
    return 'the ranking is not a list of source ids';
  }
  if (new Set(ranking).size !== ranking.length) {
    return `the ranking names a source twice: ${ranking.join(', ')}`;
  }
  return (PRICE_CONFLICT_POLICIES as readonly unknown[]).includes(onConflict)
    ? undefined
    : `conflict policy ${JSON.stringify(onConflict)} is not ${PRICE_CONFLICT_POLICIES.join(' or ')}`;
}

/**
 * Why `sources` does not say how a resolution that follows `followed` reads
 * their sources, if so. An entry for an index that no plan follows is refused
 * (ETP-SEM-066): were its id mistyped, the default would silently apply.
 */
export function priceIndexSourcesFault(
  sources: unknown,
  followed: ReadonlySet<string>,
): string | undefined {
  const { byIndex, ...common } = Object(sources) as Record<string, unknown>;
  const fault = priceSourcesFault(common);
  if (fault !== undefined || byIndex === undefined) return fault;
  if (typeof byIndex !== 'object' || byIndex === null || Array.isArray(byIndex)) {
    return 'byIndex is not an object of rankings by index id';
  }
  for (const [indexId, own] of Object.entries(byIndex).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const ownFault = priceSourcesFault(own);
    if (ownFault !== undefined) return `byIndex ${indexId}: ${ownFault}`;
    if (!followed.has(indexId)) {
      return `ETP-SEM-066 UNFOLLOWED_RANKED_INDEX: byIndex ranks the sources of ${indexId}, which no plan follows`;
    }
  }
  return undefined;
}

/** The ranking and the policy of one index. */
export const sourcesOfIndex = (
  { ranking, onConflict, byIndex }: PriceIndexSources,
  indexId: string,
): PriceSourceRanking =>
  byIndex !== undefined && Object.hasOwn(byIndex, indexId)
    ? byIndex[indexId]!
    : { ranking, onConflict };

/** Chooses between the statements, in ranking order, of one span that ends at `end`. */
function choose(
  candidates: readonly RetainedStatement[],
  end: bigint,
  onConflict: PriceConflictPolicy,
  isStale: ReturnType<typeof staleAt> | undefined,
): Span {
  // What a source took back is not brought back by a source ranked after it, nor
  // by a mirror of the authority that did.
  const isTakenBack = (c: RetainedStatement, rank: number) =>
    candidates.some(
      ({ withdrawn, authority }, by) =>
        (withdrawn === 'PRICE' ||
          (withdrawn === 'CONFIRMATION' && c.price.status === 'CONFIRMED')) &&
        (rank > by || (authority === 'AUTHORITATIVE' && c.authority === 'MIRROR')),
    );
  const until = instant(end);
  const usable = candidates
    .filter((c, rank) => {
      const { status } = c.price;
      return status === 'FORECAST' || (status !== 'UNKNOWN' && !isTakenBack(c, rank));
    })
    .map((c) => ({ ...c, from: c, stale: isStale?.({ ...c.price, end: until }) ?? false }));
  const chosen = [false, true]
    .flatMap((stale) =>
      PREFERENCE.map((status) =>
        usable.find((c) => c.stale === stale && c.price.status === status),
      ),
    )
    .find((c) => c !== undefined);
  if (chosen === undefined) {
    return {
      chosen: candidates.find((c) => c.price.status === 'UNKNOWN'),
      stale: false,
      conflicting: [],
    };
  }
  const { from, stale } = chosen;
  const agreed: Span = { chosen: from, stale, conflicting: [] };
  // Stale prices alone do not conflict: none of them may be used.
  if (stale || from.price.status !== 'CONFIRMED') return agreed;

  const confirmed = usable.filter((c) => c.price.status === 'CONFIRMED');
  const differing = confirmed.filter((c) => !new Decimal(c.price.value!).equals(from.price.value!));
  if (differing.length === 0) return agreed;
  const current = differing.filter((c) => !c.stale);
  const settledBy =
    current.length === 0
      ? 'FRESHNESS'
      : // What a mirror republishes never outweighs the authority it copies.
        from.authority === 'AUTHORITATIVE' && current.every((c) => c.authority === 'MIRROR')
        ? 'AUTHORITY'
        : onConflict === 'PREFER_RANK'
          ? 'RANK'
          : undefined;
  const conflicting = confirmed.map((c) => c.from);
  return settledBy === undefined
    ? { chosen: undefined, stale, conflicting }
    : { chosen: from, stale, conflicting, settledBy };
}

/** What a price is committed to comes first, whatever the ranking (§6.5.6). */
const PREFERENCE = ['CONFIRMED', 'PROVISIONAL', 'FORECAST'] as const;

const sameSpan = (a: Span, b: Span) =>
  a.chosen?.observation === b.chosen?.observation &&
  a.settledBy === b.settledBy &&
  a.conflicting.length === b.conflicting.length &&
  a.conflicting.every((s, i) => s.observation === b.conflicting[i]!.observation);
