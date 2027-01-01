import { jcsCanonicalJson, priceIndexSnapshotHash } from '../domain/identity.ts';
import type {
  PriceIndexObservation,
  PriceIndexSnapshot,
  PriceObservationStatus,
  PriceSourceAuthority,
  SelectedPrice,
} from '../domain/price-index.ts';
import { spanFaults } from '../domain/price-coverage.ts';
import type { SemanticRuleCode } from '../domain/semantic-rules.ts';

export interface PriceSelectionOptions {
  /**
   * Replay instant: only the snapshots retrieved at or before it are read, so
   * the result is the one a consumer would have had then. Absent: all of them.
   */
  readonly asOf?: string;
}

export type PriceSelection =
  | { readonly ok: true; readonly prices: readonly SelectedPrice[] }
  | { readonly ok: false; readonly rule: SemanticRuleCode; readonly detail: string };

interface Statement {
  readonly observation: PriceIndexObservation;
  readonly start: bigint;
  readonly end: bigint;
  readonly retrievedAt: bigint;
  readonly snapshot: PriceIndexSnapshot;
  readonly sourceId: string;
  readonly snapshotId: string;
}

export const nanoseconds = (instant: string) => Temporal.Instant.from(instant).epochNanoseconds;

/** A statement retained over `[start, end)`, with what combining sources needs to know. */
export interface RetainedStatement {
  readonly start: bigint;
  readonly end: bigint;
  readonly price: SelectedPrice;
  /** The observation retained: one cut by what was said before it is still one price. */
  readonly observation: PriceIndexObservation;
  readonly authority: PriceSourceAuthority;
  /**
   * What the source took back here: the `PRICE`, which it published and now
   * states as unknown, or its `CONFIRMATION`, when the price it had confirmed is
   * provisional again (§6.5.4). No other source brings it back.
   */
  readonly withdrawn?: 'PRICE' | 'CONFIRMATION';
}

type Refusal = Extract<PriceSelection, { ok: false }>;

