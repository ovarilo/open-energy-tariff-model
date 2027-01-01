# Phase B gap consolidation (OETM 0.1)

This note consolidates the specification gaps that five importers found when
they mapped real tariff formats into OETM 0.1. It is the input to the next RFC
revision. It changes nothing in `spec/`. Machine-readable clusters are in
[consolidated.json](consolidated.json).

## Inputs

Each importer branch carries `docs/research/gaps/<source>.{json,md}` and
`docs/sources/<source>.md`. They were written on the branches, so they are
cited below as `branch:path` and gap ids, not as links. #127, #129 and #130 are
now on `main` (squash commits below); #126 and #128 are still open (current
heads below).

| Source                | Issue | PR   | Branch                                 | Commit            | Gaps |
| --------------------- | ----- | ---- | -------------------------------------- | ----------------- | ---- |
| `gladys` (v2)         | #34   | #130 | `feat/34-gladys-v2-importer`           | `c44091c` on main | 11   |
| `tariff-core`         | #62   | #127 | `feat/62-tariff-core-importer`         | `bc6f366` on main | 19   |
| `energieid`           | #63   | #126 | `feat/63-energieid-importer`           | `4d799f1` (head)  | 13   |
| `open-energy-tariffs` | #64   | #128 | `feat/64-open-energy-tariffs-importer` | `403ac25` (head)  | 16   |
| `bo4e`                | #65   | #129 | `feat/65-bo4e-importer`                | `2be0d5b` on main | 20   |

