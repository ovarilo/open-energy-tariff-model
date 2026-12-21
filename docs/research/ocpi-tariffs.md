# OCPI 2.2.1 Tariffs and the `ocpi-tariffs` crate

| | |
|---|---|
| Spec source | https://github.com/ocpi/ocpi (`mod_tariffs.asciidoc`, `mod_cdrs.asciidoc`, `types.asciidoc`, `mod_locations.asciidoc`) |
| Spec revisions inspected | tag `v2.2.1-d2` = `d7d82b6524106e0454101d8cde472cd6f807d9c7` (2023-09-11, **primary, all line numbers below unless stated**); tag `2.2.1` = `480973547169dee2fe6d12b1a0fe604623efcbb5` (original 2.2.1); commit `a57ecb624fbe0f19537ac7956a11f3019a65018f` (the revision `ocpi-tariffs` pins; its `mod_tariffs.asciidoc` equals branch `release-2.2.1-bugfixes` head `ca8c04c`, 2026-05-28); tag `v2.3.0` = `5a675d3a21c045c64b7b0d00abbd422fe9947060` (2025-02-21) |
| OpenAPI source | https://github.com/ocpi/openapi-specification `7bacd82ba531fc565fc6d7a09a49d4dabd3aaef0` (2026-05-13) |
| Crate | https://crates.io/crates/ocpi-tariffs `0.54.0` (2026-11-02), repo https://codeberg.org/tandemdrive/ocpi-tariffs, release commit `784c39ee2cd7d344c8a9aa5aca7695ad9ad27198` (from the crate's `.cargo_vcs_info.json`; `src/` of the published tarball is byte-identical to the repo at that commit). Repo `main` is at `d8b8d43` (2026-11-06, unreleased, 122 commits after tag `0.53.0`). |
| Date inspected | 2026-11-30 |
| Spec licence | CC BY-ND 4.0 ("This document is made available under the _Creative Commons Attribution-NoDerivatives 4.0 International Public License_", `copyright.asciidoc`, same text at 2.2.1-d2 and 2.3.0). GitHub SPDX: `NOASSERTION`. |
| OpenAPI repo licence | no LICENSE file, GitHub SPDX null |
| Crate licence | `MIT OR Apache-2.0` (workspace `Cargo.toml`, `LICENSE-MIT`, `LICENSE-APACHE`; crates.io metadata) |

The field-by-field mapping of an OCPI 2.2.1 tariff into OETM 0.1 is specified in [docs/sources/ocpi-2.2.1.md](../sources/ocpi-2.2.1.md).

Modal verbs are reported as written. Where the spec sentence has none, that is stated.

## 1. Version deltas that matter for quoting

- 2.2.1 → 2.2.1-d2: changelog "Lots of editing and rewriting of Tariffs and step_size documentation" and "Added an explanation of why the Tariffs module doesn't say anything about price rounding" (`changelog.asciidoc` at v2.3.0, section "Changes between 2.2.1 and 2.2.1-d2"). The **evaluation-order paragraph, the `step_size` row and the TariffRestrictions preamble were reworded** (quoted for both below). The TariffRestrictions table rows (`start_time` … `reservation`) are textually identical (diff of the table between tag `2.2.1` and `v2.2.1-d2`: no row differs).
- 2.2.1-d2 → `a57ecb6` / `release-2.2.1-bugfixes`: only `mod_tariffs.asciidoc` lines 926-1016 differ: an added NOTE that `step_size` is gone in OCPI 3.0, and the "switching to Free-of-Charge Tariff Element" example's figures corrected (d2: total € 0.80; a57ecb6: charging 12 min at 2.40/h = 0.48, parking 15 min at 1.00/h = 0.25, total € 0.73).

## 2. Tariff object (`mod_tariffs.asciidoc:242-319`)

