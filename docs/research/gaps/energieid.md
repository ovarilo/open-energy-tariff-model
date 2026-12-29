# EnergieID energy-cost: gaps against OETM 0.1

Machine-readable list: [energieid.json](energieid.json). Upstream revision:
[`860a497b3e92f9c34a4673ee05df4734e2feadeb`](https://github.com/EnergieID/energy-cost/tree/860a497b3e92f9c34a4673ee05df4734e2feadeb)
(tag `v0.9.1`). Importer: [`src/importers/energieid/`](../../../src/importers/energieid/), mapping in
[docs/sources/energieid.md](../../sources/energieid.md).

| Id                | Title                                                  | Category                       | Severity |
| ----------------- | ------------------------------------------------------ | ------------------------------ | -------- |
| ENERGIEID-GAP-001 | Index-based (dynamic) energy prices                    | missing-pivot-concept          | major    |
| ENERGIEID-GAP-002 | Consumption tiers over a band period                   | missing-pivot-concept          | major    |
| ENERGIEID-GAP-003 | Capacity (demand) charges and measurement rules        | missing-pivot-concept          | major    |
| ENERGIEID-GAP-004 | Injection (feed-in) prices                             | missing-pivot-concept          | minor    |
| ENERGIEID-GAP-005 | Tax rates applied per cost column                      | missing-pivot-concept          | major    |
| ENERGIEID-GAP-006 | A bill is several tariffs: supplier, distributor, fees | missing-pivot-concept          | major    |
| ENERGIEID-GAP-007 | Versions start at an instant, not at a local date      | schema-limitation              | minor    |
| ENERGIEID-GAP-008 | Tariffs carry no time zone, currency or tax basis      | upstream-ambiguity             | minor    |
| ENERGIEID-GAP-009 | Prices stored as binary floats                         | upstream-ambiguity             | minor    |
| ENERGIEID-GAP-010 | Prices that depend on the meter type                   | missing-pivot-concept          | minor    |
| ENERGIEID-GAP-011 | Periodic charges with other periods, prorated          | schema-limitation              | minor    |
| ENERGIEID-GAP-012 | Empty `when` list; NaN falls through a schedule        | upstream-ambiguity             | minor    |
| ENERGIEID-GAP-013 | Licence of the bundled Belgian data                    | missing-source-data-or-licence | minor    |

## ENERGIEID-GAP-001 — index-based (dynamic) energy prices

An `index` formula is `constant_cost + Σ scalar × index` (`formula/index.py:18-53`), the index
being an external time series (ENTSO-E day-ahead, Synergrid profiles, Belpex averages). OETM 0.1
has no price index (Annex D, #26). The importer writes the cost type as an `ENERGY` element with
`price: null` and an `UNSUPPORTED_FEATURE` finding on `…/variable_costs`, so every span resolves
to an `UNKNOWN_PRICE` gap instead of the constant part alone. Proposal: a `PriceIndex` reference
resolved from index observations stored outside the plan, like calendar observations.

## ENERGIEID-GAP-002 — consumption tiers

`tiered` formulas price a kWh by the consumption cumulated over `band_period`, in `progressive`
or `banded` mode (`formula/tiered.py:27-54`). The federal excise in every bundled Belgian fees
file is tiered, so no Belgian contract converts fully. OETM 0.1 excludes tiers (§1.2, #89): the
importer writes a null price with a `CONSUMPTION_TIERS` finding. Tiers need consumption input,
which places their evaluation in rating unless the pivot gains a tier table.

## ENERGIEID-GAP-003 — capacity charges

The `capacity` group and `capacity_based` formulas price peak power per MW and per period,
bounded by `minimum`/`maximum`, measured by a `CapacityRule` (`capacity.py:11-19`): the Flemish
capacity tariff. No `DEMAND` dimension in 0.1 (Annex C, #88): dropped with
`POWER_BASED_CHARGE`. The per-kWh price is unaffected.

## ENERGIEID-GAP-004 — injection prices

`injection` formulas price energy fed into the grid (`tariff_version.py:49-50`). `ENERGY` is
withdrawn energy only and `FEED_IN_ENERGY` is reserved: dropped with `NON_ENERGY_DIMENSION`.
Irrelevant to EV charging, but every prosumer tariff converts `PARTIAL`.

## ENERGIEID-GAP-005 — tax rates

`Tax` versions hold a default rate and rules selecting cost columns by
`(category, cost group, cost type)` with wildcards, the most specific winning (`tax.py:33-54`);
Belgian VAT is 6 % with injection and the energy fund at 0 %. OETM 0.1 has only `priceBasis`
(§9.3, #84). The tariff importer writes `TAX_EXCLUDED` with an `ASSUMPTION`; the contract
importer refuses a contract with `taxes`. The Belgian excise and energy contribution are
`fees` *tariffs*, not taxes, upstream: they are priced, not rated.

## ENERGIEID-GAP-006 — bill composition

A `Contract` sums a supplier, a distributor and fees tariffs, each versioned on its own, chosen
from a registry by region, customer type and distributor (`contract.py:24-58`, `139-175`). An
OETM contract subscribes to one plan. Importing the supplier part alone would understate the
price, so the contract importer refuses any contract carrying more than an inline supplier and
its zone. Proposal: a contract that references several plans whose prices add, or a merge rule.

## ENERGIEID-GAP-007 — versions start at an instant

`Versioned.start` is a datetime (`versioning.py:17-21`); upstream's own test switches version at
00:30 (`tests/test_tariff.py:56-79`). OETM versions start on local dates (§8.1). The importer
refuses a start that is not local midnight in the plan's zone, including a fixed `+01:00`
offset that falls in summer time. Real bundled data starts on 1 January or 1 November at
`+01:00`, which is local midnight in Brussels.

## ENERGIEID-GAP-008 — implicit zone, currency and tax basis

A `Tariff` has no zone: time windows are read in the zone passed by the caller, the contract's
(`Contract.timezone`, default UTC, `contract.py:57`). Currency is € by README convention
(`README.md:23`). The importer requires `timeZone` (refused without it), and records `EUR` and
`TAX_EXCLUDED` as `ASSUMPTION` findings. The contract importer reads `timezone` and reports
`TIME_ZONE_DEFAULT_UTC` when it is absent or `null`, the upstream default; a present timezone that
is not a string is refused (`MALFORMED_TIME_ZONE`), never read as UTC. The tariff importer has no
such default: its `timeZone` option is required.

## ENERGIEID-GAP-009 — float prices

Prices are Python floats and bundled data shows artefacts (`152.24730000000002`,
`fluvius_imewo.yml:15`). The importer keeps the shortest round-trip lexeme exactly, scaled by
10⁻³ (`0.15224730000000002` €/kWh), and records `FLOAT_PRICES_READ_AS_SHORTEST_DECIMAL`. A
JSON lexeme that is not a shortest round-trip cannot be recovered once parsed (`20.123400000000002`
parses to `20.123400000000004`): that loss happens in the caller's JSON parser, before the
importer runs, which is the binary floating point §9.1 forbids at parsing; a decimal string input is
kept digit for digit.

## ENERGIEID-GAP-010 — meter type

`meter_type` formulas pick an entry by the meter's type, else `default`
(`formula/metertype.py:18-39`). OETM contracts have no meter type. The importer takes
`meterType` as an option and imports one plan per meter type (`METER_TYPE_SELECTED`); without it
the price is null (`MISSING_DATA`).

## ENERGIEID-GAP-011 — other periods, prorating

`periodic` takes any ISO 8601 duration and prorates the amount over shorter intervals
(`formula/periodic.py:20-50`; `tests/integration/test_tarifs.py:216-251`). Since
`0.1.0-alpha.3` (#136), `P1D`, `P1M`, `P3M`, `P6M` and `P1Y` map exactly; any other period is
dropped with `FIXED_SUBSCRIPTION_CHARGE`. The proration stays unstated: the library gives equal
shares to equal numbers of output intervals, which is neither value of §4.7.

## ENERGIEID-GAP-012 — schedule edge cases

`ScheduledFormula.when` is documented as "always when empty", but the code applies an entry
only when `when is None`; an empty list masks every instant (`formula/scheduled.py:115-128`).
`ScheduledFormulas` merges entries with `combine_first`, so a NaN from the matching entry (a
missing index value) falls through to the next entry (`scheduled.py:188-194`). OETM's
`FIRST_MATCH` takes the first matching element whatever its price. The importer refuses an empty
`when` list (null price, `PRICING_RESTRICTION`) and keeps OETM's reading for the second case,
which yields a gap, never a fallback price.

## ENERGIEID-GAP-013 — licence of bundled data

The repository is MIT. The Belgian data is derived from VREG sheets, Fluxys and Flemish and
federal publications whose reuse terms the repository does not state
(`src/energy_cost/data/be/README.md`). No upstream data file is copied; the distributor fixture
is synthetic. The two upstream example tariffs (`examples/tariffs/`) are reproduced in JSON under
the upstream MIT licence (see [fixtures/LICENSE.md](../../../fixtures/LICENSE.md)).
