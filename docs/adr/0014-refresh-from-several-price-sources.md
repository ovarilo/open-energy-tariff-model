# 0014. Refreshing a published tariff from several price sources

## Status

Proposed, 2027-01-02. Follows [0009](0009-price-index-observations.md) and
[0011](0011-several-price-sources.md). Nothing here is implemented: a refresh still reads one source per
index.

## Context

`resolvePlan` can rank the sources of each index
([#187](https://github.com/ovarilo/open-energy-tariff-model/issues/187),
[#252](https://github.com/ovarilo/open-energy-tariff-model/issues/252)). `refreshPlanProjections` refuses
a ranking. It publishes tariffs that are billed as they are, again and again, without anyone looking at
each one.

With one source, a refresh can already be replayed: a revision names its snapshots and the instant their
prices were used at, each snapshot states its source, and there was no choice to record. With several, the same
snapshots give other prices under another ranking. So the policy has to be recorded as soon as
a refresh accepts one, and there is nothing to record before.

Passing the ranking through to the resolution is not enough. These are the places that assume one source:

| Place                        | What happens with several sources                                                                                     |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Answer checks and archive    | A second source is refused, since it would make the archive unusable without a ranking                                |
| `price-index.updated`        | Prices before and after are compared without an instant, while the choice between sources depends on what has expired |
| The same event, `source`     | One source for the whole event, while each changed interval may have its own                                          |
| `last_updated` of the tariff | It is the date of the price used. A change of source may bring an older date than the tariff it replaces              |
| `acceptMirror`               | One archived mirror snapshot blocks the projection, even when no price is taken from it                               |
| Refresh state and revisions  | Neither holds a ranking or a policy                                                                                   |

One case matters most. Two authorities confirm 80 and 90 for the same hour: they conflict, and the hour has no
price. Then the snapshot of the first expires. The second is now the only current one, the conflict is settled
by `FRESHNESS`, and 90 is published, although no source stated anything new. Moreover its
date may be earlier than that of the tariff that said 80. For a schedule that someone asked for, this is right
and reported. In an unattended refresh, a disputed price would enter a tariff because time passed.

## Decision

1. **One policy for the refresh.** `priceIndexes` takes `priceIndexSources`, with the form and the meaning of
   RFC §6.5.6, `byIndex` included. It belongs to the refresh and not to a subscription, because the archive
   and the events are shared by all the projections. Without it, an index has one source, as today.
2. **Confirmed only, undisputed only.** A refresh publishes confirmed, current prices, and accepts
   `onConflict: "EXCLUDE"` alone. `PREFER_RANK` is refused before any call, and `acceptDisputedPrices` remains
   refused.
3. **Expiry does not settle a conflict.** A projection with a price settled by `FRESHNESS` is not published: it
   is `UNSUPPORTED`, and the revision in force stays. A conflict settled by `AUTHORITY`, where only mirrors
   differ, is published with its `DISPUTED_PRICE` finding. A source that takes over from an
   expired one with the same price is no conflict, and that is the case several sources are for.
4. **The policy used is recorded.** Each revision keeps the `priceIndexSources` of its schedule next to its snapshot
   ids and instant. The state keeps the policy and the instant of the last events. The prices before are then
   computed as they were, and a new ranking shows as a change of prices, not as a correction by a source.
5. **Each change names its source.** The `source` of `price-index.updated` moves to each changed interval.
   This breaks the event format.
6. **A tariff never goes back in time.** A price that replaces that of another source is dated no earlier than the
   retrieval that made it the one retained. That instant comes from the archive, so a replay finds it again.
7. **A mirror is judged on the prices used.** Without `acceptMirror`, a projection that takes a price from a mirror is
   refused. A mirror that is only archived does not block it.
8. **Each source is checked on its own** before its answer is archived, with the rules of today. An answer that
   states another definition of the index, or another authority for its source, is refused.

## Alternatives considered

- **Keep one source for good.** This is the safest, and what the package does now. A source that is down for
  longer than its snapshot is valid then stops publication, until it answers again.
- **Publish what resolution retains, `FRESHNESS` included.** It is simpler, and the finding is in the report. But
  nobody reads the report before the tariff is used.
- **A policy per subscription.** Two projections could then publish different prices for the same index and hour,
  and one event could not describe both.
- **Combine the sources before the archive.** The archive would hold prices that no source stated, and an
  earlier decision could not be computed again with another ranking.

## Consequences

- A source that is down no longer stops publication when another one confirms the same prices. When they differ,
  the tariff in force stays until they agree, or until the caller changes the ranking.
- A price that one source alone gives is published, as with one source today. If a preferred source then states
  another one, the two conflict, and a correction needs them to agree.
- An existing state can be read: without a recorded policy, its index had one source. The state and the events
  change, so consumers of `price-index.updated` have to adapt.
- No conformance case is needed: refresh is not part of the specification. Unit tests have to cover expiry of each
  source, a late answer, a change of ranking, a lost commit, and the replay of a revision from the archive.
- No live price source ships with the package, so nobody needs this yet. It can wait for the first one without
  blocking anything else.