| Field | Type | Card. | Spec text (verbatim, abridged) |
|---|---|---|---|
| `country_code` | CiString(2) | 1 | ISO-3166 alpha-2 of the owning CPO |
| `party_id` | CiString(3) | 1 | ID of the owning CPO |
| `id` | CiString(36) | 1 | "Uniquely identifies the tariff within the CPO's platform (and suboperator platforms)." |
| `currency` | string(3) | 1 | "ISO-4217 code of the currency of this tariff." |
| `type` | TariffType | ? | "When omitted, this tariff is valid for all sessions." (`:279`) |
| `tariff_alt_text` | DisplayText | * | multi-language alternative text |
| `tariff_alt_url` | URL | ? | human-readable explanation page |
| `min_price` | Price | ? | "When this field is set, a Charging Session with this tariff will at least cost this amount." (`:282`) |
| `max_price` | Price | ? | "When this field is set, a Charging Session with this tariff will NOT cost more than this amount." (`:285`) |
| `elements` | TariffElement | + | list of Tariff Elements |
| `start_date_time` | DateTime | ? | "The time when this tariff becomes active, in UTC, `time_zone` field of the Location can be used to convert to local time." (`:287`) |
| `end_date_time` | DateTime | ? | "The time after which this tariff is no longer valid, in UTC, `time_zone` field if the Location can be used to convert to local time." (`:289`) |
| `energy_mix` | EnergyMix | ? | "Details on the energy supplied with this tariff." |
| `last_updated` | DateTime | 1 | "Timestamp when this Tariff was last updated (or created)." |

- `min_price`/`max_price` NOTE (`:295-303`): "So as a rule, they both apply: - The total cost of a Charging Session excluding VAT can never be lower than the `min_price` excluding VAT. - The total cost of a Charging Session including VAT can never be lower than the `min_price` including VAT." (same shape for `max_price`, "never be higher").
- `start_date_time`/`end_date_time` NOTE (`:305-311`): "it is common to not switch the Tariff until the ongoing session is finished. But this is NOT a requirement of OCPI".
- `tariff_alt_text` NOTE (`:315-317`): "When a Tariff contains both the `tariff_alt_text` and `elements` fields, the `tariff_alt_text` SHALL only contain additional tariff information in human-readable text, not the price information that is also available via the `elements` field."
- Rounding NOTE (`:269`, added in d2): "There are no parameters related to price rounding in the Tariff object or any of it constituent objects. Nor does the specification text of this module give any requirements about how to do price rounding."
- `TariffType` enum (`:1176-1187`): `AD_HOC_PAYMENT`, `PROFILE_CHEAP`, `PROFILE_FAST`, `PROFILE_GREEN`, `REGULAR`.
- Several tariffs per connector (`mod_locations.asciidoc:677-680`, `Connector.tariff_ids`): "Multiple tariffs are possible, but only one of each Tariff.type can be active at the same time. Tariffs with the same type are only allowed if they are not active at the same time: start_date_time and end_date_time period not overlapping." (no modal verb; "are only allowed").

### Element evaluation order and no-match

2.2.1-d2 (`:252`, modal "will be used"):

> When the list of Tariff Elements contains more than one Element that has a Price Component for a certain dimension, then the first Tariff Element with a Price Component for that dimension in the list with matching Tariff Restrictions will be used. Only one Price Component per dimension can be active at any point in time, but multiple Price Components for different dimensions can be active at once.

Original 2.2.1 (`tag 2.2.1:mod_tariffs.asciidoc:245-248`):

> When the list of Tariff Elements contains more than one Element with the same Tariff Dimension (ENERGY/FLAT/TIME etc.), than the first Tariff Element with that Dimension in the list with matching Tariff Restrictions will be used. Only one Tariff per Element type can be active at any point in time, but multiple Tariff Types can be active at once.

Per-dimension lookup (d2 `:1037`, TariffElement): "applicable Price Components are looked up separately for each dimension, as described under the Tariff object. Therefore it is possible that a Price Component for one dimension is found in a Tariff Element that occurs earlier in the list of Tariff Elements than for another dimension."

