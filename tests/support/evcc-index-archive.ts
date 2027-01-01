import {
  resolvePlan,
  type PriceIndexObservation,
  type PriceIndexSnapshot,
  type PriceViewChoice,
  type ResolvedScheduleDocument,
  type TariffPlan,
} from '../../src/index.ts';

const TIME_ZONE = 'Europe/Paris';

/** An invented supplier offer: a market price per quarter of an hour, times 1.02, plus 0.01. */
export const INDEXED_PLAN: TariffPlan = {
  specVersion: '0.1',
  id: 'synthetic-dynamic',
  name: 'Synthetic dynamic',
  currency: 'EUR',
  timeZone: TIME_ZONE,
  priceBasis: 'TAX_EXCLUDED',
  calendarReferences: [],
  versions: [
    {
      id: 'synthetic-dynamic@1',
      effective: { from: '2026-01-01' },
      componentGroups: [
        {
          id: 'energy',
          composition: 'EXCLUSIVE',
          elements: [
            {
              id: 'market',
              priceComponents: [
                {
                  dimension: 'ENERGY',
                  priceFormula: {
                    constant: '0.01',
                    terms: [{ indexId: 'synthetic-day-ahead', factor: '1.02' }],
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  provenance: { format: 'synthetic', sourceId: 'synthetic', licence: 'CC0-1.0' },
};

type Status = 'CONFIRMED' | 'FORECAST';

/** One invented price per quarter of an hour of a Paris day, whatever its length. */
function quarters(day: string, status: Status, publishedAt: string): PriceIndexObservation[] {
  const date = Temporal.PlainDate.from(day);
  const end = date.add({ days: 1 }).toZonedDateTime(TIME_ZONE).toInstant();
  const observations: PriceIndexObservation[] = [];
  let start = date.toZonedDateTime(TIME_ZONE).toInstant();
  for (let i = 0; Temporal.Instant.compare(start, end) < 0; i++) {
    const next = start.add({ minutes: 15 });
    // A forecast far below every published price, so that using one shows. Some
    // published prices are negative.
    const value = status === 'FORECAST' ? '-400' : `${((i * 37) % 120) - 15}.5`;
    observations.push({
      start: start.toString(),
      end: next.toString(),
      status,
      value,
      publishedAt,
    });
    start = next;
  }
  return observations;
}

const snapshot = (
  retrievedAt: string,
  observations: readonly PriceIndexObservation[],
): PriceIndexSnapshot => ({
  specVersion: '0.1',
  index: {
    id: 'synthetic-day-ahead',
    currency: 'EUR',
    unit: 'MWH',
    priceBasis: 'TAX_EXCLUDED',
  },
  source: {
    id: 'synthetic',
    authority: 'AUTHORITATIVE',
    licence: 'CC0-1.0',
    attribution: 'Synthetic',
  },
  retrievedAt,
  observations,
  findings: [],
});

/** Position of the quarter of the second day that its first publication leaves out. */
export const MISSING_QUARTER = 40;
/** Position of the quarter of the first day whose price is corrected, and its new price. */
export const CORRECTED_QUARTER = 8;
export const CORRECTED_VALUE = '250';

/** What was retrieved of two days of prices, in three times. */
export interface IndexArchive {
  readonly period: { readonly fromTariffDay: string; readonly toTariffDay: string };
  /** The first day is published, the second one is only forecast. */
  readonly forecast: string;
  /** The second day is published, without one of its quarters. */
  readonly incomplete: string;
  /** That quarter is published, and a price of the first day is corrected. */
  readonly corrected: string;
  readonly snapshots: readonly PriceIndexSnapshot[];
}

/** The archive of `day` and the next one, retrieved in the hours after `since`. */
export function indexArchive(day: string, since: string): IndexArchive {
  const first = Temporal.PlainDate.from(day);
  const second = first.add({ days: 1 }).toString();
  const at = (hours: number) => Temporal.Instant.from(since).add({ hours }).toString();
  const [forecast, incomplete, corrected] = [at(1), at(2), at(3)];
  const secondDay = quarters(second, 'CONFIRMED', incomplete);
  const correction = quarters(day, 'CONFIRMED', corrected)[CORRECTED_QUARTER]!;
  return {
    period: { fromTariffDay: day, toTariffDay: first.add({ days: 2 }).toString() },
    forecast,
    incomplete,
    corrected,
    snapshots: [
      snapshot(forecast, [
        ...quarters(day, 'CONFIRMED', forecast),
        ...quarters(second, 'FORECAST', forecast),
      ]),
      snapshot(
        incomplete,
        secondDay.filter((_, i) => i !== MISSING_QUARTER),
      ),
      snapshot(corrected, [
        { ...correction, status: 'CONFIRMED', value: CORRECTED_VALUE },
        secondDay[MISSING_QUARTER]!,
      ]),
    ],
  };
}

/** The schedule a consumer resolved, or would have resolved, at `pricesUsedAt`. */
export function indexedSchedule(
  { period }: IndexArchive,
  snapshots: readonly PriceIndexSnapshot[],
  pricesUsedAt: string,
  priceIndexView?: PriceViewChoice,
): ResolvedScheduleDocument {
  const { data, warnings } = resolvePlan({
    plan: INDEXED_PLAN,
    observations: [],
    priceIndexSnapshots: snapshots,
    pricesUsedAt,
    ...(priceIndexView === undefined ? {} : { priceIndexView }),
    period,
  });
  if (data === undefined) throw new Error(warnings.join('\n'));
  return data;
}
