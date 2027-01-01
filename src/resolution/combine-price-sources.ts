import { Decimal } from 'decimal.js';
import {
  PRICE_CONFLICT_POLICIES,
  type PriceConflict,
  type PriceConflictPolicy,
  type PriceIndexSnapshot,
  type PriceSourceRanking,
  type SelectedPrice,
} from '../domain/price-index.ts';
import {
  type PriceSelection,
  type PriceSelectionOptions,
  type RetainedStatement,
  instant,
  knownSnapshots,
  nanoseconds,
  retainStatements,
} from './select-price-observations.ts';

export type PriceSourcesOptions = PriceSourceRanking & PriceSelectionOptions;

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
 *   policy is unknown.
 */
export function combinePriceSources(
  snapshots: readonly PriceIndexSnapshot[],
  { ranking, onConflict, asOf }: PriceSourcesOptions,
): PriceCombination {
  const fault = priceSourcesFault({ ranking, onConflict });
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

  const replayedAt = asOf === undefined ? undefined : nanoseconds(asOf);
  const bounds = [
    ...new Set(bySource.flatMap((list) => list.flatMap((s) => [s.start, s.end]))),
  ].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const next = bySource.map(() => 0);
  const prices: { start: bigint; end: bigint; from: RetainedStatement }[] = [];
  const conflicts: { start: bigint; end: bigint; span: Span }[] = [];
  for (const [i, start] of bounds.slice(0, -1).entries()) {
    const end = bounds[i + 1]!;
    const candidates = bySource.flatMap((list, rank) => {
      while (list[next[rank]!] !== undefined && list[next[rank]!]!.end <= start) next[rank]!++;
      const statement = list[next[rank]!];
      return statement !== undefined && statement.start <= start ? [statement] : [];
    });
    const span = choose(candidates, end, onConflict, replayedAt);
    if (span.chosen !== undefined) {
      const last = prices.at(-1);
      if (last?.from === span.chosen && last.end === start) last.end = end;
      else prices.push({ start, end, from: span.chosen });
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
    conflicts: conflicts.map(({ start, end, span: { chosen, conflicting } }) => ({
      start: instant(start),
      end: instant(end),
      ...(chosen === undefined ? {} : { retainedSourceId: chosen.price.sourceId }),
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
  const { ranking, onConflict } = Object(sources) as Record<string, unknown>;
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

/** Chooses between the statements, in ranking order, of one span that ends at `end`. */
function choose(
  candidates: readonly RetainedStatement[],
  end: bigint,
  onConflict: PriceConflictPolicy,
  replayedAt: bigint | undefined,
): Span {
  const expired = ({ price: { status, expiresAt } }: RetainedStatement) =>
    replayedAt !== undefined &&
    expiresAt !== undefined &&
    nanoseconds(expiresAt) < replayedAt &&
    // As in `priceView`: what was confirmed for a time now past is history.
    !(status === 'CONFIRMED' && end <= replayedAt);
  const isPublished = ({ price: { status } }: RetainedStatement) =>
    status === 'CONFIRMED' || status === 'PROVISIONAL';

  // A withdrawn price is not brought back by a source ranked after the one that
  // withdrew it, nor by a mirror of the authority that did.
  const withdrawal = candidates.findIndex((c) => c.withdrawn);
  const byAuthority = candidates.some((c) => c.withdrawn && c.authority === 'AUTHORITATIVE');
  const published = candidates.filter(
    (c, rank) =>
      isPublished(c) &&
      (withdrawal === -1 || rank < withdrawal) &&
      !(byAuthority && c.authority === 'MIRROR'),
  );
  const estimates = candidates.filter((c) => c.price.status === 'FORECAST');
  const chosen =
    published.find((c) => !expired(c)) ??
    published[0] ??
    estimates.find((c) => !expired(c)) ??
    estimates[0] ??
    candidates.find((c) => c.price.status === 'UNKNOWN');
  if (chosen?.price.status !== 'CONFIRMED') return { chosen, conflicting: [] };

  const confirmed = published.filter((c) => c.price.status === 'CONFIRMED');
  const disagreeing = confirmed.filter(
    (c) => !new Decimal(c.price.value!).equals(chosen.price.value!),
  );
  if (disagreeing.length === 0) return { chosen, conflicting: [] };
  // What a mirror republishes never outweighs the authority it copies.
  const settled =
    onConflict === 'PREFER_RANK' ||
    (chosen.authority === 'AUTHORITATIVE' && disagreeing.every((c) => c.authority === 'MIRROR'));
  return { chosen: settled ? chosen : undefined, conflicting: confirmed };
}

const sameSpan = (a: Span, b: Span) =>
  a.chosen === b.chosen &&
  a.conflicting.length === b.conflicting.length &&
  a.conflicting.every((s, i) => s === b.conflicting[i]);