No match (d2 `:254-256`, identical in 2.2.1 `:251-253`; modal "there will be"):

> When no Tariff Element with a specific Dimension is found for which the Restrictions match, and there is no Tariff Element in the list with the given Dimension without Restrictions, there will be no costs for that Tariff Dimension.

Advice (d2 `:258-263`): "It is advised to always add a "default" Price Component per dimension. This can be achieved by adding a Tariff Element without restrictions after all other occurrences of the same dimension in the list of Tariff Elements." 2.2.1 adds "(the order is important)".

Free of charge (d2 `:265`): "a Tariff containing one Tariff Element with no restrictions containing one Price Component with `type` = `FLAT` and `price` = `0.00` has to be provided."

## 3. TariffElement (`:1033-1045`)

`price_components` PriceComponent `+`; `restrictions` TariffRestrictions `?`.

## 4. PriceComponent (`:912-944`)

| Field | Type | Card. | Text |
|---|---|---|---|
| `type` | TariffDimensionType | 1 | "The dimension that is being priced" |
| `price` | number | 1 | "Price per unit (excl. VAT) for this dimension." |
| `vat` | number | ? | "Applicable VAT percentage for this tariff dimension. If omitted, no VAT is applicable. Not providing a VAT is different from 0% VAT, which would be a value of 0.0 here." |
| `step_size` | int | 1 | see below |

`step_size`, d2 `:923`: "Minimum amount to be billed. That is, the dimension will be billed in this `step_size` blocks. Consumed amounts are rounded up to the smallest multiple of `step_size` that is greater than the consumed amount." 2.2.1 `:875`: "Minimum amount to be billed. This unit will be billed in this `step_size` blocks. Amounts that are less then this `step_size` are rounded up to the given `step_size`." No modal verb in either.

TariffDimensionType (`:1048-1059`): `ENERGY` "Defined in kWh, `step_size` multiplier: 1 Wh"; `FLAT` "Flat fee without unit for `step_size`"; `PARKING_TIME` "Time not charging: defined in hours, `step_size` multiplier: 1 second"; `TIME` "Time charging: defined in hours, `step_size` multiplier: 1 second". No unit for current/power-based pricing exists; power only appears as a restriction.

CDR-side `step_size` rule (`mod_cdrs.asciidoc:279-283`, modal SHALL): "When calculating the cost of a charging session, `step_size` SHALL only be taken into account once per session for the TariffDimensionType `ENERGY` and once for `PARKING_TIME` and `TIME` combined." And (`:297-300`): "The `step_size` for the PriceComponent that is used to calculate the cost of such a 'last' ChargingPeriod SHALL be used. If the `step_size` differs for the different TariffElements, the `step_size` of the last relevant PriceComponent is used." And (`:306`): "The `step_size` uses the total amount of a certain unit used during a session, not only the last ChargingPeriod."

a57ecb6 / bugfixes only: "Users of OCPI 2.2.1 looking to be ready for a transition to OCPI 3.0 or to maximize interoperability with OCPI 3.0 are advised to effectively avoid using `step_size` by setting `step_size` to 1 always." (same NOTE in v2.3.0 `:969`).

## 5. TariffRestrictions (`:1063-1125`)

Preamble (`:1065-1069`): "These restrictions are not to be interpreted as making the Tariff Element applicable or not applicable for the entire Charging Session. When more than one restriction is set, they are to be treated as a logical AND. So a Tariff Element is active if and only if all of the properties in its `TariffRestrictions` match." Original 2.2.1 (`tag 2.2.1:mod_tariffs.asciidoc:1000-1002`): "These restrictions are not for the entire Charging Session. They only describe if and when a TariffElement becomes active or inactive during a Charging Session. When more than one restriction is set, they are to be threaded as a logical AND. So all need to be valid before this tariff is active."

