# tariff-core: gaps found by the importer

Source: https://github.com/cabberley/tariff-core at
`28e9335d6dd9eecdf7fa384ceb9141db8d6a746d` (tag `2026.10.1`). The
machine-readable list is [tariff-core.json](tariff-core.json); the mapping is in
[docs/sources/tariff-core.md](../../sources/tariff-core.md). Upstream paths
below are relative to that revision.

## Major

- **TARIFF-CORE-GAP-001, seasons (missing-pivot-concept).** tariff-core
  components may apply in a recurring `MM-DD` season that wraps the year
  (`docs/schema.md` L99-102, `schedule.py` L20-31). OETM 0.1 has no date-of-year
  condition; splitting versions per season only works for bounded versions.
  The importer refuses a seasonal component (`SEASONAL_COMPONENT`). Proposal: a
  recurring `dateRanges` condition evaluated on the civil local date.
- **TARIFF-CORE-GAP-002, separate registers (missing-pivot-concept).** One plan
  prices `general`, `controlled_load_1` and `controlled_load_2`, each metered
  apart (`schema.md` L63-71). OETM prices one consumption per delivery point, so
  the controlled-load usage is dropped and the golden bill's controlled-load
  line (`tests/test_bill.py` L76) cannot be reproduced. Proposal: a register
  qualifier on `ENERGY`.
- **TARIFF-CORE-GAP-005, public holidays (missing-pivot-concept).**
  `holidays.treatment: as_weekend` prices holidays like weekends
  (`schedule.py` L34-65). Modelling holidays as a calendar reference would make
  every day depend on an observation. The importer refuses the version when
  any element selects weekdays; without one nothing is lost.
- **TARIFF-CORE-GAP-007, contract segments (missing-pivot-concept).** A
  tariff-core contract is a list of `[from, to)` segments, each embedding a
  frozen plan version (`schema.md` L275-301, `contract.py` L25-52). An OETM 0.1
  contract names one plan, no version and no dates (§5, open question #21).
  The importer returns one (plan, contract) pair per segment with the dates
  beside them (`EFFECTIVE_DATES`, `UNSUPPORTED_FEATURE`). The upstream
  segment-split bill (`tests/test_bill.py` L281-318) has no OETM equivalent.
  Proposal: dated contract segments pinning a version content identity.
- **TARIFF-CORE-GAP-009, corrections (missing-pivot-concept).** Two harvests of
  one plan starting on the same date with different prices are a correction,
  but neither tariff-core (only `source.retrieved_at`) nor OETM (§8.2, and
  ETP-SEM-006 forbids two versions on one date) can say which replaces which.
  The importer refuses (`CONFLICTING_VERSIONS`) instead of picking the latest
  retrieval. Proposal: per-version `supersedes` and `publishedAt`.
- **TARIFF-CORE-GAP-010, closing a version (insufficient-normative-spec).**
  Upstream hashes `effective.to` (`serialise.py` L227-231, L262-268), and so
  does OETM §10.1: closing an open-ended version when a successor is published
  changes its identity, which §8.2 forbids. The importer reads an open
  predecessor as ending at its successor (`IMPLICIT_VERSION_END`, assumption,
  `PARTIAL`) and keeps the closed harvest when two differ only by
  `effective.to` (`VERSION_CLOSED_BY_LATER_HARVEST`, also `PARTIAL`). The RFC
  should say which reading is normative.

## Minor

- **GAP-003, feed-in (missing-pivot-concept):** closed in `0.1.0-alpha.3`, export
  usage is a `FEED_IN_ENERGY` price with the same sign (#137).
- **GAP-004, blocks, dynamic rates, demand, discounts (missing-pivot-concept):**
  blocks and `RateSource` become `price: null`; demand and discounts are dropped
  with findings. Covered by #89, #26, #88, except discounts.
- **GAP-006, quarterly charges (schema-limitation):** closed in
  `0.1.0-alpha.3`, `per_quarter` is a `QUARTER` subscription (#136).
- **GAP-008, private plans (missing-pivot-concept):** `user:` plans are private
  data, but §4.1 declares every plan public.
- **GAP-011, per-version provenance (missing-pivot-concept):** each tariff-core
  version has its own `source`; OETM provenance is plan-level, so the others go
  to `provenance.notes`.
- **GAP-012, separately published network tariffs (missing-pivot-concept):** a
  `pass_through` version is split at every network-tariff boundary and the
  network groups are copied in; uncovered ranges get a `null` network price.
- **GAP-013, `network_tariff_ref` target (upstream-ambiguity):** plan id or
  version id is unspecified; both are matched.
- **GAP-014, optional required fields (upstream-ambiguity):** upstream requires
  only `commodity` (`parse.py` L520); the importer refuses a version without
  `tax`, `timezone`, `currency`, `plan_id` or `effective.from` and never
  defaults them.
- **GAP-015, unverified version ids (upstream-ambiguity):** validation rule 5
  (`schema.md` L313) is not implemented; the packaged sample's id ends in the
  schema example hash `3fa1c2d9`, while a JavaScript re-implementation of
  `content_hash` gives `195639ef` (not checked by running upstream code).
- **GAP-016, contract semantics (upstream-ambiguity):** `active_segment`
  returns the first match without an overlap check, billing falls back to the
  top-level plan when no segment matches (`bill.py` L461-468) and bills fixed
  charges from it (L573), `overrides` are parsed but never applied, and the
  documented contract `id`/`billing` are refused by `parse_contract`.
- **GAP-017, time basis and eligibility (missing-pivot-concept):**
  `market_standard` is reported unmapped (upstream never reads it); region,
  customer type, bundle and confidence go to notes.
- **GAP-018, licence (missing-source-data-or-licence):** MIT covers the
  software only; fixtures here are synthetic and the packaged sample is read
  only by the gated test.
- **GAP-019, numbers (importer-limitation):** fractional JSON numbers are
  refused because a parsed number lost its lexeme; exponents beyond ±30 are
  refused before parsing so that rewriting them cannot exhaust memory, and any
  decimal outside 1e±30 or with more than 30 decimal places is refused, plain
  digits included.
