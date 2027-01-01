# 0009. Price index observations as immutable snapshots

## Status

Accepted (experimental phase), 2027-01-01. Follows
[0001](0001-rfc-first-energy-tariff-pivot.md) and
[0003](0003-etp-draft-revision-policy.md).

## Context

Dynamic offers follow a price that someone else publishes: a day-ahead market price, a monthly
average of it, or a regulated tariff. The price arrives after the contract is signed, several
services republish it, some forecast it, and it is sometimes corrected
([#185](https://github.com/ovarilo/open-energy-tariff-model/issues/185)). A schedule built on it can
be reproduced only if the observations that were known at the time can be found again.

The project already keeps the Tempo calendar apart from tariff plans, with a source, a status and a
retrieval time per day. That shape does not fit prices as it is: it is keyed by tariff day, its days
repeat their source so that merged snapshots can be stored, and it has no forecast.

## Decision

1. A `price-index-snapshot` document holds what one source stated about one index in one retrieval.
   It is never changed and never merged into another.
2. Three identities stay apart: the index (`index.id`), the source (`source.id`) and the snapshot (its
   content hash, RFC §10.1).
3. The snapshot states the whole definition of its index: market, product, zone, currency, unit and
   tax basis. Two definitions under one id are refused, never reconciled.
4. Every observation has both bounds and a status. The statuses of the calendar are kept, and
   `FORECAST` is added. The authority of the source is a separate statement.
5. Combining snapshots is a computation, not a document. At every instant the last statement retrieved
   is retained, with the snapshot it comes from. Replaying a past instant ignores what was retrieved
   later.

## Alternatives considered

- **Reusing the calendar snapshot with a price as its value.** Prices change within a day, and its
  bounds are local dates.
- **One document that accumulates observations.** Its content would change with each retrieval, so a
  schedule could not name the exact input it was built on.
- **A `resolution` member, such as 15 minutes.** Markets change resolution, sources mix them, and a
  regulated price lasts for months. Explicit bounds need no rule for any of these.
- **Ordering corrections by `publishedAt`.** Many sources do not state it, and a price published but
  not yet retrieved was not known to the consumer.
- **A country code for the zone.** A country can hold several bidding zones, and a zone can hold
  several countries.
- **Values converted to kWh on import.** The published value would be lost. Dividing by 1000 is exact
  and is left to the price formula.

## Consequences

- A schedule can name the snapshots it was built on, and the same snapshots give the same prices.
- Archives grow by one small document per retrieval. A producer that finds nothing new may drop the
  new snapshot, at the cost of the proof that it asked again.
- A price in force until further notice has to be observed again: it is a gap after the end that the
  source states.
- Combining several sources, the choice between forecasts and confirmed prices, coverage, averages
  and the price formula are separate decisions
  ([#187](https://github.com/ovarilo/open-energy-tariff-model/issues/187),
  [#184](https://github.com/ovarilo/open-energy-tariff-model/issues/184),
  [#188](https://github.com/ovarilo/open-energy-tariff-model/issues/188),
  [#186](https://github.com/ovarilo/open-energy-tariff-model/issues/186),
  [#26](https://github.com/ovarilo/open-energy-tariff-model/issues/26)).