Status since the review: the OET band merge across day sets (#144) is fixed in
#128 (`7283b6c`); schema-invalid caller provenance options are fixed in #126
and #128, and #146 tracks them for bo4e, gladys and tariff-core on `main`.

Every one of the 79 gap ids is in at least one cluster (checked with `jq`
against `consolidated.json`). Six entries bundle several concepts and so sit
in several clusters: TC-004 (tiers, demand, index prices, discounts), GL-008
(seasons, tiers), GL-009 (demand, index prices, taxes), OET-006 (tiers,
demand), OET-014 (applicability, display texts) and TC-017 (applicability,
time basis). Their single severity cannot be per concept. Short ids are used in tables: `GL` = GLADYS,
`TC` = TARIFF-CORE, `EID` = ENERGIEID, `OET` = OPEN-ENERGY-TARIFFS, `BO4E`.

## Cross-source feature compatibility matrix

Cells come from each source's `docs/sources/<source>.md` compatibility table
and its gap file; nothing is inferred. `n/a`: the source has no such concept.
`not stated`: the source documents do not say. Statuses are those of the
importer on its branch, not of the upstream engine.

| Feature                                    | gladys (v2)                                          | tariff-core                                     | energieid                                           | open-energy-tariffs                          | bo4e                                                  |
| ------------------------------------------ | ---------------------------------------------------- | ----------------------------------------------- | --------------------------------------------------- | -------------------------------------------- | ----------------------------------------------------- |
| Flat energy price                          | LOSSLESS prices; report PARTIAL (GL-001, GL-006)     | LOSSLESS                                        | LOSSLESS                                            | LOSSLESS                                     | LOSSLESS (standard); PARTIAL for mako (BO4E-007)      |
| Time-of-use windows                        | LOSSLESS                                             | LOSSLESS                                        | LOSSLESS                                            | LOSSLESS                                     | PARTIAL, offset switch times (BO4E-001)               |
| Weekday subsets                            | LOSSLESS (unused in catalogue)                       | LOSSLESS                                        | LOSSLESS                                            | LOSSLESS, weekend read as Sat-Sun (OET-009)  | LOSSLESS per day type; `WERKTAGS` UNSUPPORTED (BO4E-003) |
| Midnight wrap                              | LOSSLESS                                             | LOSSLESS                                        | not stated                                          | LOSSLESS                                     | n/a (switch points fill the day)                      |
| Equal bounds read as whole day             | LOSSLESS                                             | LOSSLESS                                        | n/a                                                 | PARTIAL, assumption (OET-007)                | n/a                                                   |
| DST                                        | LOSSLESS (23 h and 25 h days tested)                 | not stated                                      | not stated; §8.7 gap at a transition boundary       | not stated                                   | not stated                                            |
| Window off-peak per delivery point         | LOSSLESS via `contractTimeBand`                      | n/a                                             | n/a                                                 | LOSSLESS as fixed windows (OET-012)          | LOSSLESS via contract time bands, assumption (BO4E-015) |
| Subscription per day / month / year        | LOSSLESS                                             | LOSSLESS                                        | LOSSLESS                                            | LOSSLESS (day)                               | LOSSLESS                                              |
| Quarter, half-year (P3M, P6M)              | n/a                                                  | LOSSLESS since alpha.3 (TC-006)                 | LOSSLESS since alpha.3 (EID-011)                    | n/a                                          | LOSSLESS since alpha.3 (BO4E-016)                     |
| Subscription proration rule                | LOSSLESS, `PRO_RATA` since alpha.3 (GL-010)                  | not stated                                      | LOSSLESS, rule not carried (EID-011)                | not stated                                   | not stated                                            |
| Tempo / external calendar                  | PARTIAL (GL-002, GL-003)                             | n/a                                             | n/a                                                 | n/a                                          | n/a                                                   |
| Several calendars per rule                 | UNSUPPORTED (ETP-SEM-026, #122)                      | n/a                                             | n/a                                                 | n/a                                          | n/a                                                   |
| Seasons                                    | UNSUPPORTED (GL-008, unused in catalogue)            | UNSUPPORTED (TC-001)                            | n/a                                                 | UNSUPPORTED (OET-003); one-season entry PARTIAL (OET-016) | UNSUPPORTED Tarif; PARTIAL mako, null price (BO4E-004) |
| Public holidays                            | n/a                                                  | UNSUPPORTED with weekday-selective prices (TC-005) | n/a                                              | n/a                                          | UNSUPPORTED (BO4E-002)                                |
| Consumption tiers                          | UNSUPPORTED (GL-008)                                 | PARTIAL, null price (TC-004)                    | PARTIAL, null price (EID-002)                       | UNSUPPORTED (OET-006, no data)               | PARTIAL, null price (BO4E-005)                        |
| Demand / capacity                          | UNSUPPORTED (GL-009)                                 | PARTIAL, dropped (TC-004)                       | PARTIAL, dropped (EID-003)                          | PARTIAL, dropped (OET-006, no data)          | PARTIAL, dropped (BO4E-006)                           |
| Index / dynamic prices                     | UNSUPPORTED (GL-009)                                 | PARTIAL, null price (TC-004)                    | PARTIAL, null price (EID-001)                       | n/a                                          | PARTIAL mako, UNSUPPORTED dynamic (BO4E-013)          |
| Feed-in                                    | n/a                                                  | PARTIAL, dropped (TC-003)                       | PARTIAL, dropped (EID-004)                          | PARTIAL, dropped (OET-004)                   | UNSUPPORTED (BO4E-020)                                |
| Several registers / meter types            | n/a                                                  | PARTIAL, dropped (TC-002)                       | LOSSLESS with `meterType`, else PARTIAL (EID-010)   | PARTIAL, dropped (OET-005)                   | LOSSLESS via contract bands, assumption (BO4E-015)    |
| Tax rates                                  | UNSUPPORTED (GL-009)                                 | LOSSLESS, `tax.rate` in notes (informational)   | UNSUPPORTED (EID-005)                               | n/a                                          | n/a                                                   |
| Tax basis stated by the source             | not stated                                           | LOSSLESS; UNSUPPORTED when missing (TC-014)     | LOSSLESS, ASSUMPTION `TAX_EXCLUDED` (EID-008)       | UNSUPPORTED without caller option, else ASSUMPTION (OET-001) | UNSUPPORTED without caller option, else ASSUMPTION (BO4E-008) |
| Time zone stated by the source             | not stated                                           | LOSSLESS; UNSUPPORTED when missing (TC-014)     | tariff: UNSUPPORTED without caller option; contract: ASSUMPTION UTC (EID-008) | LOSSLESS; UNSUPPORTED for 35 entries without zone | UNSUPPORTED without caller option, else ASSUMPTION (BO4E-008) |
| Supplier-only scope / multi-party bill     | n/a (all-in prices)                                  | PARTIAL, network copied into versions (TC-012)  | UNSUPPORTED contract (EID-006)                      | not stated                                   | PARTIAL for mako (BO4E-007); grid price sheets UNSUPPORTED (BO4E-018) |
| Regions / applicability                    | PARTIAL, country UNMAPPED_FIELD (GL-006)             | LOSSLESS, in provenance notes (TC-017)          | UNSUPPORTED, registry selection (EID-006)           | LOSSLESS in extension (OET-014)              | PARTIAL one region, UNSUPPORTED several (BO4E-011)    |
| Versions and corrections                   | LOSSLESS; latest end assumed open (GL-004)           | UNSUPPORTED corrections; PARTIAL implicit end (TC-009, TC-010) | LOSSLESS (versions at local midnight) | LOSSLESS, one version per entry, no history (OET-010) | not stated                                            |
| Version start inside a day                 | n/a                                                  | UNSUPPORTED segment bound (TC-016)              | UNSUPPORTED (EID-007)                               | n/a                                          | n/a                                                   |
| Contract segments                          | n/a                                                  | PARTIAL, one pair per segment (TC-007)          | n/a                                                 | n/a                                          | contracts UNSUPPORTED (BO4E-019)                      |
| Validity with no first date                | PARTIAL, back-fill not imported (GL-001)             | UNSUPPORTED when missing                        | n/a                                                 | LOSSLESS, ASSUMPTION sentinel `0001-01-01` (OET-002) | not stated                                            |
| Provenance per version                     | n/a                                                  | PARTIAL, in notes (TC-011)                      | n/a                                                 | n/a                                          | n/a                                                   |
| Data licence (upstream fact, no status)    | not stated by source                                 | none (TC-018)                                   | unclear (EID-013)                                   | `other` on 10,503 entries (OET-011)          | no licence file (BO4E-017)                            |
| Localized names, labels                    | PARTIAL, UNMAPPED_FIELD (GL-006)                     | LOSSLESS (`display_name`)                       | not stated                                          | LOSSLESS in extension (OET-014)              | PARTIAL, UNMAPPED_FIELD (compatibility table)         |
| Relative discounts / surcharges            | n/a                                                  | PARTIAL, dropped (TC-004)                       | n/a                                                 | n/a                                          | PARTIAL, not carried (BO4E-012)                       |
| Provisional prices                         | n/a                                                  | n/a                                             | n/a                                                 | n/a                                          | PARTIAL, UNMAPPED_FIELD (BO4E-014)                    |
| Prices left to the user                    | UNSUPPORTED (GL-007)                                 | n/a                                             | n/a                                                 | n/a                                          | n/a                                                   |
| Private plans                              | n/a                                                  | LOSSLESS, output documented private (TC-008)    | n/a                                                 | n/a                                          | n/a                                                   |
| Prices as JSON numbers                     | shortest decimal, notes only (GL-005)                | fractional numbers refused (TC-019)             | shortest decimal, assumption (EID-009)              | shortest decimal, no finding (OET-015)       | shortest decimal, assumption (BO4E-010)               |

## Ranking rule

Only track (a) clusters are ranked. Score = sum over the sources of the
highest severity of that source's gaps in the cluster (major 2, minor 1; no
blocker was filed), plus 1 when OCPI 2.2.1 can carry the concept at export.
Ties go to the cluster with more sources. Clusters still tied after that
(002/003, 010/014, 011-013) have no order between them; their ids only follow
the order in which they were drafted.

"OCPI can carry it" is judged against the exporter as it is: it takes a
bounded `ResolvedSchedule` (`src/exporters/ocpi/export-tariff.ts:47`) and
emits one element per resolved run with `start_date`/`end_date` and
`start_time`/`end_time` (`export-tariff.ts:20-21`, `:358-360`). So anything
that resolves to one per-kWh price per span can be exported, seasons and
holidays included, once resolution supports it. Tiers, demand, feed-in,
subscription periods and index prices without observations cannot: OCPI
2.2.1 has `min_kwh` per session only and an `ENERGY` dimension for consumed
energy ([ocpi-tariffs.md](../ocpi-tariffs.md) lines 84 and 100). An OCPI
rating engine prices only what the OCPI tariff carries, so what the exporter
cannot carry does not reach it either.

| Rank | Cluster      | Concept                               | Sources | Score | OCPI 2.2.1 at export      | Issue       |
| ---- | ------------ | ------------------------------------- | ------- | ----- | ------------------------- | ----------- |
| 1    | ETP-NEXT-001 | Recurring seasons                     | 4       | 8     | yes, dated elements       | #131        |
| 2    | ETP-NEXT-002 | Consumption tiers                     | 5       | 7     | no                        | #89         |
| 3    | ETP-NEXT-003 | Demand and capacity                   | 5       | 7     | no                        | #88         |
| 4    | ETP-NEXT-004 | Index-based prices                    | 4       | 6     | no index in 2.2.1         | #26         |
| 5    | ETP-NEXT-005 | Registers and meter types             | 4       | 6     | yes, one register         | #132        |
| 6    | ETP-NEXT-006 | Bill composition and price scope      | 3       | 6     | yes, summed groups        | #133        |
| 7    | ETP-NEXT-007 | JSON-number prices at import          | 5       | 5     | n/a                       | #134        |
| 8    | ETP-NEXT-008 | Version lifecycle                     | 3       | 5     | n/a                       | #22         |
| 9    | ETP-NEXT-009 | Public holidays                       | 2       | 5     | yes, dated elements       | #135        |
| 10   | ETP-NEXT-010 | Other fixed-charge periods, proration | 4       | 4     | no subscription in OCPI   | #136        |
| 11   | ETP-NEXT-014 | Feed-in                               | 4       | 4     | no                        | #137        |
| 12   | ETP-NEXT-011 | Tax rates                             | 2       | 4     | yes, `vat` per component  | #84         |
| 13   | ETP-NEXT-012 | Validity without a first date         | 2       | 4     | yes, optional start       | #94         |
| 14   | ETP-NEXT-013 | Sub-day starts, contract segments     | 2       | 4     | yes, UTC instants         | #21         |
| 15   | ETP-NEXT-015 | Applicability metadata                | 3       | 3     | no (per location)         | #138        |
| 16   | ETP-NEXT-016 | Display texts, LOSSLESS rule          | 2       | 3     | yes, `tariff_alt_text`    | #139        |
| 17   | ETP-NEXT-017 | Relative modifiers                    | 2       | 2     | no                        | #140        |

The OCPI importer is a sixth source the score leaves out. It adds evidence
to #84 (per-component `vat`), #94 (absent `start_date_time`) and #87 (date
restrictions, which a seasonal condition would also need).

