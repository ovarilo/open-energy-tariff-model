# EnergieID energy-cost

- **Source:** https://github.com/EnergieID/energy-cost (default branch `main`)
- **Inspected SHA:** `52f477b1e78ea37a20c487bf604e0e61148653d0` (commit 2026-11-03). Latest release: `v0.9.0`, published 2026-11-03.
- **Date of inspection:** 2026-11-30
- **Software licence:** MIT ("Copyright (c) 2026 EnergieID cvso", `LICENSE`).
- **Dataset licence:** none is stated separately from the code licence. The bundled Belgian data under `src/energy_cost/data/be/` is covered only by the repository's MIT licence. Its sources are listed in `src/energy_cost/data/be/README.md`; the terms of those sources were not examined. The sources are:
  - VREG distribution-tariff Excel sheets;
  - Fluxys;
  - Flemish and federal fee pages;
  - Synergrid profiles.

  Day-ahead prices come at runtime from ENTSO-E through the `entsoe` client and need an API key (`index/entsoe_day_ahead_index.py:5,33-36`).

## What it is

`energy-cost` is a Python 3.11+ library (pydantic and pandas, published to PyPI as `energy-cost`). It computes an energy bill from a metered time series. Its model has four layers:

- **`Contract`** (`contract.py:24-58`). A contract is made of four parts plus `timezone`: `supplier`, `distributor`, `fees` and `taxes`. `supplier` and `distributor` are `Tariff` objects, and so are `fees`.
- **`Contract` optional keys.** A contract may instead give keys that resolve against a registry: `region`, `connection_type`, `customer_type`, `distributor_key`, `supplier_key` and `product_key`.
- **`Tariff`.** A tariff is a list of `TariffVersion`. Each version has the formula groups `consumption`, `injection`, `capacity` and `fixed` (`tariff_version.py:35-56`). The formula kinds are:
  - `index`: a constant plus scaled indexes;
  - `scheduled`: weekday and time windows;
  - `tiered`: bands per period;
  - `periodic`;
  - `unit_periodic`;
  - `meter_type`;
  - `minimum`/`maximum` (`formula/minmax.py`).
- **`Tax`.** Taxes are versioned rates per (group, kind, cost-type) column (`tax.py:114`, `data/be/electricity/taxes.yml`).

The format is YAML or JSON, validated by pydantic, and a JSON schema is available through `model_json_schema()` (README "JSON schema and storage"). Units are fixed: « all consumption based costs are in €/MWh, all energy values are in MWh. All monetary values are in €. » (README).

Excerpt from `examples/tariffs/scheduled.yml`, the time-of-use form:

```yaml
- start: 2025-01-01T00:00:00+01:00
  consumption:
    schedule:
      - when:
          - days: [monday, tuesday, wednesday, thursday, friday]
            start: "06:00:00"
            end: "10:00:00"
        formula:
          constant_cost: 300.0
      - formula:
          constant_cost: 100.0 # formula valid at all times not covered by the previous definitions
```

## Evaluation

