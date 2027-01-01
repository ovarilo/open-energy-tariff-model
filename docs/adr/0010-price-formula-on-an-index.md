# 0010. A fixed price formula on an observed index

## Status

Accepted (experimental phase), 2027-01-01. Follows
[0001](0001-rfc-first-energy-tariff-pivot.md) and
[0009](0009-price-index-observations.md).

## Context

Many offers state their price relative to another one: a day-ahead price plus a margin, a monthly
average times a factor, a regulated tariff less 11 %
([#26](https://github.com/ovarilo/open-energy-tariff-model/issues/26)). Until now a producer wrote
the price of the day, or `null`. The link was lost, and so was every price after the last one
published.

The formulas found in supplier documents, listed in RFC §4.7.3, have one shape: a constant, plus a
factor times an index, sometimes with a floor or a cap on the price of a kWh. What varies is the index:
hourly, averaged over a month, weighted by a load profile, by region.

OETM does not bill. A formula must give the price of a kWh or of a subscription from data that can be
named, and nothing that depends on what the customer consumed.

## Decision

1. `priceFormula` replaces `price` in an `ENERGY`, `FEED_IN_ENERGY` or `SUBSCRIPTION` component:
   `constant`, `terms` of `{ indexId, factor }`, and an optional `minimum` and `maximum`. There is no
   other operation.
2. `indexId` is the `index.id` of price index snapshots. A regulated tariff is an index like a market
   price.
3. The index has the currency, the tax basis and the unit of the price, or the request is refused
   (ETP-SEM-077). The one conversion is from MWh to kWh: a division by 1000, which is exact.
4. Only a `CONFIRMED` value gives a price, unless the caller asks for the planning view (RFC §6.5.5). Without one the span is a `MISSING_INDEX_VALUE` gap, or a
   subscription of unknown price. No value is carried forward.
5. The resolved schedule gives, for each price from a formula, every value read and the snapshot it
   comes from, and lists every snapshot it was resolved from. A snapshot that gave no price counts too:
   it may have withdrawn one, and a replay without it would bring the earlier price back. The caller says when the values are
   used: an expired one is not a current price, and the schedule keeps that instant.
6. Selecting the price stays separate from the formula: time windows, seasons and calendars choose the
   component, as for any price.

This completes the rule of RFC §9.5 on discounts
([#140](https://github.com/ovarilo/open-energy-tariff-model/issues/140)) and does not change it: OETM
has no relative price until the source says which price the discount applies to. When it does, that
price is an index and the discount is a factor.

## Alternatives considered

- **An expression language.** It would cover any formula, and every consumer would have to run one. No
  formula we found needs it.
- **A reference to another OETM plan**, for offers indexed on a regulated tariff. Two plans rarely cut
  time in the same way, and the consumer would need the whole other plan and the rule that pairs the
  prices. An index per price of the regulated tariff says the pairing.
- **Declaring the indexes at the level of the plan**, with their unit and zone. The snapshot already
  states them, and two definitions could contradict each other.
- **Factors that convert units**, such as 0.102 from EUR/MWh to cents. They are short and easy to
  misread: the same factor means something else when the index changes unit.
- **Converting taxes.** A plan with taxes on an index without them would need a rate, and a rule on
  which part it applies to. The plan states its prices before tax, and its `vatRatePercent`.
- **Keeping the last value** of a regulated tariff until the next one. It is right most of the time and
  wrong on the day that matters. The source states how long a value holds.
- **Naming only the snapshots that gave a price**, or the withdrawal behind each gap. The first loses
  withdrawals. The second needs a reference on gaps, on unknown subscriptions and on values that a
  later statement cut, where one list for the schedule is enough.
- **Leaving `minimum` and `maximum` out.** They are published as part of the price of a kWh, and a
  consumer that ignored them would give a wrong price.

## Consequences

- A dynamic schedule is a function of a plan, a period and a list of snapshots. Given the same ones,
  it is the same schedule, byte for byte.
- A plan cannot state its prices with taxes when its index excludes them. Offers published with taxes
  have to be written before tax.
- Not expressible, and reported: a factor that depends on the sign of the index, a floor or a cap over a
  billing period, a rounding of the result, and a price set again on each anniversary of the contract
  ([#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21)).
- An OCPI export freezes the values and reports each index as `EXTERNAL_INDEX_DEPENDENCY`. It refuses a
  date on which the clock goes back when the repeated hour has two prices, since OCPI restricts
  prices by local time.
- Prices from forecasts
  ([#184](https://github.com/ovarilo/open-energy-tariff-model/issues/184)) are used through the planning view only. The schedule names the view, and each price and
  subscription that derives from an estimate says so; whoever bills or exports refuses it.
- The importers that read index formulas, EnergieID and mako, still report them.
