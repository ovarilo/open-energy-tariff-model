# Benchmark of existing tariff representations

Synthesis of the [research notes](README.md), all inspected on 2026-11-30. Every cell comes from
the note linked in the column header; `path:line` evidence is in that note. "Not established"
means the note does not answer the question. "—" means the note records the feature as absent.

Columns:

- **tariff-core**: [tariff-core.md](tariff-core.md) (with [tariff-catalogue.md](tariff-catalogue.md)
  where the catalogue adds something).
- **Gladys**: [gladys-energy-contracts.md](gladys-energy-contracts.md). Cells read
  "catalogue / engine" where the published catalogue (`contracts.json`, `contracts-v2.json`) and
  the Gladys core rule engine differ.
- **EnergieID**: [energieid-energy-cost.md](energieid-energy-cost.md).
- **OET**: open-energy-tariffs, [open-energy-tariffs.md](open-energy-tariffs.md).
- **BO4E / mako**: [bo4e-mako.md](bo4e-mako.md). Cells read "BO4E / mako" where they differ.
- **OCPI 2.2.1**: [ocpi-tariffs.md](ocpi-tariffs.md) (spec `v2.2.1-d2`, crate `ocpi-tariffs`
  0.54.0) and [ev-charge-ledger.md](ev-charge-ledger.md) (Ledger, crate pinned at 0.51.0).

## Comparison matrix