/** The snapshots known at `asOf`, or why they are refused: invalid, or of different indexes. */
export function knownSnapshots(
  snapshots: readonly PriceIndexSnapshot[],
  asOf: string | undefined,
): { readonly ok: true; readonly known: readonly PriceIndexSnapshot[] } | Refusal {
  const limit = asOf === undefined ? undefined : nanoseconds(asOf);
  const known = snapshots.filter(
    ({ retrievedAt }) => limit === undefined || nanoseconds(retrievedAt) <= limit,
  );
  const [first] = known;
  if (first === undefined) return { ok: true, known };
  const definition = jcsCanonicalJson(first.index);
  const other = known.find(({ index }) => jcsCanonicalJson(index) !== definition);
  if (other !== undefined) {
    return {
      ok: false,
      rule: 'ETP-SEM-060',
      detail: `the snapshots do not hold one definition of one index: ${first.index.id}, ${other.index.id}.`,
    };
  }
  const authorities = new Map<string, PriceSourceAuthority>();
  for (const { source } of known) {
    const stated = authorities.get(source.id) ?? source.authority;
    authorities.set(source.id, stated);
    if (stated !== source.authority) {
      return {
        ok: false,
        rule: 'ETP-SEM-064',
        detail: `${source.id} is ${[stated, source.authority].sort().join(' and ')} in the snapshots of ${first.index.id}: a source has one authority.`,
      };
    }
  }
  const [invalid] = known
    .flatMap(({ observations, retrievedAt }) =>
      spanFaults(observations).map((fault) => ({ ...fault, retrievedAt })),
    )
    .sort((a, b) => (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
  if (invalid !== undefined) {
    return {
      ok: false,
      rule: invalid.rule,
      detail:
        `observation ${invalid.index} of the snapshot of ${first.index.id} retrieved at ` +
        `${invalid.retrievedAt}: ${invalid.detail}.`,
    };
  }

  return { ok: true, known };
}

/**
 * The prices that the snapshots of one index, all from one source, give
 * (specification §6.5.4), sorted and without overlap. At every instant:
 * - the latest retrieved statement that is no forecast, when it has a value;
 * - otherwise the latest retrieved forecast, which stays a `FORECAST`;
 * - otherwise the latest statement, `UNKNOWN`.
 * An instant no statement covers is in no interval: nothing is filled.
 *
 * A snapshot is invalid and refused when an observation has no duration
 * (ETP-SEM-070), or when observations are unsorted or overlap (ETP-SEM-071).
 * They are not put in order: a source that states two prices for one instant
 * has not said which one holds. A snapshot may have no observation at all.
 *
 * It does not judge freshness: a price of an expired snapshot is retained, with
 * its `expiresAt`. A caller that uses prices for a current decision checks it.
 *
 * Pure and deterministic: the order of `snapshots` does not matter.
 *
 * @throws RangeError when the snapshots come from several sources, which
 *   `combinePriceSources` reads.
 */
export function selectPriceObservations(
  snapshots: readonly PriceIndexSnapshot[],
  { asOf }: PriceSelectionOptions = {},
): PriceSelection {
  const selected = knownSnapshots(snapshots, asOf);
  if (!selected.ok) return selected;
  const [first, ...rest] = selected.known;
  const other = rest.find(({ source }) => source.id !== first?.source.id);
  if (first !== undefined && other !== undefined) {
    throw new RangeError(
      `${first.index.id} comes from the sources ${first.source.id} and ${other.source.id}: ` +
        'rank them with combinePriceSources.',
    );
  }
  const retained = retainStatements(selected.known);
  if (!retained.ok) return retained;
  const prices: SelectedPrice[] = [];
  let previous: RetainedStatement | undefined;
  for (const statement of retained.statements) {
    const last = prices.at(-1);
    if (
      last !== undefined &&
      previous?.observation === statement.observation &&
      previous.end === statement.start
    ) {
      prices[prices.length - 1] = { ...last, end: statement.price.end };
    } else prices.push(statement.price);
    previous = statement;
  }
  return { ok: true, prices };
}

/** The sweep of `selectPriceObservations`, over snapshots of one index and one source. */
export function retainStatements(
  known: readonly PriceIndexSnapshot[],
): { readonly ok: true; readonly statements: readonly RetainedStatement[] } | Refusal {
  const statements = known.flatMap((snapshot): Statement[] => {
    const retrievedAt = nanoseconds(snapshot.retrievedAt);
    const snapshotId = priceIndexSnapshotHash(snapshot);
    return snapshot.observations.map((observation) => {
      const start = nanoseconds(observation.start);
      const end = nanoseconds(observation.end);
      return {
        observation,
        start,
        end,
        retrievedAt,
        snapshot,
        sourceId: snapshot.source.id,
        snapshotId,
      };
    });
  });

  // Sweep over every bound: `active` holds the statements that cover the span.
  const starting = Map.groupBy(statements, (s) => s.start);
  const ending = Map.groupBy(statements, (s) => s.end);
  const bounds = [...new Set([...starting.keys(), ...ending.keys()])].sort((a, b) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const active = new Set<Statement>();
  const spans: {
    start: bigint;
    end: bigint;
    statement: Statement;
    withdrawn: RetainedStatement['withdrawn'];
  }[] = [];
  for (const [i, start] of bounds.entries()) {
    for (const s of ending.get(start) ?? []) active.delete(s);
    for (const s of starting.get(start) ?? []) active.add(s);
    if (active.size === 0) continue;
    const settled = latest([...active].filter((s) => s.observation.status !== 'FORECAST'));
    const forecast = latest([...active].filter((s) => s.observation.status === 'FORECAST'));
    // Only the statements that compete to be retained can clash: a published price is
    // retained whatever the forecasts say.
    const noPublishedPrice =
      settled === undefined || settled.statement.observation.status === 'UNKNOWN';
    const clash = settled?.clash ?? (noPublishedPrice ? forecast?.clash : undefined);
    if (clash !== undefined) {
      return {
        ok: false,
        rule: 'ETP-SEM-061',
        detail:
          `${clash.sourceId} states two prices of ${clash.snapshot.index.id} that differ in status, value, expiry or issue at ` +
          `${instant(start)}, both retrieved at ${instant(clash.retrievedAt)}.`,
      };
    }
    const statement = noPublishedPrice ? (forecast ?? settled)!.statement : settled.statement;
    const now = settled?.statement.observation.status;
    const once = (...statuses: readonly PriceObservationStatus[]) =>
      [...active].some(({ observation: { status } }) => statuses.includes(status));
    const withdrawn =
      now === 'UNKNOWN' && once('CONFIRMED', 'PROVISIONAL')
        ? 'PRICE'
        : now === 'PROVISIONAL' && once('CONFIRMED')
          ? 'CONFIRMATION'
          : undefined;
    const end = bounds[i + 1]!;
    const previous = spans.at(-1);
    if (
      previous?.statement === statement &&
      previous.end === start &&
      previous.withdrawn === withdrawn
    ) {
      previous.end = end;
    } else spans.push({ start, end, statement, withdrawn });
  }

  return {
    ok: true,
    statements: spans.map(({ start, end, statement, withdrawn }) => {
      const { observation, snapshot, sourceId, snapshotId } = statement;
      return {
        start,
        end,
        observation,
        authority: snapshot.source.authority,
        ...(withdrawn === undefined ? {} : { withdrawn }),
        price: {
          start: instant(start),
          end: instant(end),
          status: observation.status,
          value: observation.value,
          ...(observation.publishedAt === undefined
            ? {}
            : { publishedAt: observation.publishedAt }),
          retrievedAt: snapshot.retrievedAt,
          ...(snapshot.expiresAt === undefined ? {} : { expiresAt: snapshot.expiresAt }),
          sourceId,
          snapshotId,
        },
      };
    }),
  };
}

const expiry = ({ snapshot: { expiresAt } }: Statement) =>
  expiresAt === undefined ? undefined : nanoseconds(expiresAt);

const issue = ({ observation: { publishedAt } }: Statement) =>
  publishedAt === undefined ? undefined : nanoseconds(publishedAt);

export const instant = (ns: bigint) => Temporal.Instant.fromEpochNanoseconds(ns).toString();

/**
 * The statement retrieved last, or a clash when statements retrieved at that
 * same instant differ, in their expiry too: it decides whether a price may
 * still be used, and a hash must not. So does the issue of a forecast, which
 * gives its age. Equal ones count as one, whichever snapshot holds them;
 * the smallest snapshot hash is kept, so the input order never shows.
 */
function latest(
  statements: readonly Statement[],
): { readonly statement: Statement; readonly clash?: Statement } | undefined {
  const [head, ...rest] = [...statements].sort((a, b) =>
    a.retrievedAt !== b.retrievedAt
      ? a.retrievedAt > b.retrievedAt
        ? -1
        : 1
      : a.snapshotId < b.snapshotId
        ? -1
        : a.snapshotId > b.snapshotId
          ? 1
          : 0,
  );
  if (head === undefined) return undefined;
  const clash = rest.find(
    (s) =>
      s.retrievedAt === head.retrievedAt &&
      (s.observation.status !== head.observation.status ||
        s.observation.value !== head.observation.value ||
        (s.observation.status !== 'UNKNOWN' && expiry(s) !== expiry(head)) ||
        (s.observation.status === 'FORECAST' && issue(s) !== issue(head))),
  );
  return { statement: head, ...(clash === undefined ? {} : { clash }) };
}
