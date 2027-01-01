// Test-only price index snapshots of 2026-06-01 in Paris, and a source that gives them.
import type {
  PriceIndexObservation,
  PriceIndexProvider,
  PriceIndexProviderResult,
  PriceIndexSnapshot,
  PriceObservationStatus,
} from '../../src/index.ts';

export type PriceSpec = readonly [
  from: string,
  to: string,
  status: PriceObservationStatus,
  value: string | null,
  publishedAt?: string,
];

const at = (time: string) =>
  time === '24:00' ? '2026-06-02T00:00:00+02:00' : `2026-06-01T${time}:00+02:00`;

export function priceSnapshot(
  retrievedAt: string,
  prices: readonly PriceSpec[],
  extra: Partial<PriceIndexSnapshot> = {},
): PriceIndexSnapshot {
  return {
    specVersion: '0.1',
    index: { id: 'day-ahead', currency: 'EUR', unit: 'MWH', priceBasis: 'TAX_EXCLUDED' },
    source: {
      id: 'test-market',
      authority: 'AUTHORITATIVE',
      licence: 'CC0-1.0',
      attribution: 'synthetic',
    },
    retrievedAt,
    observations: prices.map(
      ([from, to, status, value, publishedAt]) =>
        ({
          start: at(from),
          end: at(to),
          status,
          value,
          ...(publishedAt === undefined ? {} : { publishedAt }),
        }) as PriceIndexObservation,
    ),
    findings: [],
    ...extra,
  };
}

/** A source that gives `answer` to every call. */
export function priceProvider(
  answer: PriceIndexSnapshot | Extract<PriceIndexProviderResult, { ok: false }>,
  source = 'ok' in answer ? priceSnapshot('2026-01-01T00:00:00Z', []).source : answer.source,
): PriceIndexProvider {
  return {
    source,
    fetchSnapshot: () =>
      Promise.resolve('ok' in answer ? answer : { ok: true, snapshot: structuredClone(answer) }),
  };
}
