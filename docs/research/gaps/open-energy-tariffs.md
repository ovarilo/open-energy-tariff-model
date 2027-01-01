# open-energy-tariffs: gaps against OETM 0.1

Machine-readable list: [open-energy-tariffs.json](open-energy-tariffs.json).
Upstream: https://github.com/botts7/open-energy-tariffs at
`2c18d5bfc0e0cfdf7d0882b05e1f07e1265c42b7` (2026-12-08, no tag). Mapping and
importer: [docs/sources/open-energy-tariffs.md](../../sources/open-energy-tariffs.md).
Counts are over the 10,951 entries under `tariffs/` at that commit.

| Id                          | Title                                               | Category                       | Severity |
| --------------------------- | --------------------------------------------------- | ------------------------------ | -------- |
| OPEN-ENERGY-TARIFFS-GAP-001 | No tax basis in the catalogue                       | missing-source-data-or-licence | major    |
| OPEN-ENERGY-TARIFFS-GAP-002 | A missing validFrom means "always"                  | schema-limitation              | major    |
| OPEN-ENERGY-TARIFFS-GAP-003 | Month-based seasons with per-season rates           | missing-pivot-concept          | major    |
| OPEN-ENERGY-TARIFFS-GAP-004 | Feed-in (export) rates                              | missing-pivot-concept          | minor    |
| OPEN-ENERGY-TARIFFS-GAP-005 | Controlled-load circuits                            | missing-pivot-concept          | minor    |
| OPEN-ENERGY-TARIFFS-GAP-006 | Consumption tiers and demand charges (v1.1)         | missing-pivot-concept          | minor    |
| OPEN-ENERGY-TARIFFS-GAP-007 | An interval whose from equals its to                | upstream-ambiguity             | minor    |
| OPEN-ENERGY-TARIFFS-GAP-008 | Intervals ending one minute early                   | upstream-ambiguity             | minor    |
| OPEN-ENERGY-TARIFFS-GAP-009 | "weekend" fixed to Saturday and Sunday              | upstream-ambiguity             | minor    |
| OPEN-ENERGY-TARIFFS-GAP-010 | No version history; history[] rejected by schema    | upstream-ambiguity             | major    |
| OPEN-ENERGY-TARIFFS-GAP-011 | Licence "other" names no terms                      | missing-source-data-or-licence | major    |
| OPEN-ENERGY-TARIFFS-GAP-012 | French off-peak windows are the national default   | upstream-ambiguity             | major    |
| OPEN-ENERGY-TARIFFS-GAP-013 | Subscribed power only in id and name                | missing-source-data-or-licence | minor    |
| OPEN-ENERGY-TARIFFS-GAP-014 | Band labels, roles, network and coverage            | missing-pivot-concept          | minor    |
| OPEN-ENERGY-TARIFFS-GAP-015 | Rates are JSON numbers read after parsing           | importer-limitation            | minor    |
| OPEN-ENERGY-TARIFFS-GAP-016 | One season's schedule as a year-round entry | upstream-ambiguity | minor |
| OPEN-ENERGY-TARIFFS-GAP-017 | Price kept without a day value (found at `3d2dafd`) | schema-limitation | minor |

No gap is a blocker: every entry gives either a valid plan or a documented
refusal (see the gated run in the source document).

## Pivot concepts the catalogue needs