| Field | Type | Verbatim key text | Bound |
|---|---|---|---|
| `start_time` | string(5) | "Start time of day in local time, the time zone is defined in the `time_zone` field of the Location, for example 13:30, valid from this time of the day. Must be in 24h format with leading zeros. ... Regex: `([0-1][0-9]\|2[0-3]):[0-5][0-9]`" (`:1075-1077`) | "valid from" |
| `end_time` | string(5) | "End time of day in local time, the time zone is defined in the `time_zone` field of the Location, for example 19:45, valid until this time of the day. Same syntax as `start_time`. If end_time < start_time then the period wraps around to the next day. To stop at end of the day use: 00:00." (`:1078-1082`) | "valid until"; inclusivity not stated |
| `start_date` | string(10) | "Start date in local time, ... for example: 2015-12-24, valid from this day (inclusive)." (`:1083-1085`) | inclusive |
| `end_date` | string(10) | "End date in local time, ... for example: 2015-12-27, valid until this day (exclusive)." (`:1086-1088`) | **exclusive** |
| `min_kwh` | number | "Minimum consumed energy in kWh, for example 20, valid from this amount of energy (inclusive) being used." | inclusive |
| `max_kwh` | number | "Maximum consumed energy in kWh, for example 50, valid until this amount of energy (exclusive) being used." | exclusive |
| `min_current` | number | "Sum of the minimum current (in Amperes) over all phases ... When the EV is charging with more than, or equal to, the defined amount of current, this TariffElement is/becomes active. ... This describes NOT the minimum current over the entire Charging Session. ... the TariffElement MUST no longer be active when the charging current drops below the defined value." (`:1091-1096`) | >= |
| `max_current` | number | "When the EV is charging with less than the defined amount of current, this TariffElement becomes/is active. ... MUST no longer be active when the charging current raises above the defined value." | < |
| `min_power` | number | "Minimum power in kW ... more than, or equal to ... MUST no longer be active when the charging power drops below the defined value." (`:1103-1108`) | >= |
| `max_power` | number | "Maximum power in kW ... less than the defined amount of power ... MUST no longer be active when the charging power raises above the defined value." | < |
| `min_duration` | int | "Minimum duration in seconds the Charging Session MUST last (inclusive). When the duration of a Charging Session is longer than the defined value, this TariffElement is or becomes active." (`:1115-1117`) | inclusive |
| `max_duration` | int | "Maximum duration in seconds the Charging Session MUST last (exclusive). When the duration of a Charging Session is shorter than the defined value, this TariffElement is or becomes active." (`:1118-1120`) | exclusive |
| `day_of_week` | DayOfWeek | * "Which day(s) of the week this TariffElement is active." | MONDAY..SUNDAY |
| `reservation` | ReservationRestrictionType | "When this field is present, the TariffElement describes reservation costs. ... A reservation can only have: FLAT and TIME TariffDimensions" (`:1122-1124`) | `RESERVATION`, `RESERVATION_EXPIRES` |

Timezone of restrictions: **no modal verb**. The sentence is declarative: "in local time, the time zone is defined in the `time_zone` field of the Location". `Location.time_zone` is `string(255)`, card. 1: "One of IANA tzdata's TZ-values representing the time zone of the location." (`mod_locations.asciidoc:486`). A Tariff carries no timezone of its own; restriction evaluation depends on the Location it is attached to.

Timestamps: "All timestamps SHALL be in UTC." (`types.asciidoc:16`). Tariff `start_date_time`/`end_date_time` are UTC; the Location `time_zone` "can be used to convert" (modal "can").

No holiday restriction, no month/season restriction, no date-list restriction exists in 2.2.1. Dates are expressible only as `start_date`/`end_date` ranges per element.

## 6. Decimals

`types.asciidoc:56-57` (no modal verb): "Numbers in OCPI are formatted as JSON numbers. Unless mentioned otherwise, numbers use 4 decimals and a _sufficiently large amount_ of digits." `Price` class (`types.asciidoc:59-68`): `excl_vat` number 1, `incl_vat` number ?. Same text in the original 2.2.1 tag.