## Clusters

Each cluster states the RFC 0.1 text it rests on, with its modal verb. A
declarative sentence without MUST or SHOULD is marked as such.

### (a) Normative changes for the next RFC revision

#### ETP-NEXT-001 Recurring seasons (#131)

- **Status:** specified in `0.1.0-alpha.3` as the `yearlyPeriods` condition
  (§4.6). The tariff-core and open-energy-tariffs importers map their seasons;
  the BO4E one cannot, since `saisonprofil` names the dates in free text, and the
  Gladys one does not map conditions the catalogue does not use.
- **Gaps:** TC-001 (major), OET-003 (major), BO4E-004 (major), GL-008 (minor,
  `months`/`season` conditions unused in the catalogue), OET-016 (minor, an
  Ontario winter schedule published as a year-round entry with no summer
  counterpart).
- **Evidence:** tariff-core `docs/schema.md#L99-L102`, `schedule.py#L20-L31`
  at `28e9335`; open-energy-tariffs `schema/v1/tariff.schema.json#L111-L125`
  and `tariffs/TW/national/taipower/residential-time-of-use-two-section.json`
  at `2c18d5b`; BO4E `bo/Zaehlzeitdefinition.json#L50` at `fb4a8ab` and mako
  `crates/energy-billing/src/tariff.rs#L103-L126` at `8ddaf4f`; Gladys
  `tariff.schema.json#L125-L240` at `fe3e6dc`.
- **Common:** a price that applies every year between two months or month-days,
  possibly wrapping the year. **Source-specific:** tariff-core uses MM-DD
  half-open ranges; open-energy-tariffs 0-indexed months with per-band
  `seasonRates`; mako picks the season by the month of the billing period's
  first day, a billing rule rather than a time condition.
- **OETM 0.1:** §4.6 lists four conditions (`calendarValue`, `daysOfWeek`,
  `timeWindows`, `contractTimeBand`) and says "OETM 0.1 has no OR and no
  negation" (declarative). Splitting versions per season only works for bounded
  ranges. Importers refuse the version (tariff-core, OET, BO4E Tarif) or carry a
  null price (mako).
- **Proposed change:** a recurring annual condition on the civil local date,
  as in the JSON. The mako billing-period rule stays outside the condition.
