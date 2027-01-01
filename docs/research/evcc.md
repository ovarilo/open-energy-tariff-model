# evcc

| | |
|---|---|
| Source | https://github.com/evcc-io/evcc |
| Inspected and run | tag `0.322.0`, built from source with `-tags release` |
| Date | 2027-01-01 |
| Software licence | MIT (`LICENSE`); no evcc code is copied here |

evcc charges cars when energy is cheap. This note answers
[#190](https://github.com/ovarilo/open-energy-tariff-model/issues/190): can it read an OETM
resolved schedule as it is, without a fork?

**Conditional go**: as an interoperability format, for confirmed prices, while the address that
serves them answers. evcc reads the schedule over HTTP with its `custom` tariff, and held the
expected prices in every case below.

It is not a go for a setup that must stop when prices are no longer confirmed. After a failed
refresh, evcc keeps planning with the last rates it read (see [Failed refresh](#failed-refresh)).
Forecast prices are refused for now (see [Estimates](#estimates)).

## Try it

```sh
mise exec -- bun run evcc:demo                       # synthetic Tempo plan, invented colours
mise exec -- bun run evcc:demo -- --tomorrow-unknown # the rates stop where the colour is unknown
scripts/evcc/build.sh /tmp/evcc                      # needs Go; builds the pinned 0.322.0 commit
EVCC_BIN=/tmp/evcc mise exec -- bun run test:evcc
```

The demo listens on 127.0.0.1 and prints the `tariffs` section to put in `evcc.yaml`. The adapter
is `scripts/evcc/rates.ts`. It is a prototype, outside the npm package.

The `evcc` workflow runs `test:evcc` every week, on demand, and on a pull request that changes the
evcc files, `src/domain` or `src/resolution`. The main CI skips that suite. To move to another
evcc, change the version and the commit in `scripts/evcc/build.sh`, then check the findings below
again.

## Mapping

| OETM resolved schedule | evcc | Handling |
|---|---|---|
| `intervals[].start`, `end` | `start`, `end` | Same half-open instants, written in UTC; equal neighbours are joined |
| `pricePerKwh` | `value`, a float64 | evcc rounds the float64 to 6 decimals (`tariff/embed.go`, `totalPrice`): `PRICE_PRECISION` states the number it ends up with and the difference |
| `currency` | `tariffs.currency` | Not in the rates: written in the configuration |
| `dimension` | `grid` or `feedin` tariff | Same. Negative and zero prices pass |
| `priceBasis`, `priceScope` | none | `TAXES`, `PRICE_SCOPE` findings |
| Subscriptions, power prices, credits | none | One finding each, never spread over the kWh |
| `gaps` | none | The rates stop at the first one: `MISSING_DATA` |
| Price change off a quarter of an hour | none | Refused: evcc cuts a rate down to whole slots of 15 minutes (`tariff/slots.go`) |

`charges`, `chargesZones`, `tax` and `formula` must stay out of the evcc configuration. evcc
applies them to every rate it reads, so a tax-included price would be taxed twice.

## A hole is free energy

evcc 0.322.0 looks for the cheapest continuous window by adding the cost of the slots it has
(`core/planner/helper.go`, `windowCost`). A missing slot adds nothing. We ran its planner on 24
hours at 0.20, with 0.15 for the first four hours, for 4 hours of charging:

| Rates | Window chosen |
|---|---|
| Complete | 00:00 to 04:00, the cheapest |
| 10:00 to 12:00 missing | 09:45 to 13:45, across the hole |

So an unknown price must not be a hole between two rates. The adapter stops at the first gap, even
when later prices are known. A forecast that ends early is safe: evcc plans within it, or waits
when enough time is left after it.

## Estimates

A rate may carry `estimate: true`. evcc 0.322.0 passes it on to its user interface
(`core/site_tariffs.go`), but the planner never reads it. In the same test, an estimated 0.10 at
the end of the day won over a published 0.15.

Setting the flag is therefore not enough to keep forecasts apart. The adapter only serves confirmed
prices, and refuses a schedule that holds an estimate, in a price or in a subscription (`priceStatus`, ETP-SEM-062).
It also refuses a price that only the ranking of its sources selects, unless its caller accepts it
(ETP-SEM-065), and reports the other disputed prices. A schedule made
from the planning view (RFC §6.5.5) should be a separate address that the user chooses, with the
flag set. The adapter does not serve it yet.

## Checked against evcc 0.322.0

`tests/integration/evcc.test.ts` starts evcc, lets it fetch the rates and compares each slot of its
`/api/tariff` answer with the schedule:

- Tempo over the next two clock changes, one of each kind, with a price change the day after: one
  price for each of the 284 or 292 quarters of an hour;
- negative, zero and 7-decimal feed-in prices;
- an unknown Tempo day followed by a known one: no rate from the unknown day on;
- prices next to a rounding midpoint, which the conversion to float64 moves onto it;
- a failed refresh, then a corrected price, then a schedule that ends earlier;
- an index-based price over each clock change, as it is published, completed and corrected.

### Index-based prices

`tests/scripts/evcc-indexed.test.ts` follows an invented offer, 1.02 times a market price per
quarter of an hour plus 0.01, through three stored snapshots. The adapter did not change.

| Snapshot | What evcc is given |
|---|---|
| The first day is published, the second one forecast | The first day only, though the forecast is far cheaper |
| The second day is published without one quarter | Everything up to the missing quarter |
| That quarter arrives, and one price is corrected | Both days, with the new price |

A schedule resolved from the planning view, which uses the forecast, is refused.

Resolving again at a past instant gives the same rates, byte for byte: with the snapshots retrieved
since, in any order, or with only those the schedule names. The bytes are pinned in the test. No
amount due is computed: evcc gets prices per kWh, and what they leave out is reported.

## Failed refresh

evcc fetches the rates every hour by default. When the address answers with an error, or not at
all:

- evcc keeps the last rates. Its API stops giving them after two intervals, two hours by default;
- the planner goes on using them, as far as they reach (`core/planner/planner.go`, read in the
  code, not run).

So a price that is withdrawn or corrected stays in use until evcc reads a new answer. The demo
answers 503 when the first price is unknown, which has the same effect. Stopping the rates at the
first gap protects an answer that arrives, not a refresh that fails.

The next successful answer does correct and withdraw: it replaces every rate from its first instant
on. An empty list does not, because evcc then keeps the rates it has (`tariff/helper.go`,
`mergeAfter`, read in the code).

## What is left

- A real index source: every index price here is invented, and no provider retrieves one yet.
- A way to withdraw every price, for example when today's becomes unknown after a correction. evcc
  has none for a custom tariff, so this must be settled before any unattended use.
- Whether the adapter becomes an exporter of the package.
- A possible upstream proposal: make the planner skip windows that contain a hole. Nothing has been
  sent to evcc.