| Criterion | tariff-core | Gladys (catalogue / engine) | EnergieID | OET | BO4E / mako | OCPI 2.2.1 |
|---|---|---|---|---|---|---|
| Supplier & offer identities | `supplier {id,name}`, namespaced `plan_id` | Dash-joined folder key only (`edf-tempo`), not splittable | `supplier_key` / `product_key` in a user-filled registry; no supplier data ships | `meta.id` slug, `provider`, `distributor`, `plan`, `sourceId` | `_id` (free), `bezeichnung`, `anbieter` / `(tenant, lf_mp_id, product_code, valid_from)` | CPO `country_code` + `party_id` + `id`; no supplier concept |
| Public offers vs subscribed contracts | Both: `PlanVersion` vs `Contract` / `ContractSegment` | Offers per kVA / contracts only inside a Gladys instance (`t_energy_contract`) | Both: `Supplier.products` vs `Contract` / `ContractHistory` | Offers only; user plans stay in the app | `Angebot` vs `Vertrag` / `angebote` vs vertragd contracts | CPO tariff only; no subscriber contract in the Tariff object |
| Immutable versions | Content-hash version IDs, frozen dataclasses; not enforced by the library; append-only in tariff-catalogue | No: whole-catalogue snapshot per push, values corrected in place | No id, hash or marker; versions ordered by `start` | No: one mutable file per plan | `_version` is the schema version / `product_history` INSERT-only, non-overlap constraint | No: one `id` updated in place, `last_updated` |
| Effective vs publication dates | `effective {from,to}` half-open; no publication date (`retrieved_at` only) | `start_date` / `end_date` **inclusive**; no publication date | Effective `start` only; `TariffVersion` forbids `end` (a `Contract` may have one) | `validFrom` only; `updated`, `sourceUpdated` | `anwendungVon`, `zeitlicheGueltigkeit` (inclusive), `preisstand` / `valid_from`/`valid_to` inclusive | `start_date_time` / `end_date_time` (UTC), `last_updated` |
| Historical contracts | `Contract.segments` `[from,to)`; bill splits at segment boundaries | All CRE ranges since 2012 as dated rows / v2 turns them into `dates` conditions plus synthetic back-fills | `ContractHistory`; a gap yields no cost | — (`history[]` documented, rejected by the schema) | `Tarifpreiszeitscheibe` slices / version rows + history | Successive tariffs with non-overlapping windows per `type` on a connector |
| Fixed vs variable prices | Fixed `Decimal` or host-resolved `RateSource` | Fixed per range / `price_from_calendar` | `constant_cost` + `variable_costs` on indexes | Fixed numbers only | `Preistyp`, `FESTPREIS` / Grundpreis + Arbeitspreis, indexed price | Fixed numbers per element |
| Time-of-use | Named `schedules`, minute resolution, may wrap midnight | HP/HC slots are user-supplied placeholders; Tempo peak 06:00–22:00 hard-coded / `time`, `weekdays` | `scheduled`: weekdays + `[start,end)` | Interval schedule, minute resolution | `Zaehlzeitdefinition` → register code (HT/NT) / HT/NT from meter registers, not clock windows | `start_time`/`end_time` (Location local time), `day_of_week` |
| Seasonal | `seasons {from,to}` by `MM-DD` | Not used / `months`, `season` | — (only by new version) | `seasons` by month + `seasonRates` | `Zaehlzeitsaison` via free-text `saisonprofil` / month bands by first day of billing period | — (only `start_date`/`end_date` ranges) |
| External categorical calendars (Tempo/EJP) | — (workaround: numeric `RateSource`) | Key `tempo` only, `calendars: []`, EJP absent / first-class calendars with `day_starts_at`; colours from Gladys Plus | — | — ("future", needs a day-type dimension) | — / — | — (no date-list restriction) |
| Dynamic prices | `RateSource` resolved by the host | — / `price_from_calendar` | `Index` (ENTSO-E day-ahead, …) | Not stored (consumed live) | `dynamischePreispositionQuelle` string, referenced COM absent / § 41a EPEX day-ahead | Not established |
| Subscription | `fixed` per day/month/quarter/year | Monthly amount per range and kVA (annual ÷ 12) / `fixed`, added at display time | `fixed` `periodic` (ISO duration) | `supply.daily` only | `GRUNDPREIS` / `grundpreis_ct_per_day` | — (FLAT is a per-session fee) |
| Power-dependent | — (kVA only as demand measure) | kVA key, prices repeated per kVA / `power_threshold` | `capacity` €/MW/period; no kVA grid | — (kVA only in plan id) | `LEISTUNGSPREIS`, `kwInklusive` / `leistungspreis_strom_ct_per_kw_month` | `min_power`/`max_power`, `min_current`/`max_current` restrictions |
| Consumption tiers | `blocks` with `tiers` | — / `tier` | `tiered` bands | Reserved (v1.1) | `Preisstaffel` (contradictory bound wording) / `block_tiers` | `min_kwh`/`max_kwh` on session energy |
| Taxes & network | `tax {inclusive, rate}` informational; `kind: network`, `pass_through` | TTC only, HT dropped / `tax` component | First-class distributor, fees and versioned taxes | No tax field (FR is TTC); distributor as identity | `Steuerbetrag`, `Konzessionsabgabe`, `PreisblattNetznutzung` / dated Stromsteuer, USt, BEHG | `price` excl. VAT + `vat` %; no network concept |
| Import / export (feed-in) | `direction: import|export` | Consumption only; `production` reserved and refused | `injection` group, negative costs | `import` / `export` structures | `Energierichtung` / `EINSPEISUNG`, `EEG` products | Not established |
| Currency & decimals | ISO 4217; Decimal strings, floats rejected | `"euro"`, integer EUR × 10⁴ (v1) / ISO `EUR`, decimal numbers (v2) | Euro implicit; Python `float`, €/MWh | ISO 4217; JSON floats, `round(n, 5)` | `Waehrungscode`, `decimal` without scale / ct, `rust_decimal` | ISO 4217; JSON numbers, 4 decimals, no rounding rule (crate: half-even) |
| TZ / DST | IANA `timezone`, aware instants | None in v1; v2 hard-codes `Europe/Paris` / IANA, DST-aware | IANA `timezone` per contract | IANA, wall-clock; no DST rule | Offsets only, no IANA / `Europe/Berlin` hard-coded | UTC timestamps; restrictions in `Location.time_zone`; Tariff has no zone |
| Missing / provisional data | `confidence`, `partial`, `unmapped_features[]` | Empty CSV prices skipped silently / missing colour → fallback silently | NaN propagates; no flag | `verified`, `notes` | `Preisstatus` `VORLAEUFIG` / "a missing input is a refusal, never a zero" | No matching element → no cost for that dimension (silent in the crate) |
| Provenance & data licensing | `source {type, url, retrieved_at, raw_sha256}`; no licence field | None | Sources listed in a README; no per-file source | `source`, `sourceUrl`, `license`, `contributor`, CI licence rules | `anbieter`, `herausgeber`, `urheber` / `dyn_source` | None |
| Import / export capabilities | Import AU CDR; export canonical JSON + JSON Schema | GitHub release JSON (v1, v2); per-folder JS converters | YAML/JSON, VREG Excel parsers; pandas output | Importers (AU, US, UK, FR, CH, DK, …); compiled JSON, JS SDK | JSON Schema files / REST, BO4E feed, EDIFACT | JSON over OCPI; non-normative OpenAPI; no JSON Schema; crate lint/price/explain |
| Governance | Single maintainer, Copilot-assisted; active 2026-10-08 → 10-10 only | Gladys core developers; release per push; 6 contributors | Single maintainer at EnergieID; releases Oct–Nov 2026 | Single maintainer; 303 commits since 2026-06 | Hochfrequenz, `vYYYYMM` releases / single maintainer, "experimental", pre-1.0 | Not established (crate: tandemdrive, frequent releases) |
| Software licence | MIT | **No LICENSE** (`package.json` ISC; one file Apache-2.0) / Apache-2.0 | MIT | MIT text, GitHub `NOASSERTION` | No LICENSE (`pyproject.toml` MIT) / MIT OR Apache-2.0 | Crate MIT OR Apache-2.0 |
| Dataset licence | No dataset; fixtures unlicensed | None declared; EDF rows from CRE (no named licence) | Covered by repo MIT; upstream terms not examined | Per entry (`CC0-1.0`, `CC-BY-4.0`, `other`) | n/a | Spec text CC BY-ND 4.0 |

