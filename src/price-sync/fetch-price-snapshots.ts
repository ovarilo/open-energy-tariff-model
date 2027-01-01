import type { ProviderFailure } from '../domain/calendar-observation-provider.ts';
import { SPEC_VERSION } from '../domain/pivot-common.ts';
import { jcsCanonicalJson } from '../domain/identity.ts';
import type {
  PriceIndex,
  PriceIndexProvider,
  PriceIndexSnapshot,
  PriceIndexSource,
} from '../domain/price-index.ts';
import { validatePivotSemantics } from '../validation/pivot/semantic.ts';
import { validatePivotDocument } from '../validation/pivot/validate-document.ts';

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
 * An answer is an `invalid_response` when it does not follow the schema, holds
 * empty or overlapping observations (ETP-SEM-070, 071), is
 * about another index (another zone, currency or unit), or does not describe its
 * source exactly as the provider does. The authority of a source settles
 * conflicts: it is what the caller configured, never what an answer claims. Once
 * stored, one such snapshot would have those of every other source refused.
 * @experimental No adapter implements `PriceIndexProvider` yet.
 */
export async function fetchPriceSnapshots(
  providers: readonly PriceIndexProvider[],
  index: PriceIndex,
  period: { readonly start: string; readonly end: string },
): Promise<FetchedPriceSnapshots> {
  const snapshots: PriceIndexSnapshot[] = [];
  const failures: { sourceId: string; failure: ProviderFailure }[] = [];
  const results = await Promise.all(
    providers.map(async (provider) => ({
      source: provider.source,
      result: await provider.fetchSnapshot(index, period),
    })),
  );
  for (const { source, result } of results) {
    if (!result.ok) failures.push({ sourceId: source.id, failure: result.failure });
    else {
      const fault = answerFault(result.snapshot, index, source);
      if (fault === undefined) snapshots.push(result.snapshot);
      else {
        failures.push({
          sourceId: source.id,
          failure: { code: 'invalid_response', status: 0, message: fault, attempts: 1 },
        });
      }
    }
  }
  return { snapshots, failures };
}

/** Why an answer is not that of `source` about `index`, if so. */
function answerFault(
  snapshot: PriceIndexSnapshot,
  index: PriceIndex,
  source: PriceIndexSource,
): string | undefined {
  const document = validatePivotDocument('price-index-snapshot', snapshot);
  if (!document.ok) {
    const [first] = document.errors;
    return `the answer of ${source.id} does not follow the schema: ${first?.instancePath} ${first?.message}.`;
  }
  if (jcsCanonicalJson(snapshot.index) !== jcsCanonicalJson(index)) {
    return `the answer of ${source.id} does not hold the definition asked for of ${index.id}.`;
  }
  if (jcsCanonicalJson(snapshot.source) !== jcsCanonicalJson(source)) {
    return `the answer of ${source.id} does not describe its source as the provider does.`;
  }
  const [violation] = validatePivotSemantics(
    { priceIndexSnapshot: snapshot },
    { implementedSpecVersion: SPEC_VERSION, implementedExtensions: [] },
  );
  return violation === undefined
    ? undefined
    : `the answer of ${source.id} breaks ${violation.code} at ${violation.path}: ${violation.detail}`;
}
