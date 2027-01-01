# 0008. Price scope, composed plans and stated VAT rates

## Status

Accepted (experimental phase), 2027-01-01. Follows
[0001](0001-rfc-first-energy-tariff-pivot.md) and
[0003](0003-etp-draft-revision-policy.md).

## Context

A household bill sums prices set by several parties. In France, the supplier, the network
(TURPE) and the state each publish their part and change it on their own dates; Denmark, Belgium,
Germany and Ontario work in similar ways. Until now a plan could hold the three parts as groups of
one version, but nothing said which parts a plan priced, so a supply-only 0.12 per kWh read like a
full price. Nothing added the plan of a supplier to the plan of a network either: the network prices
had to be copied into every version of every offer
([#133](https://github.com/ovarilo/open-energy-tariff-model/issues/133)).

Sources also state VAT rates, per price for OCPI, and the plan had no place for them
([#84](https://github.com/ovarilo/open-energy-tariff-model/issues/84)).

## Decision

1. A plan may state its `priceScope`: a list among `SUPPLY`, `TRANSMISSION`, `DISTRIBUTION`,
   `METERING` and `LEVIES`. A part is listed only when it is covered in full. Absent means unknown,
   never the whole bill.
2. Composition belongs to the contract: `complementaryPlanIds` names the other plans of the
   delivery point. Each keeps its own versions, and their groups add, as the groups of one version
   do (RFC §7.3, §7.6). A plan with no version on a date makes a gap, never a smaller price.
3. Plans compose only when nothing has to be guessed: same currency, time zone and price basis, a
   stated scope on each, and no part priced twice.
4. A price component may carry `vatRatePercent`, as its source states it. The resolver copies it.
   It never converts a price, and the basis of the plan still says how the price reads.
5. The resolved schedule keeps the origin of every amount: plan, version, element and VAT rate.

OETM still computes no amount due and holds no catalogue of network tariffs.

## Alternatives considered

- **An enumeration such as `SUPPLY_ONLY`, `NETWORK_ONLY` and `ALL_IN`.** It cannot say that
  metering is billed apart, nor that a price includes the network but not the levies, and two
  values cannot be added to know what a composed price covers.
- **An origin on each component group.** It describes a plan that already holds every part, and
  says nothing of a part that is missing, which is the case that misleads.
- **A plan that includes another plan.** The network plan depends on the area and the power of the
  delivery point, not on the offer. The supplier's plan would become one plan per area, and public
  data would change with a private fact.
- **Reading plans without a scope as complementary.** An all-in price would be charged twice with no
  warning.
- **One VAT rate per plan.** France taxed the subscription and the energy at different rates until
  2025, and OCPI states a rate per component.
- **Converting prices between bases with the stated rate.** The result is not a price the source
  published, and rounding would differ from the supplier's own list. An exporter may do it and says so.
- **A rate for every levy.** Some levies are amounts per kWh, which a plan already holds. Others are
  a percentage of another charge, such as the French CTA on the fixed part of the network tariff;
  computing them is billing, so the plan carries the amount when the source publishes it.

## Consequences

- Supplier offers, network tariffs and levies are published once each, and a change of one needs no
  new version of the others.
- An importer that knows its source is supply-only says so in the plan instead of reporting a loss.
- A part that is covered only partly cannot be stated, and a plan without a scope cannot be
  composed. Two levies published apart are put in one levy plan, one group each.
- Plans resolved together read one calendar at most (ETP-SEM-026). A Tempo offer composes with a
  network plan that reads no calendar, not with one that reads another.
- Plans and contracts that use the new members are refused by a consumer of an earlier revision;
  documents without them keep their meaning.
- Plans compose for one direction of energy at a time. A network plan that prices only consumption
  says nothing about injection, so a feed-in schedule leaves its scope out instead of reading zero.
