import type { ProviderFailure } from '../domain/calendar-observation-provider.ts';
import { jcsCanonicalJson } from '../domain/identity.ts';
import type { PriceIndex, PriceIndexProvider, PriceIndexSnapshot } from '../domain/price-index.ts';

export interface FetchedPriceSnapshots {
  /** One snapshot for each source that answered, in the order of the providers. */
  readonly snapshots: readonly PriceIndexSnapshot[];
  /** Why each of the others did not. */
  readonly failures: readonly { readonly sourceId: string; readonly failure: ProviderFailure }[];
}

/**
 * Asks every provider for the same index and period, and keeps what each one
 * answered apart. Nothing is combined here: the caller stores the snapshots
 * with those it already has, and `combinePriceSources` ranks them. So a source
 * that fails now and answers on a later call takes the place its rank gives it.
 *
 * An answer about another index (another zone, currency or unit) or in the
 * name of another source is an `invalid_response`.
 * @experimental No adapter implements `PriceIndexProvider` yet.
 */
export async function fetchPriceSnapshots(
  providers: readonly PriceIndexProvider[],
  index: PriceIndex,
  period: { readonly start: string; readonly end: string },
): Promise<FetchedPriceSnapshots> {
  const definition = jcsCanonicalJson(index);
  const snapshots: PriceIndexSnapshot[] = [];
  const failures: { sourceId: string; failure: ProviderFailure }[] = [];
  const results = await Promise.all(
    providers.map(async (provider) => ({
      sourceId: provider.source.id,
      result: await provider.fetchSnapshot(index, period),
    })),
  );
  for (const { sourceId, result } of results) {
    if (!result.ok) failures.push({ sourceId, failure: result.failure });
    else if (
      result.snapshot.source.id !== sourceId ||
      jcsCanonicalJson(result.snapshot.index) !== definition
    ) {
      failures.push({
        sourceId,
        failure: {
          code: 'invalid_response',
          status: 0,
          message:
            `expected ${index.id} from ${sourceId}, as defined by the caller, ` +
            `got ${result.snapshot.index.id} from ${result.snapshot.source.id}.`,
          attempts: 1,
        },
      });
    } else snapshots.push(result.snapshot);
  }
  return { snapshots, failures };
}
