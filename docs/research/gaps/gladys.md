# Gladys energy-contracts: OETM 0.1 gaps

Found while importing `contracts-v2.json` (issue #34). Machine-readable copy:
[gladys.json](gladys.json). Mapping: [docs/sources/gladys.md](../../sources/gladys.md).

Pinned revisions: energy-contracts `207bf965dc12cbd954953d8e083a462d1e9cee43`
(release `v2026-11-18-207bf96`), Gladys core
`fe3e6dc3ea96e38cfa5eb9416f08349977553e88`. Links below are at those SHAs
(`EC` = energy-contracts, `GC` = Gladys core).

No gap is a blocker: BASE, HP/HC and Tempo import with exact prices, and every
one of the 187 templates of the release has the prices of its v1 rows. All
eleven gaps are minor.

| Id             | Category                       | Severity | Gap                                                                          |
| -------------- | ------------------------------ | -------- | ---------------------------------------------------------------------------- |
| GLADYS-GAP-001 | upstream-ambiguity             | minor    | v2 prices every uncovered date at the latest prices (back-fill)              |
| GLADYS-GAP-002 | upstream-ambiguity             | minor    | A missing calendar value silently falls through to later rules or fallback   |
| GLADYS-GAP-003 | missing-source-data-or-licence | minor    | The catalogue does not carry the definition of its calendars                 |
| GLADYS-GAP-004 | missing-source-data-or-licence | minor    | v2 drops the end date of the latest price range                              |
| GLADYS-GAP-005 | upstream-ambiguity             | minor    | v2 prices are JSON binary numbers, not decimals                              |
| GLADYS-GAP-006 | missing-pivot-concept          | minor    | No pivot field for localized names, description or country                   |
| GLADYS-GAP-007 | importer-limitation            | minor    | Template inputs for amounts are refused                                      |
| GLADYS-GAP-008 | missing-pivot-concept          | minor    | Conditions beyond OETM 0.1: months, season, not_calendar, tier, power         |
| GLADYS-GAP-009 | missing-pivot-concept          | minor    | Components beyond ENERGY and SUBSCRIPTION: tax, demand, calendar prices      |
| GLADYS-GAP-010 | insufficient-normative-spec    | minor    | Subscription proration defined by Gladys, left to the biller by OETM          |
| GLADYS-GAP-011 | upstream-ambiguity             | minor    | A range without consumption price becomes a zero fallback                    |

## GLADYS-GAP-001: back-filled spans

`process-v2.js` writes the latest range as undated rules, which the Gladys
engine applies at every date no dated rule covers, and adds dated copies of the
latest fixed components over the same spans (`EC process-v2.js:57-86`,
`:168-178`; README:77-80 says "the latest subscription applies, as the latest
energy prices do"). Before the first known price, back to 1970-01-01, the
template therefore prices the latest prices, which is a default, not history.

The importer makes no version there: those dates resolve as
`NO_EFFECTIVE_VERSION`, and the report carries `EFFECTIVE_DATES`
(`UNSUPPORTED_FEATURE`) naming the spans and the dropped copies, e.g.
`subscription-1970-01-01 [1970-01-01, 2026-02-01) 15.5/MONTH`. Every v2 import
is `PARTIAL`. No spec change is proposed: OETM could express such a version, the
issue is that the source does not tell a default from data.

## GLADYS-GAP-002: missing calendar value

In Gladys a calendar condition on an absent value is false, without warning
(`GC docs/specs/energy-contracts.md:240`): a Tempo day without colour is priced
by the next matching rule or the fallback, blue off-peak, peak hours included.
The Gladys core test `fr-edf-tempo.test.js:43,54-56` expects 0.1296 for such a
day.

ETP-SEM-021 makes that span a `MISSING_CALENDAR_VALUE` gap. The importer keeps
the fallback when a known value can reach it (the core test's five-rule Tempo,
where blue off-peak is the fallback), drops it when only a missing value can
(the catalogue's six-rule Tempo), and reports `EXTERNAL_CALENDAR_DEPENDENCY`
(`UNSUPPORTED_FEATURE`) in both cases. Deliberately no spec change: a missing
calendar value is never defaulted. Filed as an upstream ambiguity, not a
missing pivot concept: the OETM behaviour is intended, the source leaves the
missing value unreported.

## GLADYS-GAP-003: calendar definitions absent

Templates reference `"tempo"`, but the catalogue's `calendars` is always empty
(`EC process-v2.js:294`); the definition (daily, Europe/Paris, day starts at
06:00, blue/white/red) lives in the Gladys core
(`GC server/lib/energy-contract/templates/internal.js:6-12`). The importer
supplies it as `FR_TEMPO` and reports `TEMPO_CALENDAR_DEFINITION`
(`ASSUMPTION`); any other key is refused (`UNKNOWN_CALENDAR`).

## GLADYS-GAP-004: latest range end dropped

The latest range becomes undated rules (`EC process-v2.js:134-146`), so its
end is lost: `alpiq-*` rows end on 2027-11-30 in v1
(`EC contracts/alpiq/peak-off-peak/contract.json:7`), their v2 templates apply
without end. The importer reports `LATEST_VERSION_RANGE` (`ASSUMPTION`) and
the latest version is open-ended, as the v2 source means.

## GLADYS-GAP-005: binary prices

Rule and fixed prices are JSON numbers (`GC tariff.schema.json:256`), rounded to
1e-6 by `rowPrice` (`EC lib/gladys/convertPriceRows.js:113-115`). The importer
writes the shortest decimal that reads back to the same double (`0.1356`,
never padded). Exact for the catalogue; a literal with more significant digits
than a double holds is already rounded by `JSON.parse`. v1 and v2 plans must be
compared numerically (`"0.2"` against `"0.2000"`).

## GLADYS-GAP-006: display metadata

Templates carry names per language, an optional description and a country
(`EC process-v2.js:271-291`). `plan.name` takes `name.en`; the rest, with the
component and input labels, is reported under the dedicated code
`DISPLAY_FIELDS_NOT_CARRIED` (`UNMAPPED_FIELD`), so a consumer can tell it from
a lost price. This alone makes a report `PARTIAL`, although
RFC §12.1 defines `LOSSLESS` by the features that matter to prices.
Proposed: optional localized names and descriptions and an ISO 3166-1 country
on `TariffPlan`, or a §12 rule that a dropped display-only field is an
`ASSUMPTION`-level finding.

## GLADYS-GAP-007: amounts from template inputs

A Gladys template may leave an amount to the user (`amount:
"{{input:subscription}}"`, `GC server/test/lib/energy-contract/tariffs/fr-peak-off-peak.test.js:14`).
The importer refuses it (`UNSUPPORTED_TEMPLATE_INPUT`). OETM could carry an
unknown price (`null`, RFC §9.4) with `MISSING_DATA`, but no contract
parameter can supply it later. Not used by the catalogue.

## GLADYS-GAP-008: conditions beyond OETM 0.1

`months`, `season`, `not_calendar`, `tier` and `power_threshold`
(`GC tariff.schema.json:125-240`) are refused (`UNSUPPORTED_CONDITION`); so is a
rule reading several calendars (ETP-SEM-026). `weekdays` maps to `daysOfWeek`.
Not used by the catalogue; they carry the non-French families of the Gladys
engine (`GC docs/specs/energy-contracts.md:172-218`).

## GLADYS-GAP-009: components beyond ENERGY and SUBSCRIPTION

`tax` (percentage over listed components), `demand` (per kW of peak) and
`price_from_calendar` (spot price with multiplier and offset)
(`GC tariff.schema.json:389`, `:260`) are refused (`UNSUPPORTED_COMPONENT`,
`UNSUPPORTED_PRICE`). OETM 0.1 has a price basis but no tax rate (§9.3), and
`DEMAND` only in Annex C (open question #88). Not used by the catalogue.

## GLADYS-GAP-010: subscription proration

Gladys spreads a fixed amount by real duration, clock-change days included
(`GC docs/specs/energy-contracts.md:246`); OETM left proration to the biller
(RFC §4.7). The amount is imported exactly; two consumers may still compute
different partial-month charges. Closed in
`0.1.0-alpha.3`: the v2 importer sets `proration: PRO_RATA` (#136).

## GLADYS-GAP-011: zero fallback for a range without energy price

`convertPriceRows` gives a range with no consumption row the fallback
`{price: 0}` (`EC lib/gladys/convertPriceRows.js:240`). In v2 that zero cannot
be told from a free tariff, so the importer refuses a zero consumption price
(`MISSING_ENERGY_PRICE`), as the v1 importer refuses the same range. Absent from the pinned
release (all 187 v1 row sets import `LOSSLESS`), so latent only.