### Other projects inspected

| Project | Why it is not a column | What it contributes |
|---|---|---|
| [tariff-catalogue](tariff-catalogue.md) | Uses tariff-core's schema verbatim | Append-only storage, `first_seen`/`last_seen`, withdrawal instead of deletion |
| [ratebook](ratebook.md) | US only; 12 × 24 hourly matrices; no time zone | Rich `SourceDocument` provenance; CC0 data with Apache-2.0 code |
| [EDF_Simulateur_Prix](edf-simulateur-prix.md) | GPL-3.0; no machine export format | The only inspected project that models Tempo **and** EJP calendars, with `previousDayBefore: 6` for Tempo; missing calendar days default to blue |

## Challenging the hypothesis

The starting hypothesis was: *tariff-core provides the contract and versioning model, Gladys
provides the calendar rules*.

### tariff-core as the contract and versioning model

| For | Against |
|---|---|
| Clear Plan / PlanVersion / Contract / ContractSegment split, "history is never rewritten" (schema.md:25-33) | The published JSON Schema requires only `commodity`; `id`, `plan_id`, `effective` are optional (plan.v1.json; models.py:298-325) |
| Content-addressed version ID `{plan_id}@{from}#{hash8}` (serialise.py:262-277), with pinned hash tests (test_serialise.py:55-139) | The hash covers `effective.to`, `notes`, `display_name`: closing a version changes its ID (serialise.py:196-230) |
| Contract segments embed a frozen copy of the plan (schema.md:301) | `validate_plan` implements only part of the 7 documented rules (validate.py:32-96); contract `overrides` are never applied; overlapping or gapped segments are not checked (contract.py:41-52); an unmatched date silently falls back to the top-level plan (bill.py:461-468) |
| Decimal-only money, floats rejected (parse.py:113-114) | No publication date, no supersession link |
| tariff-catalogue enforces append-only storage (`ArchiveConflictError`, archive.py:114-132) | No day-category calendar: Tempo is expressible only as an opaque numeric `RateSource` (schema.md:94, 132; bill.py:325-342) |
| Schema change policy (additive = minor, breaking = `v2`; schema.md:319-323) | 3 days of activity (2026-10-08 → 2026-10-10), idle since; single maintainer, mostly Copilot-authored PRs; "working names may change" (schema.md:11) |