- **Impact:** none on the gladys v1 or OCPI importers. The OCPI exporter
  already emits dated elements from a resolved schedule; a seasonal plan
  reaches neither it nor a rating engine today only because the importers refuse it
  (OET-003). Related: #87 (OCPI date restrictions become versions), #122 (a
  seasonal calendar beside a day-type calendar).

#### ETP-NEXT-002 Consumption tiers (#89)

- **Gaps:** EID-002 (major), BO4E-005 (major), OET-006 (minor, no data),
  TC-004 (minor, bundled), GL-008 (minor, bundled).
- **Evidence:** energy-cost `formula/tiered.py#L27-L54` and
  `data/be/electricity/fees/residential.yml#L1-L19` at `860a497`; mako
  `services/billingd/src/clients.rs#L310-L343` and BO4E
  `com/Preisstaffel.json#L89`; open-energy-tariffs
  `tariff.schema.json#L185-L197`; tariff-core `docs/schema.md#L163-L168`.
- **Common:** the kWh price depends on accumulated consumption.
  **Source-specific:** EnergieID accumulates over `band_period` (P1M, P1Y) in
  PROGRESSIVE or BANDED mode; BO4E/mako selects one tier by the contract's
  annual consumption, and BO4E describes `staffelgrenzeBis` as both exclusive
  and inclusive.
- **OETM 0.1:** §1.2 "OETM 0.1 has no … tiered pricing" (declarative). Importers
  write `price: null` (UNKNOWN_PRICE at resolution) or refuse.
- **Proposed change:** as in the JSON. Every Belgian residential fee tariff
  uses excise tiers, so no Belgian contract converts fully (EID-002).
- **Impact:** OCPI 2.2.1 has no accumulated tiers, so the exporter would need
  the contract's tier resolved first. The same holds for a rating engine.

#### ETP-NEXT-003 Demand and capacity (#88)

- **Gaps:** EID-003 (major), BO4E-006 (major), OET-006 (minor), TC-004
  (minor), GL-009 (minor).
- **Evidence:** energy-cost `capacity.py#L11-L19` and
  `data/be/flanders/electricity/distributors/fluvius_imewo.yml#L2-L17`; BO4E
  `enum/Preistyp.json#L8` (LEISTUNGSPREIS), mako `tariff.rs#L228-L230`;
  open-energy-tariffs `tariff.schema.json#L126-L139`; tariff-core
  `docs/schema.md#L197-L221`; Gladys `tariff.schema.json#L389`.
- **Common:** a price per kW of a measured peak (15-minute average) per
  billing period. **Source-specific:** Flanders bounds it with minimum and
  maximum formulas; BO4E also prices contracted capacity (CAPACITY).
- **OETM 0.1:** §4.7 "Other dimensions are registered for later versions
  (Annex C) and are rejected by the 0.1 schema" (declarative). Importers drop
  the charge with `POWER_BASED_CHARGE`; energy prices are unchanged.
- **Impact:** Flemish distributor and German RLM tariffs are always PARTIAL.
  OCPI has no household peak charge; a rating engine would need measured peaks.

#### ETP-NEXT-004 Index-based prices (#26)

- **Gaps:** EID-001 (major), BO4E-013 (major), TC-004 (minor), GL-009 (minor).
- **Evidence:** energy-cost `formula/index.py#L18-L53`,
  `examples/tariffs/dynamic.yml`; BO4E `bo/Tarif.json#L126` (refers to a COM
  `DynamischePreisposition` that does not exist in v202607.1.0), mako
  `tariff.rs#L236`; tariff-core `docs/schema.md#L185-L195` (RateSource);
  Gladys `tariff.schema.json#L260` (`price_from_calendar`).
- **Common:** price = constant + scalar × index value per interval.
  **Source-specific:** mako and § 41a EnWG add a floor and a cap; Gladys reads
  the index from a calendar with a multiplier and an offset.
- **OETM 0.1:** §1.2 "no dynamic prices (Annex D)" (declarative); Annex D
  reserves `PriceIndex` and "0.1 defines nothing under it". Importers write a
  null price or refuse.
- **Impact:** German dynamic tariffs (a mandatory offer since 2025, BO4E-013)
  and Belgian dynamic tariffs cannot be carried. The OCPI exporter could
  project a bounded schedule only once resolution reads index observations.

#### ETP-NEXT-005 Registers and meter types (#132)

- **Gaps:** TC-002 (major), OET-005 (minor, 5,241 AU entries), EID-010
  (minor), BO4E-015 (minor).
- **Evidence:** tariff-core `docs/schema.md#L63-L71`, `tests/test_bill.py#L76`;
  open-energy-tariffs `tariff.schema.json#L96-L110`; energy-cost
  `formula/metertype.py#L18-L39`; mako `tariff.rs#L218-L224`.
- **Common:** one delivery point has several metered streams (controlled
  load, night-only register, HT/NT registers), each priced separately.
  **Source-specific:** EnergieID selects a formula by meter type, a property
  of the delivery point; mako bills HT/NT from register quantities with no
  published switching windows.
- **OETM 0.1:** §4.7 defines ENERGY as "Active energy consumed (withdrawn) at
  the delivery point" (declarative), one quantity. `contractTimeBand` (§4.6)
  needs `offPeakWindows`, so a register-only band cannot be resolved by time.
- **Proposed change:** as in the JSON. The sources disagree on the shape: see
  the design questions.
- **Impact:** gladys and OCPI importers have one register. The exporter would
  export the register the charger is on. A consumer that ignores the finding
  prices an EV charger on a controlled-load circuit at main-meter rates
  (OET-005).

#### ETP-NEXT-006 Bill composition and price scope (#133)

