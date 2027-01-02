import type { ProviderFailure } from './calendar-observation-provider.ts';
import type { DecimalString, PriceBasis, PriceValue, SpecVersion } from './pivot-common.ts';

/**
 * Price index snapshot of the Open Energy Tariff Model 0.1
 * (`spec/schemas/0.1/price-index-snapshot.schema.json`, specification §6.5):
 * what one source stated about one price index, retrieved once.
 *
 * Three identities are kept apart: `index.id` names what is priced,
 * `source.id` who reports it, and the snapshot's content hash
 * (`priceIndexSnapshotHash`) one immutable retrieval.
 */
export interface PriceIndexSnapshot {
  readonly specVersion: SpecVersion;
  readonly index: PriceIndex;
  readonly source: PriceIndexSource;
  /** When the producer asked the source, RFC 3339 instant. */
  readonly retrievedAt: string;
  /** Instant after which the snapshot is stale. */
  readonly expiresAt?: string;
  /** In time order; what they leave uncovered is not known. */
  readonly observations: readonly PriceIndexObservation[];
  readonly findings: readonly PriceIndexFinding[];
}

/** What a value of an index is the price of. */
export const PRICE_INDEX_UNITS = [
  'KWH',
  'MWH',
  'DAY',
  'MONTH',
  'QUARTER',
  'HALF_YEAR',
  'YEAR',
] as const;
export type PriceIndexUnit = (typeof PRICE_INDEX_UNITS)[number];

/** What is priced, whoever reports it; one definition per `id` (ETP-SEM-060). */
export interface PriceIndex {
  readonly id: string;
  /** Market that sets the price; absent when no market does. */
  readonly market?: string;
  readonly product?: string;
  /** Zone the price is set for, such as a bidding zone; never replaced by a country. */
  readonly zone?: { readonly scheme: string; readonly code: string };
  readonly currency: string;
  readonly unit: PriceIndexUnit;
  readonly priceBasis: PriceBasis;
}

/**
 * Whether the source publishes the index itself, republishes another source,
 * or computes its own forecasts. It belongs to the identity of the source: one
 * that changes takes another id (ETP-SEM-064). It says nothing of how far a value is
 * committed to: that is the status of each observation.
 */
export const PRICE_SOURCE_AUTHORITIES = ['AUTHORITATIVE', 'MIRROR', 'FORECASTER'] as const;
export type PriceSourceAuthority = (typeof PRICE_SOURCE_AUTHORITIES)[number];

export interface PriceIndexSource {
  readonly id: string;
  readonly authority: PriceSourceAuthority;
  readonly uri?: string;
  /** Same values as `Provenance.licence` (§3.6). */
  readonly licence: string;
  readonly attribution: string;
}

/** How far a source commits to a value. */
export const PRICE_OBSERVATION_STATUSES = [
  'CONFIRMED',
  'PROVISIONAL',
  'FORECAST',
  'UNKNOWN',
] as const;
export type PriceObservationStatus = (typeof PRICE_OBSERVATION_STATUSES)[number];

interface PriceIndexObservationBase {
  /** Bounds of the half-open interval `[start, end)` the value is the price of. */
  readonly start: string;
  readonly end: string;
  /** When the source published the value; for a forecast, when it was issued. */
  readonly publishedAt?: string;
  readonly sourceRevision?: string;
}

/** One statement of a source; the value is `null` exactly when it is `UNKNOWN`. */
export type PriceIndexObservation = PriceIndexObservationBase &
  (
    | { readonly status: 'CONFIRMED' | 'PROVISIONAL'; readonly value: DecimalString }
    | { readonly status: 'FORECAST'; readonly value: DecimalString; readonly publishedAt: string }
    | { readonly status: 'UNKNOWN'; readonly value: null }
  );

export const PRICE_INDEX_FINDING_CODES = [
  'UNEXPECTED_VALUE',
  'INCONSISTENT_INTERVAL',
  'DUPLICATE_OBSERVATION',
] as const;
export type PriceIndexFindingCode = (typeof PRICE_INDEX_FINDING_CODES)[number];

export interface PriceIndexFinding {
  readonly code: PriceIndexFindingCode;
  readonly start?: string;
  readonly end?: string;
  readonly detail: string;
}

