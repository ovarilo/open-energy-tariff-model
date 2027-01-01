# 0011. Combining the sources of a price index

## Status

Accepted (experimental phase), 2027-01-01. Follows [0009](0009-price-index-observations.md).

## Context

One price index is often available from its market, from a transparency platform and from services that
republish either. Reading several of them keeps a schedule complete when one is down
([#187](https://github.com/ovarilo/open-energy-tariff-model/issues/187)). Existing tools do so by
keeping the first value that arrives, and some fill a bidding zone with a national average. The price
used then depends on timing, and nothing says where it came from.

## Decision

1. Fetching and choosing are apart. `fetchPriceSnapshots` asks every provider and returns snapshots and
   failures; `combinePriceSources` is a pure function of stored snapshots.
2. The consumer ranks the sources it accepts. An unranked source is refused. Ranking a mirror is what
   accepts it: there is no second option for that.
3. Published prices come before forecasts, whatever the ranking.
4. Where confirmed prices differ, the interval has no price. Two exceptions: an authority outweighs the
   mirrors ranked after it, and a caller may state `PREFER_RANK`. The difference is reported in every
   case.
5. A price withdrawn by its source is not brought back by a mirror of it.

## Alternatives considered

- **Refusing all snapshots on a conflict.** One wrong hour would remove a whole day of sound prices.
- **Following the ranking by default.** A bill would rest on a disputed price, and only a report that
  nobody reads would say so.
- **A tolerance for small differences.** Any threshold would be arbitrary. A mirror that rounds is
  reported, and does not change the price of the authority.
- **The average or the majority of the sources.** Neither is a price that someone published.
- **A document that holds the combined prices.** It can be computed again from the snapshots, which
  hold the evidence.

## Consequences

- The same snapshots, ranking, policy and instant always give the same prices. A resolved schedule
  records them, with every conflict inside its period, so that it can be computed again.
- The consumer keeps the snapshots of every source, not only of the one it used.
- No live source is implemented. Terms of use, quotas and the right to redistribute have to be checked
  for each one first.