- **Gaps:** BO4E-007 (major), EID-006 (major), TC-012 (minor), BO4E-018
  (minor, BO4E `Preisblatt*` grid, levy and metering price sheets refused).
- **Evidence:** mako `crates/energy-billing/src/providers.rs#L484-L505`; BO4E
  `bo/PreisblattNetznutzung.json#L3`, `#L109`;
  energy-cost `contract.py#L24-L58`, `#L139-L175`; tariff-core
  `docs/schema.md#L27-L29`, `#L96-L97`.
- **Common:** a bill sums the supplier's price, the network tariff and fees,
  each versioned by its own party. **Source-specific:** mako products state the
  supplier share only; EnergieID selects distributor and fee tariffs from a
  registry by region; tariff-core references a separately versioned network
  tariff.
- **OETM 0.1:** §4.4 puts "an energy price and a separately published network
  charge" in different groups of one version (declarative); §5 has one
  `tariffPlanId`. `priceBasis` (§9.3) states taxes only, so a supply-only
  0.32 EUR/kWh reads as the whole net price (BO4E-007).
- **Impact:** an OCPI export of a supply-only plan under-prices a session.
  Once composed, the groups add (§7.3) and the summed price exports as today.

#### ETP-NEXT-007 JSON-number prices at import (#134)

- **Gaps:** GL-005, TC-019, EID-009, OET-015, BO4E-010 (all minor, five
  different categories: see inconsistencies).
- **Evidence:** Gladys `tariff.schema.json#L256`; tariff-core
  `parse.py#L112-L122`; energy-cost `fluvius_imewo.yml#L15`
  (`152.24730000000002`); open-energy-tariffs `tariff.schema.json#L89`; BO4E
  `com/Preis.json#L73`.
- **OETM 0.1:** §9.1 "Producers and consumers MUST NOT pass a price through
  binary floating point at any stage: parsing, summing, comparing or
  serialising." §3.2 "The number of fractional digits is significant to the
  producer and MUST be kept by any consumer that re-emits the value." Every
  importer receives parsed JSON, so a lexeme that is not the shortest
  round-trip of its double is lost in the caller's parser (EID-009, OET-015).
- **Proposed change:** as in the JSON. Related, not the same: #106 and #107
  (object input of the OCPI importer and its conformance cases).
- **Impact:** trailing zeros vanish, which changes the content identity (§10.1)
  of re-imported versions (BO4E-010). The OCPI exporter rounds to 4 decimals
  anyway.

#### ETP-NEXT-008 Version lifecycle (#22)

- **Gaps:** TC-009 (major), TC-010 (major), OET-010 (major), GL-004 (minor).
- **Evidence:** tariff-core `docs/schema.md#L28`, `#L47`,
  `serialise.py#L227-L231`; open-energy-tariffs `ARCHITECTURE.md#L80-L83`
  against `tariff.schema.json#L7-L8`; Gladys energy-contracts
  `process-v2.js#L134-L146`.
- **OETM 0.1:** §8.2 "A published version is immutable" and "a correction of
  erroneous data is a new plan revision in which the corrected version has a
  new content hash" (declarative). §10.1 takes the version "exactly as it
  appears in the plan, every member included" (declarative), so closing an open
  version is formally a new version. §4.3 "Two versions of one plan MUST NOT
  share a local date (ETP-SEM-006)", and nothing orders two revisions.