**Seasons (GAP-003, closed).** A band may carry `seasonRates` keyed by seasons
defined as 0-indexed month ranges. OETM carries them as `yearlyPeriods`
conditions (#131): one element per season, and one with the default rate for the
other months. The schema does not say whether the last month is included; the
Taipower entries show that it is, and the importer reports that reading
(`SEASON_END_MONTH_INCLUDED`). Two Taipower entries are affected at this
revision; their notes say that the summer hours also differ, which the schema
cannot state. URDB imports already flatten seasons upstream ("used January" in
their notes).

**Feed-in (GAP-004).** Closed in `0.1.0-alpha.3` (#137): export rates (9,300
entries) are `FEED_IN_ENERGY` prices with the sign changed.

**Controlled load, tiers and demand (GAP-005, GAP-006).**
Controlled-load circuits (5,241) are dropped with an
unmapped feature, which keeps the import prices exact and makes the result
`PARTIAL`. Demand charges would be dropped the same way (`POWER_BASED_CHARGE`);
consumption tiers would misprice and are refused (`CONSUMPTION_TIERS`). Neither
tiers nor demand occur in the data yet. `DEMAND` is
already registered in RFC Annex C; a controlled-load register has no
counterpart.

**Display labels (GAP-014).** Band names, semantic roles and colours, the
network operator (`distributor`), regions and coverage affect no price. They
travel in a non-required plan extension, so nothing is dropped; the pivot
could offer an element display name and a network operator.

## Schema limitations

**Price kept without a day value (GAP-017).** The `daytype` kind, added after the
revision above and read at `3d2dafd202e3285ffa4f2dc8ffda46b38aa9d84d`, prices an
interval without `dayType` even when the day's value is missing. RFC §7.2 leaves
the whole day unpriced. No entry mixes both kinds of interval; such an import is
`PARTIAL`.

**Open start (GAP-002).** Upstream reads a missing `validFrom` as "always";
94% of entries have none. OETM requires `effective.from`. The importer writes
`0001-01-01` and an `ASSUMPTION` (`VALID_FROM_NOT_STATED`). The OCPI exporter
works from a bounded resolved schedule, so the sentinel does not reach OCPI
`start_date`; a consumer reading `effective.from` directly cannot tell it
from a real date. Either the pivot allows an open start or it names a
sentinel; today every importer would invent its own.

## Ambiguities upstream

**Equal bounds (GAP-007).** 77 AU CDR entries have intervals such as weekend
`07:00–07:00`. The schema defines only `from > to` (wrap). The SDK paints equal
bounds as a whole day; the importer follows it, says so, and reports `PARTIAL`
because the assumption sets a price.

**Minute holes (GAP-008).** Three entries end intervals at `:29` and start the
next at `:30`. With exclusive ends one minute per boundary is unpriced. The
SDK hides it by painting whole hours and falling back to the first band. The
importer keeps the bounds, reports `SCHEDULE_NOT_COVERED` (`MISSING_DATA`) and
lets resolution produce `NO_APPLICABLE_COMPONENT` gaps.

**One-season entries (GAP-016).** The Ontario RPP entry is the November–April
schedule; only its id, name and notes say so, and no summer entry exists. The
importer cannot restrict it to months (GAP-003), so it keeps the schedule and,
when a whole token of `meta.id` is `winter` or `summer`, reports an unmapped
`PRICING_RESTRICTION`: `PARTIAL`. A season named only in free text is not
detected.

**Weekend (GAP-009).** `weekend` is Saturday–Sunday in the SDK; countries with a
Friday–Saturday weekend only have flat entries so far.

**Versions (GAP-010).** One mutable file per plan; `history[]` is documented in
ARCHITECTURE.md but the closed v1 schema rejects it and no entry uses it. 536
entries carry a `validFrom` later than their `updated` date (CH rates from
2027-01-01): the file holds only those rates, so resolving an earlier date
finds no version. The importer maps one entry to one version
(`<meta.id>@<validFrom>`): a new `validFrom` is a new version id, an in-place
correction keeps the id and changes the content hash (RFC §8.2). `history[]` was
refused as `UNKNOWN_MEMBER`. Since 2026-12-30 the schema accepts it, and the importer reports it
without carrying it; the experimental fixture
`fixtures/sources/open-energy-tariffs/gaps/history-snapshots.experimental.json`
shows its shape.

**French off-peak windows (GAP-012).** The CRE importer upstream writes the
national default 22:00–06:00 because the real windows are per delivery point.
The entry does not mark them as a default, so the importer maps fixed windows,
where the Gladys import of the same offer uses `contractTimeBand`. Since 2026-12-30 an entry
can say so with `scheduleIsDefault`, and the importer then uses `contractTimeBand` too.

## Source data and licences

**Tax basis (GAP-001).** Closed upstream on 2027-01-01 by `meta.taxBasis`, which the importer reads.
Before it, no member says whether rates include taxes; the
caller supplies `priceBasis`, otherwise the import is `UNSUPPORTED`. The
caller's basis sets every price, so an imported plan is `PARTIAL` at best
(RFC §12.3): no entry of the catalogue can be `LOSSLESS`.

**Licences (GAP-011).** `meta.license` is `CC0-1.0`, `CC-BY-4.0` or `other`
(10,503 entries). `other` names no terms; the terms are in free-text notes
(Etalab 2.0 for CRE, OGDL for Taipower) or in ATTRIBUTION.md (AER CDR). The
repository's LICENSE note calls AER data CC BY 4.0, which LICENSING.md and
ATTRIBUTION.md contradict. The importer maps the three cases to RFC §3.6 forms
with `LICENSING` findings and never derives an SPDX id from notes.

**Subscribed power (GAP-013).** French entries encode kVA in the plan name
only; the importer does not parse names.

## Importer limitation

**Numbers (GAP-015).** Rates are JSON numbers; the importer reads a parsed
entry and writes each number's shortest round-trip decimal, never rounding
(`1e-08` → `"0.00000001"`), and refuses a rate outside 1e±30. A lexeme lost
to parsing is lost before the import and cannot be detected; RFC §9.2 asks the
producer to keep its source's precision, which only a reader of the raw text
could check (RFC §12.4 covers re-emission, not this).