| Criterion | Finding |
|---|---|
| Supplier and offer identities | `supplier_key` and `product_key` look up `Supplier.products: dict[str, Tariff]` (`data/models.py:29-35`). **No supplier data ships**: the registry is filled by the user (`catalog.py`). Distributors are keyed per region (`fluvius_imewo`, …). |
| Public offers vs subscribed contracts | `Supplier.products` holds offers; `Contract` / `ContractHistory` holds a customer's contract. Both concepts exist. |
| Immutable versions | Versions are a list ordered by `start`. They carry no id or hash and no immutability marker. |
| Effective vs publication dates | Effective dates only. `TariffVersion` **forbids `end`**, with the error « TariffVersion does not support an end date; It always applies until the next version starts » (`tariff_version.py:38-47`). A `Contract` may carry an `end`, and a gap between contracts produces no cost (`examples/contracts/history_with_gap.yml`). There is no publication date. |
| Historical contracts | Yes: `ContractHistory` is a list of contracts with `start`/`end`. Tariff history is expressed as versions. |
| Fixed vs variable | Both: `constant_cost` plus `variable_costs: [{index, scalar}]` (`formula/index.py:18-53`, `examples/tariffs/dynamic.yml`). |
| Time-of-use | `scheduled` formula. `WhenClause` has `days` (weekday names), `start` (inclusive) and `end` (exclusive; empty means midnight). The first matching entry wins (`formula/scheduled.py:68-80`). |
| Seasonal | No month or season condition. A grep for `holiday`, `season`, `calendar` and `month` in the condition code found only resolution arithmetic. A seasonal change can be expressed only as a new version. |
| External categorical calendars (Tempo/EJP) | **None.** There is no calendar or day-category input; `WhenClause` knows only weekdays and times. |
| Dynamic market prices | Yes: the `Index` abstraction includes the ENTSO-E day-ahead index, a cached index, a dataframe index and Synergrid load-profile indexes (`index/`). A sample EPEX CSV is in `data/be/`. |
| Subscription charges | `fixed` group with a `periodic` formula: `period` (ISO duration, e.g. `P1M`) and `constant_cost` (`formula/periodic.py:20-30`). |
| Power-dependent | `capacity` group, with `capacity_based: true` and `unit_periodic` for €/MW/period, plus `capacity_rule` (`measurement_period`, `billing_period`) for the Flemish capacity tariff (`capacity.py`, `examples/contracts/inline_full.yml`). There is no subscribed-power (kVA) grid. |
| Consumption tiers | `tiered` formula: `band_period` and `bands: [{up_to, formula}]` in MWh (`examples/tariffs/periodic_tiered.yml`). |
| Taxes and network charges | First-class. The distributor tariff covers transmission, levies and data management (e.g. `data/be/flanders/electricity/distributors/fluvius_imewo.yml`). Fees are a separate tariff. Taxes are versioned percentages with wildcard column selectors, e.g. `default: 0.06` with injection set to 0. |
| Import/export (injection) | Yes: a separate `injection` group, and negative costs are allowed (`examples/tariffs/injection.yml`, `inline_full.yml`). |
| Currency and decimal precision | Euro only, implicit; there is no currency field. Values are Python `float` (e.g. `constant_cost: 152.24730000000002` in `fluvius_imewo.yml`). Energy unit is €/MWh. |
| Time zones and DST | A contract carries an IANA `timezone` (default UTC). README: « every method that takes timestamps as input also takes a timezone as input. All timestamps will be aligned to this timezone ». Version `start` values are timezone-aware datetimes (`2025-01-01T00:00:00+01:00`). |
| Missing or provisional data | NaN propagates. `sum_frames` keeps NaN when any frame is NaN for a timestamp (`versioning.py:102-106`). A period between contracts yields no cost. There is no provisional flag. |
| Provenance and licensing | Data sources are listed in `data/be/README.md`; each tariff file carries no per-file source or URL. Licence: MIT (code and bundled data alike). |
| Import/export capabilities | Import: YAML/JSON (`from_yaml`), and parsers for the VREG Excel sheets (`parse_distributors.py`). Export: pandas cost frames; JSON schema for forms. No tariff exchange format (e.g. OCPI). |
| Governance and activity | Created 2026-03-10; last push 2026-11-03; releases v0.8.4–v0.9.0 in Oct–Nov 2026. Contributors: jorg-vr 397 commits, dependabot 58, two others with 1 each. 2 stars, 5 open issues. Effectively a single maintainer at EnergieID. |

## Relevance to French BASE, HP/HC and Tempo

- **BASE.** Representable: an `index` formula with `constant_cost` plus a `fixed` `periodic` `P1M`, priced in €/MWh.
- **HP/HC.** Representable with `scheduled` when the hours are fixed. There is no notion of meter-specific off-peak slots as an input.
- **Tempo and EJP.** Not representable. They would need an external day-category calendar, and the library has none. No French data ships.