Verdict: the **concepts** hold (plan/version/contract, immutable content-addressed versions). The
**implementation** enforces little of them, and the version identity is unstable across closing
a version. Neither the library nor the catalogue has a calendar dependency.

### Gladys as the calendar-rule model

| For | Against |
|---|---|
| Engine grammar: `time`, `weekdays`, `months`/`season`, `dates`, `calendar`/`not_calendar`, `tier`, `power_threshold`; components `consumption`, `fixed`, `tax`, `demand` (spec `energy-contracts.md:79-90`) | The catalogue uses BASE, an HP/HC placeholder and Tempo `calendar` + `time` only; no season, tier, holiday or EJP rule is published |
| Calendars are first-class, with `granularity`, `timezone` and `day_starts_at: '06:00'` for Tempo (`templates/internal.js:6-12`; lookup `calendar.lookup.js:94-96`) | The catalogue ships `calendars: []` (`process-v2.js:294`); colours come from the proprietary Gladys Plus gateway (`edf-tempo/index.js:38-60`) |
| IANA, DST-aware evaluation; half-open time windows (spec §7.3, lines 270-274) | A missing colour silently selects the fallback (blue off-peak, even at peak hours; spec line 85) |
| Validated against tariff families from many countries (spec §6, lines 195-218) | History is encoded as `dates` conditions inside one tariff, with synthetic back-filled rows (`process-v2.js:98-190`); limits (16 components, 64 rules, 8 calendars) force pruning (spec lines 179-181) |
| — | v1 prices are TTC-only integers (EUR × 10⁴; v2 uses decimal EUR); no LICENSE on energy-contracts; engine merged 2026-10-08 (PR #3130) |

Verdict: the **calendar-dependency concept** (a named categorical calendar with a day start,
referenced by rules) is the strongest idea found. EDF_Simulateur_Prix independently uses the same
06:00 carry-over. The **published data** is not a calendar-rule dataset, and its silent fallback is
the behaviour this repository must not reproduce.

### No other model covers both

EnergieID, open-energy-tariffs, BO4E/mako and OCPI 2.2.1 have no categorical calendar at all.
EnergieID and BO4E/mako are strong on taxes and network charges, which neither tariff-core nor
Gladys separates for France.

## Implications for M0

| Finding | M0 decision |
|---|---|
| No model has both robust versioning and categorical calendars, and the best candidates are weeks old | Minimal **experimental** IR in `src/domain` (`TariffDefinition`, `TariffVersion`, `CalendarDependency`, `CalendarObservations`). It is not a proposed standard; no existing model is adopted as canonical in M0 |
| Among the sources read, Gladys v1 `contracts.json` carries BASE, HP/HC and Tempo in one machine-readable shape; CRE splits them over three CSVs, OET skips Tempo, EDF_Simulateur_Prix is GPL-3.0 with no machine export format | M0 importer reads the v1 shape; fixtures reproduce the **format** only (see [../licensing.md](../licensing.md)) |
| Gladys and EDF_Simulateur_Prix default a missing colour silently | A missing calendar day is **unknown**; resolution reports `MISSING_CALENDAR_VALUE` |
| The Ledger prices a session with **one** tariff, the first active at session start ([ev-charge-ledger.md](ev-charge-ledger.md) §2.1, crate 0.51.0 `src/price/tariff.rs:186-194`; same in 0.54.0, [ocpi-tariffs.md](ocpi-tariffs.md) `price/tariff.rs:462-470`) | Export one OCPI tariff per requested range, ENERGY elements restricted by `start_date`/`end_date` and `start_time`/`end_time` |
| Inside an active tariff, a period with no matching element costs 0 silently (crate `tariff.rs:139-185`, `price.rs:1303-1363`); with no active tariff the Ledger answers 422 `pricing_failed` (`Warning::NoValidTariff`, crate `price.rs:858`) — [ev-charge-ledger.md](ev-charge-ledger.md) §2.2, §2.5 | A missing colour makes the export `UNSUPPORTED`, never a gap. Truncating `end_date_time` was rejected: a session starting inside the window is priced in full |
| Restrictions are checked only at the start of each charging period; periods are never split | Callers must send a `charge_curve` split at 06:00, 22:00, local midnight and version changes (see [../architecture.md](../architecture.md)) |
| OCPI `price` is excl. VAT; Gladys v1 is TTC; CRE HT also strips excise and CTA ([french-tariff-data.md](french-tariff-data.md) §1) | `price = TTC / (1 + VAT rate)` with an explicit rate input; 4-decimal rounding reported `PARTIAL`. The VAT rate before 2025-08-01 is **not established** by the notes |
| OCPI has no periodic charge | Subscriptions are reported as unmapped, never turned into a per-session fee |
| OCPI has no categorical calendar, TIME/PARKING_TIME/`step_size` have no energy-IR equivalent | Native OCPI: lossless only as verbatim passthrough; native → IR is `PARTIAL`/`UNSUPPORTED` |
| CRE `DATE_DEBUT` gives a date, not a time | **Assumption**: a version starts at local 00:00 of its effective date, including the Tempo 00:00–06:00 slice (open question) |

## Recommendation

> **Recommendation, not a decision.** It is for M1 and depends on maintainers' interest, which
> nobody has asked about yet (see [../collaboration-proposal.md](../collaboration-proposal.md)).

| Option | Assessment |
|---|---|
| **Adopt** an existing model as canonical | Not recommended now: no candidate carries both categorical calendars and robust versioning. tariff-core had 3 days of activity with a single maintainer; the Gladys rule engine was merged on 2026-10-08 (energy-contracts itself dates from 2025-09-29, with 6 contributors) |
| **Collaborate** on shared fixtures and conformance tests | **Recommended first, in all cases**: French BASE / HP/HC / Tempo fixtures with DST days, missing-colour cases and expected projections are useful to tariff-core, Gladys, open-energy-tariffs and this repository whatever the model, and need no one to give up their format |
| **Extend** tariff-core | Strongest *design* for versioning (Plan / PlanVersion / Contract split, decimal strings, IANA zones), but the weakest *governance* signal: three days of activity (2026-10-08 to 10-10), idle since, single maintainer, 0 stars. Worth proposing a **calendar-dependency** concept (inspired by Gladys's `day_starts_at` calendars), a version identity that survives closing a version, and enforcement of its documented rules, **only if** the maintainer responds; otherwise reuse the design, not the project |
| **Extend** open-energy-tariffs | Most active and best licensed per entry, with French data, but its closed v1 schema has float prices, no immutable versions and no `validTo`; adopting it as the canonical model would mean redesigning its core, not extending it. Better as a catalogue partner (M3) and a consumer of the shared fixtures |
| **Extend** the Gladys rule engine | Most expressive calendar rules (day start, time slots, seasons, tiers), but it is the internal format of one application, its catalogue has no LICENSE file and uses only a fraction of the engine. Best treated as the reference for calendar semantics, not as the exchange format |

Suggested direction for M1: keep the M0 IR experimental; publish the French fixtures and expected
projections as a shared conformance set; write the calendar-dependency concept as a small,
model-neutral proposal that tariff-core (versioning) and Gladys (calendars) can both map to; then
decide, based on the maintainers' answers, whether to extend tariff-core, converge on a neutral
specification, or keep a thin adapter layer over several models. The preliminary hypothesis
(tariff-core for contracts and versions, Gladys for calendar rules) holds on design, not on
governance.