## 7. JSON Schema

- No JSON Schema file exists in the `ocpi/ocpi` repository at any inspected revision (`grep -rli '"$schema"\|json schema'` empty).
- The `ocpi` GitHub organisation publishes `ocpi/openapi-specification` (repos in org: `Samples`, `ocpi`, `old-github-pages`, `ocpi-tool`, `openapi-specification`, `ocpi.github.io`). It holds an OpenAPI (YAML) description per version, including `ocpi/2.2.1/modules/tariffs/schema.yaml` (313 lines) with e.g. `pattern: '^([0-1][0-9]|2[0-3]):[0-5][0-9]$'` for `start_time`/`end_time` and `required: [..., step_size]` for PriceComponent. Its README says only "OpenAPI Specification"; it states no normative status relative to the asciidoc and carries no licence file. Last commit 2026-05-13.

## 8. OCPI 2.3.0 tariff changes (diff `v2.2.1-d2..v2.3.0` of `mod_tariffs.asciidoc`, 131 lines)

- `min_price`/`max_price` become `PriceLimit {before_taxes 1, after_taxes ?}` instead of `Price`.
- New `tax_included` (TaxIncluded `YES | NO | N/A`, card. 1) and `preauthorize_amount` (number, ?).
- `PriceComponent.price`: "Price per unit for this dimension. This is including or excluding taxes according to the `tax_included` field of the Tariff". The "0.0 VAT differs from omitted" sentence is removed.
- Added the `step_size` / OCPI 3.0 NOTE; North-American tax examples.
- No change to TariffRestrictions, TariffElement, evaluation order or the no-match rule.
- Changelog 2.2.1-d2 → 2.3.0: "Support for North American taxes", "Make OCPI Extensible", new Payments module.

## 9. `ocpi-tariffs` crate (0.54.0)

### Identity and scope

- Library `ocpi-tariffs` and CLI crate `ocpi-tariffs-cli` (binary `ocpi-tariffs`), workspace version 0.54.0, edition 2024, `rust-version = "1.96"`. crates.io downloads: 24,859; versions 0.49.1 to 0.54.0 published 2026-06-29 to 2026-11-02.
- Supported OCPI versions: `Version::V221` and `Version::V211` (`src/lib.rs:154`). 2.1.1 tariffs are converted to the 2.2.1 model before pricing (`src/tariff.rs:368-380`, `to_v221`). README: "Specifically for the OCPI 2.2.1 and some support for the OCPI 2.1.1 version." No OCPI 2.3.0 support. Goal: "Support OCPI 3 tariffs soon after OCPI 3 is finalized."
- README limitations: "restricted to applying a single tariff per CDR"; "Reservation pricing is not supported" (`README.md:74`).
- Fields not read when pricing: "We don't parse the `type`, `tariff_alt_text`, `tariff_alt_url`, `energy_mix` or `last_updated` fields as they do not affect the generation of the CDR." (`src/tariff/v221.rs:34-35`). So `TariffType` plays no part in tariff selection.

### Public API surface (`src/lib.rs:1-15` doc, and the items named)

| Function | Purpose |
|---|---|
| `json::parse_object(&str) -> json::Document` | parse |
| `tariff::infer_version` / `cdr::infer_version` (`tariff.rs:257`, `cdr.rs:38`) | guess 2.1.1 vs 2.2.1 |
| `tariff::from_json(doc, Version)` / `cdr::from_json` (`tariff.rs:286`, `cdr.rs:67`) | schema check, returns value plus `warning::Set` |
| `cdr::price(&cdr, price::TariffSource, chrono_tz::Tz) -> Verdict<price::Report, price::Warning>` (`cdr.rs:155-162`) | price a CDR; `TariffSource::UseCdr` or `Override(Vec<tariff>)` (`price.rs:736-749`) |
| `tariff::lint(&Versioned) -> lint::tariff::Report` (`tariff.rs:547`) | lint |
| `tariff::fix(...)` (`tariff.rs:590`) and module `fix` (`fix::edits`, `fix::apply`) | mechanical fixes for lint warnings |
| `tariff::explain(&Versioned, Language) -> Verdict<String, Warning>` (`tariff.rs:630`) | natural-language description (en-US, nl-NL) |
| `generate::cdr_from_tariff(&tariff, &Config) -> Verdict<Report>` (`generate.rs:295`), `cdr::generate_from_tariff` (`cdr.rs:100`) | synthesise a CDR from a tariff |
| `timezone::find_or_infer(&cdr) -> Verdict<Source, Warning>` (`timezone.rs:140`) | timezone from the CDR |

