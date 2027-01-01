# OCPI 2.2.1 Tariff → OETM 0.1 mapping

Status: specification of the native OCPI importer (issue #60), written on
2026-12-07 before its implementation. The pull request that implemented it,
#92 ("PR3" below), settled the readings this document left open;
`src/importers/ocpi/` behaves as described here, and
[Current importer and what changes](#current-importer-and-what-changes) lists
what changed from the importer before PR3.
[Round-trips and limitations](#round-trips-and-limitations) lists the
round-trip cases that check the mapping and the passthrough, and what they
cannot show.

This document describes OCPI in this project's own words. It quotes no OCPI
text, table or example (see [Licensing](#licensing)). Facts about OCPI come
from the upstream audit summarised in
[docs/research/ocpi-tariffs.md](../research/ocpi-tariffs.md); section
references such as "RFC §7.2" point to
[spec/open-energy-tariff-model-0.1.md](../../spec/open-energy-tariff-model-0.1.md).

## Scope and reading

- Input: one OCPI 2.2.1 `Tariff` object, as a CPO publishes it. Output: one
  OETM 0.1 tariff plan with a conversion report (RFC §12), plus the native
  tariff kept for passthrough.
- OCPI 2.2.1 is read through its `v2.2.1-d2` errata. The errata restate the
  element selection per price-component dimension, which is the reading the
  pivot's "candidates of a group for a dimension" (RFC §7.2) mirrors.
- Only the `ENERGY` dimension maps to the core. `FLAT`, `TIME` and
  `PARKING_TIME` belong to the EV-charging profile (RFC Annex A), which OETM
  0.1 does not define.
- The importer does no I/O and no rating: it neither computes a session price
  nor applies `step_size`, `min_price` or `max_price`.

### Inputs besides the tariff

| Input      | Req. | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Raw text   | no   | The tariff as received (UTF-8 bytes). When given, prices are read from their source lexemes and the bytes are kept for passthrough. An already parsed object is also accepted (see [Prices and identity](#prices-decimal-scale-and-identity)). Bytes that are not UTF-8 and text that is not JSON are refused with `OCPI_JSON_INVALID`; either input that does not match the OCPI schema is refused with one `OCPI_SCHEMA_INVALID` per error. |
| `timeZone` | yes  | IANA zone of the Location that references the tariff. An OCPI tariff carries no zone: its local-time restrictions follow the Location's. It must be a zone name that Temporal accepts: a missing, empty or unknown name, or a UTC offset such as `+01:00`, gives no plan, with `TIME_ZONE_INVALID`, `MISSING_DATA`, no path, status `UNSUPPORTED`. The importer never derives a zone from `country_code`, which may span several zones.       |
| Offer name | yes  | Plan `name`, unchanged by PR3 (`options.offer`).                                                                                                                                                                                                                                                                                                                                                                                              |

A tariff shared by Locations in two zones gives two plans. An exporter that
writes the plan back to OCPI checks that the plan's zone equals the target
Location's (#66).

## Field mapping

Each table gives the OCPI meaning in this project's words, the pivot
representation, the assumption made, the loss with its finding code and
category, what the native passthrough keeps, and the conformance cases. Codes
marked **new** were introduced by PR3. Case ids
without a prefix are pivot cases of `spec/conformance/0.1/manifest.json`; ids
prefixed `ocpi:` are source cases that PR3 added under
`conformance/sources/ocpi-2.2.1/`. The native
passthrough keeps every field below unchanged, so the column is omitted where
that is all there is to say.

### Tariff identity: `country_code`, `party_id`, `id`

| Aspect      | Mapping                                                                                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| OCPI        | Who publishes the tariff (the CPO's two-letter country code and three-character party ID) and the key the CPO gives it. The three together name the tariff across roaming partners.                                                  |
| Pivot       | Plan `id` and `provenance.sourceId` = `<country_code>-<party_id>-<id>` (unchanged by PR3); `provenance.format` = `ocpi/2.2.1/tariff`.                                                                                                |
| Assumptions | The identity is a label. It is independent of the content identity (RFC §10.1): two imports of the same tariff bytes give the same version hash; a changed price under the same OCPI `id` gives a new hash under the same plan `id`. |
| Loss        | None.                                                                                                                                                                                                                                |
| Cases       | `ocpi:identity/identical-replay-raw`, `ocpi:identity/identical-replay-object`, `ocpi:identity/identical-replay`.                                                                                                                     |

### `currency`

| Aspect | Mapping                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------- |
| OCPI   | ISO 4217 code of every price in the tariff.                                                                |
| Pivot  | Plan `currency`, unchanged.                                                                                |
| Loss   | None. A code the pivot schema refuses makes the import `UNSUPPORTED` with the schema error as its finding. |
| Cases  | Every `ocpi:conversion/*` case carries a currency; no dedicated case.                                      |

### `type`

| Aspect | Mapping                                                                                                                                                                                                                                         |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCPI   | Which kind of session the tariff targets (ad hoc payment, a charging preference such as cheap, fast or green, or regular). A tariff without one is not limited to a kind of session. A connector never has two active tariffs of the same kind. |
| Pivot  | Not carried: a plan is the price of one offer, and choosing the offer is the caller's concern.                                                                                                                                                  |
| Loss   | `OTHER`, `UNMAPPED_FIELD`, path `/type` (unchanged by PR3).                                                                                                                                                                                     |
| Native | Kept.                                                                                                                                                                                                                                           |
| Cases  | `ocpi:conversion/descriptive-fields-unmapped`.                                                                                                                                                                                                  |

### `tariff_alt_text`, `tariff_alt_url`

| Aspect | Mapping                                                                                                                                                        |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCPI   | Human-readable explanation of the tariff, as multilingual text and as a web page. Next to elements, the text complements the prices instead of repeating them. |
| Pivot  | Not carried. `provenance.notes` is for this project's remarks, not the CPO's text.                                                                             |
| Loss   | `OTHER`, `DISPLAY_FIELD` (RFC §12.1), paths `/tariff_alt_text` and `/tariff_alt_url`: reported, without lowering the status.                                   |
| Native | Kept.                                                                                                                                                          |
| Cases  | `ocpi:conversion/descriptive-fields-unmapped`, `ocpi:conversion/display-fields-lossless`.                                                                      |

### `min_price`, `max_price`

| Aspect | Mapping                                                                                                                                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| OCPI   | A floor and a ceiling on the cost of a whole session, each given without and optionally with VAT; each form bounds the matching total on its own. Neither is a fee: they only act when the computed session cost crosses them. |
| Pivot  | Not carried. OETM prices energy per span, not sessions, and has no session total to bound. Charging-profile feature (#85).                                                                                                     |
| Loss   | `OTHER`, `UNSUPPORTED_FEATURE`, paths `/min_price` and `/max_price` (unchanged by PR3): a bound changes what is billed.                                                                                                        |
| Native | Kept.                                                                                                                                                                                                                          |
| Cases  | `ocpi:conversion/session-price-bounds`.                                                                                                                                                                                        |

### `energy_mix`

| Aspect     | Mapping                                                                                                                                                                                                                                                                                                           |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCPI       | Information on the origin of the supplied energy (green flag, source shares, environmental impact, supplier). Only the flag is required.                                                                                                                                                                          |
| Pivot      | `energyMixes` of the plan (RFC §4.8): one mix, without a year, since OCPI does not date it. `energy_sources` become `shares`, `environ_impact` becomes `co2GramsPerKwh` and `nuclearWasteGramsPerKwh`, each kept without the others.                                                                              |
| Green flag | `greenDeclaration`, always: RFC §4.8 gives it the meaning of `is_green_energy` (100 % renewable, no CO2, no nuclear waste), and it gives no share. When the figures contradict it, both are kept and `GREEN_DECLARATION_CONTRADICTED` (`DISPLAY_FIELD`) says so.                                                  |
| Names      | `supplierName` and `productName` of the mix. They name the electricity of the charge point, not the tariff, so they become neither the `provider` nor the name of the plan.                                                                                                                                       |
| Loss       | `OTHER`, `DISPLAY_FIELD` (RFC §12.1), without lowering the status: all the shares when a source is listed twice or has too many digits, an impact in the same case, an empty name.                                                                                                                                |
| Native     | Kept.                                                                                                                                                                                                                                                                                                             |
| Cases      | `ocpi:conversion/energy-mix-complete`, `ocpi:conversion/energy-mix-partial`, `ocpi:conversion/energy-mix-without-shares`, `ocpi:conversion/energy-mix-declared-green`, `ocpi:conversion/energy-mix-declared-not-green`, `ocpi:conversion/energy-mix-contradictory`, `ocpi:conversion/energy-mix-repeated-source`. |

On export, `exportOcpiTariff221` takes the plan as the `plan` option and writes
one of its mixes. Every finding is a `DISPLAY_FIELD` one, whose path points into
the plan.

- **Year.** The latest known mix is exported, whatever the dates of the
  schedule, or the mix of `energyMixYear` when the caller asks for one; if the
  plan has none for that year, no mix is. A mix without a year is exported only
  when no mix states one. OCPI has no field for the year, which is reported: the
  mix is not one measured over the exported period.
- **Green flag.** OCPI requires `is_green_energy`. The `greenDeclaration` is
  exported as made, and reported when the figures contradict it. Claims with
  another meaning never become one ([green claims](../green-claims.md)), so they cannot reach OCPI as
  `true`. Without one,
  the flag is `false` if a non-renewable share or an impact is above zero, and
  `true` only if the renewable shares reach 100 % and both impacts are stated as
  zero: the zero impacts OCPI mentions are required, not inferred from the
  shares. Anything else, a total above 101 % included, settles nothing, and no
  `energy_mix` is written.
- **Sources.** OCPI wants `energy_sources` to total 100 %. Published shares are
  rounded, so a total from 99 to 101 % is exported as stated. When the stated
  total, or the one left by rounding to the decimals of OCPI, is not exactly 100,
  `ENERGY_MIX_TOTAL` at the `shares` of the mix gives it. The tolerance is on
  the stated total: when only the rounding moves the written one past it, such as
  101 to 101.0001, the sources stay and the finding says so. Any other total leaves
  `energy_sources` out, reported as `ENERGY_MIX`; the flag, the impacts and the
  names stay. Shares are never scaled or completed.
- **Categories.** OCPI has none for `OIL`, which joins `GENERAL_FOSSIL`, nor for
  `BIOMASS` and `GEOTHERMAL`, which join `GENERAL_GREEN`.
- **Names.** `supplier_name` and `energy_product_name` are those of the mix. The
  names of the provider and of the plan stand for them only when the mix names
  none and the caller says that the plan is an electricity offer
  (`planIsElectricityOffer`), as the Gladys pipeline does; otherwise they are
  reported. A name over 64 characters is left out, not cut.
- The mix of everything a supplier sells (`provider.energyMixes`) is never
  written as the mix of the offer.

Cases: `ocpi:export/energy-mix-complete`, `ocpi:export/energy-mix-partial`,
`ocpi:export/energy-mix-long-names`, `ocpi:export/energy-mix-charging-tariff`,
`ocpi:export/energy-mix-names-of-unknown-role`,
`ocpi:export/energy-mix-incomplete-shares`, `ocpi:export/energy-mix-year`,
`ocpi:export/energy-mix-total-below-100`, `ocpi:export/energy-mix-total-above-100`,
`ocpi:export/energy-mix-contradicted-declaration`,
`ocpi:export/energy-mix-unknown-qualification`.

### `start_date_time`, `end_date_time`

| Aspect      | Mapping                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| OCPI        | UTC instants that bound the period in which the tariff applies. Whether the end instant itself is included is not stated. OCPI allows, without requiring it, a tariff change in the middle of a session.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Pivot       | One version whose `effective` range is reduced to the whole local days, in `timeZone`, that lie inside the validity. `from` is the local date of `start_date_time` when it falls on a local midnight, otherwise the next local date. `to` is the local date of `end_date_time` (it falls on its midnight, or the day it cuts is left out). The partial day at either end is covered by no version, so the resolver reports it as a `NO_EFFECTIVE_VERSION` gap (RFC §7.1, §8.1).                                                                                                                                                                                                                  |
| Assumptions | An absent `end_date_time` leaves `to` absent. A boundary at a local midnight is mapped exactly and gives no finding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Loss        | An absent `start_date_time` would leave the version open below, but the pivot has no open lower bound (#94): the version starts on `1970-01-01`, with `OPEN_START_DATE`, `UNSUPPORTED_FEATURE`, no path; the report is `PARTIAL`. A boundary that is not a local midnight: `EFFECTIVE_DATES`, `PRECISION_LOSS`, path `/start_date_time` or `/end_date_time`; the report is `PARTIAL`. Representing the exact instant is #21 (Confirm and represent the contractual tariff change instant). A validity that holds no whole local day (`from` not before `to`, which ETP-SEM-005 refuses) gives no plan: `NO_WHOLE_LOCAL_DAY`, `UNSUPPORTED_FEATURE`, path `/end_date_time`, status `UNSUPPORTED`. |
| Native      | Kept, with the exact instants.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Cases       | `ocpi:conversion/validity-at-local-midnight`, `ocpi:conversion/validity-partial-day`, `ocpi:conversion/validity-missing`, `ocpi:conversion/validity-no-whole-day`, `ocpi:conversion/validity-dst-day`. Pivot side: `resolution/tempo-day-start-and-version-change`.                                                                                                                                                                                                                                                                                                                                                                                                                              |

Why a gap rather than a rounded date: rounding the start down, as the
importer did before PR3, applies the new price to hours where the old one still
held; rounding it up applies the old price to hours of the new one. Both give
a wrong price for that day. A gap gives none.

### `last_updated`

| Aspect      | Mapping                                                                                                                                                                                                                                                                            |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCPI        | When the CPO last changed the tariff object; it drives incremental synchronisation.                                                                                                                                                                                                |
| Pivot       | `provenance.publishedAt`, as an RFC 3339 instant in UTC (RFC §3.6, §8.4: when the source published or last updated the data). Not an effective date. `provenance.licence` is `LICENCE_NOT_STATED` (a Tariff object carries no licence, RFC §3.6) and `provenance.notes` is absent. |
| Assumptions | `LAST_UPDATED_AS_PUBLISHED_AT`, `ASSUMPTION`, path `/last_updated`, on every plan: the instant is a modification, not necessarily the first publication. An `ASSUMPTION` keeps the report `LOSSLESS` (RFC §12.3).                                                                  |
| Loss        | None.                                                                                                                                                                                                                                                                              |
| Cases       | Every `ocpi:conversion/*` case that gives a plan checks `provenance.publishedAt` and expects the assumption; no dedicated case.                                                                                                                                                    |

RFC §8.4 lets `provenance.publishedAt` hold either the instant the source
published the data or the instant it last updated it, so `last_updated` is
an allowed value. It is still the weaker of the two readings: the CPO moves
it on every edit of the object, so a tariff first offered in January and
corrected in June carries June. A reader of the plan cannot tell which
reading applies, and the importer does not guess: it keeps the value and
says so with the `LAST_UPDATED_AS_PUBLISHED_AT` assumption, so no report
presents the instant as a certain first publication. The first publication
instant is not carried; keeping both instants apart is tracked in #95.

### `elements` and TariffElement

| Aspect      | Mapping                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OCPI        | An ordered list of elements, each with price components and optional restrictions. For every dimension separately, the first element in the list that has a component of that dimension and whose restrictions all hold supplies the price; elements are not all-or-nothing, so one element can price energy while a later one prices time. An element without restrictions always holds. OCPI treats a dimension that no element prices as free. |
| Pivot       | One `FIRST_MATCH` group (`energy-group`) whose elements are the ENERGY components in document order (RFC §7.2). Element `id` = `elements[i].price_components[j]`. Restrictions map to conditions (next sections). Elements without an ENERGY component are not candidates for ENERGY, in OCPI as in the pivot, so they take no part in the group.                                                                                                 |
| Assumptions | None for the order: `FIRST_MATCH` keeps it, so the importer reports no `ELEMENT_ORDER` finding.                                                                                                                                                                                                                                                                                                                                                   |
| Loss        | See [No applicable element](#no-applicable-element) and [Restrictions that cannot be evaluated](#restrictions-that-cannot-be-evaluated).                                                                                                                                                                                                                                                                                                          |
| Cases       | Pivot: `resolution/first-match-order`, `resolution/first-match-missing-input-before-match`, `resolution/days-of-week-first-match-fallback`. Source: `ocpi:conversion/multi-match-first-wins`, `ocpi:conversion/unrestricted-fallback`, `ocpi:conversion/order-changes-price`, `ocpi:conversion/different-dimensions`.                                                                                                                             |

#### No applicable element

OCPI reads "no element prices this dimension here" as free. The pivot reads
it as a `NO_APPLICABLE_COMPONENT` gap (RFC §7.2, §9.4): a missing price never
becomes zero. The importer does not add a zero-priced element to bridge the
difference. When the ENERGY coverage is not total, it reports the difference
with **new** `NO_MATCH_IS_FREE`, `UNSUPPORTED_FEATURE`, path `/elements`, and
the report is `PARTIAL`. OCPI gives a dimension away only where none of its
elements applies, so coverage is total as soon as one element carrying an
ENERGY component has no restriction (none given, or an empty restrictions
object), wherever it stands in the list: earlier elements take precedence
where they apply, and that element applies everywhere else. It still covers
when its own price is unknown (two ENERGY components, say): the pivot then
reports an `UNKNOWN_PRICE` gap, never a free hole. A set of windows that
happens to tile every day without such an element is not detected by this
version of the importer and still gives the finding; a test pins that
choice. On the export side the same
difference is #66 (Extract a dedicated OCPI exporter from the reference
core). Cases: `ocpi:conversion/no-applicable-element`,
`ocpi:conversion/windows-tiling-day-still-not-free`; pivot
`resolution/no-group-contributes`.

#### Restrictions that cannot be evaluated

An element whose restrictions include one the pivot cannot evaluate (session
quantities, reservation, element date ranges, `start_time` equal to
`end_time`, or an empty `day_of_week`) is not dropped. Dropping it, as the
importer did before PR3, lets a later element win where OCPI would have used the dropped one: a wrong price.
Instead:

- if the element carries an ENERGY component, it becomes a pivot element with
  `price: null` (RFC §9.4) on the conditions that can be represented
  (`timeWindows`, `daysOfWeek`); where it could apply, `FIRST_MATCH` selects
  it and the resolver reports an `UNKNOWN_PRICE` gap, never another
  element's price;
- if the element carries no ENERGY component (a restricted `FLAT`-only
  element, say), it is not an ENERGY candidate and blocks no ENERGY
  fallback; its components are reported as non-energy dimensions.

Each such restriction gives its own finding (codes in the restriction table).
Cases: `ocpi:conversion/session-restriction-unknown-price`,
`ocpi:conversion/flat-only-restricted-element`; pivot
`resolution/unknown-price`.

### PriceComponent

| Field       | OCPI (own words)                                                                                                                                                                   | Pivot                                                                                                                                                        | Loss and finding                                                                                                                                                                                                              | Cases                                                                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`      | The dimension priced: energy per kWh, a fixed fee per session, charging time per hour, or time spent not charging per hour. A closed list.                                         | `ENERGY` → price component `dimension: "ENERGY"`. `FLAT`, `TIME`, `PARKING_TIME` → not carried.                                                              | `NON_ENERGY_DIMENSION`, `UNSUPPORTED_FEATURE`, path `/elements/i/price_components/j` (unchanged by PR3); follow-up #85.                                                                                                       | `ocpi:conversion/different-dimensions`                                                                                                       |
| `price`     | Unit price of the dimension before VAT, written as a JSON number.                                                                                                                  | Decimal string of the ENERGY component (see [Prices and identity](#prices-decimal-scale-and-identity)). The plan's `priceBasis` is `TAX_EXCLUDED`.           | None for the value.                                                                                                                                                                                                           | `ocpi:identity/identical-replay-raw`, `ocpi:conversion/price-scale`                                                                          |
| `vat`       | Optional VAT rate in percent. An absent rate and an explicit zero rate are two different facts.                                                                                    | `vatRatePercent` of the ENERGY component (RFC §9.3), `"0"` included; an absent `vat` leaves it out. The price stays excluding VAT, so no price is converted. | `TAXES`, `UNMAPPED_FIELD`, no path, for a rate outside 0 to 100 and for the rates of components that are not carried (`FLAT`, `TIME`, several ENERGY components in one element).                                              | `ocpi:conversion/vat-rate-present`, `ocpi:conversion/vat-rate-absent`, `ocpi:conversion/vat-rate-zero`, `ocpi:conversion/vat-rate-different` |
| `step_size` | The billing granularity of the consumed quantity, in units of the dimension (Wh for energy, seconds for time): the billed quantity is rounded up to whole steps, once per session. | Not carried. A value of 1 on an ENERGY component is the pivot's own behaviour (every Wh is priced) and gives no finding.                                     | ENERGY `step_size` other than 1: `PRICING_RESTRICTION`, `UNSUPPORTED_FEATURE`, path `.../step_size` (unchanged by PR3); the price itself is still mapped; follow-up #85. Other dimensions: covered by `NON_ENERGY_DIMENSION`. | `ocpi:conversion/energy-step-size`                                                                                                           |

OCPI lets one component per dimension apply in an element but does not say
which one when an element carries two ENERGY components. Such an element
becomes one candidate with `price: null` on its representable conditions,
with `MULTIPLE_ENERGY_COMPONENTS`, `UNSUPPORTED_FEATURE`, path
`/elements/i`. It still stops later elements from pricing energy where it
applies, as it would in OCPI. Case: `ocpi:conversion/multiple-energy-components`.

### TariffRestrictions

All restrictions present on an element must hold together, in OCPI as in the
pivot (RFC §4.6). Times and dates are local to the Location's zone, which the
importer receives as `timeZone`.

| Restriction                    | OCPI (own words)                                                                                                                                                                              | Pivot                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Loss and finding                                                                                                                                                                                                                                                                                               | Cases                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start_time`, `end_time`       | Local clock bounds (`HH:MM`) of a daily window for the element. A window may wrap past midnight (end before start), and `00:00` as the end closes it at midnight. Either bound may be absent. | `timeWindows`: absent start → `00:00`, absent end or `00:00` → `24:00`; a window past midnight is split into `[start, 24:00)` and `[00:00, end)` (unchanged by PR3). Windows are half-open, so adjacent elements tile without overlap.                                                                                                                                                                                                                                                                                       | None. `start_time` equal to `end_time`: OCPI defines no meaning; ENERGY element with `price: null` over the day (other representable conditions kept), `PRICING_RESTRICTION`, `UNSUPPORTED_FEATURE`.                                                                                                           | `ocpi:conversion/lossless-time-of-day`, `ocpi:conversion/start-time-equals-end-time`; pivot `resolution/peak-off-peak`                                                                                                                                                                                                                                                                      |
| `start_date`, `end_date`       | A half-open range of local dates for the element: its first date is in, its last date is out.                                                                                                 | Not expressible: a pivot element has no dates and a version has no per-element range. ENERGY element with `price: null` on its other conditions.                                                                                                                                                                                                                                                                                                                                                                             | `EFFECTIVE_DATES`, `UNSUPPORTED_FEATURE`, path `.../restrictions/start_date` or `end_date` (unchanged by PR3); follow-up #87.                                                                                                                                                                                  | `ocpi:conversion/element-date-range`                                                                                                                                                                                                                                                                                                                                                        |
| `day_of_week`                  | A set of weekdays (`MONDAY` to `SUNDAY`) that limits the element, read in the Location's zone.                                                                                                | `daysOfWeek` with the same names and order (RFC §4.6): evaluated on the civil local date of the priced instant in the plan zone, not on a tariff day. Combined with a window past midnight, OCPI does not say whether the part after midnight belongs to the listed day or to the next one: it keeps the price only where both readings agree (the part before midnight on the listed days, the part after midnight on the days that are both listed and preceded by a listed day) and gets `price: null` on the other days. | None, except: an empty list has no defined meaning, so the ENERGY element gets `price: null`, `PRICING_RESTRICTION`, `UNSUPPORTED_FEATURE`; a window past midnight whose two readings differ on some day gives `WEEKDAY_AFTER_MIDNIGHT_AMBIGUOUS`, `UNSUPPORTED_FEATURE`, path `.../restrictions/day_of_week`. | Pivot: `resolution/days-of-week-weekday-weekend`, `resolution/days-of-week-23-hour-day`, `resolution/days-of-week-local-date-not-tariff-day`, `resolution/days-of-week-first-match-fallback`, `resolution/days-of-week-after-calendar-value`, `resolution/days-of-week-before-contract-time-band`; source `ocpi:conversion/day-of-week`, `ocpi:conversion/window-past-midnight-day-of-week` |
| `min_kwh`, `max_kwh`           | Bounds on the energy delivered so far in the session (lower bound included, upper excluded).                                                                                                  | Not expressible (session state). ENERGY element with `price: null`.                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `PRICING_RESTRICTION`, `UNSUPPORTED_FEATURE`, path `.../restrictions/<key>` (unchanged by PR3); follow-up #85.                                                                                                                                                                                                 | `ocpi:conversion/session-restriction-unknown-price`                                                                                                                                                                                                                                                                                                                                         |
| `min_current`, `max_current`   | Bounds on the charging current at each instant, summed over phases, not on a session minimum or maximum.                                                                                      | Same as above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Same as above.                                                                                                                                                                                                                                                                                                 | Same as above                                                                                                                                                                                                                                                                                                                                                                               |
| `min_power`, `max_power`       | Bounds on the instantaneous charging power, with the same behaviour as current.                                                                                                               | Same as above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Same as above.                                                                                                                                                                                                                                                                                                 | Same as above                                                                                                                                                                                                                                                                                                                                                                               |
| `min_duration`, `max_duration` | Bounds on the time elapsed since the session started, in seconds.                                                                                                                             | Same as above.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Same as above.                                                                                                                                                                                                                                                                                                 | Same as above                                                                                                                                                                                                                                                                                                                                                                               |
| `reservation`                  | Marks the element as pricing a reservation (before charging starts, or a reservation that expired); such an element prices fixed fees and time only.                                          | Not expressible. A conforming tariff has no ENERGY component here, so nothing enters the group; an ENERGY component here becomes a candidate with `price: null`, like any other restriction the pivot cannot evaluate.                                                                                                                                                                                                                                                                                                       | `PRICING_RESTRICTION`, `UNSUPPORTED_FEATURE` (unchanged by PR3); its components also give `NON_ENERGY_DIMENSION`; follow-up #85.                                                                                                                                                                               | `ocpi:conversion/reservation-element`                                                                                                                                                                                                                                                                                                                                                       |

## Prices, decimal scale and identity

OETM never passes a price through binary floating point (RFC §9.1), and the
content hash of a version must not depend on how the tariff reached the
importer.

- **Raw text given.** Each `price` is taken from its lexeme in the source
  text (JSON parsing with access to the source text of each number; probed on
  Node 26 and Bun 1.4), so the value is exact whatever its number of digits.
- **Declared scale.** The decimal is then written at the scale the OCPI
  format declares: OCPI 2.2.1 states that its numbers use 4 decimals unless
  mentioned otherwise (`types.asciidoc`, l.56-57, tag `2.2.1`). A price
  therefore has at least 4 fractional digits (`0.25` → `0.2500`, `1` →
  `1.0000`); a lexeme with more fractional digits is kept exactly, never
  rounded (`0.12345` stays `0.12345`). The "precision of the source" that RFC
  §3.2 and §9.2 ask producers to keep is the precision the source format
  declares, so a conforming price gives no `PRICE_PRECISION` finding. The
  OCPI exporter writes 4 decimals, so an import → export → import round trip
  is stable. Case: `ocpi:conversion/price-scale`.
- **Magnitude bound.** A JSON number may carry a huge exponent, and writing
  it in full could build a string of millions of digits. Before formatting,
  the mapping checks the exponent: a price that is not finite, has more than
  30 significant fractional digits or more than 15 integer digits gives the
  `PRICE_OUT_OF_RANGE` finding (`UNSUPPORTED_FEATURE`, on the price) and an
  unknown price (`price: null`) on its element, never a zero or a rounded
  value. The native import and the passthrough do not format prices. A
  lexeme too large for binary64 (`1e1000000`) parses as an infinite number,
  which the OCPI schema check refuses at import (`OCPI_SCHEMA_INVALID`). Case:
  `ocpi:conversion/price-out-of-range`.
- **Parsed object given.** Prices are read from the numbers already parsed,
  through their shortest round-trip decimal form, then written at the same
  declared scale. For every price that a binary64 number represents, both
  inputs therefore give the same pivot document and the same version hash.
  Digits beyond what binary64 keeps can only be preserved from raw text: the
  parsed object no longer holds them, and nothing in it shows whether any
  were lost. The price is the shortest decimal form of the binary64 value,
  and the report says so once with the `ASSUMPTION` `DECIMAL_FROM_JSON_NUMBER`
  (RFC §9.1), at the first known price; it does not lower the status, so the
  plan and its hashes are the same as from raw text. Callers that have the
  bytes pass them.
- **Passthrough.** When raw text is given, the native tariff keeps the
  original bytes, so an OCPI → native → OCPI round trip returns them
  unchanged. Otherwise it keeps a deep copy of the parsed object (unchanged by PR3).
- **Object export of a raw-text import.** The import records the source
  lexeme of every JSON number of the tariff, not only prices: `vat`,
  `step_size`, the restriction numbers (`min_kwh` to `max_duration`) and
  `min_price`/`max_price` too. Handing the tariff back as a parsed object
  (`exportNativeOcpiTariff221`) goes through binary64, so each number whose
  parsed value differs from its lexeme, such as a `max_duration` of
  `9007199254740993` or a `vat` with twenty decimals, gives
  `NUMBER_PRECISION_LOST` (`PRECISION_LOSS`, on that number's JSON Pointer)
  and a `PARTIAL` result that still carries the object. A lexeme that only
  writes the same value differently (`0.2500`, `5e-1`) gives nothing. The
  bytes export (`exportNativeOcpiTariff221Source`) stays the lossless path.
  The limit that remains: a tariff imported as a parsed object has no
  lexemes, so its object export cannot detect a loss and is `LOSSLESS`.
- **Hash.** Two imports of identical input give identical plans and version
  hashes (RFC §10.1). Cases: `ocpi:identity/identical-replay-raw` and
  `ocpi:identity/identical-replay-object` give the same plan from the
  raw-text and parsed-object inputs of one tariff, and
  `ocpi:identity/identical-replay` pins that plan's hashes.

## Report status

The report follows RFC §12.3: a finding of category `UNSUPPORTED_FEATURE`,
`UNMAPPED_FIELD`, `MISSING_DATA` or `PRECISION_LOSS` makes it `PARTIAL`;
`ASSUMPTION`, `LICENSING` and `DISPLAY_FIELD` findings alone leave it `LOSSLESS`. A tariff
without any ENERGY component gives no plan: `NO_ENERGY_COMPONENT`,
`UNSUPPORTED_FEATURE`, status `UNSUPPORTED` (unchanged by PR3). That includes
a free-of-charge tariff made of one unrestricted `FLAT` component at zero:
it holds no ENERGY price, and the importer never turns an absent price into
a zero one. An invalid time zone
(`TIME_ZONE_INVALID`) and a validity without a whole local day
(`NO_WHOLE_LOCAL_DAY`) also give no plan. A schema-invalid tariff is refused with classified
findings before any mapping (validation of the OCPI protocol only; projection
coverage stays with #35, Separate OCPI protocol validation from projection
coverage validation). So is a DateTime that matches the schema pattern but
names no day of the calendar, such as 30 February: one `OCPI_SCHEMA_INVALID`
finding per such field. Cases: `ocpi:conversion/free-of-charge-flat`,
`ocpi:conversion/time-zone-missing`, `ocpi:conversion/time-zone-invalid-name`,
`ocpi:conversion/time-zone-invalid-offset`,
`ocpi:conversion/validity-no-whole-day`, `ocpi:conversion/invalid-document`,
`ocpi:conversion/impossible-date-time`,
`ocpi:conversion/invalid-json`.

The import is `LOSSLESS` when all of the following hold:

- every component is `ENERGY`, with `step_size` 1 and no `vat`;
- every element has at most one ENERGY component;
- restrictions are limited to `start_time`/`end_time` (never equal) and a
  non-empty `day_of_week`; a window past midnight combined with
  `day_of_week` qualifies only when both readings of the part after
  midnight agree on every day (`WEEKDAY_AFTER_MIDNIGHT_AMBIGUOUS` otherwise);
- some ENERGY element has no restriction, so the ENERGY coverage is total
  and `NO_MATCH_IS_FREE` is not emitted;
- `start_date_time` falls on a local midnight, and `end_date_time` is
  absent or falls on one (an absent start gives `OPEN_START_DATE`, a loss);
- every price is within the bounds of `PRICE_OUT_OF_RANGE`;
- `type`, `min_price` and `max_price` are absent, since each gives a loss
  finding; `tariff_alt_text` and `tariff_alt_url` may be present, reported as
  `DISPLAY_FIELD`, and `energy_mix` never lowers the status.

Case: `ocpi:conversion/lossless-time-of-day`.

## Distinctions kept apart

- **`FLAT` is not `SUBSCRIPTION`.** An OCPI flat fee is charged once per
  session. A pivot subscription is a standing charge per period, from a day to a year,
  owed whether energy is used or not. Mapping one to the other would invent a
  recurring charge.
- **`TIME` is not a billing period.** OCPI time is a price per hour of
  charging within a session; a pivot `period` is the recurrence of a
  subscription charge. The exporter turns one into the other only when the
  caller says how: see [Subscription per hour](#subscription-per-hour).
- **`PARKING_TIME` is not energy.** It prices time connected without
  charging; it is never converted to a price per kWh.
- **`step_size` is not decimal precision.** It rounds the billed quantity up
  to whole steps; it says nothing about the digits of a price, so it never
  gives a `PRICE_PRECISION` finding, and the price scale never stands for it.

## VAT rate and price scope on export

OCPI prices exclude VAT and state its rate. `exportOcpiTariff221` writes one
rate, taken from the prices of the schedule (RFC §9.3):

| The prices state             | `vatRatePercent` option | Result                         |
| ---------------------------- | ----------------------- | ------------------------------ |
| one rate, all of them        | not needed              | that rate                      |
| one rate, some of them       | needed                  | that rate                      |
| no rate                      | needed                  | the option                     |
| one rate                     | another rate            | refused, `VAT_RATE_CONFLICT`   |
| two rates                    | any                     | refused, `VAT_RATE_MIXED`      |
| no rate, or some of them not | absent                  | refused, `VAT_RATE_NOT_STATED` |

A rate that OCPI cannot hold exactly, with more than 4 decimals or more digits than a
JSON number keeps, is refused with `VAT_RATE_PRECISION`. It is never rounded.

The rate of a subscription counts only when `subscriptionSpread` adds it to the
price. When the schedule has a `priceScope` that leaves parts of the bill out, the
export is `PARTIAL` with a `PRICE_SCOPE` finding that names them: a charging
session priced from it costs less than it should. Resolve the supply plan together
with its network and levy plans (RFC §7.6) to export the full price.

## Subscription per hour

By default `exportOcpiTariff221` leaves subscriptions out and reports each one.
With `subscriptionSpread: { basis, hoursPerMonth }`, it adds an hourly price to
every element. This price is an **annualized allocation estimate**, a choice of
the caller and not a price of the supplier:

```text
price per hour = yearly subscription / (12 × hoursPerMonth), before VAT, rounded to 4 decimals
```

| `basis`          | Billed while                               | OCPI components                      |
| ---------------- | ------------------------------------------ | ------------------------------------ |
| `CHARGING_TIME`  | the session draws energy                   | `TIME`                               |
| `CONNECTED_TIME` | the vehicle is plugged in, charging or not | `TIME` and `PARKING_TIME`, one price |

The yearly subscription counts 365 days, 12 months, 4 quarters or 2 half-years.

`hoursPerMonth` counts the hours of that basis. A subscription of 15 per month,
tax excluded, bills:

| `hoursPerMonth`              | Price per hour | In a month with 40 h | With 80 h |
| ---------------------------- | -------------- | -------------------- | --------- |
| `730`, every hour of a month | 0.0205         | 0.82                 | 1.64      |
| `40`, the hours expected     | 0.3750         | 15.00                | 30.00     |

- The estimate does not recover the amount due for a given month, even with
  exactly the expected hours. It ignores the length of the month, a leap day,
  the proration, a period billed as soon as it starts and a price that changes
  within it. A subscription of 1 per day spread over 40 hours bills 30.42 for 40
  hours in February, when 28 or 29 are due.
- For an exact reimbursement, take the charge billed for the period and allocate
  it over the actual usage. That is outside a tariff.
- The hours are the caller's choice, and no value is right for every month:
  each subscription stays reported as `FIXED_SUBSCRIPTION_CHARGE`, and the
  export stays `PARTIAL`.
- With `CHARGING_TIME`, a car that stays plugged in after its charge pays
  nothing for it. With `CONNECTED_TIME`, the CDR must record the time without
  charging as `PARKING_TIME`, or it is not billed.
- A subscription with an unknown price is reported and left out of the price.
- When a new version changes the subscription, the hourly price changes on
  the same date.

## Round-trips and limitations

Two components write OCPI 2.2.1, and the
[compatibility matrix](../compatibility/README.md) rates them apart:

- `exporter/ocpi-2.2.1-native` (`exportNativeOcpiTariff221Source`,
  `exportNativeOcpiTariff221`) emits the tariff that was imported, from its
  bytes or from its parsed object (RFC §12.4). Its cases are in
  `conformance/sources/ocpi-2.2.1/native/manifest.json`.
- `exporter/ocpi-2.2.1` (`exportOcpiTariff221`) writes a new tariff from a
  resolved schedule over a bounded period. Its cases, `export/*` and the
  semantic round-trips `round-trip/semantic/*` (import, resolution without
  observations, export), are in
  `conformance/sources/ocpi-2.2.1/export/manifest.json`.

What the round-trips keep, and what they cannot show:

- **Bytes are stronger than objects.** From the bytes, the tariff comes back
  byte for byte, digits beyond binary64 included
  (`round-trip/bytes/high-precision`). From the parsed object, every number
  whose parsed value no longer states its lexeme gives
  `NUMBER_PRECISION_LOST` at its JSON Pointer and a `PARTIAL` report
  (`round-trip/object/high-precision`, `round-trip/object/vat-precision`,
  `round-trip/object/restriction-precision`, `round-trip/object/underflow`).
- **A parsed input hides earlier losses.** A tariff handed over already parsed
  has no source text, so a loss that happened before the import cannot be
  detected: the result is `LOSSLESS` with no byte-for-byte claim
  (`round-trip/object/parsed-input`).
- **Absent `start_date_time`.** The pivot has no open lower bound (#94): the
  version starts on 1970-01-01 and `OPEN_START_DATE` reports the loss
  (`ocpi:conversion/validity-missing`, `round-trip/semantic/open-start`).
- **`last_updated`** becomes `provenance.publishedAt` under the
  `LAST_UPDATED_AS_PUBLISHED_AT` assumption, which keeps a report `LOSSLESS`
  (`ocpi:conversion/multi-match-first-wins` compares the provenance; every
  semantic round-trip expects the finding). Keeping publication and last
  modification apart is #95.
- **Unknown prices never become zero.** An element the pivot cannot price, or
  a span no element covers, is a gap, and the export refuses it
  (`round-trip/semantic/unknown-price`, `round-trip/semantic/no-match-is-free`).
- **No wrong fallback price.** A first element with a session restriction the
  pivot cannot evaluate has an unknown price; the unrestricted element behind
  it is never selected in its place (`round-trip/semantic/session-restriction`,
  `round-trip/semantic/weekday-after-midnight`).
- **Prices are compared excluding VAT.** The source `vat` of an energy price
  goes through the plan and is written back
  (`round-trip/semantic/source-vat`). The export writes 4 decimals and reports
  each rounding (`round-trip/semantic/five-decimals`, `export/rounded`).

## Gap classification

| Gap                                                                                              | Class                     | Treatment                                                                                               | Follow-up                                                                   |
| ------------------------------------------------------------------------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| First match per dimension                                                                        | Already supported         | Ordered `FIRST_MATCH` group                                                                             | —                                                                           |
| Day of week                                                                                      | Already supported         | `daysOfWeek` (added to OETM 0.1 with this work)                                                         | —                                                                           |
| Time of day, past midnight, `00:00` end                                                          | Already supported         | `timeWindows`                                                                                           | —                                                                           |
| Elements always mapped to `EXCLUSIVE` with `ELEMENT_ORDER`                                       | Implementation defect     | Fixed by PR3 (`FIRST_MATCH`)                                                                            | —                                                                           |
| Elements with a non-evaluable restriction dropped                                                | Implementation defect     | Fixed by PR3 (`price: null` element)                                                                    | —                                                                           |
| Prices read through a JS number                                                                  | Implementation defect     | Fixed by PR3 (source lexeme)                                                                            | —                                                                           |
| Validity floored to the local date                                                               | Implementation defect     | Fixed by PR3 (whole days, partial day as gap)                                                           | —                                                                           |
| `timeZone` not validated; `last_updated` ignored; `start_time == end_time` gives an empty window | Implementation defect     | Fixed by PR3                                                                                            | —                                                                           |
| Passthrough keeps a parsed copy, not the bytes                                                   | Implementation defect     | Fixed by PR3 when raw text is given                                                                     | —                                                                           |
| Protocol validation mixed with projection coverage                                               | Implementation defect     | PR3 uses the protocol part only                                                                         | #35 Separate OCPI protocol validation from projection coverage validation   |
| No applicable element means free                                                                 | Ambiguity                 | Gap plus `NO_MATCH_IS_FREE` on import                                                                   | #66 Extract a dedicated OCPI exporter from the reference core (export side) |
| Validity boundary inside a local day                                                             | Ambiguity                 | Whole days, partial day as gap, `EFFECTIVE_DATES` / `PRECISION_LOSS`                                    | #21 Confirm and represent the contractual tariff change instant             |
| `start_time` equal to `end_time`                                                                 | Ambiguity                 | `price: null` over the day, `PRICING_RESTRICTION`                                                       | —                                                                           |
| End of a time window or of `end_date_time` included or not                                       | Ambiguity                 | Half-open windows and ranges, no finding                                                                | —                                                                           |
| Window past midnight combined with `day_of_week` (which date the part after midnight belongs to) | Ambiguity                 | Known price only where both readings agree, `price: null` elsewhere, `WEEKDAY_AFTER_MIDNIGHT_AMBIGUOUS` | —                                                                           |
| Two ENERGY components in one element                                                             | Ambiguity                 | One `price: null` candidate, `MULTIPLE_ENERGY_COMPONENTS`                                               | —                                                                           |
| ENERGY component under a `reservation` restriction                                               | Ambiguity                 | `price: null` candidate, `PRICING_RESTRICTION`                                                          | —                                                                           |
| Empty `day_of_week`                                                                              | Ambiguity                 | `price: null` candidate, `PRICING_RESTRICTION`                                                          | —                                                                           |
| Validity that holds no whole local day (`from` would not precede `to`, ETP-SEM-005)              | Ambiguity                 | No plan, `NO_WHOLE_LOCAL_DAY`, `UNSUPPORTED`                                                            | #21 Confirm and represent the contractual tariff change instant             |
| Free-of-charge tariff (a single unrestricted `FLAT` at zero, no ENERGY)                          | Ambiguity                 | No plan, `NO_ENERGY_COMPONENT`, `UNSUPPORTED`                                                           | #85 Define an EV-charging profile extension namespace                       |
| Price digits beyond binary64 in a parsed-object input                                            | Ambiguity                 | Shortest binary64 decimal, no finding; raw text keeps them                                              | —                                                                           |
| Local times on DST transition days                                                               | Ambiguity                 | Read by the rule of RFC §8.7: a window holds the instants whose local time lies inside it               | —                                                                           |
| VAT rate of a component that is not carried                                                      | Charging profile          | `TAXES`, `UNMAPPED_FIELD`; the rate of an ENERGY component is carried                                   | #85 Define an EV-charging profile extension namespace                       |
| Element date ranges                                                                              | Deferred                  | `price: null` element, `EFFECTIVE_DATES`                                                                | #87 Map OCPI restriction date ranges to pivot versions                      |
| `FLAT`, `TIME`, `PARKING_TIME`                                                                   | Charging profile          | `NON_ENERGY_DIMENSION`                                                                                  | #85 Define an EV-charging profile extension namespace                       |
| `step_size` other than 1, `min_price`, `max_price`                                               | Charging profile          | `PRICING_RESTRICTION`, `OTHER`                                                                          | #85 Define an EV-charging profile extension namespace                       |
| Session restrictions (kWh, current, power, duration) and reservation                             | Charging profile          | `price: null` element, `PRICING_RESTRICTION`                                                            | #85 Define an EV-charging profile extension namespace                       |
| `type`, alternative text and URL                                                                 | Unsupported (not a price) | `OTHER`: `UNMAPPED_FIELD` for `type`, `DISPLAY_FIELD` for the others; kept natively                     | —                                                                           |
| OCPI 2.3.0 tariffs                                                                               | Deferred                  | Not accepted by this importer                                                                           | #86 Add an OCPI 2.3.0 importer adapter                                      |

## Current importer and what changes

What the importer did before PR3, and what `src/importers/ocpi/` does now:

| Before PR3                                                                              | Now                                                                                                                                |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| One `EXCLUSIVE` group and an `ELEMENT_ORDER` finding plus provenance note on every plan | One ordered `FIRST_MATCH` group, no `ELEMENT_ORDER` finding and no note                                                            |
| Elements with a restriction other than time of day are dropped                          | ENERGY elements become `price: null` elements on their representable conditions                                                    |
| `day_of_week` is a `PRICING_RESTRICTION` and drops the element                          | `daysOfWeek` condition, no finding                                                                                                 |
| Prices go through `new Decimal(number)`                                                 | Source lexeme when raw text is given, at least 4 decimals (OCPI's declared scale); `PRICE_OUT_OF_RANGE` beyond the magnitude bound |
| Validity floored to the local date, with `EFFECTIVE_DATES` / `PRECISION_LOSS`           | Whole local days; the partial day is a `NO_EFFECTIVE_VERSION` gap; same finding; `NO_WHOLE_LOCAL_DAY` when no day is whole         |
| `timeZone` used unvalidated                                                             | Required IANA zone name; `TIME_ZONE_INVALID` and no plan otherwise                                                                 |
| `last_updated` ignored                                                                  | `provenance.publishedAt`                                                                                                           |
| `start_time == end_time` gives an empty window (refused by ETP-SEM-012)                 | `price: null` element over the day, `PRICING_RESTRICTION`                                                                          |
| No finding for the "no element is free" rule                                            | `NO_MATCH_IS_FREE` unless some ENERGY element is unrestricted                                                                      |
| `PARTIAL` as soon as any finding exists                                                 | `LOSSLESS` when every finding is an `ASSUMPTION`, `LICENSING` or `DISPLAY_FIELD` one (RFC §12.3)                                   |
| Passthrough is `structuredClone` of the parsed JSON                                     | Original bytes when given; `OCPI_JSON_INVALID` for bytes that are not UTF-8 JSON                                                   |

## OCPI 2.3.0 differences

OCPI 2.3.0 (tags `v2.3.0` and `2.3.0-ed2`) changes the tariff module as
follows. None of it adds a dimension, a restriction or a selection rule: the
element model above holds unchanged. A 2.3.0 adapter is #86 (Add an OCPI
2.3.0 importer adapter).

| Change in 2.3.0                                                                                                      | Likely mapping                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New required `tax_included` (yes, no, or not applicable); component prices follow it instead of always excluding VAT | `priceBasis` `TAX_INCLUDED` or `TAX_EXCLUDED`; the "not applicable" value needs a decision (a price with no tax is both), to be decided with the 2.3.0 adapter |
| The sentence that set an absent `vat` apart from a 0 % rate is gone                                                  | The pivot keeps the distinction where the source makes it; a 2.3.0 adapter does not infer one                                                                  |
| `min_price` and `max_price` become a price limit before and after taxes                                              | Still not carried; same finding as 2.2.1, follow-up #85                                                                                                        |
| New optional `preauthorize_amount` for card-terminal sessions                                                        | Not a price; `UNMAPPED_FIELD`                                                                                                                                  |
| Sessions and CDRs carry a tax breakdown (`taxes`) instead of a VAT pair                                              | Outside the tariff importer; the pivot has one VAT rate per price and no other rate                                                                            |
| The energy-mix impact category becomes an open enumeration; the specification invites custom fields                  | Tolerate unknown values and members in the unmapped fields                                                                                                     |
| Advice to use a `step_size` of 1, since OCPI 3.0 drops it                                                            | No change: a value of 1 already gives no finding                                                                                                               |

## Upstream sources

All four tags are lightweight tags of `https://github.com/ocpi/ocpi`. The
`copyright.asciidoc` blob was fetched at each commit on 2026-12-07; its first
five lines (copyright and licence notice) are identical in both blobs.

| Release        | Tag         | Commit                                     | `copyright.asciidoc` blob                  |
| -------------- | ----------- | ------------------------------------------ | ------------------------------------------ |
| OCPI 2.2.1     | `2.2.1`     | `480973547169dee2fe6d12b1a0fe604623efcbb5` | `b0db31d191c3e524193ac169a3139fbf744bfccd` |
| OCPI 2.2.1-d2  | `v2.2.1-d2` | `d7d82b6524106e0454101d8cde472cd6f807d9c7` | `b0db31d191c3e524193ac169a3139fbf744bfccd` |
| OCPI 2.3.0     | `v2.3.0`    | `5a675d3a21c045c64b7b0d00abbd422fe9947060` | `0bc5849202862c4be3014895f24ef274fe90ba0b` |
| OCPI 2.3.0-ed2 | `2.3.0-ed2` | `f7f053ae79b3d2a95d38164e69e0226748909900` | `0bc5849202862c4be3014895f24ef274fe90ba0b` |

The default branch at `3979887793d934cdc64e2ca2c78b89cbbf79d56f`
(2026-07-17), the commit the RFC cites, has the same `copyright.asciidoc`
blob as the 2.3.0 tags; it was fetched again on 2026-12-08 for issue #80.

The files read were `mod_tariffs.asciidoc`, `mod_cdrs.asciidoc` (step size
per session), `mod_locations.asciidoc` (Location time zone, tariffs per
connector) and `types.asciidoc` (DateTime, Price), at these tags.

## Licensing

The OCPI specification is published under CC BY-ND 4.0 (`copyright.asciidoc`
at the tags above), which allows sharing it unchanged but not sharing adapted
material. This document therefore:

- describes OCPI semantics in this project's own words, without copying or
  closely rewording its prose, tables or examples;
- includes no OCPI JSON example; the conformance cases under
  `conformance/sources/ocpi-2.2.1/` use synthetic tariffs written by this
  project (CC0-1.0, like `fixtures/`);
- uses only OCPI field names, enumeration values and object names, which
  identify the format;
- cites upstream files by tag rather than reproducing them.

The same rules apply to the OCPI 2.2.1 JSON Schema
(`schemas/ocpi/tariff-2.2.1.schema.json`) and TypeScript types
(`src/ocpi/v221/types.ts`) that the importer and exporter validate against.
Issue #80 compared their prose with the upstream files and rewrote the
comments that followed OCPI's wording closely; the review and what remains
uncertain are recorded in
[docs/licensing.md](../licensing.md#ocpi-221-schema-and-types-issue-80).

See [docs/licensing.md](../licensing.md) for the project-wide record.
