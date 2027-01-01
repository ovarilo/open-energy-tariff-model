# 0012. Contract lifecycle and effective instants

## Status

Accepted (experimental phase), 2027-01-01. Follows
[0001](0001-rfc-first-energy-tariff-pivot.md),
[0003](0003-etp-draft-revision-policy.md) and
[0008](0008-price-scope-and-plan-composition.md).

## Context

Most assessed offers that OETM cannot carry fail for one of two reasons
([real offers](../compatibility/real-offers.md)):

- **The contract has no dates** ([#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21)).
  EDF, TotalEnergies, Octopus Energy, Mint Énergie and ENGIE fix a price for one to three years from
  the start of supply. Mint Énergie then raises it by a stated amount. EDF lets the customer choose a
  cheaper weekday and change it. A plan has calendar dates only, the same for everybody.
- **The contract has one list of off-peak hours for the whole year**
  ([#20](https://github.com/ovarilo/open-energy-tariff-model/issues/20)). Since 2026 a French
  delivery point may have other hours from 1 April to 31 October than in winter
  ([CRE decision 2025-78](https://www.cre.fr/fileadmin/Documents/Deliberations/2025/250313_2025-78_Post-CSE_TURPE_7_HTA-BT.pdf),
  section 4.3.1). The network operator may also move them during a contract, and sets the winter peak
  hours of medium-voltage sites locally (same decision, table 49).

Two more assumptions are built into the dates of a plan. Every version starts at local midnight, while
[tariff-core](../research/tariff-core.md) and [EnergieID](../research/energieid-energy-cost.md) date
changes to the instant, and OCPI writes UTC instants. Every version also has a first date, while
OCPI and open-energy-tariffs allow none
([#94](https://github.com/ovarilo/open-energy-tariff-model/issues/94)).

A plan is public and a contract is private (RFC §5). OETM is not a billing engine and has no
expression language (RFC §1.2).

## Decision

### Effective bounds

1. A bound of an effective range is either a **local date**, which means the start of that date in the
   plan's zone, or an **instant** with its UTC offset. The producer writes the one its source states.
   A source that gives a date and no hour gives a date: nothing moves it to the start of a tariff day.
   A date at which a price was observed is never an effective bound.
2. A change of version and a change of calendar value stay independent. A version that starts at 00:00
   or at 10:00 prices the rest of the tariff day, whose calendar value does not change.
3. `effective.from` of a version may be absent. It then states that the prices have no start. A
   producer that only lacks the date does not use it: it writes the first date it knows and reports an
   assumption.

### Contract

4. A contract may state its `commencement`, the bound from which its terms are counted, and its
   `effective` range, over which this document holds. Without `effective.from` it holds from the
   commencement. Outside its range it prices nothing: the resolver gives a gap.
5. `revisions` date the changes of `parameters` under the same plans. Each gives a `from` and the
   **complete** parameters from then on. Nothing is inherited, so a parameter that a revision leaves
   out is unknown, and never the previous value.
6. A change of plan, such as another subscribed power, is another contract document with the same
   `commencement` and its own `effective` range. A new offer has a new commencement.

### Windows of a delivery point

7. A window of a contract may have `yearlyPeriods`, with the meaning they have in a plan. Off-peak
   hours that differ between summer and winter are windows with different periods. A date on which no
   window of the band holds is **not stated**, and gives a gap rather than a day of peak hours.
8. A contract may give the windows of **named bands** that its plan declares, such as the winter peak
   hours of a medium-voltage site. The public rule (which months, which weekdays) stays in the plan.
9. Two windows of one band never overlap on a date. A window of 00:00 to 24:00 is valid and leaves no
   peak hour. The number of off-peak hours is not checked: eight a day is a French rule that the CRE
   expects to change.

### Conditions of a plan

10. `contractAge` `{ from?, to? }` holds for a stretch of time counted from the commencement, in whole
    years (`P1Y`) or months (`P18M`), at most 9999 of them, so that every anniversary is a date that
    can be written. An anniversary that does not exist, such as 29 February, is the
    last day of its month, always counted from the commencement and not from the previous anniversary.
    It is the only condition, with the next one, that a subscription or a capacity may have.
11. A plan may declare `contractOptions`, each with its `values`, and price an element for one of them
    with `contractOption`. The contract states the customer's choice, and a revision changes it.
12. What the contract does not state is a `MISSING_CONTRACT_PARAMETER` gap, as today. A price after
    the guaranteed term that the supplier has not published is a gap too.

### Local times on a clock change

13. A window holds every instant at which the local clock shows a time inside it
    ([#71](https://github.com/ovarilo/open-energy-tariff-model/issues/71)). This needs no choice
    between two instants: a window from 02:00 starts at 03:00 on the day 02:00 is skipped, and holds
    both hours on the day 02:00 to 03:00 is repeated. These instants may be disjoint: a window from
    02:30 to 03:00 holds two half-hours on that day, an hour apart.
14. A date and a tariff day are one stretch of time, which starts once: at the first instant at which
    the local clock shows the start of the day, or a later time of the same date. A tariff day from
    02:30 starts at the first 02:30 of a repeated hour and does not start again at the second.

### Delivery

Each pull request brings the text, the schemas, the resolver and the cases of one mechanism. The model
is not merged ahead of its resolution, since a resolver that ignores a commencement or a season gives
a wrong price without a word. Importers follow, apart.

| Order | Content                                                                  | Issue    |
| ----- | ------------------------------------------------------------------------ | -------- |
| 1     | Effective bounds as dates or instants, open start                        | #21, #94 |
| 2     | Commencement, effective range and revisions of a contract, `contractAge` | #21      |
| 3     | Seasonal windows, named bands, overlapping windows                       | #20      |
| 4     | Options chosen by the customer                                           | #21      |
| 5     | Local times on a clock change                                            | #71      |
| 6     | Importers of tariff-core, EnergieID, OCPI and open-energy-tariffs        | #21, #94 |

## Check against real offers

From the [qualification records](../compatibility/qualifications.md), which quote no price.

| Offer                                                         | Representation                                                                  |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| EDF, price fixed for three years                              | One plan per price grid; elements with `contractAge` to `P3Y`; a gap afterwards |
| EDF, weekday chosen by the customer                           | `contractOptions` with three values; a contract revision when it changes        |
| TotalEnergies, fixed for three years, then announced prices   | As EDF; the announced prices are added in a new revision of the plan            |
| TotalEnergies, three bands with the site's off-peak hours     | Off-peak windows with `yearlyPeriods`; a window from 02:00 on a clock change    |
| Octopus Energy, fixed for two years, contract of one year     | `contractAge` to `P2Y`, counted from the same commencement after the renewal    |
| Mint Énergie, stated increase after one or two years          | A second element from `P1Y` or `P2Y`, for the energy and for the subscription   |
| Mint Énergie, discount on the regulated tariff for one year   | Two price formulas, before and after `P1Y`                                      |
| ENGIE, one-year term, revised at renewal                      | `contractAge` to `P1Y`; a gap until the supplier publishes the next price       |
| French regulated tariff, off-peak hours moved by the operator | A contract revision, with seasonal windows when they differ                     |

## Alternatives considered

- **Contract segments that each name a plan.** One document would hold the whole history, and a
  resolution would need several main plans, currencies and zones. Two documents with one commencement
  say the same thing, and each is resolved as today.
- **A revision that lists only what changes.** It is shorter, and a reader cannot tell a parameter that
  did not change from one the source forgot.
- **Dates relative to the contract in `effective`.** A version would then have two meanings, and the
  rule against overlapping versions could not be checked on the plan alone.
- **A separate `effective.fromTime`.** A local time may be repeated or skipped. An instant is exact, and
  it is what the sources that go below the day write.
- **Starting versions at the calendar's day start.** No document read says so, and it would move the
  subscription, which has no tariff day.
- **Making every bound an instant.** It would claim an hour that most sources do not state.
- **Two fixed lists, summer and winter.** The dates are French, and a plan already has yearly periods.
- **One plan per choice.** It works for a choice made once. It turns each change of weekday into a
  change of plan, and hides that the offer is one.
- **Conditions in an expression.** Each fact above is a date, a duration or a name. None needs one.
- **For clock changes, the earlier or the later of two instants.** A window could then end before it
  starts, and a skipped boundary would move past local times that the window holds.

## Consequences

- Existing plans and contracts keep their meaning, except a contract with overlapping off-peak
  windows, which is refused. An unchanged consumer refuses the new members, as for any addition.
- The prices of a plan with `contractAge` depend on the customer. A schedule or an OCPI tariff made from
  one is private, like the contract. The same holds for a price that depends on a revision, on the
  windows of the contract or on a choice of the customer, even when the plan itself is public.
- Not represented, and reported: a price set again from an index on each anniversary (the French
  solar contract S21), whose formula is not in the documents read; a limit on how often a choice may
  change; notice periods; the length of a contract when no price depends on it.
- A resolved schedule does not name the contract revision it used. It is private, and the plan
  elements it lists say which price applied. Replaying a schedule therefore needs the contract as it
  was used: the provenance of contract revisions is not yet something that two implementations can
  exchange or check, and no conformance case claims it.
- No source read states the hour at which a regulated French price changes. A date stays a date, and
  #21 keeps that question until a contract document answers it.