There is no "guess/normalise to canonical tariff" output API beyond version guessing and `fix`; normalisation (`price/tariff.rs:476`, `normalize_all`) is `pub(super)`.

### Timezone handling

- `cdr::price` takes the timezone as a parameter. All restriction checks convert the UTC instant to that zone: `local_time()`, `local_date()`, `local_weekday()` use `self.date_time.with_timezone(&self.local_timezone)` (`price.rs:187-200`).
- `timezone::find_or_infer` (`timezone.rs:123-140` doc): reads a `time_zone` field wherever it appears in the CDR, else infers from the location `country`: "Inferring works only for a country with a single timezone, which in practice means Europe."
- Probe: a CDR with `cdr_location.country = "FRA"` priced without `-z` printed "using time-zone `Europe/Paris`".

### Tariff selection and element matching

- Tariff: first tariff in list order active at the **session start** (`price/tariff.rs:462-470`, `find_first_active`); active means `start >= start_date_time` and `start < end_date_time` (`price/tariff.rs:188-196`). Doc (`price.rs:790-793`): "List order decides which tariff prices, since selection is the first active one and not the best match. A session no tariff was active for is refused with `Warning::NoValidTariff` rather than priced at zero."
- Element: per charging period, elements are scanned in order; each dimension slot is filled from the first active element that has a component for it (`price/tariff.rs:141-185`, `active_components`). Within one element, the first component per dimension wins (`get_or_insert`, `:229-241`).
- Restrictions are evaluated **at the start of each CDR charging period**; power/current use the period's min/max readings. Doc (`price/tariff.rs:254-271`): "A CDR that breaks the rule has each period priced by the components active at its start, and the pricer doesn't warn about the CDR."
- Comparisons (`price/tariff.rs:393-458`): `StartTime: local_time >= start`; `EndTime: local_time < end` (exclusive); wrapping when `end_time < start_time`: `local_time >= start || local_time < end`; `StartDate: local_date >= start`; `EndDate: local_date < end` (exclusive); `MinKwh >=`, `MaxKwh <`, `MinDuration >=`, `MaxDuration <`; `MinCurrent: current_max >= min`, `MaxCurrent: current_min < max`, same for power (missing reading = match); `day_of_week` contains local weekday; any `reservation` restriction makes the element never match.
- `end_time = "00:00"` is dropped at parse time (`src/tariff/v221.rs:157-160`, `:409-413`): "OCPI writes "stop at end of the day" as `00:00`, which bounds nothing, so parsing a tariff leaves the field empty rather than setting it to midnight." Probes (CDR 22:00-24:00 Europe/Paris, energy 0.20/kWh, 20 kWh): `{"end_time":"00:00"}`, `{"start_time":"00:00","end_time":"00:00"}` and `{"start_time":"22:00","end_time":"00:00"}` all priced both periods (total € 4.00); `lint` reported "The bounded time of day is the entire day." for the first two.

### No element applies to a period

Zero cost, **no warning**. `active_components` leaves the dimension `None` (`price/tariff.rs:141-185`); `Dimension::cost` returns `None` when `price` is `None` (`price.rs:595-598`; field doc `:576-577`: "It could be that no price component was active during this period for this dimension in which case `price` is `None`."). Probe: tariff with one ENERGY element restricted to `22:00`-`06:00`, CDR periods at 21:00 and 22:00 CET, 10 kWh each: the 21:00 period showed Energy price €0, total energy cost € 2.0000, CLI exit 0, "Pricing report matches all totals in the CDR."