- **Impact:** gladys v1 releases close rows the same way; a rating engine stores
  plan revisions whole. A consumer that needs past prices from
  open-energy-tariffs must import older catalogue commits (#25).

#### ETP-NEXT-009 Public holidays (#135)

- **Status:** specified in `0.1.0-alpha.3` as the `publicHoliday` condition and
  the public holiday calendar (§4.6, §6.4). The tariff-core importer maps
  `as_weekend`; the BO4E one cannot, since `feiertagskalender` is free text.
- **Gaps:** TC-005 (major), BO4E-002 (major).
- **Evidence:** tariff-core `schedule.py#L34-L65`; BO4E
  `enum/Wiederholungstyp.json#L2` (FEIERTAGS) and
  `bo/Zaehlzeitdefinition.json#L37` (free-text `feiertagskalender`).
- **Common:** on a holiday of a named calendar, another price applies.
  **Source-specific:** tariff-core prices holidays "as weekend"; BO4E switches
  to a holiday scheme.
- **OETM 0.1:** no holiday condition (§4.6). A calendar reference could carry it,
  but the §4.6 note rejects the same approach for weekdays because it "would
  require a snapshot of observations for a value that is computed from the
  date" (non-normative note).
- **Impact:** OCPI 2.2.1 has no holiday restriction, but the exporter emits
  dated elements from the resolved schedule. A rating engine receives those.

#### ETP-NEXT-010 Other fixed-charge periods and proration (#136)

- **Gaps:** TC-006, EID-011, BO4E-016, GL-010 (all minor).
- **Evidence:** tariff-core `docs/schema.md#L144`; energy-cost
  `formula/periodic.py#L20-L50`; BO4E `enum/Mengeneinheit.json#L20-L21`;
  Gladys `docs/specs/energy-contracts.md#L246`.
- **OETM 0.1:** §4.7 `period` is "`DAY`, `MONTH` or `YEAR`", and "How a
  subscription charge is prorated over a partial period is a billing matter
  outside OETM" (declarative). Rewriting a quarter as a fraction of a year changes
  the per-started-period semantics, so importers drop it.
- **Impact:** A rating engine and Gladys may show different subscription totals for a
  partial month (GL-010). OCPI has no subscription (Annex B, "OETM only").
- **Status:** the periods and an optional `proration` are in `0.1.0-alpha.3`
  (§4.7), and a resolved schedule lists its subscriptions (§7.5, #174). Billing
  stays outside OETM. A fee label is not carried: element ids name the fees.

#### ETP-NEXT-011 Tax rates (#84)

- **Gaps:** EID-005 (major), GL-009 (minor). tariff-core keeps `tax.rate` in
  notes because upstream treats it as informational.
- **Evidence:** energy-cost `tax.py#L33-L54`, `data/be/electricity/taxes.yml`;
  Gladys `tariff.schema.json#L389` (`kind: tax`, `applies_to`).
- **OETM 0.1:** §9.3 "OETM 0.1 carries no tax rate and no tax component"
  (declarative); "A consumer MUST NOT infer a tax rate, convert a price from
  one basis to the other with an assumed rate, or relabel the basis."
- **Impact:** a TAX_INCLUDED OCPI export of a Belgian tariff needs the rate;
  `exportOcpiTariff221` takes `vatRatePercent` as an option today (#121).

#### ETP-NEXT-012 Validity without a first date (#94)

- **Gaps:** OET-002 (major, 10,283 of 10,951 entries), GL-001 (minor).
- **Evidence:** open-energy-tariffs `tariff.schema.json#L83` ("Omit = always")
  and `packages/sdk-js/index.mjs#L36` (sentinel `0000-01-01`); Gladys
  energy-contracts `process-v2.js#L57-L86`, `README.md#L77-L80`.
- **OETM 0.1:** §4.3 `effective.from` is required. The open-energy-tariffs
  importer writes `0001-01-01`; the OCPI importer writes `1970-01-01` (#94);
  the Gladys v2 importer creates no version (NO_EFFECTIVE_VERSION).
- **Not the same semantics:** open-energy-tariffs asserts that the rates
  always applied; Gladys back-fills the latest prices as a default where it has
  no history. Only the first is a candidate for an open start; the second must
  stay a gap, in the spirit of §9.4: a consumer "MUST NOT fill it from another
  version, another element or a default".

#### ETP-NEXT-013 Sub-day starts and contract segments (#21)

- **Gaps:** TC-007 (major), EID-007 (minor), TC-016 (minor).
- **Evidence:** tariff-core `docs/schema.md#L275-L301`, `contract.py#L25-L52`;
  energy-cost `versioning.py#L17-L21`, `tests/test_tariff.py#L56-L79`.
- **OETM 0.1:** §8.1 "A version takes effect at 00:00 local time on `from`"
  (declarative); §5 "OETM 0.1 has no contract segments" (declarative). Real
  Belgian data starts at local midnight, so EID-007 is latent.

#### ETP-NEXT-014 Feed-in (#137)

- **Gaps:** TC-003, EID-004, OET-004 (all minor; 9,300 OET entries), BO4E-020
  (minor, mako `EINSPEISUNG` products and BO4E `EINSP` refused; gas and heat in
  the same entry stay out of scope).
- **OETM 0.1:** Annex C reserves `FEED_IN_ENERGY`; §4.7 rejects it.
- **Impact:** EV-charging consumers price consumption only; every prosumer
  tariff is PARTIAL. Sign convention to state: TC-003 says credits are negative
  rates, OET-004 says a price "paid to the customer".

#### ETP-NEXT-015 Applicability metadata (#138)

- **Gaps:** BO4E-011, TC-017, OET-014 (all minor). EID-006 selects tariffs by
  region in a registry (counted in ETP-NEXT-006).
- **OETM 0.1:** §4.1 has `provider` and nothing on where a plan applies.
  Importers differ: provenance notes (tariff-core), extension (OET), one region
  then PARTIAL (BO4E).

#### ETP-NEXT-016 Display texts and the LOSSLESS rule (#139)

- **Gaps:** GL-006, OET-014 (minor).
- **OETM 0.1:** §12.1 "`LOSSLESS`: the output carries every feature of the input
  that matters to prices"; §12.2 marks `UNMAPPED_FIELD` as a loss; §12.3 "A
  report MUST NOT have status `LOSSLESS` if it holds a finding whose category
  marks a loss (ETP-SEM-022)"; §12.1 "A converter MUST NOT drop a feature
  without a finding." So a display-only field either goes to an extension, to
  notes, or makes the import PARTIAL, and the importers chose all three. Gladys
  now reports them under one code, `DISPLAY_FIELDS_NOT_CARRIED`
  (UNMAPPED_FIELD), which keeps every v2 template PARTIAL.

#### ETP-NEXT-017 Relative modifiers (#140)

- **Gaps:** BO4E-012, TC-004 (minor).
- **Evidence:** BO4E `com/RelativePreisposition.json#L63` ("Der Wert wird
  multiplikativ angewendet"); tariff-core `docs/schema.md#L197-L221`.
- **OETM 0.1:** no relative component; groups only add (§7.3). Importers keep the
  undiscounted prices with a finding, so plans are over-priced until a producer
  flattens them.

### (b) Extensions to keep source-specific

| Cluster      | Gaps              | Verdict                                                                                                                                                                                         |
| ------------ | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ETP-NEXT-018 | BO4E-001, TC-017  | No issue: §8.6 already says windows "are wall-clock times" (declarative). A fixed-offset source is read by its importer, with an assumption (BO4E) or an UNMAPPED_FIELD (`market_standard`). |
| ETP-NEXT-019 | TC-008, BO4E-019  | No issue: tariff-core outputs private plans (documented), BO4E refuses customer contracts; both minor. §4.1 "A plan is public data" stays. Revisit with ETP-NEXT-013 (a contract embedding its plan). |
| ETP-NEXT-020 | BO4E-014          | No issue: one source, minor. Provisional prices only; grid price sheets are BO4E-018 in ETP-NEXT-006.                                                                                         |
| ETP-NEXT-021 | GL-007            | No issue: unused by the published catalogue; §9.4 `price: null` already carries an unknown price.                                                                                             |
| ETP-NEXT-022 | TC-011            | Existing #95 (provenance instants) gains the per-version case as a comment.                                                                                                                    |

### (c) Upstream-only reports

| Cluster      | Gaps                                                     | Verdict                                                                                                                                                                                                                                 |
| ------------ | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ETP-NEXT-023 | TC-018, EID-013, OET-011, BO4E-017                       | Existing #111 (machine-readable licence status) gains evidence. Upstream reports to file by the maintainer. §3.6 "A producer MUST NOT invent a licence" holds in every importer.                                                       |
| ETP-NEXT-024 | OET-009, BO4E-003                                        | No repo issue: `daysOfWeek` already expresses both readings; the sources must define `weekend` and `WERKTAGS`. Upstream reports.                                                                                                       |
| ETP-NEXT-025 | GL-002, GL-003, EID-012                                  | No issue: OETM's reading is intended. ETP-SEM-021 "A resolver MUST evaluate a `calendarValue` condition only from a `CONFIRMED` observation", and §9.4 forbids filling a null price "from another version, another element or a default". |
| ETP-NEXT-026 | OET-007, OET-008, GL-011, TC-013, TC-015, BO4E-009       | No repo issue: upstream data or schema defects, already reported as findings by each importer. Upstream reports.                                                                                                                       |

### (d) Importer-only follow-ups

| Cluster      | Gaps                                         | Verdict                                                                                                                                                                                                                                                                                                                                    |
| ------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ETP-NEXT-027 | EID-008, BO4E-008, OET-001, TC-014           | #141 (importer issue): one policy for a missing zone, currency or tax basis. Today EnergieID assumes `TAX_EXCLUDED` and defaults a contract's zone to UTC, while tariff-core, OET and BO4E refuse or require a caller option. §3.4: "A consumer MUST refuse a document whose zone it does not know (ETP-SEM-003) rather than fall back to UTC". |
| ETP-NEXT-028 | OET-012, OET-013                             | No new issue: both are documented in the importer PR (#128). OET-012 (national default HP/HC windows mapped as fixed) is the one with a price impact; re-raise it with the PR review if the catalogue import is meant for French delivery points.                                                                                       |

## Design questions where sources disagree

1. **Does dropping a display-only field forbid LOSSLESS?** Gladys reports
   UNMAPPED_FIELD (`DISPLAY_FIELDS_NOT_CARRIED`) and is PARTIAL on every
   template; open-energy-tariffs keeps the same kind of data in a non-required
   extension, so those fields never lower its status (OET-014);
   tariff-core writes region and customer type to `provenance.notes` and calls
   the mapping LOSSLESS; BO4E reports UNMAPPED_FIELD. §12.1 ties LOSSLESS to
   "features … that matter to prices", but §12.2 makes every UNMAPPED_FIELD a
   loss. ETP-NEXT-016.
2. **How is a missing validity start represented?** `0001-01-01` (OET),
   `1970-01-01` (OCPI importer), no version (Gladys back-fill), refusal
   (tariff-core). ETP-NEXT-012.
3. **Default time zone.** EnergieID's contract importer follows upstream's UTC
   default with an ASSUMPTION; every other importer refuses a missing zone or
   requires a caller option. Whether an upstream-stated default is "known" in the
   sense of §3.4 is not settled. ETP-NEXT-027.
4. **Tax basis not stated by the source.** EnergieID infers TAX_EXCLUDED from
   upstream's separate Tax model; OET and BO4E require a caller option and refuse
   without one. §9.3 forbids relabelling a basis but says nothing about inferring
   one from the source's structure. ETP-NEXT-027.
5. **JSON-number prices.** tariff-core refuses fractional JSON numbers; the four
   others read the shortest round-trip decimal, two with an ASSUMPTION finding
   and two without. ETP-NEXT-007.
6. **Registers: qualifier or one plan per register?** tariff-core proposes a
   `register` qualifier; OET leaves both options open; EnergieID already emits one
   plan per meter type, as OETM does for subscribed power (§4.3 "published as one
   plan per power in 0.1", declarative). ETP-NEXT-005.
7. **Seasons: time condition or billing rule?** tariff-core and OET evaluate the
   season on each date; mako takes the month of the billing period's first day.
   Only the first is a resolution condition. ETP-NEXT-001.
8. **Tier selection: contract quantity or metered accumulation?** BO4E/mako
   select by declared annual consumption; EnergieID and tariff-core accumulate
   metered energy. ETP-NEXT-002.

## Proposed scope of the next RFC revision

A proposal, not a decision: nothing here changes `spec/` or tags anything.

**Which revision.** ADR 0003 labels revisions of a draft `0.1.0-alpha.N` and
rejects a patch level, so there is no "0.1.1". `0.1.0-alpha.1` is still in
preparation (spec/README.md, RFC status row) and already holds #116-#118
under `## Unreleased`. The changes below land in alpha.1 if they merge before
it is tagged (#119 gates the tag), otherwise in alpha.2. `specVersion` stays
`"0.1"`. While the major version is 0, §10.2 says "any minor version MAY change
incompatibly", so a breaking change does not force 0.2; every deferral below
has a design or evidence reason, not a compatibility one. Classes follow ADR
0003 item 4: a change is compatible "only when every outcome the previous
revision admitted is still admitted", conversion reports included.

**Settle first: three policies that change every importer's status.** The
five source manifests still to write (one per Phase B importer)
pin expected statuses and findings, and these three flip them:

| Issue | Decision                                                  | Class                                                                                                                                                                                                                       |
| ----- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #134  | how a JSON-number price is read (§3.2, §9.1)              | **Breaking** for reports: a mandatory ASSUMPTION makes today's OET output (no finding) and Gladys output (note only) non-conformant.                                                                                         |
| #139  | whether a display-only field forbids LOSSLESS (§12.1-12.3) | Compatible if it adds a non-loss category; **Breaking** if it requires one or forbids UNMAPPED_FIELD for such fields. Gladys v2 goes PARTIAL → LOSSLESS. The semantic case `conversion-report-lossless-with-loss` uses PRECISION_LOSS and is unaffected. |
| #141  | missing zone, currency or tax basis                       | Importer policy (`docs/architecture.md` or an ADR), no label, unless it amends §3.4, §9.3 or §12.3; turning the §12.3 SHOULD into a MUST is **Breaking**.                                                                   |

The statuses already disagree on one concept. §12.3 says only "A converter
whose assumption changes a price SHOULD report the result as `PARTIAL`", and no
shared list says which assumptions set a price:

- caller-supplied tax basis: OET `PRICE_BASIS_FROM_CALLER` is price-setting,
  so PARTIAL (#128, by review decision); BO4E `CALLER_PRICE_BASIS` and
  `CALLER_TIME_ZONE` are not, so LOSSLESS stays possible (#129,
  `src/importers/bo4e/plan.ts` on its branch); EnergieID's inferred
  `PRICE_BASIS_FROM_MODEL` keeps LOSSLESS (#126);
- validity sentinels lower no status: BO4E reads `enddatum` `9999-12-31` as an
  open end (`END_OF_TIME_AS_OPEN_END`, #129), OET writes `0001-01-01` for a
  missing start (`VALID_FROM_NOT_STATED`, #128);
- BO4E's HT/NT register bands carried as contract time bands
  (`REGISTER_BANDS_AS_CONTRACT_TIME_BANDS`) are not price-setting either.

#141 owns that list; #134 and #139 apply it.

**In scope.**

| Issue | Change                                                         | Class                                                                                                         | Importer statuses                                     |
| ----- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| #131  | recurring annual condition (§4.6)                              | compatible: new optional condition                                                                            | TC, OET, BO4E Tarif UNSUPPORTED → importable          |
| #135  | holiday condition naming a published set (§4.6)               | compatible; the holiday-set source (named set vs calendar observations, §4.6 note) is decided in the issue    | TC-005, BO4E-002 UNSUPPORTED → importable             |
| #136  | QUARTER, HALF_YEAR; optional proration policy (§4.7)          | compatible: new enum values, optional member                                                                  | TC-006, EID-011, BO4E-016 PARTIAL → LOSSLESS possible |
| #94   | optional `effective.from` (§4.3)                               | compatible if optional; **Breaking** if one sentinel becomes normative (OET writes `0001-01-01`, OCPI importer `1970-01-01`) | OET and OCPI importer outputs change hash once mapped |
| #138  | optional informative `applicability` (§4.1)                    | compatible: new optional member, never read by resolution                                                     | BO4E several regions UNSUPPORTED → importable         |
| #133  | plan-level price scope only (§4.1, §9.3)                       | compatible if optional with today's reading as default                                                        | BO4E-007 (mako) can state its scope instead of a loss |

Each needs new schema cases and conformance cases for the new member; no
existing case changes outcome.

**Deferred.**

- OCPI 2.2.1 cannot carry it at export: tiers #89, demand #88, index prices
  #26, feed-in #137. A rating engine prices only what the exporter emits, so the
  pivot would hold prices nothing downstream can use.
- Design question open: registers #132 (qualifier or one plan per register,
  design question 6); plan composition, the second half of #133; version
  lifecycle #22 (excluding `effective.to` from content identity changes every
  hash: **Breaking**, §10.1); contract segments and sub-day starts #21; tax
  rates #84 (its rate selector depends on #141 and §9.3).
- Evidence too thin: relative modifiers #140 (two minor gaps) becomes an
  Annex E question only.

## Inconsistencies between the five gap files

- **One concept, five categories.** JSON-number prices are `upstream-ambiguity`
  (GL-005, EID-009), `importer-limitation` (TC-019, OET-015) and
  `schema-limitation` (BO4E-010). The findings differ too: EnergieID and BO4E
  emit an ASSUMPTION, Gladys writes only a provenance note
  (`src/importers/gladys/v2.ts:1052` on its branch), open-energy-tariffs emits
  nothing, tariff-core refuses.
- **Same missing data, different category and severity.** No tax basis or zone
  is `missing-source-data-or-licence`/major in OET-001 and BO4E-008, but
  `upstream-ambiguity`/minor in EID-008.
- **Severity splits.** Controlled load is major in TC-002 and minor in OET-005
  (5,241 entries). Tiers and demand are major in EnergieID and BO4E, minor where
  they are bundled (TC-004, GL-008, GL-009, OET-006). TC-004 and GL-008/GL-009
  each bundle three or four concepts in one entry, so their severity cannot be
  per concept.
- **Category of TC-009.** It is now `missing-pivot-concept` (it was
  `upstream-ambiguity`). It proposes per-version `supersedes` and cites a
  §8.2/ETP-SEM-006 tension, so ETP-NEXT-008 files the cluster as
  `insufficient-normative-spec`.
- **Fixed after review.** GL-002 is now `upstream-ambiguity`; BO4E-018,
  BO4E-019 and BO4E-020 give the grid price sheets, contracts and feed-in rows
  of BO4E's compatibility table a gap id; EID-009 and OET-015 no longer cite
  §12.4 for a loss before import; OET-003 no longer says a seasonal plan cannot
  reach the exporter.
- **Contradictory mapping claims on the same data.** French HP/HC: the Gladys
  import uses `contractTimeBand` (correct), the OET import of the same offer uses
  the national default windows (OET-012, major). Both are documented, but the
  converged directory will hold two different plans for one offer.
