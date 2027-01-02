# tariff-core → OETM 0.1 mapping

Status: implemented by `src/importers/tariff-core/` (issue #62). Gaps are in
[docs/research/gaps/tariff-core.md](../research/gaps/tariff-core.md); the
earlier survey is [docs/research/tariff-core.md](../research/tariff-core.md).

|                   |                                                                                                                                                                                     |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Upstream          | https://github.com/cabberley/tariff-core                                                                                                                                            |
| Revision          | `28e9335d6dd9eecdf7fa384ceb9141db8d6a746d`, tag `2026.10.1` (`TARIFF_CORE_REVISION`, written to `ConversionReport.source.revision`)                                                 |
| Format read       | `docs/schema.md` schema v1: a `PlanVersion` as `dump_plan` writes it, or a hand-written equivalent (named schedules, `days: "weekdays"`); a `Contract` as `parse_contract` reads it |
| Software licence  | MIT (covers the code only)                                                                                                                                                          |
| Data licence      | None stated; `provenance.licence` is `LICENCE_NOT_STATED`                                                                                                                           |
| Upstream code run | None. Mapping read from `docs/schema.md`, `parse.py`, `schedule.py`, `engine/rates.py`, `engine/bill.py`, `contract.py`, `serialise.py`                                             |

## API

- `importTariffCorePlan(input, { networkTariffs? })`: one `PlanVersion`, or an
  array of versions of one `plan_id`, to one `TariffPlan`.
  `networkTariffs` are `kind: network` versions that `pass_through` versions
  name in `network_tariff_ref`.
- `importTariffCoreContract(input, options)`: one (plan, contract) pair per
  contract segment, with the segment's `catalogueRef`; the contract is `effective`
  over the segment. Nothing upstream is counted from a segment's start, so no
  `commencement` is stated.
  The result is private data (§5): never publish it.
- `tariffCoreReportSource(plan)`: the `source` of `toConversionReport`.

The module is not exported from `src/index.ts` yet (see the PR).

## Plan mapping

| tariff-core                                                              | OETM 0.1                                                                                                                                                                                                                      | Status                                                                                                                                                                                                             |
| ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `plan_id`                                                                | `plan.id`, `provenance.sourceId`                                                                                                                                                                                              | LOSSLESS; missing: refused `MISSING_PLAN_ID`                                                                                                                                                                       |
| `id` (`{plan_id}@{from}#{hash8}`)                                        | `version.id`, kept as a label, hash not verified                                                                                                                                                                              | LOSSLESS; missing: `plan_id@from`, `VERSION_ID_DERIVED` (assumption; always the case for `from_cdr` output)                                                                                                        |
| `display_name`                                                           | `name` (latest version)                                                                                                                                                                                                       | LOSSLESS; missing: plan id, `NAME_FROM_PLAN_ID` (assumption)                                                                                                                                                       |
| `supplier {id, name}`                                                    | `provider`                                                                                                                                                                                                                    | LOSSLESS                                                                                                                                                                                                           |
| `commodity`                                                              | electricity only                                                                                                                                                                                                              | gas, water: refused `UNSUPPORTED_COMMODITY`                                                                                                                                                                        |
| `kind`                                                                   | retail or network; must agree across versions                                                                                                                                                                                 | LOSSLESS                                                                                                                                                                                                           |
| `currency`                                                               | `currency`                                                                                                                                                                                                                    | LOSSLESS; missing: refused                                                                                                                                                                                         |
| `timezone`                                                               | `timeZone`                                                                                                                                                                                                                    | LOSSLESS; missing or not an IANA name: refused                                                                                                                                                                     |
| `tax.inclusive`                                                          | `priceBasis`                                                                                                                                                                                                                  | LOSSLESS; missing: refused `PRICE_BASIS_NOT_STATED` (§9.3 forbids assuming)                                                                                                                                        |
| `tax.rate`                                                               | `provenance.notes` (informational upstream)                                                                                                                                                                                   | LOSSLESS                                                                                                                                                                                                           |
| `effective {from, to}`                                                   | `effective`, half-open in both                                                                                                                                                                                                | LOSSLESS; `from` missing: refused                                                                                                                                                                                  |
| `time_basis: market_standard`                                            | not carried                                                                                                                                                                                                                   | PARTIAL (`UNMAPPED_FIELD`)                                                                                                                                                                                         |
| `holidays.treatment`                                                     | `as_weekend`: `publicHoliday` conditions on the calendar `holidays.calendar` (`publicHolidayCalendarId`), only when a price selects weekdays; `none`: nothing                                                                 | LOSSLESS, see below; `own_schedule` with weekday-selective prices: refused `HOLIDAY_TREATMENT`; no calendar: refused `HOLIDAY_CALENDAR_NOT_STATED`; two calendars in one plan: refused `SEVERAL_HOLIDAY_CALENDARS` |
| `seasons` + `season` on a component                                      | `yearlyPeriods` condition on a `usage` component; `{months}` is read like `{from, to}`                                                                                                                                        | LOSSLESS; on a `fixed` component: refused `SEASONAL_COMPONENT` (a subscription has no condition); seasons that share dates: refused `OVERLAPPING_SEASONS`                                                          |
| `schedules` (named) and inline `schedule`                                | `daysOfWeek` + `timeWindows` conditions                                                                                                                                                                                       | LOSSLESS, see below; empty schedule or `days: []`: refused `EMPTY_SCHEDULE`                                                                                                                                        |
| `region.country`, `region.network`, `customer_type`                      | `applicability` (RFC §4.10) and `provenance.notes` verbatim. A `zone`, an unknown customer type, versions that differ and a restriction of a network tariff become `OTHER` criteria, with the finding `APPLICABILITY_AS_TEXT` | LOSSLESS (no price effect)                                                                                                                                                                                         |
| `region`, `customer_type`, `bundle_id`, `billing`, `confidence`, `notes` | `provenance.notes`                                                                                                                                                                                                            | LOSSLESS (no price effect)                                                                                                                                                                                         |
| `partial`, `unmapped_features`                                           | `UPSTREAM_PARTIAL` / `UPSTREAM_UNMAPPED_FEATURE` (`MISSING_DATA`)                                                                                                                                                             | PARTIAL                                                                                                                                                                                                            |
| `source {url, retrieved_at, …}`                                          | latest version's `url` → `uri`, `retrieved_at` → `retrievedAt`; every source → notes; never `publishedAt` (§8.4)                                                                                                              | LOSSLESS                                                                                                                                                                                                           |

### Components

| Component                                              | OETM 0.1                                                                                                              | Status                                                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `usage`, import, `general`, fixed `rate`               | `ENERGY` element in group `energy` (`FIRST_MATCH`)                                                                    | LOSSLESS                                                                                          |
| `usage` with `stack: true`                             | `ENERGY` element in group `energy-stack` (`SUM`)                                                                      | LOSSLESS                                                                                          |
| `quantity_unit` `Wh`/`MWh`                             | price converted exactly to per kWh (no 20-digit rounding)                                                             | LOSSLESS                                                                                          |
| `usage` with `blocks`                                  | `price: null`                                                                                                         | PARTIAL (`CONSUMPTION_TIERS`)                                                                     |
| `usage` with a `RateSource` rate                       | `price: null`                                                                                                         | PARTIAL (`OTHER`, Annex D)                                                                        |
| `usage` without rate or blocks                         | `price: null`                                                                                                         | PARTIAL (`MISSING_DATA`)                                                                          |
| `usage` on `controlled_load_*`                         | dropped                                                                                                               | PARTIAL (`OTHER`)                                                                                 |
| `usage` export                                         | `FEED_IN_ENERGY` element in group `feed-in` (`FIRST_MATCH`), or `feed-in-stack` (`SUM`) with `stack: true`; same sign | as import usage, seasons and holidays included: what refuses an import rate refuses an export one |
| `usage` with derived `quantity`                        | —                                                                                                                     | refused                                                                                           |
| `fixed` `per_day`/`per_month`/`per_quarter`/`per_year` | `SUBSCRIPTION` `DAY`/`MONTH`/`QUARTER`/`YEAR` in group `fixed` (`SUM`)                                                | LOSSLESS; on a controlled-load register: `REGISTER_CHARGE_AS_SUBSCRIPTION` (assumption)           |
| `demand`                                               | dropped                                                                                                               | PARTIAL (`POWER_BASED_CHARGE`)                                                                    |
| `discount`                                             | dropped; prices stay undiscounted                                                                                     | PARTIAL (`OTHER`)                                                                                 |
| `incentive`                                            | `provenance.notes` (never billed upstream)                                                                            | LOSSLESS                                                                                          |

**Precedence.** Upstream `select_component` (`engine/rates.py` L48-84) keeps
the component with the greatest `(has_schedule, has_season)`, the first one on
ties. The `energy` group follows that order under `FIRST_MATCH`: scheduled
components first, seasonal before year-round ones in each half, then document order.

**Public holidays.** With `as_weekend`, upstream reads a holiday as a Saturday
(`schedule.py` `_weekday`). A weekday whose hours differ from those of a
Saturday gets one element for holidays and one for other dates; a date the
holiday calendar does not cover is a gap, never an ordinary day.

A window that runs past midnight belongs to the day it starts on
(`schedule.py`, `matches_schedule`), so after a holiday its last hours are those
of a Saturday window. No OETM condition reads the holiday of the day before. When
every day runs on to the same hour, nothing depends on it; otherwise the version
is refused (`HOLIDAY_WINDOW_AFTER_MIDNIGHT`) rather than given a price that may be
wrong. The pinned engine is no reference for these hours: `holiday_dates` starts at
the date being priced (`engine/rates.py` L132, `engine/bill.py` L530), so a lookup
after midnight misses the holiday of the day before, while a lookahead that
started on that day finds it.

**Windows.** A window `{days, time: [s, e]}` is half-open; `s == e` is the
whole day and `24:00` ends the day. A window wrapping midnight belongs to the
day it starts on (`schedule.py` L87-93). A schedule matches when any of its
windows matches, so the importer merges the windows day by day and gives one
element per set of weekdays sharing the same minutes: no two elements of a
component match the same instant, and a stacked component in the `SUM` group
is added once even where its windows overlap. `22:00-07:00` on Monday-Friday
becomes `22:00-24:00` on Monday, `00:00-07:00` and `22:00-24:00` on
Tuesday-Friday, and `00:00-07:00` on Saturday. Seven days with the same minutes
give no `daysOfWeek`, a whole day no `timeWindows`.

**No match.** Upstream bills nothing for an interval no component selects
(`bill.py` L507, L560). OETM makes it a `NO_APPLICABLE_COMPONENT` gap (§7.2): a
plan whose schedules do not cover the week resolves with gaps, never with free
energy.

## Versions and history

Versions of one `plan_id` must agree on currency, zone, tax basis and kind
(`PLAN_HEADER_CHANGES` otherwise). Ordered by `effective.from`:

| Case                                                                    | Result                                                      |
| ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| Identical harvests (content equal without `id`, `source`, `confidence`) | one version                                                 |
| Same content, one open-ended and one closed                             | closed one kept, `VERSION_CLOSED_BY_LATER_HARVEST`, PARTIAL |
| Same date, different prices (a correction)                              | refused `CONFLICTING_VERSIONS`                              |
| Open-ended version followed by a later one                              | ends at the next `from`, `IMPLICIT_VERSION_END`, PARTIAL    |
| A closed version ending after the next starts                           | refused `OVERLAPPING_VERSIONS`                              |

## Network tariffs

A `pass_through` version (rates without network charges) is split at every
boundary of the matching network versions. Over a range covered by one, the
network's groups are added with ids prefixed `network-` and
`NETWORK_TARIFF_ADDED` (assumption) is reported; over a range with none, a group
`network-energy` with `price: null` is added (`MISSING_DATA`), so resolution
gives `UNKNOWN_PRICE` instead of an underpriced schedule. Split versions are
named `<version id>~<from>`. A supplied network version that no range uses is
reported as `NETWORK_TARIFF_UNUSED` (assumption; it prices nothing, so the
import stays `LOSSLESS`).

## Contracts

| tariff-core             | OETM 0.1                                                                      | Status                                                         |
| ----------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `segments[].plan`       | `segments[].plan` through the plan mapping                                    | as above                                                       |
| `segments[].from`, `to` | `segments[].contract.effective`                                               | LOSSLESS                                                       |
| date-time bound         | local date at the start of a day, else the instant with its offset            | LOSSLESS; with seconds refused `SEGMENT_BOUND_NOT_ON_A_MINUTE` |
| `catalogue_ref`         | `segments[].catalogueRef`                                                     | LOSSLESS                                                       |
| `overrides`             | not applied (upstream never applies them)                                     | PARTIAL (`OTHER`)                                              |
| overlapping segments    | —                                                                             | refused `OVERLAPPING_SEGMENTS`                                 |
| `meters` in Wh/kWh/MWh  | nothing needed                                                                | LOSSLESS; other units `UNMAPPED_FIELD`                         |
| `conversions`           | not carried                                                                   | PARTIAL (`UNMAPPED_FIELD`)                                     |
| —                       | `contract` `{ tariffPlanId: plan.id, effective, parameters: {} }` per segment | tariff-core has no subscribed power                            |

## Comparison with upstream expectations

`tests/importers/tariff-core.test.ts` reproduces `test_origin_ergon_daily_bill_matches_golden_numbers`
(`tests/test_bill.py` L31-80): a synthetic plan shaped like the `from_cdr` output
for `tests/fixtures/plans/cdr/ORI1161031MRE3@EME.json`, resolved for
2026-10-07 in Australia/Brisbane with 0.25 kWh per half-hour, gives peak
0.923875, day 0.420725, night 1.593690 and a daily supply of 1.42482, the
golden amounts; adding the golden controlled-load line (not carried) gives the
golden total 4.969030. The segment-split bill (`test_bill.py` L281-318) cannot
be compared (GAP-007).

The gated `bun run test:tariff-core-release` (`TARIFF_CORE_PLAN_JSON` set to a
downloaded `src/tariff_core/data/origin_ergon.json`, SHA-256 checked) imports the
packaged sample: PARTIAL (two controlled loads), schema- and
semantics-valid, and a whole day resolves at 0.36955 / 0.2895 / 0.229 without gaps.

## Limitations

- A JSON number is read as the shortest decimal that reads back to it, with
  the `ASSUMPTION` `DECIMAL_FROM_JSON_NUMBER` once per import (RFC §9.1):
  digits the parser already dropped cannot be recovered. A decimal outside 1e±30 or with more than 30 decimal places is refused, in
  any notation, plain digits included.
- The upstream content hash is not recomputed or verified.
- YAML input is not read; parse it to JSON first.