No tariff active at session start: `Warning::NoValidTariff` bail (`price.rs:836-839`). Probe: tariff `start_date_time` after the session, CLI printed "A warning for element at `$` was upgraded to an `error`: No valid tariff has been found in the list of provided tariffs", exit 1.

Other pricing behaviour: only one FLAT is charged per session (`price.rs:1393-1399`); step sizes applied on session totals (`price.rs:1670`, `apply_step_sizes`); total clamped to `min_price`/`max_price` with warnings `TotalCostClampedToMin/Max` (`price.rs:886-910`, `tariff.rs:53-59`); VAT unknown yields `incl_vat = None` (`price.rs:603-607`).

### Decimals

`number::SCALE = 4` with `MidpointNearestEven` rounding (`src/number.rs:26-39`): "The spec fixes the number of decimals and says nothing about which way a tie goes, so the choice is ours". Values are `rust_decimal`.

### Lint / validation entry point

- Library: `tariff::lint` (lint) and `tariff::from_json` (schema validation warnings).
- CLI (built with `cargo build --release -p ocpi-tariffs-cli --locked`, `ocpi-tariffs-cli 0.54.0`): subcommands `explain`, `guess-version`, `lint`, `price`.
  - `ocpi-tariffs lint --ocpi-version v221 --file tariff.json [--pretty] [--fix [--allow-changes]]`. `--ocpi-version` also accepts `infer`. `--fix` writes `<name>_fixed.json`.
  - `ocpi-tariffs guess-version --type tariff --file tariff.json --validate`.
  - Output is human text only (no JSON option in `--help`).
- Exit codes measured unpiped:
  - `lint` on a tariff with four lint findings: exit 0.
  - `lint` on a tariff missing `party_id`/`last_updated` ("WARN: 2 warnings from schema validation"): exit 0.
  - `lint` on a tariff with `"type":"FOO"` and `"start_time":"25:00"`: exit 0, reported "value `FOO` is not one of the permitted values" and "the time does not exist in a day".
  - `lint` on non-JSON input: exit 1.
  - `price` with no valid tariff: exit 1.
  - A PriceComponent with `"price":"abc"` (otherwise valid tariff): `lint` printed no warning, exit 0. `guess-version --validate` did not flag it either, exit 0. `price` rejected it with "A warning for element at `$.elements[0].price_components[0].price` was upgraded to an `error`: Tariff warnings: Number(Decimal("Invalid decimal: unknown character"))", exit 1. So in 0.54.0 only `price` catches a non-numeric price; `lint` and `--validate` do not.
- Lint warnings (`src/lint/tariff.rs:73-171`): `ContainsEntireDay`, `ContainsEntireWeek`, `DayOfWeekDuplicates`, `DayOfWeekEmpty`, `DayOfWeekUnsorted`, `ElementExcludesEverySession`, `EndTimeIsNearEndOfDay` (end_time `23:59`), `LowerBoundAtOrAboveUpper` (start/end_date, min/max_duration, min/max_kwh; not power/current), `MaxZeroNeverMatch`, `MinDurationZeroAllowsEverySession`, `MinPriceIsGreaterThanMax`, `MinZeroExcludesOnlyNegative`, `NeverValid` (start_time == end_time), `RestrictionsEmpty`, `StartDateTimeIsAfterEndDateTime`, `CpoCountryCodeShouldBeAlpha2`, plus wrapped field-read warnings.
- Online tool mentioned by README: https://tools.tandemdrive.com/ (not inspected).

Probe files: `/private/tmp/claude-501/-Users-juherr-Projects-ovarilo-energy-tariff-ocpi/9689748b-1846-40a2-8cef-e163f63e80ff/scratchpad/research-ocpi/probes/` (scratch, not durable).