/**
 * One interval of the prices retained from a list of snapshots (§6.5.4), with
 * the statement it comes from.
 */
export interface SelectedPrice {
  /** UTC instants; a later snapshot may have cut the source's own interval. */
  readonly start: string;
  readonly end: string;
  readonly status: PriceObservationStatus;
  readonly value: PriceValue;
  readonly publishedAt?: string;
  /** `retrievedAt` of the snapshot, the time of the price when it has no `publishedAt`. */
  readonly retrievedAt: string;
  /**
   * `expiresAt` of the snapshot, if any. Selection retains an expired price: its
   * status says nothing of its freshness, which the consumer judges.
   */
  readonly expiresAt?: string;
  readonly sourceId: string;
  /** Content hash of the snapshot that holds the statement (§10.1). */
  readonly snapshotId: string;
}

/** What to do where two sources confirm different prices (§6.5.6). */
export const PRICE_CONFLICT_POLICIES = ['EXCLUDE', 'PREFER_RANK'] as const;
export type PriceConflictPolicy = (typeof PRICE_CONFLICT_POLICIES)[number];

/** How a consumer reads an index from several sources (§6.5.6). */
export interface PriceSourceRanking {
  /** `source.id` of every source accepted, the preferred one first. */
  readonly ranking: readonly string[];
  /** Always stated by the caller: there is no default. */
  readonly onConflict: PriceConflictPolicy;
}

/**
 * Why one of several confirmed prices is used all the same: the authority
 * outweighs its mirrors, the others are stale, or only the ranking says so.
 */
export const PRICE_CONFLICT_SETTLEMENTS = ['AUTHORITY', 'FRESHNESS', 'RANK'] as const;
export type PriceConflictSettlement = (typeof PRICE_CONFLICT_SETTLEMENTS)[number];

/**
 * How a resolution reads the sources of every index it follows (§6.5.6): one
 * ranking and policy by default, and another, whole, for the indexes that
 * `byIndex` names. Nothing of the default is kept for those.
 */
export interface PriceIndexSources extends PriceSourceRanking {
  /** By `index.id`. Each one must be followed by a plan (ETP-SEM-066). */
  readonly byIndex?: Readonly<Record<string, PriceSourceRanking>>;
}

/** An interval for which sources confirm different prices. */
export interface PriceConflict {
  readonly start: string;
  readonly end: string;
  /** The source whose price is retained all the same; absent when the interval has none. */
  readonly retainedSourceId?: string;
  /** What settled the conflict; present exactly when `retainedSourceId` is. */
  readonly settledBy?: PriceConflictSettlement;
  /** In ranking order. */
  readonly statements: readonly {
    readonly sourceId: string;
    readonly snapshotId: string;
    readonly value: DecimalString;
  }[];
}

/** What a reader wants of retained prices (§6.5.5). */
export type PriceViewChoice =
  | { readonly name: 'CONFIRMED_ONLY' }
  | {
      readonly name: 'PLANNING';
      /** A forecast issued longer ago than this is stale. Absent: no limit. */
      readonly maxForecastAgeSeconds?: number;
    };

/** Why a view leaves a retained price out (§6.5.5). */
export const PRICE_VIEW_EXCLUSION_REASONS = [
  'PROVISIONAL',
  'FORECAST',
  'UNKNOWN',
  'STALE',
] as const;
export type PriceViewExclusionReason = (typeof PRICE_VIEW_EXCLUSION_REASONS)[number];

/**
 * Port implemented by a price index source. Adapters live outside the domain
 * and return failures as values, never as exceptions.
 * @experimental No adapter implements it yet.
 */
export interface PriceIndexProvider {
  readonly source: PriceIndexSource;
  /** What the source states of the index over the half-open period `[start, end)`. */
  fetchSnapshot(
    index: PriceIndex,
    period: { readonly start: string; readonly end: string },
  ): Promise<PriceIndexProviderResult>;
}

/** @experimental */
export type PriceIndexProviderResult =
  | { readonly ok: true; readonly snapshot: PriceIndexSnapshot }
  | { readonly ok: false; readonly failure: ProviderFailure };
