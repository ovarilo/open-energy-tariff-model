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

Two cases matter most, both checked against `combinePriceSources`:

- **Expiry settles a dispute.** Two authorities confirm 80 and 90 for the same hour: they conflict, and the
  hour has no price. Then the snapshot of the first expires. The second is the only current one, the
  conflict is settled by `FRESHNESS`, and 90 is retained, although no source stated anything new.
- **`AUTHORITY` can hide it.** With a current mirror that says 80 as well, the same conflict is
  settled by `AUTHORITY`, since the only _current_ price that differs is that of a mirror. So `settledBy` alone does not
  tell a refresh what it may publish.

For a schedule that someone asked for, this is right and reported. In an unattended refresh, a disputed price
would enter a tariff because time passed.

## Decision

### Policy

1. **One policy for the refresh.** `priceIndexes` takes `priceIndexSources`, with the form and the meaning of
   RFC §6.5.6, `byIndex` included. It belongs to the refresh and not to a subscription, because the archive
   and the events are shared by all the projections. Without it, an index has one source, as today. It is
   checked with `priceIndexSourcesFault` and read with `sourcesOfIndex`, as in a resolution; the
   indexes followed are those of all the projections.
2. **`EXCLUDE` everywhere.** The default and every `byIndex` entry must state `onConflict: "EXCLUDE"`. One
   `PREFER_RANK` among them is refused before any call, and `acceptDisputedPrices` remains refused.
3. **Only an undisputed price is published.** A price taken from an interval of `priceIndexConflicts` is
   published only when its source is `AUTHORITATIVE` and every source that confirms another price there is a
   `MIRROR`. Expired statements count like the current ones, whatever `settledBy` says. Otherwise the projection is
   `UNSUPPORTED` and the revision in force stays. A source that takes over from an expired one with the same
   price is no conflict, and that is the case several sources are for.
4. **Changing the ranking does not settle a conflict.** With `EXCLUDE`, two authorities that differ give no price in
   either order. The order only says which of two equal prices is named, which estimate is used, and
   whether a withdrawal by one source holds for another (RFC §6.5.6). So ranking a source before the one that
   withdrew a price does publish its price: it is a choice of the caller, recorded and reported as a change of policy
   (decisions 6 and 11).
5. **A source leaves by being retired.** The caller lists it in `retiredSources`, by index id, next to
   `priceIndexSources`. Its snapshots stay in the archive, and the refresh does not give them to the resolution
   any more. A retired source is neither ranked nor asked. A source that the archive holds and that is neither
   ranked nor retired is refused (ETP-SEM-063), so removing one from the ranking is not enough. Retiring a source is
   the only act of the caller that ends a dispute between authorities. Without it, a dispute ends when a source
   states another price. To bring a source back is to rank it again, and all its statements then count again.

### Record and replay

6. **The policy used is recorded.** A revision keeps the ranking, the policies and the retired sources next to its
   snapshot ids and instant. Its snapshot ids are those given to the resolution, so none is of a retired source.
   It is generated again with the policy it records, never with that of today. The state keeps the
   same three things, policy, snapshot ids and instant, for the prices of the last events: the prices before a
   refresh are computed as they were.
7. **A new source for the same content is no new revision.** The revision keeps the snapshots and the policy
   that first gave its content, as it does today. The state moves to the new ones.

### Events

8. **The event compares the prices that decision 3 allows.** An interval in dispute has no price, before as after
   the expiry of one source, so expiry alone is no change. The comparison has to visit intervals that have lost
   their price: `diffPrices` now goes through the current prices only, and would not see them.
9. **Each side of a change names where it comes from.** `previous` and `current` each hold the status and the
   value, if a price is retained, and the statements behind them, as `{ sourceId, snapshotId }`:
   - a retained price: its own statement;
   - a withdrawal: the `UNKNOWN` statement that took the price back;
   - a dispute: every conflicting statement, with its value, under a change of kind `DISPUTED`;
   - no statement any more, when its source was retired: an empty list.

   The `source` of the event goes away. Adjacent intervals become one only when both sides are equal, statements
   included.

10. **A change of source with the same price is no event.** The state records the new snapshots and policy all the
    same, so the next change names the right source as `previous`.
11. **An event caused by the policy says so.** When the policy differs from the recorded one, the event holds both, so a
    retired source does not look like a correction by another.

### Dates

12. **`last_updated` always moves forward.** The date is that of the prices used, as today. If the content differs from
    the revision in force in more than that date, and the date is not later than the `last_updated` in force, it is
    that `last_updated` plus one second. This needs no clock: a lost commit leaves the same revision in force,
    so the refresh done again gives the same date and tariff id. A revision generated again takes the date it records.
13. **No other content, no other date.** If nothing but the date differs, the revision in force and its date stay. A
    change of ranking or of source with the same prices publishes nothing.

### Sources

14. **A mirror is judged on the prices used.** Without `acceptMirror`, a projection that takes a price from a mirror
    is refused. A mirror that is only archived does not block it.
15. **Each source is checked on its own** before its answer is archived, with the rules of today. An answer that
    states another definition of the index, or another authority for its source, is refused.

## Alternatives considered

- **Keep one source for good.** This is the safest, and what the package does now. A source that is down for
  longer than its snapshot is valid then stops publication, until it answers again.
- **Publish what resolution retains, `FRESHNESS` included.** It is simpler, and the finding is in the report. But
  nobody reads the report before the tariff is used.
- **Ignore the archived snapshots of an unranked source.** A source dropped from the ranking by mistake would take its
  dispute with it, and nothing would say so.
- **Forbid any removal.** An index whose source closes for good would need another archive, and its events
  would start again from nothing.
- **Date a price by the retrieval that made it the one retained.** That instant may itself be before the
  tariff in force, and retiring a source has no retrieval.
- **A policy per subscription.** Two projections could then publish different prices for the same index and hour,
  and one event could not describe both.
- **Combine the sources before the archive.** The archive would hold prices that no source stated, and an
  earlier decision could not be computed again with another ranking.

## Consequences

- A source that is down no longer stops publication when another one confirms the same prices. When they differ,
  the tariff in force stays until a source changes its statement, or until the caller retires one.
- A price that one source alone gives is published, as with one source today. If another authority then states
  another one, the two conflict, and the tariff in force stays.
- A floor of one second is not an instant that any source stated. It only orders the revisions. Two tariffs may share
  it when a commit is lost and a price then changes, since the state never knew the first. Their ids differ.
- An existing state can be read: without a recorded policy, its index had one source. The state and the events
  change, so consumers of `price-index.updated` have to adapt.
- No conformance case is needed: refresh is not part of the specification. Unit tests have to cover:
  - expiry of each source, alone and with a mirror that repeats its price;
  - a switch of source with the same price, then with another;
  - a new order, a retired source, one brought back, and one dropped without being retired;
  - a withdrawal and a dispute over intervals whose statements differ;
  - a lost commit, in each of these cases, and a date that would otherwise go back;
  - a revision generated again from the archive, after the policy has changed.
- No live price source ships with the package, so nobody needs this yet. It waits for the first one
  ([#279](https://github.com/ovarilo/open-energy-tariff-model/issues/279)).
