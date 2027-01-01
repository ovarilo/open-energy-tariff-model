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
3. Confirmed prices come before provisional ones, and those before forecasts, whatever the ranking. Both
   views therefore use the same confirmed prices. A stale price, or a forecast past the age limit of the
   view, gives way to a current one of another source: a source that stopped answering does not block
   the others.
4. Where confirmed prices differ, the interval has no price. Two exceptions: an authority outweighs the
   mirrors ranked after it, and a caller may state `PREFER_RANK`. A stale price does not veto a current
   one. The difference is reported in every case, with what settled it.
5. A price withdrawn by its source is not brought back by a mirror of it, nor is a confirmation that the
   source took back by making the price provisional again.
6. The authority of a source is what the caller configured. An answer that claims another one is refused,
   and so are snapshots of one source that state two: a source that changes role takes a new id.
7. A price that only the ranking selects is refused by the OCPI export and the evcc adapter unless their own caller
   accepts it. The other conflicts are exported with a finding. The caller who ranked the sources may
   have been planning, and the exporter may be someone else.
8. One ranking and policy hold by default, and an index may have its own
   ([#252](https://github.com/ovarilo/open-energy-tariff-model/issues/252)): a market price and a network
   fee share neither their sources nor the trust given to them. An index's own ranking replaces the default
   whole, so that one entry says all that applies to it. An entry for an index that no plan follows is
   refused, for a mistyped id would leave the default in place unseen.

## Alternatives considered

- **No default, one entry per index.** Most plans follow one index, or several from the same sources.
- **An index's entry that changes one member of the default.** The reader would have to merge two places to know
  what applied.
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
