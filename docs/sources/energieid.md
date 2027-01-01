# EnergieID energy-cost

Importer: [`src/importers/energieid/`](../../src/importers/energieid/). Gaps:
[docs/research/gaps/energieid.md](../research/gaps/energieid.md). Earlier survey (v0.9.0):
[docs/research/energieid-energy-cost.md](../research/energieid-energy-cost.md).

## Revision and licences

- **Upstream:** https://github.com/EnergieID/energy-cost, inspected at
  `860a497b3e92f9c34a4673ee05df4734e2feadeb` (tag `v0.9.1`, 2026-12-08), exported as
  `ENERGIEID_UPSTREAM_REVISION`. Between `v0.9.0` (`52f477b`, the survey) and `v0.9.1` the
  models are unchanged: the diff touches bundled data, indexes and a pandas accessor rename in
  `formula/scheduled.py`.
- **Code licence:** MIT, « Copyright (c) 2026 EnergieID cvso ». The importer reimplements the
  model's reading in TypeScript; no upstream code runs and there is no Python dependency.
- **Bundled data** (`src/energy_cost/data/be/`): covered only by the repository's MIT licence,
  derived from VREG, Fluxys, Flemish and federal publications whose terms are not stated
  (ENERGIEID-GAP-013). Not copied here.
- **Imported plans:** `provenance.licence` is the caller's `licence` option, else
  `No licence stated by the source; no reuse right is implied` (§3.6): a user's tariff file is
  not covered by the upstream code licence.

## Input formats found

energy-cost has no exchange format of its own: its pydantic models are loaded from YAML
(`Tariff.from_yaml`) or JSON (`model_validate`), with a JSON Schema from
`model_json_schema()` (README "JSON schema and storage"). The serialisable models are:

| Model                                 | Where                            | Imported                                                       |
| ------------------------------------- | -------------------------------- | -------------------------------------------------------------- |
| `Tariff` = list of `TariffVersion`    | `tariff.py`, `tariff_version.py` | Yes: `importEnergieIdTariff`                                   |
| `Contract`                            | `contract.py:24-58`              | Inline `supplier` + `timezone` only: `importEnergieIdContract` |
| `ContractHistory`                     | `contract.py`                    | No (contract segments, #21)                                    |
| `Tax` = list of `TaxVersion`          | `tax.py:33-54`                   | No (ENERGIEID-GAP-005)                                         |
| `CapacityRule`                        | `capacity.py:11-19`              | No (ENERGIEID-GAP-003)                                         |
| Registry (`Supplier`, `RegionalData`) | `data/models.py`, `catalog.py`   | No: Python registries filled at runtime                        |

The importer reads the **JSON form** (`model_dump(mode="json")`, or a YAML file loaded as
data): the repository has no YAML parser and the importer depends only on the core and
`decimal.js`. Numbers arrive as JavaScript numbers; decimal strings are also accepted, as
pydantic's lax mode does. Formula kinds are routed exactly as `_formula_discriminator`
(`formula/formula.py:13-39`): explicit `kind`, then `bands`, `minimum`, `maximum`,
`by_meter_type`, `period`, `schedule`, `constant_cost`/`variable_costs`; a bare formula in a
cost group is `{total: formula}` (`tariff_version.py:22-26`).

## Options

| Option                                                     | Why                                                                                                                                                                                                |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `name`, `sourceId`                                   | A tariff file carries no identity; refused (`IMPORT_OPTIONS_REQUIRED`) unless non-empty strings.                                                                                                   |
| `timeZone` (required)                                      | A tariff has no zone; upstream reads windows in the contract's zone.                                                                                                                               |
| `licence`, `attribution`, `uri`, `retrievedAt`, `provider` | Provenance (§3.6); a value the schema rejects is refused (`INVALID_LICENCE_OPTION`, `INVALID_ATTRIBUTION_OPTION`, `INVALID_URI_OPTION`, `INVALID_RETRIEVED_AT_OPTION`, `INVALID_PROVIDER_OPTION`). |
| `meterType`                                                | `meter_type` formulas choose by the meter's type (`single_rate`, `night_only`); another value is refused (`METER_TYPE_UNKNOWN`).                                                                   |

`energieIdReportSource({ sourceId, licence, revision })` builds the report's `source`; it does not validate its arguments.

## Field-by-field mapping

| energy-cost                                                                                                                            | OETM 0.1                                                                                                                                                                                                                            | Status                               |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `Tariff` (list)                                                                                                                        | `TariffPlan`, `currency: EUR`, `priceBasis: TAX_EXCLUDED`, no calendar                                                                                                                                                              | LOSSLESS (two `ASSUMPTION` findings) |
| `TariffVersion.start` at local midnight                                                                                                | `versions[].effective.from`; `to` = next version's `from`; `id` = `from`                                                                                                                                                            | LOSSLESS                             |
| `TariffVersion.start` not at local midnight                                                                                            | Refused: `VERSION_START_NOT_LOCAL_MIDNIGHT`                                                                                                                                                                                         | UNSUPPORTED                          |
| Unsorted versions, `end` set                                                                                                           | Refused: `VERSIONS_NOT_ORDERED`, `VERSION_END_FORBIDDEN`                                                                                                                                                                            | UNSUPPORTED                          |
| `consumption.<cost type>` / `fixed.<cost type>`                                                                                        | One component group `<group>.<cost type>`; groups add (§7.3) as upstream's `total` (`tariff_version.py:77-79`)                                                                                                                      | LOSSLESS                             |
| `index` with `constant_cost` only (€/MWh)                                                                                              | `ENERGY` element, price × 10⁻³ exactly (€/kWh)                                                                                                                                                                                      | LOSSLESS                             |
| `index` without `constant_cost`                                                                                                        | `"0"`, upstream's default, with `DEFAULT_CONSTANT_COST` (`ASSUMPTION`)                                                                                                                                                              | LOSSLESS                             |
| `index` with `variable_costs`                                                                                                          | `ENERGY` price `null`, `OTHER` finding                                                                                                                                                                                              | PARTIAL                              |
| `scheduled`                                                                                                                            | `FIRST_MATCH` group; one element per `when` clause, in order                                                                                                                                                                        | LOSSLESS                             |
| `WhenClause.days`                                                                                                                      | `daysOfWeek` (omitted when absent: all days)                                                                                                                                                                                        | LOSSLESS                             |
| `WhenClause.start`/`end` (`end: null` = midnight)                                                                                      | `timeWindows` `[start, end)`, `24:00` for midnight; omitted for a whole day                                                                                                                                                         | LOSSLESS                             |
| Schedule entry without `when`                                                                                                          | Unconditioned element                                                                                                                                                                                                               | LOSSLESS                             |
| Clause with seconds, empty `when` or `days`, nested non-constant formula                                                               | `ENERGY` price `null`, `PRICING_RESTRICTION` finding                                                                                                                                                                                | PARTIAL                              |
| `periodic` with `P1D`/`P1M`/`P3M`/`P6M`/`P1Y`                                                                                          | `SUBSCRIPTION` `DAY`/`MONTH`/`QUARTER`/`HALF_YEAR`/`YEAR`, amount unscaled, `proration` unstated (GAP-011)                                                                                                                          | LOSSLESS                             |
| `periodic` with another period                                                                                                         | Dropped, `FIXED_SUBSCRIPTION_CHARGE` finding                                                                                                                                                                                        | PARTIAL                              |
| `meter_type` with `meterType` option                                                                                                   | The entry of that type, else `default`; `METER_TYPE_SELECTED` (`ASSUMPTION`)                                                                                                                                                        | LOSSLESS                             |
| `meter_type` without `meterType`                                                                                                       | `ENERGY` price `null`, `MISSING_DATA` finding                                                                                                                                                                                       | PARTIAL                              |
| `tiered`                                                                                                                               | `ENERGY` price `null`, `CONSUMPTION_TIERS` finding                                                                                                                                                                                  | PARTIAL                              |
| `minimum`, `maximum`, `unit_periodic`                                                                                                  | `ENERGY` price `null`, `OTHER` finding                                                                                                                                                                                              | PARTIAL                              |
| `capacity` group, `capacity_based: true`                                                                                               | Dropped, `POWER_BASED_CHARGE` finding                                                                                                                                                                                               | PARTIAL                              |
| `injection` group                                                                                                                      | As `consumption`, in groups `injection.<cost type>` with `FEED_IN_ENERGY` prices; the sign is the source's (a cost, negative when the customer is paid). A `periodic` formula there is dropped, `FIXED_SUBSCRIPTION_CHARGE` finding | LOSSLESS for a constant price        |
| Version with nothing left                                                                                                              | No version for its dates (resolution: `NO_EFFECTIVE_VERSION`), `OTHER` finding                                                                                                                                                      | PARTIAL                              |
| Unknown member of a version, of an `index`, `periodic`, `scheduled` or `meter_type` formula, or of a schedule entry                    | `UNMAPPED_FIELD` finding (upstream ignores it)                                                                                                                                                                                      | PARTIAL                              |
| `capacity_based: true` on a `periodic` charge                                                                                          | Charge kept; `OTHER` finding (upstream charges the same amount but requires a meter capacity series)                                                                                                                                | PARTIAL                              |
| Formulas nested more than 32 levels                                                                                                    | Refused: `FORMULA_TOO_DEEP`                                                                                                                                                                                                         | UNSUPPORTED                          |
| A price beyond 1e±30, or a decimal string over 64 characters                                                                           | Refused: `MALFORMED_NUMBER`                                                                                                                                                                                                         | UNSUPPORTED                          |
| `Contract.timezone` present but not a string                                                                                           | Refused: `MALFORMED_TIME_ZONE` (only an absent or `null` timezone is read as UTC)                                                                                                                                                   | UNSUPPORTED                          |
| `Contract.supplier` (one tariff) + `timezone`                                                                                          | As a tariff, in that zone; absent: the `timeZone` option (`TIME_ZONE_FROM_CALLER`), else refused `TIME_ZONE_NOT_STATED`, never UTC                                                                                                  | as the tariff                        |
| `Contract` with `distributor`, `fees`, `taxes`, registry keys, `capacity_rule`, `end`, a non-default `start`, several supplier tariffs | Refused, one `UNSUPPORTED_CONTRACT_MEMBER` per member                                                                                                                                                                               | UNSUPPORTED                          |

An unmappable **consumption** cost is never omitted: groups add, so dropping one would lower
the resolved price without a gap. It becomes an `ENERGY` element with `price: null` (§9.4), and
resolution reports `UNKNOWN_PRICE`. Capacity costs are not per-kWh
prices and are dropped with findings.

## Feature compatibility

| Feature                                          | Status                                                |
| ------------------------------------------------ | ----------------------------------------------------- |
| Flat energy price (BASE)                         | LOSSLESS                                              |
| Time-of-use by weekday and time window           | LOSSLESS                                              |
| Several cost types (energy, certificates, grid…) | LOSSLESS                                              |
| Price versions dated at local midnight           | LOSSLESS                                              |
| Daily, monthly, yearly fixed charges             | LOSSLESS                                              |
| Meter-type-dependent prices                      | LOSSLESS with `meterType`, else PARTIAL               |
| Dynamic (index) prices                           | PARTIAL (unknown price)                               |
| Consumption tiers (Belgian excise)               | PARTIAL (unknown price)                               |
| Capacity tariff (Flanders)                       | PARTIAL (dropped)                                     |
| Injection prices                                 | LOSSLESS (`FEED_IN_ENERGY`); PARTIAL when index-based |
| Other periodic charges (`P2M`…)                  | PARTIAL (dropped)                                     |
| Version starts within a day                      | UNSUPPORTED                                           |
| Taxes (VAT rates)                                | UNSUPPORTED                                           |
| Contracts combining supplier, distributor, fees  | UNSUPPORTED                                           |

## Price comparisons with upstream tests

Recorded in [`tests/importers/energieid.test.ts`](../../tests/importers/energieid.test.ts),
resolving the imported plan with `resolvePlan`; upstream tests are read, not run:

| Upstream test (at `860a497`)                                                       | Input                                       | Expected (€/MWh → €/kWh)                     |
| ---------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------- |
| `tests/test_tariff.py::test_tariff_from_yaml_supports_scheduled_formula_dict`      | `examples/tariffs/scheduled.yml`, UTC+01:00 | 2025-01-06 05:00–11:00: 0.1, 0.3 ×4, 0.15    |
| `tests/formula/test_scheduled.py::test_scheduled_formulas_support_multiple_masks`  | same schedule, UTC                          | 06:00 0.3, 10:00 0.15, 13:00 0.1, 18:00 0.15 |
| `tests/formula/test_scheduled.py::test_scheduled_formulas_first_match_wins`        | three overlapping entries, UTC              | Monday 00:00: 0.01                           |
| `tests/integration/test_tarifs.py::test_multiple_named_cost_types` (constant part) | 2.0 + 3.0 €/MWh                             | 0.005                                        |

## Belgian tariffs

- **Currency:** € only, implicit (README: « All monetary values are in € »).
- **Units:** €/MWh for consumption, scaled to €/kWh by a decimal shift (no rounding).
- **VAT:** a separate `Tax` (6 % default, 0 % for injection and the energy fund) applied by the
  contract, so tariff prices are tax-exclusive: plans are `TAX_EXCLUDED` and no rate is
  inferred (§9.3).
- **Network charges:** the distributor tariff (e.g. `fluvius_imewo.yml`) holds per-MWh
  transmission, levies and a meter-type-dependent public service fee (mapped), a yearly data
  management fee (`SUBSCRIPTION` `YEAR`) and the capacity tariff (dropped). See
  `fixtures/sources/energieid/tariff.synthetic-distributor.json`, synthetic and shaped like it.
- **Fees:** excise (tiered, unknown price) and energy contribution (flat) are fees _tariffs_,
  not taxes.

## Limitations

- No YAML input; convert with `yq -o=json` or pydantic's `model_dump(mode="json")`.
- No opt-in real-source test: the bundled data is YAML and its licence is unclear
  (ENERGIEID-GAP-013).
- DST: upstream evaluates windows at 15-minute resolution through any transition; OETM refuses a
  window boundary at a nonexistent or repeated local time (§8.7, `AMBIGUOUS_LOCAL_TIME`).
- A schedule entry whose index formula yields no value falls through upstream; here it is an
  `UNKNOWN_PRICE` gap (ENERGIEID-GAP-012).
