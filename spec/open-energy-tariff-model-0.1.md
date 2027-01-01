# Open Energy Tariff Model (OETM) 0.1

| Field    | Value                                                                              |
| -------- | ---------------------------------------------------------------------------------- |
| Status   | **Experimental draft — not stable, not community-approved**                        |
| Version  | 0.1 (`specVersion: "0.1"`)                                                         |
| Revision | `0.1.0-alpha.3`, in preparation, not tagged (Section 10.3)                         |
| Date     | 2026-12-30                                                                         |
| Tracking | [#23](https://github.com/ovarilo/open-energy-tariff-model/issues/23)               |
| Licence  | This document: [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)           |
| Schemas  | [`schemas/0.1/`](schemas/0.1/) (Apache-2.0)                                        |
| Examples | [`examples/0.1/`](examples/0.1/), [`conformance/0.1/`](conformance/0.1/) (CC0-1.0) |

SPDX-License-Identifier: CC-BY-4.0. Copyright the Open Energy Tariff Model
contributors. This draft may change incompatibly in any 0.x release.

## Abstract

The Open Energy Tariff Model (OETM) is a neutral, JSON-based representation of
electricity supply tariffs: a public offer, its successive versions, the price
components of each version and the external calendars (such as the French
Tempo day colours) that select among them. It is designed as an interchange
format between tariff sources (supplier catalogues, regulated price lists,
community databases) and tariff consumers (OCPI exporters, bill estimators,
schedule projections). OETM describes prices; it does not compute bills.

This specification was named Energy Tariff Pivot (ETP) until its revision
`0.1.0-alpha.1`, published under that name. The rename changes no requirement:
the identifiers documents and reports carry keep their ETP form, and only the
schema `$id`s moved to the new name, in revision `0.1.0-alpha.2` (Section 10.4).

## 1. Introduction

### 1.1 Scope

OETM 0.1 defines six document types:

| Document                      | Schema                                      | Purpose                                                           |
| ----------------------------- | ------------------------------------------- | ----------------------------------------------------------------- |
| Tariff plan                   | `tariff-plan.schema.json`                   | A public offer with its immutable versions.                       |
| Contract                      | `contract.schema.json`                      | Private parameters of one subscription to a plan.                 |
| Calendar observation snapshot | `calendar-observation-snapshot.schema.json` | Observed per-day values of an external calendar, from one source. |
| Public holiday calendar       | `public-holiday-calendar.schema.json`       | The public holidays of one named set, over the dates it covers.   |
| Resolved schedule             | `resolved-schedule.schema.json`             | Energy prices of a plan over a bounded period, with gaps.         |
| Conversion report             | `conversion-report.schema.json`             | Outcome of an import or export, with every loss or assumption.    |

`common.schema.json` holds value shapes shared by the six schemas; it is not a
document schema.

### 1.2 Non-goals

- OETM is not a rating or billing engine, and not a tariff catalogue: the
  examples and conformance cases are synthetic.
- OETM 0.1 has no expression language, no tiered pricing and no dynamic prices
  (Annex D).
- OETM computes no tax. It carries the VAT rates a source states (Section 9.3)
  and the amounts of the other levies it publishes (Section 9.6); a levy set as
  a percentage of another charge has no rate member.
- OETM 0.1 has no relative prices: a discount or a surcharge is written into the
  prices it changes (Section 9.5). It does not say whether a customer obtains a
  conditional credit (Section 4.9), and carries no reward computed from a
  customer's past consumption (Section 4.9).

### 1.3 Sources of truth

This prose is normative. The JSON Schemas enforce the structure of each
document; a document that fails its schema is not an OETM document. The schemas
use the `format` keyword for the formats `date`, `date-time`, `uri` and
`json-pointer`, and some values (an instant, a local date such as February 30)
are checked by it alone. JSON Schema 2020-12 makes format assertion optional;
a validator of OETM documents MUST assert these four formats, so a value that
does not conform to its format fails the schema like a value that fails a
pattern. Rules that a schema cannot express are listed in Section 13 with stable codes. Where this
prose and a schema disagree, the disagreement is a defect of this draft and is
resolved in favour of the prose in the next revision.

The TypeScript code of this repository is the reference implementation. It is
not normative: where it differs from this document, the code is wrong.

## 2. Conventions and terminology

### 2.1 Requirement keywords

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD",
"SHOULD NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this
document are to be interpreted as described in BCP 14 [RFC2119] [RFC8174] when,
and only when, they appear in all capitals, as shown here.

Sections and annexes marked "non-normative" contain no requirement.

### 2.2 Terms

- **Producer**: software that writes an OETM document (an importer, a resolver,
  an exporter writing a report).
- **Consumer**: software that reads an OETM document and acts on it (a resolver,
  an exporter, a validator).
- **Plan**, **version**, **group**, **element**, **component**: the objects of
  Section 4. A **dimension** is what a component charges for (Section 4.7).
- **Calendar**: an external categorical calendar that assigns one value to each
  tariff day, such as `FR_TEMPO` with `BLUE`, `WHITE`, `RED`.
- **Public holiday calendar**: the dates that one named set of public holidays
  holds, such as the national holidays of France. It is reference data about
  local dates, not a calendar in the sense above.
- **Tariff day**: the calendar day to which a calendar value applies. It starts
  at the calendar's `dayStartsAt` local time and lasts until the same local time
  on the next date.
- **Observation**: what one source reported for one tariff day of one calendar,
  with a status.
- **Span**: a half-open stretch of local wall-clock time `[start, end)` within
  one local date, over which every condition of every element is constant.
- **Gap**: a span that a resolver could not price, with a reason.
- **Local date**, **local time**: a calendar date or wall-clock time in the
  plan's time zone, without an offset.
- **Instant**: an exact point in time, written with a UTC offset.

## 3. Common values

### 3.1 Specification version

Every document carries `specVersion`. In 0.1 its value is the string `"0.1"`.
Its meaning and the rules for consumers are in Section 10.2. `specVersion`
names the specification version, not a revision of it: every revision of 0.1
(Section 10.3) keeps the value `"0.1"`.

### 3.2 Decimals

Decimal quantities (prices, subscribed power) are JSON strings matching
`^-?[0-9]+(\.[0-9]+)?$`: an optional minus sign, digits, and an optional dot
followed by digits. A digit is one of the ASCII characters `0` to `9`, never
another Unicode decimal digit; the schemas spell it `[0-9]` rather than `\d`,
which some regular expression dialects read as any Unicode digit. No exponent, no plus sign, no thousands separator, no comma. The
number of fractional digits is significant to the producer and MUST be kept by
any consumer that re-emits the value (Section 9.2).

A subscribed power is a positive decimal: a decimal as above, without the
minus sign, whose value is greater than zero (`0`, `0.0` and `-6` are
refused). Prices stay signed decimals: a zero or negative price is valid
(Section 9.4).

Outside extension data, OETM 0.1 documents contain no JSON number. Every
quantity is a string, every count is implied by an array. The values of
`extensions` (Section 11) are opaque to this specification: their types are
defined by the owner of each namespace, and they may hold numbers.

### 3.3 Dates and times

- A **local date** is `YYYY-MM-DD` and MUST be a valid Gregorian date.
- A **local time** is `HH:MM`, from `00:00` to `23:59`.
- A **local end time** is a local time or `24:00`, which denotes the end of the
  local date. `24:00` is allowed only where a value ends a span or window.
- A **time window** `{ start, end }` is the half-open local range
  `[start, end)` within one local date. Its start MUST precede its end
  (ETP-SEM-012). A window that crosses midnight is written as two windows, for
  example `22:00–24:00` and `00:00–06:00`.
- A **month-day** is `MM-DD`, from `01-01` to `12-31`, `02-29` included.
- A **yearly period** `{ from, to }` is the half-open range of local dates
  `[from, to)` that recurs every year. Its bounds are month-days, and MUST
  differ (ETP-SEM-029). A period whose `from` is later in the year than its
  `to` runs over the end of the year: `11-01` to `04-01` holds every date from
  1 November to 31 March.
- An **instant** is an RFC 3339 date-time with an offset.
- A **zoned date-time** is an RFC 3339 date-time with its offset followed by
  the IANA zone name in brackets, for example
  `2026-08-01T06:00:00+02:00[Europe/Paris]`. It is used where a reader needs
  both the exact instant and the local wall-clock time.

### 3.4 Time zones

A time zone is an IANA Time Zone Database name such as `Europe/Paris`. The
schemas check only its shape: one or more `/`-separated segments, each starting
with a letter and made of ASCII letters, digits, `_`, `+` and `-`, so that
names such as `EST5EDT` and `Etc/GMT+5` pass. Whether the zone exists is
ETP-SEM-003. A consumer MUST refuse a document whose zone it
does not know (ETP-SEM-003) rather than fall back to UTC or to its own zone.

### 3.5 Currency

A currency is an ISO 4217 alphabetic code (`EUR`). All prices of a plan are in
its `currency`.

### 3.6 Provenance

`provenance` records where a plan's data comes from:

| Field         | Req. | Meaning                                                              |
| ------------- | ---- | -------------------------------------------------------------------- |
| `format`      | yes  | Identifier of the source format (for example `gladys-contracts/v1`). |
| `sourceId`    | yes  | Identifier of the data in the source.                                |
| `uri`         | no   | Where the source can be fetched: an absolute URI (Section 1.3).      |
| `publishedAt` | no   | Instant at which the source published the data (Section 8.4).        |
| `retrievedAt` | no   | Instant at which the producer ingested the data (Section 8.4).       |
| `licence`     | yes  | Licence of the data, in one of the three forms below.                |
| `attribution` | no   | Attribution text the licence requires.                               |
| `notes`       | no   | Free-text remarks for humans; never interpreted.                     |

`licence` takes one of three forms, which a reader tells apart by their
content:

1. **Granted rights.** When the source grants a licence that SPDX lists,
   `licence` is its SPDX license expression (for example `CC0-1.0` or
   `etalab-2.0`).
2. **Other stated terms.** When the source states terms that SPDX does not
   list, such as terms of use that require attribution or restrict
   redistribution, `licence` names those terms in words (for example
   `RTE CGU art. 9`). Section 12.2 defines the `LICENSING` category for a
   converter that reports such a restriction on its output.
3. **No licence stated.** When the source states no licence, `licence` says so
   in words, for example `No licence stated by the source; no reuse right is
   implied`. `notes` MAY say where the producer looked.

A producer MUST NOT invent a licence. In particular, it MUST NOT infer a
licence, or a right to reuse or redistribute the data, from the fact that the
source is publicly readable, and it MUST NOT use the third form when the
source does state terms. `licence` MUST NOT be the SPDX keyword `NOASSERTION`
or `NONE`, spelled exactly so. In SPDX both are values of a licence field that
lie outside the license expression grammar of [SPDX] Annex D, so neither is a
license expression (the first form), and neither says what the third form
says: `NOASSERTION` also covers a creator who made no attempt to find the
licence, and `NONE` states that no licence information was found, not that no
reuse right is implied. A
consumer MUST NOT read the third form as permission to reuse or redistribute
the data.

The same rules apply to `source.licence` in a calendar observation snapshot
(Section 6) and in a conversion report (Section 12.1).

## 4. Tariff plan

### 4.1 Plan

| Field                     | Req. | Meaning                                                                    |
| ------------------------- | ---- | -------------------------------------------------------------------------- |
| `specVersion`             | yes  | `"0.1"`.                                                                   |
| `id`                      | yes  | Identifier of the plan, stable across its revisions.                       |
| `provider`                | no   | The supplier that offers the plan, described below.                        |
| `name`                    | yes  | Name of the offer.                                                         |
| `currency`                | yes  | Currency of every price of the plan.                                       |
| `timeZone`                | yes  | Zone of every local date and local time of the plan.                       |
| `priceBasis`              | yes  | `TAX_INCLUDED` or `TAX_EXCLUDED` (Section 9.3).                            |
| `priceScope`              | no   | Parts of the electricity bill the prices cover in full (Section 9.6).      |
| `calendarReferences`      | yes  | Calendars the plan's conditions may read; may be empty.                    |
| `publicHolidayCalendarId` | no   | Public holiday calendar its `publicHoliday` conditions read (Section 6.4). |
| `energyMixes`             | no   | Where the electricity of this offer comes from (Section 4.8).              |
| `versions`                | yes  | At least one version (Section 4.3).                                        |
| `provenance`              | yes  | Section 3.6.                                                               |
| `extensions`              | no   | Extension data keyed by namespace URI (Section 11).                        |
| `requiredExtensions`      | no   | Namespace URIs a consumer must implement to use the plan (Section 11).     |

`provider` describes the supplier:

| Field         | Req. | Meaning                                                                       |
| ------------- | ---- | ----------------------------------------------------------------------------- |
| `id`          | no   | Identifier of the supplier in the source.                                     |
| `name`        | yes  | Commercial name: the brand customers see.                                     |
| `legalName`   | no   | Registered name of the company behind the brand.                              |
| `country`     | no   | Country where that company is registered: an ISO 3166-1 alpha-2 code (`FR`).  |
| `website`     | no   | Public website of the brand: an absolute `http` or `https` URI.               |
| `logo`        | no   | Where the logo of the brand is served: an absolute `http` or `https` URI.     |
| `identifiers` | no   | Official identifiers of the company: `{ scheme, value }` pairs, at least one. |
| `energyMixes` | no   | Where the electricity of everything the supplier sells comes from (4.8).      |

`name`, `website` and `logo` describe a brand; `legalName`, `country` and
`identifiers` describe the company that sells under it. One company MAY sell
under several brands, whose plans then carry the same `identifiers`: a consumer
MUST NOT take two providers for one brand because their `identifiers` match.

`scheme` says what issued the identifier, in capitals. For a national register
it SHOULD be the ISO 3166-1 alpha-2 code of the country, a hyphen and the name
of the identifier: `FR-SIREN` is the nine-digit number of a French company. An
international scheme stands alone: `LEI` [ISO 17442], or `EIC`, the ENTSO-E code
of an energy market participant. `value` is written without spaces. An
identifier SHOULD designate the company rather than one of its sites, so
`FR-SIREN` is preferred to `FR-SIRET`, which changes when a site moves.

These members help a consumer recognise and present a supplier. They never
affect a price, and a producer leaves out what its source does not state. A
producer SHOULD give the identifiers rather than copy what a register says
under them, such as an address, which goes out of date. `logo` is a link, and
gives no right to reuse the image.

A plan is public data. It MUST NOT carry anything that identifies a customer or
a delivery point; such data belongs to a contract (Section 5).

### 4.2 Calendar reference

A calendar reference declares an external calendar and the values the plan
expects from it.

| Field         | Req. | Meaning                                                                        |
| ------------- | ---- | ------------------------------------------------------------------------------ |
| `calendarId`  | yes  | Identifier of the calendar, matched against observation snapshots' `calendar`. |
| `dayStartsAt` | yes  | Local time at which a tariff day of this calendar starts (`06:00` for Tempo).  |
| `values`      | yes  | Every value the plan may meet, at least one, no duplicates.                    |

`calendarId` values are unique within a plan (ETP-SEM-009). The schema allows
any number of calendar references, but a 0.1 resolver refuses to resolve a plan
that declares more than one (ETP-SEM-026, Section 7.1). The plan declares
which calendar it reads; it never carries the observed values themselves
(Section 8.2).

The plan names a calendar `calendarId`, here and in `calendarValue`
conditions. The calendar observation snapshot (Section 6) and the resolved
schedule (Section 7.5) name the same identifier `calendar`, the name used by
the reference implementation's existing shapes. Both fields hold the same
identifier and are compared as exact strings; the difference is in the field
name only.

### 4.3 Plan version

| Field                | Req. | Meaning                                                                    |
| -------------------- | ---- | -------------------------------------------------------------------------- |
| `id`                 | yes  | Identifier of the version, unique within the plan (ETP-SEM-004).           |
| `effective.from`     | yes  | First local date on which the version applies.                             |
| `effective.to`       | no   | First local date on which it no longer applies; absent means open-ended.   |
| `parameters`         | no   | `{ subscribedPowerKva? }`: the subscribed power the version is priced for. |
| `componentGroups`    | yes  | At least one group (Section 4.4).                                          |
| `conditionalCredits` | no   | Amounts a customer may be credited later (Section 4.9).                    |

Effective ranges are half-open and expressed in the plan's zone (Section 8.1).
Two versions of one plan MUST NOT share a local date (ETP-SEM-006).

`parameters.subscribedPowerKva` is the subscribed (apparent) power in
kilovolt-amperes for which the version's prices hold, as a positive decimal
(Section 3.2). A plan that prices
several subscribed powers is published as one plan per power in 0.1.

### 4.4 Component group

| Field         | Req. | Meaning                                              |
| ------------- | ---- | ---------------------------------------------------- |
| `id`          | yes  | Identifier, unique within the version (ETP-SEM-007). |
| `composition` | yes  | `EXCLUSIVE`, `FIRST_MATCH` or `SUM` (Section 7.2).   |
| `elements`    | yes  | At least one element, in significant order.          |

A group gathers the elements that compete for one charge, such as "the energy
price by Tempo colour and hour". Independent charges that add up (an energy
price and a subscription; an energy price and a separately published network
charge) belong to different groups.

### 4.5 Tariff element

| Field             | Req. | Meaning                                                                |
| ----------------- | ---- | ---------------------------------------------------------------------- |
| `id`              | yes  | Identifier, unique within the version across its groups (ETP-SEM-008). |
| `conditions`      | no   | Section 4.6. Absent or empty: the element always applies.              |
| `priceComponents` | yes  | At least one component, at most one per dimension (ETP-SEM-014).       |

### 4.6 Conditions

All conditions present on an element MUST hold for the element to apply
(logical AND). OETM 0.1 has no OR and no negation: alternatives are written as
separate elements.

| Condition          | Holds for a span when                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `calendarValue`    | The CONFIRMED observation of `calendarId` for the span's tariff day equals `value` (Section 6.3).                                    |
| `yearlyPeriods`    | The span lies on a local date inside one of the listed yearly periods (at least one).                                                |
| `daysOfWeek`       | The span lies on a local date whose day of the week is one of the listed days.                                                       |
| `timeWindows`      | The span lies inside one of the listed windows (at least one window).                                                                |
| `publicHoliday`    | `HOLIDAY`: the span lies on a holiday of the plan's public holiday calendar; `NOT_HOLIDAY`: on another date it covers (Section 6.4). |
| `contractTimeBand` | `OFF_PEAK`: the span lies inside the contract's off-peak windows; `PEAK`: it lies outside them.                                      |

`calendarValue.calendarId` MUST name a declared calendar reference
(ETP-SEM-010) and `calendarValue.value` MUST be one of its `values`
(ETP-SEM-011).

`yearlyPeriods` selects the dates of a season that recurs every year. A
yearly period (Section 3.3) holds a local date when the date's month-day _d_,
compared as text, satisfies `from` ≤ _d_ < `to`, or, when `from` > `to`,
_d_ ≥ `from` or _d_ < `to`. A bound of `02-29` therefore needs no special
rule in a common year: a period from `02-29` starts on 1 March, and a period
to `02-29` ends after 28 February in every year. The local date is that of the
instant being priced, in the plan's `timeZone`, as for `daysOfWeek` below, and
never the tariff day (Section 8.3); it is never missing. A version's
`effective` dates still bound the condition: a season is priced only on the
dates its version covers. Two seasons that share the year are written as two
elements whose periods meet, for example `11-01` to `04-01` and `04-01` to
`11-01`; OETM gives them no name, so a plan says nothing of which one is a
winter.

> **Note (non-normative).** The seasons of tariff-core are the same half-open
> `MM-DD` ranges, which may wrap the year
> ([tariff-core.md](../docs/research/tariff-core.md), line 62); those of
> open-energy-tariffs are whole months
> ([open-energy-tariffs.md](../docs/research/open-energy-tariffs.md),
> line 54), which such a range expresses. A price that holds from one given
> date to another, once, is not a yearly period but a version (Section 8.1).
> A rule that picks one season for a whole billing period is a billing rule,
> outside OETM.

`daysOfWeek` lists ISO 8601 days of the week by their upper-case English
names: `MONDAY`, `TUESDAY`, `WEDNESDAY`, `THURSDAY`, `FRIDAY`, `SATURDAY` and
`SUNDAY`. The list MUST hold at least one day and MUST NOT
repeat a day; the schema enforces both. The day of the week is that of the
civil local date, in the plan's `timeZone` (Section 8.6), of the instant being
priced. It is not the day of the week of the tariff day (Section 8.3): a
calendar reference never shifts it. With the French Tempo calendar, whose
tariff day starts at 06:00, 03:00 on Saturday 2026-08-08 belongs to the tariff
day of Friday 2026-08-07 but lies on a Saturday, so an element with
`daysOfWeek: ["SATURDAY"]` applies to it. Spans are already cut at local
00:00 (Section 7.1), so the condition is constant over a span. Like the
other conditions, `daysOfWeek` combines with them by AND: an element with
`daysOfWeek: ["SATURDAY", "SUNDAY"]` and a `timeWindows` condition applies
only inside those windows on weekend days. Its input, the local date, is never
missing.

> **Note (non-normative).** A weekday selector is common to the tariff models
> this project surveyed: tariff-core windows take a set of days `mon…sun`
> ([tariff-core.md](../docs/research/tariff-core.md), line 63),
> open-energy-tariffs schedule intervals take `days`
> ([open-energy-tariffs.md](../docs/research/open-energy-tariffs.md), line 33),
> EnergieID's `scheduled` formula takes weekday names
> ([energieid-energy-cost.md](../docs/research/energieid-energy-cost.md),
> line 59), ratebook splits its schedule between weekdays and weekends
> ([ratebook.md](../docs/research/ratebook.md), line 47), and the Gladys rule
> engine has a `weekdays` condition
> ([gladys-energy-contracts.md](../docs/research/gladys-energy-contracts.md),
> line 330). It is therefore a generic condition rather than an OCPI one. Two
> alternatives were rejected. Deferring it and mapping an OCPI day-of-week
> restriction to an unknown price would lose a price that the source states
> exactly. Expressing the weekday as a calendar reference whose observations
> name the day would require a snapshot of observations for a value that is
> computed from the date, and would make a weekday a gap whenever that
> snapshot is incomplete.

`publicHoliday` separates the public holidays from the other days. The holidays
are those of the calendar the plan names in `publicHolidayCalendarId`, which a
plan with such a condition MUST have (ETP-SEM-030). The status is that of the
civil local date of the instant being priced, as for `daysOfWeek`, never of the
tariff day. Unlike the day of the week it can be unknown: a date that no given
calendar covers is a gap (Section 6.4), never an ordinary day.

The condition gives holidays no precedence over weekdays: elements state it. A
supplier that applies its weekend price on public holidays is written as three
elements of an `EXCLUSIVE` group, of which exactly one holds on any day: the
weekend days; Monday to Friday with `NOT_HOLIDAY`; Monday to Friday with
`HOLIDAY`, at the weekend price. A holiday that falls on a weekend is priced
once, by the first. A `FIRST_MATCH` group that starts with the holiday element
says the same thing by its order.

The plan names the set of holidays because offers differ on it. In
Alsace-Moselle, 26 December is a public holiday, and so is Good Friday in some
communes, while an offer sold there may follow the national list only. A
producer MUST NOT infer the set from the address of a customer or from the
country of the supplier; when a source says "public holidays" and no more, the
set is not stated.

> **Note (non-normative).** `daysOfWeek`, `yearlyPeriods`, `timeWindows` and
> `publicHoliday` cover the recurrences the surveyed tariffs use. In terms of
> iCalendar ([RFC 5545](https://www.rfc-editor.org/rfc/rfc5545), Section
> 3.3.10), `daysOfWeek` is a weekly rule with `BYDAY`, `yearlyPeriods` a yearly
> range of dates, and a public holiday calendar plays the part of `RDATE` and
> `EXDATE`, the dates added to or taken from a rule. The `RRULE` syntax itself
> was not adopted. It has several spellings for one recurrence, which would give
> equal prices different content identities (Section 10.1); it needs a start
> date that a season does not have; and it does not remove the need for a list
> of holidays, since it has no rule for Easter. A tariff with a rule such as
> "the first Monday of the month" would reopen the question.

`contractTimeBand` lets a plan price peak and off-peak hours whose windows are
set per delivery point rather than by the offer: the plan says which band an
element prices, the contract says when each band applies.

### 4.7 Price component

| Field            | Req.                | Meaning                                                                                        |
| ---------------- | ------------------- | ---------------------------------------------------------------------------------------------- |
| `dimension`      | yes                 | `ENERGY` or `SUBSCRIPTION`.                                                                    |
| `price`          | yes                 | Decimal string, or `null` when unknown (Section 9.4).                                          |
| `vatRatePercent` | no                  | VAT rate of this price as its source states it: a decimal from `"0"` to `"100"` (Section 9.3). |
| `period`         | `SUBSCRIPTION` only | `DAY`, `MONTH`, `QUARTER`, `HALF_YEAR` or `YEAR`. Forbidden for `ENERGY`.                      |
| `proration`      | no                  | `PER_STARTED_PERIOD` or `PRO_RATA`, see below. Forbidden for `ENERGY`.                         |

Units and measurement of each dimension:

| Dimension      | Measured quantity                                        | Unit of price           | Aggregation                                                        | Billing period |
| -------------- | -------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------ | -------------- |
| `ENERGY`       | Active energy consumed (withdrawn) at the delivery point | `currency` per kWh      | Energy of each span times the price that applies over it           | Not applicable |
| `SUBSCRIPTION` | Time the subscription is held                            | `currency` per `period` | One charge per `period`; a period held in part follows `proration` | `period`       |

Both prices follow the plan's `priceBasis`.

A `SUBSCRIPTION` price is stated for the period its source uses. A producer
MUST NOT convert it to another period: 30 per quarter is not written as 10 per
month, because the two differ as soon as a period is held in part. A period the
list above does not hold is reported as a loss (`FIXED_SUBSCRIPTION_CHARGE`,
Section 12.2).

`proration` says how a period held in part is charged:

| Value                | Charge for a period held in part                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `PER_STARTED_PERIOD` | The full price, for each period started.                                                                          |
| `PRO_RATA`           | The price times the time held, divided by the length of that period, both in elapsed time (DST changes included). |

A producer sets `proration` only when its source documents the rule. When it is
absent the rule is unknown, and a consumer MUST NOT present one of the two as
the plan's. A new plan version does not start a new period by itself.

OETM does not say on which date a period starts (the first of the month or the
anniversary of the contract), nor computes an amount due: both belong to
billing.

A version with several fixed charges, such as a subscription and a metering
fee, carries one element per charge, in a `SUM` group or in groups of their
own. The element `id` tells them apart. A charge that depends on the subscribed
power gives one plan per power, each version declaring its
`parameters.subscribedPowerKva`: a version has one power, and two versions of a
plan never share a date (ETP-SEM-006).

A `SUBSCRIPTION` component MUST sit in an element without conditions
(ETP-SEM-013): a standing charge does not depend on the hour, the day of the
week or the calendar.

Other dimensions are registered for later versions (Annex C) and are rejected
by the 0.1 schema.

### 4.8 Energy mix

An energy mix says where the electricity supplied over a year comes from. Its
place says what it describes: `energyMixes` on the plan is the mix of this
offer, and `energyMixes` on `provider` is the mix of everything the supplier
sells. Both are published, and they differ when a supplier sells offers of
different origins. A producer MUST NOT write one as the other, and a consumer
MUST NOT present a supplier's mix as that of an offer.

| Field                     | Req. | Meaning                                                              |
| ------------------------- | ---- | -------------------------------------------------------------------- |
| `year`                    | no   | Calendar year of supply the mix describes: four digits, as a string. |
| `shares`                  | no   | Percentage of each source, from `"0"` to `"100"`, keyed by source.   |
| `greenDeclaration`        | no   | `GREEN` or `NOT_GREEN`, as the publisher declares it (see below).    |
| `co2GramsPerKwh`          | no   | Carbon dioxide per kWh supplied, in grams.                           |
| `nuclearWasteGramsPerKwh` | no   | Nuclear waste per kWh supplied, in grams.                            |
| `supplierName`            | no   | Who supplies the electricity, when it is not the plan's `provider`.  |
| `productName`             | no   | Electricity product supplied, when it is not the plan itself.        |
| `uri`                     | no   | Where the mix is published: an absolute `http` or `https` URI.       |

A mix states at least one of `shares`, `greenDeclaration`, `co2GramsPerKwh` and
`nuclearWasteGramsPerKwh`: each may be published without the others.

The sources are `NUCLEAR`; the fossil sources `COAL`, `GAS`, `OIL` and
`GENERAL_FOSSIL`; and the renewable sources `SOLAR`, `WIND`, `WATER`, `BIOMASS`
(biogas and the renewable part of waste included), `GEOTHERMAL` and
`GENERAL_GREEN`. `GENERAL_FOSSIL` and `GENERAL_GREEN` hold only what the
publisher does not break down: a share stated under a precise source MUST NOT
be counted again there.

Suppliers publish a mix every year. Each list holds at most one mix per year,
and at most one without a year (ETP-SEM-032); a new year adds an entry and keeps
the earlier ones. `year` is the year of supply, not the year of publication.

What a mix leaves out is unknown. A consumer MUST NOT read a missing source or
impact as zero, nor spread the missing share over the other sources. A producer
keeps the published figures, which may add up to slightly more or less than 100
because they are rounded.

`greenDeclaration` records the answer of the publisher to one question: does all
the electricity come from renewable sources, with no carbon dioxide and no
nuclear waste? It is the question `is_green_energy` answers in OCPI.

- `GREEN`: the publisher declares that it does, impacts included.
- `NOT_GREEN`: the publisher declares that it does not. This says nothing of how
  much of it is renewable.
- Absent: the publisher does not answer, or answers another question. This is
  unknown, not `NOT_GREEN`.

Most claims answer another question. A producer MUST NOT turn any of these into
a `greenDeclaration`, nor deduce a share from them:

- a "green" or "renewable" label, flag or offer name that the source does not
  define, or defines without the impacts;
- guarantees of origin or other certificates, which attribute renewable
  production to a consumption and state no impact;
- a quality label awarded to an offer;
- a percentage of "green" electricity the source does not define, even of 100.

A producer SHOULD report such a claim as not carried. A percentage the source
states as renewable electricity supplied belongs in `shares`, and is not a
declaration either, even at 100.

A producer MUST NOT deduce the declaration from `shares` and the impacts: a
consumer can do that itself, and has to tell the two apart. The declaration may
contradict the figures: a producer keeps both as published, and a consumer
SHOULD NOT present the declaration as a measured figure.

`supplierName` and `productName` tell the electricity from the offer. The
operator of a charging tariff buys its electricity from a supplier, which is not
the `provider` of the plan; a household offer needs neither member. They MUST
NOT appear in `provider.energyMixes`, which describe that supplier.

A mix never affects a price.

### 4.9 Conditional credits

Some offers take an amount off a bill when conditions are met, such as 50 after
twelve months of contract for a customer who uses at least 1,000 kWh a year.
`conditionalCredits` on a version lists these credits, at least one when present:

| Field        | Req. | Meaning                                                                         |
| ------------ | ---- | ------------------------------------------------------------------------------- |
| `id`         | yes  | Identifier, unique among the credits of the version (ETP-SEM-054).              |
| `amount`     | yes  | Amount credited, in the plan's `currency`: a positive decimal (Section 3.2).    |
| `priceBasis` | yes  | Whether the amount includes taxes; it may differ from the plan's (Section 9.3). |
| `dueAfter`   | no   | How long the contract must have run, and still run, for the credit to be due.   |
| `dueFrom`    | no   | What `dueAfter` is counted from: `CONTRACT_CONCLUSION` or `SUPPLY_START`.       |
| `conditions` | no   | Further conditions, at least one; all of them MUST hold.                        |

`dueAfter` is an [ISO 8601-1] duration of one unit, in days, months or years
(`P30D`, `P12M`, `P2Y`). It is absent when the source states no delay. `dueFrom`
says what it is counted from: the day the contract is concluded or the day supply
starts. It is absent when the source does not say, or says both, and never present
without `dueAfter`. OETM computes no due date.

A credit is granted at most once per contract. Several credits, such as one after
each year, are several entries. A credit that can be earned repeatedly, such as one
for each customer referred, is not carried: a producer reports it
(`UNSUPPORTED_FEATURE`), and MUST NOT write it as a one-off credit whose condition
says that it repeats.

Each condition has a `type`:

| `type`                | Members                               | Holds when                                                                            |
| --------------------- | ------------------------------------- | ------------------------------------------------------------------------------------- |
| `MINIMUM_CONSUMPTION` | `energyKwh`, `period`, `description?` | At least `energyKwh`, a positive decimal, is consumed in each `period` (Section 4.7). |
| `OTHER`               | `description`                         | What `description` says in words, for a person to judge.                              |

`period` gives the length of each period, not where it starts: a contract year or a
calendar year, say. `description` keeps what the source says about it.

What a credit leaves out, the start of a delay or of a consumption period, can
decide who obtains it. A producer MUST NOT infer it, and a consumer MUST treat it
as unknown rather than choose a reading.

A credit is an offer, not a price and not an amount due. Whether it is granted
depends on the contract and on the consumption, which a plan does not know:

- A producer MUST NOT subtract a credit from a price, nor write it as a component
  with a negative price.
- A producer MUST keep every condition the source states, in an `OTHER` condition
  when no other type holds it. It MUST NOT carry a credit whose amount the source
  does not state as a fixed sum, such as a percentage of a bill, and reports it
  (`UNSUPPORTED_FEATURE`, Section 12.2).
- A consumer MUST NOT include a credit in a price, and MUST NOT present one as
  granted, or a cost that deducts it, without showing its conditions.

The credit is offered over the effective range of its version. Whether a customer who
subscribed under an earlier version keeps its credits is a matter of contract
(#21, Annex E). A condition on who may subscribe to the offer is not a condition
of a credit, and does not belong here.

Some offers also reward a customer for using less, or more, than usual on days the
supplier announces. The reward depends on a reference computed from that customer's
past meter readings, so it is not tariff data and OETM does not carry it. A
producer that meets one MUST report it (`UNSUPPORTED_FEATURE`) and MUST NOT write
it as a price, as a calendar value that changes no price, or as a credit of this
section. The energy prices of those days are carried as usual.

## 5. Contract

A contract completes a plan with the parameters of one subscription.

| Field                           | Req. | Meaning                                                                                                                                              |
| ------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `specVersion`                   | yes  | `"0.1"`.                                                                                                                                             |
| `tariffPlanId`                  | yes  | `id` of the plan the contract subscribes to (ETP-SEM-015).                                                                                           |
| `complementaryPlanIds`          | no   | `id`s of the plans that price the parts of the bill the subscribed plan leaves out (Section 7.6; ETP-SEM-033). At least one when present, each once. |
| `parameters`                    | yes  | Contract parameters; may be an empty object.                                                                                                         |
| `parameters.subscribedPowerKva` | no   | Subscribed power in kVA, a positive decimal (Section 3.2; ETP-SEM-016).                                                                              |
| `parameters.offPeakWindows`     | no   | Off-peak windows of the delivery point, in the plan's local time; peak is their complement within the local date. At least one window when present.  |

`complementaryPlanIds` names plans of other parties that bill the same delivery
point, such as its network tariff. The parameters describe the delivery point,
so they hold for every plan of the contract.

An absent `offPeakWindows` means the contract does not provide its off-peak
windows. An empty list is invalid: it is not a way to say that a delivery
point has no off-peak hours.

A contract is private data. Producers and consumers MUST NOT publish it with
the plan or in a public catalogue.

OETM 0.1 has no contract segments: a change of subscribed power or off-peak
windows during a contract is represented by a new contract document. How such
a change is dated is open question #21 (Annex E).

## 6. Calendar observation snapshot

A snapshot holds what one source reported about one calendar at one time.

| Field         | Req. | Meaning                                                           |
| ------------- | ---- | ----------------------------------------------------------------- |
| `specVersion` | yes  | `"0.1"`.                                                          |
| `calendar`    | yes  | Identifier of the observed calendar.                              |
| `timeZone`    | yes  | Zone in which the tariff days are dated.                          |
| `source`      | yes  | `{ id, authority, uri?, licence, attribution }`.                  |
| `retrievedAt` | yes  | Instant the snapshot was retrieved.                               |
| `expiresAt`   | no   | Instant after which the snapshot is stale.                        |
| `days`        | yes  | Per-day observations (Section 6.1); may be empty.                 |
| `findings`    | yes  | Problems the producer met while reading the source (Section 6.2). |

`source.authority` is `AUTHORITATIVE` when the source publishes the calendar
itself and `MIRROR` when it republishes another source. `source.licence`
follows Section 3.6.

### 6.1 Day observation

| Field            | Req.              | Meaning                                                                 |
| ---------------- | ----------------- | ----------------------------------------------------------------------- |
| `calendar`       | yes               | Equal to the snapshot's `calendar` (ETP-SEM-017).                       |
| `tariffDay`      | yes               | Local date of the tariff day in the snapshot's zone.                    |
| `status`         | yes               | `CONFIRMED`, `PROVISIONAL` or `UNKNOWN`.                                |
| `value`          | iff not `UNKNOWN` | The observed value.                                                     |
| `source`         | yes               | Source of this observation.                                             |
| `publishedAt`    | no                | Instant at which the source published or updated the value.             |
| `retrievedAt`    | yes               | Instant at which this observation was retrieved.                        |
| `expiresAt`      | no                | Expiry of this observation's own source snapshot. Transient, see below. |
| `sourceRevision` | no                | Opaque revision label given by the source.                              |

Statuses:

- `CONFIRMED`: the source commits to the value for that tariff day.
- `PROVISIONAL`: the source announces a value it may still change.
- `UNKNOWN`: the day is known to exist but has no usable value (not yet
  published, withdrawn, or conflicting). It carries no `value`.

`expiresAt` on a day lets a consumer judge each day's freshness after merging
snapshots of several sources. It is set when a snapshot is read and is not part
of a stored observation; a producer that stores days MUST drop it.

### 6.2 Snapshot findings

A finding `{ code, tariffDay?, detail }` reports a source problem without
changing data silently:

| Code                    | Meaning                                                          |
| ----------------------- | ---------------------------------------------------------------- |
| `SOURCE_CONFLICT`       | Sources disagree on a value; the day is reported `UNKNOWN`.      |
| `UNEXPECTED_VALUE`      | The source reported a value outside the calendar's known values. |
| `INCONSISTENT_DATE`     | The source dated a value inconsistently with the tariff day.     |
| `DUPLICATE_OBSERVATION` | One source reported a day twice with different content.          |
| `STALE`                 | The snapshot is past its expiry or the consumer's maximum age.   |

### 6.3 Using observations

- A consumer MUST resolve a `calendarValue` condition from a `CONFIRMED`
  observation only (ETP-SEM-021). A `PROVISIONAL` or `UNKNOWN` observation, or
  no observation at all, makes the span a `MISSING_CALENDAR_VALUE` gap.
- A consumer MUST NOT replace a missing value with a default (for example
  "blue unless told otherwise"), with the previous day's value, or with a
  forecast.
- When a snapshot holds several observations for one tariff day, a consumer
  MUST treat identical ones as one and MUST treat differing ones as `UNKNOWN`
  for that day (ETP-SEM-018).
- When several snapshots of one calendar are combined, any two sources whose
  observations of a day carry different values make that day `UNKNOWN` with a
  `SOURCE_CONFLICT` finding, whatever their authority: no value is picked
  silently. Authority only chooses among observations that agree: the
  `AUTHORITATIVE` one is kept over a `MIRROR` one, and a `MIRROR` observation
  is kept only where no authoritative one carries a value.
- Staleness asks for a refresh and a report. It never changes a `CONFIRMED`
  value already observed and never fills a gap.
- A `CONFIRMED` value that is not among the calendar reference's `values` is
  not used (ETP-SEM-020).

### 6.4 Public holiday calendar

A public holiday calendar lists the holidays of one named set. It is reference
data, kept apart from plans as observations are, but it is not an observation:
its dates are fixed by law long before they come, and it has no status per day.

| Field            | Req. | Meaning                                                                    |
| ---------------- | ---- | -------------------------------------------------------------------------- |
| `specVersion`    | yes  | `"0.1"`.                                                                   |
| `id`             | yes  | Identifier of the set, matched against a plan's `publicHolidayCalendarId`. |
| `name`           | yes  | Name of the set, for humans.                                               |
| `coverage`       | yes  | `{ from, to }`: half-open range of local dates the list is complete for.   |
| `holidays`       | yes  | `{ date, name }` entries in date order, each date once; may be empty.      |
| `sourceRevision` | no   | Opaque revision label given by the source.                                 |
| `provenance`     | yes  | Section 3.6.                                                               |

Every holiday lies inside `coverage` (ETP-SEM-031). A date inside `coverage`
that is not listed is not a holiday; nothing is known of a date outside it.

`id` SHOULD be an ISO 3166-1 alpha-2 country code for a national set (`FR`) and
an ISO 3166-2 code for that of a subdivision (`FR-974`). A set that is neither,
such as `FR-ALSACE-MOSELLE`, extends the country code with words. Identifiers
are compared as exact strings, and no set is derived from another: the national
set is not read in place of a missing local one.

- A consumer MUST resolve a `publicHoliday` condition from the calendars whose
  `id` is the `publicHolidayCalendarId` of the plan that holds it, and ignores
  the others.
- When none of them covers the date, or when two that cover it disagree on it,
  the span is a `MISSING_PUBLIC_HOLIDAY_CALENDAR` gap. Giving the same set from
  two sources is therefore a check of one by the other.
- A consumer MUST NOT read an uncovered date as an ordinary day, nor extend a
  calendar to another year by a rule of its own.

## 7. Composition and resolution

### 7.1 Resolution model

Resolution turns a plan, an optional contract, calendar observations and public
holiday calendars into prices over a bounded period. Plans of several parties that
bill one delivery point resolve together (Section 7.6); what follows describes
one of them. OETM 0.1 resolves a plan against at most one
calendar: a resolver MUST refuse to resolve a plan that declares more than one
calendar reference (ETP-SEM-026), since the period start below and the
`calendarValue` of an interval (Section 7.5) are defined for one calendar
only. A resolver divides the period into spans: it cuts each local date at
00:00, at 24:00, at the `dayStartsAt` of the plan's calendar reference, at
every boundary of every time window of the effective version and at every
boundary of the contract's off-peak windows. Every condition is constant over a
span.

The period is a half-open range of tariff days `[from, to)` (Section 8.3). It
starts on local date `from` at the `dayStartsAt` of the plan's calendar
reference, or at 00:00 for a plan without calendar reference, and ends on local
date `to` at the same local time. The resolved schedule gives these two bounds
as its `period` (Section 7.5).

For each span, the resolver determines:

1. the version effective on the span's local date (Section 8.1); none gives a
   `NO_EFFECTIVE_VERSION` gap;
2. for each dimension, the contribution of each group (Section 7.2);
3. the price of the span for that dimension: the sum of the groups'
   contributions (Section 7.3).

What a resolver refuses depends on the kind of constraint. Structural
constraints (the schema grammar, such as the decimals of Section 3.2) and the
rules marked **document** in Section 13 hold for the whole plan: every version
and every dimension, `SUBSCRIPTION` included, whatever the requested period.
When a resolver detects such a fault, it MUST refuse the request, and it MUST
NOT limit the checks it runs to the versions effective during the period: a price that is
not a decimal refuses the request even in a version the period never reaches.
A resolver need not repeat every such check; full validity is established by
validating the documents (Section 13), which a consumer does before use.
Only a **use** rule of Section 13 that depends on the resolution context may be
restricted to the versions effective during the period, as ETP-SEM-016 is
(Section 7.4).

### 7.2 Selection inside a group

Selection is done per dimension. For a span and a dimension _d_, the
**candidates** of a group are its elements that carry a component of dimension
_d_. A group with no candidate for _d_ contributes nothing to _d_ and is not an
error.

Each candidate is evaluated in document order. Its conditions are tested in
the order `calendarValue`, `yearlyPeriods`, `daysOfWeek`, `timeWindows`,
`publicHoliday`, `contractTimeBand`; evaluation of the element stops at the first condition that
does not hold. `yearlyPeriods`, `daysOfWeek` and `timeWindows` have no input
that can be missing. Testing them after `calendarValue` keeps a missing
calendar value a gap even on a day the element does not select; testing them
before `publicHoliday` and `contractTimeBand` lets a day the element does not
select stop the evaluation before a missing holiday calendar or a missing
contract off-peak window is reached: a weekday element needs no holiday calendar
on a Saturday. A condition whose
input is missing does not evaluate to false: it makes the whole span a gap,
`MISSING_CALENDAR_VALUE` for a calendar value (Section 6.3),
`MISSING_PUBLIC_HOLIDAY_CALENDAR` for a public holiday (Section 6.4) or
`MISSING_CONTRACT_PARAMETER` for a contract time band without contract
off-peak windows.

The **matching** candidates are those whose conditions all hold. Then:

| Composition   | Contribution of the group                                    | No match                  | Several matches            |
| ------------- | ------------------------------------------------------------ | ------------------------- | -------------------------- |
| `EXCLUSIVE`   | The price of the single matching candidate.                  | `NO_APPLICABLE_COMPONENT` | `AMBIGUOUS_COMPONENTS` gap |
| `FIRST_MATCH` | The price of the first matching candidate in document order. | `NO_APPLICABLE_COMPONENT` | First one wins             |
| `SUM`         | The sum of the prices of all matching candidates.            | Nothing                   | All add                    |

An `EXCLUSIVE` or `FIRST_MATCH` group that has candidates for _d_ but no
matching one makes the span a `NO_APPLICABLE_COMPONENT` gap: such a group
states that exactly one of its elements prices _d_, so a resolver MUST NOT
read "nothing matched" as a zero price. A plan that means zero writes an
element with price `"0"`.

A `SUM` group with no matching candidate contributes nothing to _d_, like a
group with no candidate, and is not an error. A `SUM` group lists optional
additions, surcharges for instance, each of which applies only when its
conditions hold, so "none applies" is a complete answer rather than a missing
price. This is not a silent zero: an `EXCLUSIVE` group with no match is still
a gap; a matching element whose price is `null` still makes the span an
`UNKNOWN_PRICE` gap (Section 7.3); a missing input on any candidate still
makes it a gap; and each interval lists exactly the elements that contributed
(Section 7.5), so an addition that did not apply is visible by its absence.

A group contributing nothing is fine as long as another group contributes. When
no group of the version contributes any `ENERGY` component to a span, for
instance because its only group is a `SUM` group with no match, the span is a
`NO_APPLICABLE_COMPONENT` gap (Section 7.3): the absence of any energy price
is never read as a zero price.

A missing input only matters for the candidates that are evaluated:

- `EXCLUSIVE` and `SUM` evaluate every candidate, so a missing input on any of
  them makes the span a gap.
- `FIRST_MATCH` evaluates the candidates in document order and stops at the
  first matching one. A missing input on a candidate evaluated before that
  match makes the span a gap (`MISSING_CALENDAR_VALUE`,
  `MISSING_PUBLIC_HOLIDAY_CALENDAR` or `MISSING_CONTRACT_PARAMETER`); the candidates after the first match are not
  evaluated, so a value missing for them does not matter.

The resolution conformance cases (Section 15) show these rules.

`EXCLUSIVE` fits a regulated price grid, where an overlap is a data defect to
report; `FIRST_MATCH` fits rules ordered by priority; `SUM` fits surcharges.

### 7.3 Combining groups

The groups of a version always add, and so do those of plans resolved together
(Section 7.6): the price of a span for dimension _d_ is
the sum, over the groups, of their contributions to _d_. If any contribution is
a gap, the span is that gap. If no group contributes anything, the span is a
`NO_APPLICABLE_COMPONENT` gap, never a zero price. If any selected component
has a `null` price, the span is an `UNKNOWN_PRICE` gap (Section 9.4).

When several gap reasons apply to one span, the resolver reports the first one
met in this order: `AMBIGUOUS_LOCAL_TIME`, `NO_EFFECTIVE_VERSION`, then the
groups in document order, each giving `MISSING_CALENDAR_VALUE`,
`MISSING_PUBLIC_HOLIDAY_CALENDAR`, `MISSING_CONTRACT_PARAMETER`, `NO_APPLICABLE_COMPONENT` or
`AMBIGUOUS_COMPONENTS` as found, then `NO_APPLICABLE_COMPONENT` when no group
contributed, then `UNKNOWN_PRICE`. Within one group, a missing input
(`MISSING_CALENDAR_VALUE`, `MISSING_PUBLIC_HOLIDAY_CALENDAR` or
`MISSING_CONTRACT_PARAMETER`) on any candidate the
group evaluates (Section 7.2) wins over `NO_APPLICABLE_COMPONENT` and
`AMBIGUOUS_COMPONENTS`, whatever the candidates' order: an `EXCLUSIVE` group in
which two candidates match and a later one misses its calendar value is a
`MISSING_CALENDAR_VALUE` gap. Among missing inputs, the first candidate in
document order whose evaluation meets one gives the reason.

### 7.4 Contract parameters

When a contract is given, its `tariffPlanId` MUST equal the plan's `id`
(ETP-SEM-015), and its `subscribedPowerKva`, when present, MUST be numerically
equal to the `subscribedPowerKva` of every version effective during the
requested period that declares one (ETP-SEM-016). A resolver refuses the request otherwise; it does not pick the
nearest power.

Which versions are checked depends on what the check knows. A resolver applies
ETP-SEM-016, a **use** rule, to the versions effective during the requested
period only, that is effective on a local date that the period covers, even in
part, whether or not they price an interval: for this rule, a version outside the period neither prices nor
refuses the request. A structural or **document** fault in that version still
refuses it (Section 7.1). A validator given a
contract and a plan but no period has no such bound, so it treats every version
of the plan as effective, and may report a mismatch that a resolution over a given
period would not meet.

### 7.5 Resolved schedule

A resolved schedule records the `ENERGY` prices of a plan over a period, and
its `SUBSCRIPTION` charges. It
names the plan (`tariffId`), copies its `currency`, `timeZone`,
`priceBasis` and `priceScope`, gives the requested `period` `[start, end)` as zoned date-times,
and lists the priced `intervals` (ETP-SEM-024), the `versionIds`, the
`subscriptions` (ETP-SEM-028) and the
unpriced `gaps` `{ reason, start, end, detail }` in order.

`versionIds` lists the versions that price at least one interval of the
schedule, each once, in the order of the first interval each prices. It is not
the list of the versions effective during the period, which ETP-SEM-016 checks
(Section 7.4): a version effective during the period whose spans are all gaps
is not listed, and a schedule made only of gaps has an empty `versionIds`.
A gap covers the half-open span `[start, end)` given as zoned date-times;
adjacent spans with the same reason MAY be merged into one gap.

Each interval gives its local `date`, `startTime`, `endTime` (`24:00` allowed),
the same bounds as zoned date-times `start` and `end`, `pricePerKwh` (the
summed `ENERGY` price), the `versionId`, its `contributions` and, when a
calendar value selected it, `calendarValue { calendar, calendarDay, value }`.
`contributions` lists every matching element that adds to `pricePerKwh`, as
`{ groupId, elementId, price }`, groups in document order and, inside a `SUM`
group, elements in document order, with the component's `vatRatePercent` when it
has one; it holds at least one entry, and the
`price` values add up to `pricePerKwh`. A consumer that needs the total, such
as the OCPI exporter, reads `pricePerKwh`. Adjacent spans with the same price,
version, contributions and calendar value MAY be merged into one interval.

Intervals are not contiguous in general: a span that could not be priced is
absent from `intervals` and listed in `gaps` instead. Intervals and gaps
together are ordered, never overlap and lie within `period` (ETP-SEM-024), and
together they cover `period`: every instant of the period lies in an interval
or in a gap (ETP-SEM-025). A resolver MUST NOT leave a span of the period
unaccounted for, and a consumer MUST NOT read an uncovered span, or a gap, as a
zero or default price. An explicit price of `0` is an interval; a price that is
not known is a gap (`UNKNOWN_PRICE`).

Validity, price availability and fitness for use are distinct. A schedule that
satisfies the schema, ETP-SEM-024, ETP-SEM-025 and ETP-SEM-028 is valid whatever its gaps; a
schedule made only of gaps is valid and prices nothing. Prices are available
for the spans of its intervals only. Whether a schedule may be billed or
exported is decided by its consumer (see below), not by its validity.

Carrying the gaps inside the schedule, and giving each gap an `end`, is new in
0.1. The reference implementation's resolver, `resolvePlan`, returns the
schedule in this shape, gaps included, each with its `start` and `end`.

Two field names of the schedule follow the reference implementation rather
than the plan: `tariffId` holds the plan's `id`, and `calendarValue.calendar`
holds the `calendarId` of a calendar reference (Section 4.2).

`contributions` is new in 0.1 and replaces the single element that earlier
resolved intervals named. Each interval of the reference implementation
carries its `contributions` as `{ groupId, elementId, price }` entries next to
the total `pricePerKwh`.

`subscriptions` lists the recurring charges, `[]` when the plan has none. It
holds one entry for each selected `SUBSCRIPTION` component of each version
effective during the period (Section 7.4), whether or not that version prices
an interval: a missing calendar value leaves an energy gap, not a doubt about
the subscription. A `FIRST_MATCH` group selects its first such component, and
an `EXCLUSIVE` or `SUM` group all of them (an `EXCLUSIVE` group has at most
one, ETP-SEM-027). Each entry gives:

| Field                               | Req. | Meaning                                                                                                  |
| ----------------------------------- | ---- | -------------------------------------------------------------------------------------------------------- |
| `versionId`, `groupId`, `elementId` | yes  | Where the charge comes from in the plan.                                                                 |
| `price`                             | yes  | The component's price as written, or `null` when unknown, in the schedule's `currency` and `priceBasis`. |
| `period`                            | yes  | The component's `period`.                                                                                |
| `proration`                         | no   | The component's `proration`; absent exactly when the component has none.                                 |
| `vatRatePercent`                    | no   | The component's `vatRatePercent`; absent exactly when the component has none.                            |
| `tariffId`                          | no   | The complementary plan that makes the charge (Section 7.6); absent for the resolved plan's own.          |
| `subscribedPowerKva`                | no   | The version's `subscribedPowerKva`; absent exactly when the version has none.                            |
| `start`, `end`                      | yes  | Zoned date-times of the version's effective range (Section 8.1), clipped to the schedule's `period`.     |

Entries are ordered by `start`, then in document order; entries of two versions
are never merged, even at the same price. They are prices with the span they
apply to, not amounts due: a resolver MUST NOT multiply, prorate or add them,
nor include them in `pricePerKwh`. A subscription whose `price` is `null` is
not a gap, since the energy prices stay usable: the resolver keeps the entry
and reports an `UNKNOWN_SUBSCRIPTION_PRICE` finding of category `MISSING_DATA`.

`conditionalCredits` lists the credits of Section 4.9. It is absent when no
version effective during the period has any. It holds one entry for each credit
of each such version, with the same rules on versions, order and merging as
`subscriptions`:

| Field          | Req. | Meaning                                                                                          |
| -------------- | ---- | ------------------------------------------------------------------------------------------------ |
| `tariffId`     | no   | The complementary plan that offers the credit (Section 7.6); absent for the resolved plan's own. |
| `versionId`    | yes  | The version that offers the credit.                                                              |
| `credit`       | yes  | The credit, every member as the version writes it.                                               |
| `start`, `end` | yes  | The span of the version, as for `subscriptions`: not the date the credit is due.                 |

A resolver MUST NOT evaluate the conditions of a credit, and a credit changes
neither a price, nor a gap, nor the status of the resolution. An exporter whose
format has no conditional credit reports each entry (`UNSUPPORTED_FEATURE`).

Gap reasons:

| Reason                            | Meaning                                                                                                                                |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `MISSING_CALENDAR_VALUE`          | No CONFIRMED observation for a tariff day a condition needs.                                                                           |
| `MISSING_PUBLIC_HOLIDAY_CALENDAR` | No public holiday calendar covers a date a condition needs, or two disagree on it (Section 6.4).                                       |
| `NO_EFFECTIVE_VERSION`            | No version of the plan covers the local date.                                                                                          |
| `NO_APPLICABLE_COMPONENT`         | An `EXCLUSIVE` or `FIRST_MATCH` group prices the dimension but none of its elements applies, or no group contributes to the dimension. |
| `AMBIGUOUS_COMPONENTS`            | Several elements of an `EXCLUSIVE` group apply.                                                                                        |
| `MISSING_CONTRACT_PARAMETER`      | An element needs a contract parameter that is not given.                                                                               |
| `AMBIGUOUS_LOCAL_TIME`            | A span boundary is a nonexistent or repeated local time (Section 8.7).                                                                 |
| `UNKNOWN_PRICE`                   | The selected price is `null` (Section 9.4).                                                                                            |

A schedule with at least one gap is not a complete projection: a consumer MUST
NOT bill or export the gapped spans, and SHOULD NOT export a schedule with gaps
at all. An exporter whose format has no recurring charge reports each entry of
`subscriptions` (`FIXED_SUBSCRIPTION_CHARGE`); it MUST NOT drop them silently
nor write them as another kind of fee on its own. When the caller asks for it, it
MAY add an annualized allocation estimate of them, spread over a quantity the
caller states, such as hours of charging per month. It MUST then say that this is
an estimate, which follows neither the actual period nor its proration, and MUST
still report each entry.

### 7.6 Composing the plans of several parties

An electricity bill often sums the prices of several parties: the supplier, the
network operator of the area and the state. Each publishes its own, and changes
it on its own dates. They are then separate plans, and the contract of the
delivery point names them: `tariffPlanId` for the plan subscribed to, and
`complementaryPlanIds` for the others. A resolver adds them:

- It resolves each plan against its own versions. On a span, the effective
  version is found plan by plan, and the groups of all of them add
  (Section 7.3). The spans are cut at the boundaries of every plan.
- A plan without an effective version makes the span a `NO_EFFECTIVE_VERSION`
  gap, and a gap of any plan is a gap of the span. A charge that is not known
  is never left out of the sum.
- A plan whose effective version has no `ENERGY` component, such as the yearly
  fee of a meter, adds only its subscriptions.
- The plans are taken in order: the resolved plan, then those of
  `complementaryPlanIds`, or in the order given when there is no contract. That
  order decides which gap reason is reported first and the order of
  `contributions`. It never changes a price.

The resolver MUST refuse plans that cannot be added:

- plans other than the ones the contract names (ETP-SEM-033);
- two plans with the same `id`, whatever they price (ETP-SEM-037);
- plans that differ in `currency`, `timeZone` or `priceBasis` (ETP-SEM-034): it
  converts neither a currency nor a tax basis;
- plans that price the same part of the bill, or one that does not say what it
  prices (ETP-SEM-035): an all-in price would otherwise be charged twice;
- plans that read several calendars, or one calendar with two day starts
  (ETP-SEM-026).

Every rule that holds for one plan and its contract, snapshots and holiday
calendars holds for each of the plans: ETP-SEM-016 compares the subscribed power
with the versions of all of them.

In the schedule, `tariffId`, `versionIds` and the `versionId` of an interval are
those of the resolved plan. `complementaryPlanIds` lists the others and
`priceScope` the parts they cover together, in the order of Section 9.6. A
contribution of a complementary plan also gives its `tariffId` and `versionId`,
and its subscriptions and conditional credits give its `tariffId` (ETP-SEM-036), since two plans may use
the same version and element ids.

The scopes need not cover the whole bill: a supply plan with the network plan
and no levy plan resolves, and its `priceScope` shows what is missing. OETM does
not say which network or levy plan applies to a delivery point; whoever writes
the contract knows it.

## 8. Temporal semantics

### 8.1 Effective dates

A version with `effective { from, to }` applies to every local date _d_ of the
plan's zone with `from ≤ d < to`; without `to`, to every _d_ with `from ≤ d`.
A version takes effect at 00:00 local time on `from` and stops at 00:00 local
time on `to`, for its energy prices and its subscriptions alike.

This holds even for a calendar whose tariff day starts later: for Tempo, the
slice 00:00–06:00 of the first effective date belongs to the previous tariff
day but is priced by the new version. This is the current rule of 0.1, kept
from the reference implementation; whether a version should instead start at
the calendar's day start is open question #21 (Annex E).

`from` MUST precede `to` (ETP-SEM-005).

### 8.2 Immutable versions and calendar updates

A published version is immutable: its content, and therefore its content hash
(Section 10.1), never changes. A price change is a new version with its own
effective range; a correction of erroneous data is a new plan revision in which
the corrected version has a new content hash. Consumers that stored a version's
hash detect the correction by comparing hashes.

Calendar observations are not part of a plan. A new, provisional, confirmed or
corrected observation changes the resolved schedule, never the plan and never a
version. Tariff definitions and calendar observations are stored, versioned and
transported separately. The same holds for public holiday calendars: a plan names
one and never carries its dates.

### 8.3 Calendar references and tariff days

For a calendar reference with `dayStartsAt` _s_, the tariff day dated _D_
covers local time from _D_ at _s_ to _D + 1 day_ at _s_. A span that starts on
local date _L_ at local time _t_ belongs to tariff day _L_ when _t ≥ s_ and to
tariff day _L − 1 day_ otherwise.

For the French Tempo calendar `dayStartsAt` is `06:00`: the colour announced
for 2026-03-02 applies from 2026-03-02 06:00 to 2026-03-03 06:00, Paris time.
A plan without calendar reference has tariff days equal to local dates.

### 8.4 Publication time and ingestion time

`publishedAt` is when the source published or last updated the data;
`retrievedAt` is when a producer ingested it. A producer MUST NOT write one in
place of the other; an unknown `publishedAt` is omitted. Neither is an effective date:
prices follow `effective`, and calendar values follow `tariffDay`.

### 8.5 Missing, provisional and corrected observations

A missing value is never defaulted (Section 6.3). A provisional value is never
used for pricing. A corrected value (a CONFIRMED observation that replaces an
earlier one for the same tariff day) replaces it for every later resolution; a
consumer that already exported a schedule built on the earlier value SHOULD
detect the change and re-export.

### 8.6 Time zones and local time

Every local date and time of a plan is in the plan's `timeZone`, and every
local time of a contract is in the zone of the plan it subscribes to. Time
windows and off-peak windows are wall-clock times: `22:00–24:00` covers two
hours on most days and their exact instants follow the zone's offset.

A calendar observation snapshot used with a plan MUST be dated in the plan's
zone (ETP-SEM-019). Given a snapshot in another zone, a resolver refuses the
request and produces no schedule.

### 8.7 Daylight saving time

On the date of a daylight saving transition, a local time may not exist (the
clock jumps forward) or may occur twice (the clock goes back). A resolver MUST
NOT guess an instant for such a boundary. When a span boundary of a local date
(a window boundary, a day start, the period bounds) is a nonexistent or
repeated local time, the resolver MUST report the local date from its first
span boundary onward as an `AMBIGUOUS_LOCAL_TIME` gap. Authors avoid this by
placing window boundaries outside the transition hour. A deterministic rule
for such boundaries is open question #71 (Annex E).

## 9. Monetary semantics

### 9.1 Currency and decimal representation

Every price of a plan is in the plan's `currency`; 0.1 has no currency
conversion. Prices are decimal strings (Section 3.2). Producers and consumers MUST NOT pass
a price through binary floating point at any stage: parsing, summing, comparing
or serialising. Implementations use an arbitrary-precision decimal type.

Some sources write prices as JSON numbers. An importer that has the source
text MUST read such a price from its lexeme, as written, converting only its
notation to the grammar of Section 3.2 (`1E-3` is `0.001`, `31.870` stays
`31.870`). An importer that receives the source already parsed, where each
number is a binary64 double [RFC8259], MUST read it as the shortest decimal
that parses back to the same double, written in the grammar of Section 3.2
(`1e-7` is `0.0000001`), and MUST report this once per import with a finding
of category `ASSUMPTION` (Section 12.2), whose `code` SHOULD be
`DECIMAL_FROM_JSON_NUMBER`. Digits the producer wrote beyond that decimal,
such as trailing zeros (`31.870` is read `31.87`), were lost by the parser
before the importer ran, and the content identity of the result (Section 10.1)
can differ from that of an import of the source text. This reading is the
nearest decimal to the value the importer received; it is not an assumption
that changes a price (Section 12.3) and does not by itself keep a report from
being `LOSSLESS`.

### 9.2 Rounding

OETM prescribes no rounding. A producer MUST write the price with the precision
of its source. A consumer MUST NOT round a price, or a sum of prices
(Section 7.3), before it exports it; rounding to a target format's precision
is the exporter's decision, and a loss of precision is reported in its
conversion report with category `PRECISION_LOSS`.

A sum of prices MUST keep the largest number of fractional digits among its
terms, with no rounding: `0.1` + `0.25` is `0.35`, and `0.10` + `0.2` is
`0.30`.

A sum of two or more terms is written in the grammar of Section 3.2 with
exactly that number of fractional digits, an integer part without leading
zeros (a single `0` when it is zero), and a minus sign only when the sum is
below zero: `-0.10` + `0.10` is `0.00`, and `007.50` + `0.10` is `7.60`. A
price that is the only term of its sum, such as the `pricePerKwh` of an
interval with one contribution, is copied as written: `007.50` stays `007.50`.

### 9.3 Tax basis

`priceBasis` states whether all prices of the plan include taxes
(`TAX_INCLUDED`) or exclude them (`TAX_EXCLUDED`). When the plan states its
`priceScope` (Section 9.6), `priceBasis` speaks of VAT alone: whether the prices
hold the other taxes is then said by `LEVIES`.

`vatRatePercent` on a price component is the VAT rate its source states for that
price. It is a fact beside the price, under either basis, and never changes how
the price reads. Two components MAY have different rates, and a rate that
changes gives a new version, as a price does. An absent rate is unknown; `"0"`
is a stated rate of zero. A producer MUST NOT write a rate its source does not
state, such as the usual rate of the country.

A resolver copies the rates and applies none. A consumer MUST NOT infer a rate,
convert a price from one basis to the other with an assumed one, nor relabel the
basis. It MAY compute with a stated rate, but then MUST NOT present the result
as the source's price. A sum of prices with different rates has no rate of its
own: its `contributions` keep each one. A conversion that needs a rate the
source does not state reports it as `MISSING_DATA`.

An exporter MUST NOT round a stated rate silently: when its format cannot hold
the rate exactly, it refuses the export or reports a `PRECISION_LOSS`.

### 9.4 Zero, negative and unknown prices

`"0"` is a valid price meaning "free". A negative `ENERGY` price is valid and
means the consumer is paid for consumption. Neither is a placeholder.

`price: null` means the price exists but is not known to the producer. It MUST
NOT be read as zero, and a consumer MUST NOT fill it from another version,
another element or a default. A span whose selected `ENERGY` component has a
`null` price is an `UNKNOWN_PRICE` gap; a `SUBSCRIPTION` with a `null` price
stays in the schedule as `null` (Section 7.5). A producer MUST use `null` rather than omit a
component it knows exists without knowing its price.

### 9.5 Discounts and surcharges

OETM has no component that multiplies another: every price of a plan is written
as an amount, after the discounts it includes. A surcharge or a discount stated as an
amount per kWh or per period is a component of its own, in a group that adds
(Section 7.3). A factor or a percentage is applied by the producer, which MAY
write the resulting prices only when the source states all of:

1. the factor, as a constant;
2. the prices it applies to;
3. whether it applies before or after taxes, and its order relative to any other
   modifier of the same prices, whenever that changes the result;
4. that it applies to every customer of the plan, for the whole effective range of
   the version.

The result is the exact product, written without rounding (Section 9.2), unless
the source states its own rounding. The producer then reports the modifier itself
with category `DISPLAY_FIELD`: the prices are right, and only the way they were
obtained is lost.

When one of these is missing, the producer MUST NOT guess it. It leaves the prices
as the source states them and reports the modifier with a category that marks a
loss (Section 12.2), so the result is not `LOSSLESS`. This is the case of a discount that lasts for a time
counted from the start of the contract (#21), of a discount reserved to some
customers when the plan does not stand for them alone, and of a price relative to
another tariff whose value is not known (Annex D).

### 9.6 Price scope

`priceScope` lists the parts of the electricity bill that the prices of the plan
cover:

| Part           | What it pays for                                                                        |
| -------------- | --------------------------------------------------------------------------------------- |
| `SUPPLY`       | The electricity and its sale: energy, margin and the obligations put on the supplier.   |
| `TRANSMISSION` | The transmission grid.                                                                  |
| `DISTRIBUTION` | The distribution grid, with the customer management a network tariff charges for.       |
| `METERING`     | The meter and its reading, when they are billed.                                        |
| `LEVIES`       | Every tax, duty and contribution on electricity other than VAT, such as an excise duty. |

A part is listed only when the plan covers it in full: the customer pays nothing
else for it, whether the price is stated apart or held in another one. A network
tariff that recovers transmission costs through its distribution prices lists
both. A plan that covers a part only partly, such as one of two levies, leaves
`priceScope` out; levies published by several parties go in one levy plan, one
group per levy, when they are to be composed.

An absent `priceScope` means the source does not say. A consumer MUST NOT read
it as the whole bill, and a producer MUST NOT guess it from the level of the
prices. The scope is a statement about the plan, not about each group: the
groups of one version MAY price different parts (Section 4.4).

A consumer that presents, exports or compares a price SHOULD show the parts it
leaves out: 0.12 per kWh for `SUPPLY` is not a cheaper offer than 0.25 for all
five.

## 10. Identity and versioning

### 10.1 Content identity

The content identity of a version is the lowercase hexadecimal SHA-256 digest
[FIPS 180-4] of the UTF-8 bytes of the version object serialised with the JSON
Canonicalization Scheme [RFC8785]. The version object is taken exactly as it
appears in the plan, every member included. The content identity of a plan
revision is computed the same way over the whole plan document.

Outside extension data, OETM 0.1 documents hold only strings, `null`, objects
and arrays, so the canonical form is: no insignificant whitespace, object
members sorted by the UTF-16 code units of their names, strings escaped as
RFC 8785 prescribes. Extension values (Section 11) are hashed as they appear,
whatever their types: a number or a boolean there is serialised as RFC 8785
prescribes. An implementation that hashes an in-memory value MUST refuse a
non-finite number.

The canonical form keeps the order of every array, as RFC 8785 does. Two
`daysOfWeek` conditions that list the same days in another order, like two
`timeWindows` or `yearlyPeriods` conditions that list the same ranges in
another order, select
the same spans but give versions of different content identities.

`id` fields are producer labels; two versions with equal content identity are
the same version. A plan's `id` is stable across its revisions, which add or
replace versions (Section 8.2); 0.1 has no revision number, consumers compare
content identities.

### 10.2 Specification versions

`specVersion` has the form `MAJOR.MINOR`. Within a major version ≥ 1, a minor
version only adds optional members and values. While the major version is 0,
any minor version MAY change incompatibly.

A consumer MUST refuse a document whose major version it does not implement,
and MUST refuse a document whose minor version is newer than the newest minor
it implements for that major (ETP-SEM-001). A consumer MUST NOT drop unknown
members to make a newer document fit an older schema.

### 10.3 Revisions of a draft version

While the major version is 0, the prose, the schemas and the conformance cases
of a version change between published revisions. Each published revision has a
label `MAJOR.MINOR.0-alpha.N`: its `MAJOR.MINOR` is the `specVersion`, and `N`
starts at 1 and grows by one with each revision that changes a requirement, a
schema or the expected outcome of a conformance case. The label of this text is
in its status table and in the `$comment` of every schema of `schemas/0.1/`.

A revision is published as the git tag `v<label>` of this repository (for
example `v0.1.0-alpha.1`). The tag fixes the RFC, the schemas, the examples
and the conformance cases of the revision; it is never moved. A text whose
status table says "not tagged" is a revision in preparation, not a published
one.

Documents do not carry a revision: every revision of 0.1 keeps `specVersion`
`"0.1"`, and no member records the revision. A document conforms to a revision
when it conforms (Section 15) to the RFC and schemas of that revision's tag. A
later revision of the same draft version MAY make such a document
non-conforming or change its meaning; the changelog of this repository marks
every such change as breaking. A revision that specifies an outcome the
previous one left open is such a change when an output or document that
conformed before no longer conforms, whatever the reference implementation
already did (Section 1.3).

OETM defines no revision negotiation. A consumer validates a document against
the revision it implements, and says which one in its own documentation.

### 10.4 Identifiers from the former name

The specification was named Energy Tariff Pivot (ETP) until revision
`0.1.0-alpha.1`. The identifiers that documents and reports carry keep the form
they had under that name, in every revision of 0.1: the semantic rule codes
`ETP-SEM-NNN` (Section 13) and the other `ETP-` identifiers of the conformance
cases. These identifiers are names, not branding, and the rename does not
deprecate them. They are renamed with version 0.2, which states how each former
identifier maps to its new form.

The schema `$id`s are the exception. Revision `0.1.0-alpha.2` moves them to the
address where they are served, so that a consumer can fetch a schema, or a
`$ref` built from it, at its `$id`:

| Revision `0.1.0-alpha.1`                                                   | From revision `0.1.0-alpha.2`                                                    |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `https://ovarilo.github.io/energy-tariff-ocpi/spec/0.1/<name>.schema.json` | `https://ovarilo.github.io/open-energy-tariff-model/spec/0.1/<name>.schema.json` |

No document member holds a schema `$id`, so every document that conformed to
revision `0.1.0-alpha.1` keeps conforming with the same meaning. A consumer that
registers or looks up the schemas by their `$id` MUST use the new form; the
former URLs were never served.

## 11. Extensions

`extensions` is an object whose member names are namespace URIs and whose
values are defined by the owner of each namespace. A consumer that does not
implement a namespace MUST ignore its member, and MUST NOT change how it reads
the rest of the plan because of it.

`requiredExtensions` lists namespace URIs, without duplicates, without which
the plan cannot be read correctly. A consumer MUST refuse a plan that lists a namespace it does
not implement (ETP-SEM-002); it MUST NOT fall back to ignoring it. A resolver
(Section 7) is such a consumer: asked to resolve that plan, it refuses the
request and produces no schedule, not even one made only of gaps. A producer
SHOULD list a namespace as required only when ignoring it would change a price.

Extensions MUST NOT redefine a member of this specification. Extension data
never makes a schema-invalid document valid.

## 12. Conversion reports

### 12.1 Report

Every import into OETM and every export from OETM produces a conversion report
with `specVersion`, a `status`, the `source` `{ format, sourceId, revision?,
licence }` of the converted input (`licence` as in Section 3.6), and
`findings`: every feature that was not
carried, approximated or assumed. Statuses:

- `LOSSLESS`: the output carries every feature of the input that matters to
  prices.
- `PARTIAL`: an output is produced, but some features were not carried or were
  assumed. At least one finding explains it (ETP-SEM-023).
- `UNSUPPORTED`: no usable output; at least one finding explains why
  (ETP-SEM-023). A resolution whose schedule has gaps (Section 7.5) is
  reported `UNSUPPORTED` yet may still return that schedule, for inspection
  only: it is not a complete projection, so, as Section 7.5 requires, a
  consumer MUST NOT bill or export the gapped spans and SHOULD NOT export the
  schedule at all.

A converter MUST NOT drop a feature without a finding. A field that has no
effect on any price, such as a description, a label, a colour or a localized
name, is still reported when it is not carried, with category
`DISPLAY_FIELD` (Section 12.2); a report can then remain `LOSSLESS`. A
converter MUST NOT use `DISPLAY_FIELD` for a field that can change which
price applies or what it is.

### 12.2 Findings

A finding `{ code, category, path?, detail }` has a stable machine-readable
`code` (uppercase letters, digits and single underscores between them,
starting with a letter, defined by each converter),
a `category`, an optional JSON Pointer [RFC6901] `path` into the source
document, and a human-readable `detail`.

| Category              | Meaning                                                                | Marks a loss |
| --------------------- | ---------------------------------------------------------------------- | ------------ |
| `UNSUPPORTED_FEATURE` | The source uses a feature the target cannot express.                   | yes          |
| `UNMAPPED_FIELD`      | A source field was not carried to the target.                          | yes          |
| `ASSUMPTION`          | The converter supplied a value or reading the source does not state.   | no           |
| `MISSING_DATA`        | Data needed for a complete output is absent from the source.           | yes          |
| `PRECISION_LOSS`      | A value was rounded or truncated.                                      | yes          |
| `LICENSING`           | A licence condition restricts the use or redistribution of the output. | no           |
| `DISPLAY_FIELD`       | A field with no effect on prices was not carried to the target.        | no           |

### 12.3 The LOSSLESS rule

A report MUST NOT have status `LOSSLESS` if it holds a finding whose category
marks a loss in the table of Section 12.2 (ETP-SEM-022). Findings of the other
categories (`ASSUMPTION`, `LICENSING`, `DISPLAY_FIELD`) are compatible with `LOSSLESS`: they
inform without marking a loss. A converter whose assumption changes a price
SHOULD report the result as `PARTIAL`.

### 12.4 Native preservation

An adapter MAY keep the source document it imported next to the pivot
document it mapped it to, and emit that source document again in its own
format. Preservation does not depend on the mapping: a document is kept and
emitted whatever the status of its pivot mapping, `PARTIAL` and `UNSUPPORTED`
included.

- Emitted from the bytes it was read from, the document MUST be those bytes,
  unchanged: whitespace, member order, number notation, escapes and any byte
  order mark included. The report is `LOSSLESS`.
- Emitted from a parsed representation, each number whose emitted lexeme
  denotes a decimal value different from the decimal value of its source
  lexeme MUST be reported as a `PRECISION_LOSS` finding whose path is the
  JSON Pointer of that number, and the report is then `PARTIAL` (section
  12.3). Both lexemes are read as exact decimal numbers; how the adapter
  holds the number in between does not matter. A lexeme that differs only
  in notation or scale (`0.2500`, `2.5E-1`) denotes the same value: it is
  not a loss. Neither is `0.1` emitted as `0.1`, although binary floating
  point cannot hold it exactly; `9007199254740993` emitted as
  `9007199254740992` is.
- A document handed to the adapter already parsed has no source text. A loss
  that happened before the import cannot be detected, so none is reported,
  and the adapter makes no byte-for-byte promise for it.

## 13. Semantic rules

The rules below cover what the JSON Schemas cannot express. Each has a stable
code; a validator reports a violation with that code, the document concerned
and, where one exists, a JSON Pointer to the offending value. A document that
violates a rule marked **document** is invalid. A rule marked **use** applies
when documents are combined or consumed; a consumer that violates it is not
conformant. A **document** rule, like the schema grammar, holds for every
version and every dimension of a document whatever period is later resolved;
a **use** rule may depend on the resolution context, such as the versions effective
during a period (Section 7.1).

Codes are never reused. A rule withdrawn in a later version keeps its number,
marked withdrawn.

| Code        | Name                               | Applies to                         | Kind     |
| ----------- | ---------------------------------- | ---------------------------------- | -------- |
| ETP-SEM-001 | UNSUPPORTED_SPEC_VERSION           | every document                     | use      |
| ETP-SEM-002 | UNSUPPORTED_REQUIRED_EXTENSION     | tariff plan                        | use      |
| ETP-SEM-003 | UNKNOWN_TIME_ZONE                  | plan, snapshot, schedule           | document |
| ETP-SEM-004 | DUPLICATE_VERSION_ID               | tariff plan                        | document |
| ETP-SEM-005 | EMPTY_EFFECTIVE_RANGE              | tariff plan                        | document |
| ETP-SEM-006 | VERSION_OVERLAP                    | tariff plan                        | document |
| ETP-SEM-007 | DUPLICATE_GROUP_ID                 | tariff plan                        | document |
| ETP-SEM-008 | DUPLICATE_ELEMENT_ID               | tariff plan                        | document |
| ETP-SEM-009 | DUPLICATE_CALENDAR_REFERENCE       | tariff plan                        | document |
| ETP-SEM-010 | UNKNOWN_CALENDAR_REFERENCE         | tariff plan                        | document |
| ETP-SEM-011 | UNKNOWN_CALENDAR_VALUE             | tariff plan                        | document |
| ETP-SEM-012 | EMPTY_TIME_WINDOW                  | tariff plan, contract              | document |
| ETP-SEM-013 | SUBSCRIPTION_WITH_CONDITION        | tariff plan                        | document |
| ETP-SEM-014 | DUPLICATE_DIMENSION_IN_ELEMENT     | tariff plan                        | document |
| ETP-SEM-015 | CONTRACT_PLAN_MISMATCH             | contract with plan                 | use      |
| ETP-SEM-016 | SUBSCRIBED_POWER_MISMATCH          | contract with plan                 | use      |
| ETP-SEM-017 | OBSERVATION_CALENDAR_MISMATCH      | snapshot                           | document |
| ETP-SEM-018 | CONFLICTING_DAY_OBSERVATIONS       | snapshot                           | use      |
| ETP-SEM-019 | OBSERVATION_TIME_ZONE_MISMATCH     | snapshot with plan                 | use      |
| ETP-SEM-020 | UNDECLARED_OBSERVED_VALUE          | snapshot with plan                 | use      |
| ETP-SEM-021 | NON_CONFIRMED_OBSERVATION_USED     | resolution                         | use      |
| ETP-SEM-022 | LOSSLESS_WITH_LOSS                 | conversion report                  | document |
| ETP-SEM-023 | STATUS_WITHOUT_FINDING             | conversion report                  | document |
| ETP-SEM-024 | SCHEDULE_INTERVAL_ORDER            | resolved schedule                  | document |
| ETP-SEM-025 | SCHEDULE_COVERAGE                  | resolved schedule                  | document |
| ETP-SEM-026 | SEVERAL_CALENDAR_REFERENCES        | resolution                         | use      |
| ETP-SEM-027 | SEVERAL_EXCLUSIVE_SUBSCRIPTIONS    | tariff plan                        | document |
| ETP-SEM-028 | SCHEDULE_SUBSCRIPTIONS             | resolved schedule                  | document |
| ETP-SEM-029 | EMPTY_YEARLY_PERIOD                | tariff plan                        | document |
| ETP-SEM-030 | UNDECLARED_PUBLIC_HOLIDAY_CALENDAR | tariff plan                        | document |
| ETP-SEM-031 | PUBLIC_HOLIDAY_COVERAGE            | public holiday calendar            | document |
| ETP-SEM-032 | DUPLICATE_ENERGY_MIX_YEAR          | tariff plan                        | document |
| ETP-SEM-033 | COMPLEMENTARY_PLANS_MISMATCH       | contract with plans                | use      |
| ETP-SEM-034 | INCOMPATIBLE_COMPLEMENTARY_PLAN    | plans composed                     | use      |
| ETP-SEM-035 | OVERLAPPING_PRICE_SCOPE            | plans composed                     | use      |
| ETP-SEM-036 | UNKNOWN_SCHEDULE_PLAN              | resolved schedule                  | document |
| ETP-SEM-037 | REPEATED_PLAN                      | contract, schedule, plans composed | document |
| ETP-SEM-054 | DUPLICATE_CREDIT_ID                | tariff plan                        | document |
| ETP-SEM-055 | SCHEDULE_CREDITS                   | resolved schedule                  | document |

- **ETP-SEM-001 UNSUPPORTED_SPEC_VERSION.** Let _M.m_ be a document's
  `specVersion` and _M.n_ the newest version of major _M_ the consumer
  implements. The consumer MUST refuse the document when it implements no
  version of major _M_, or when _m > n_. Reported at `/specVersion`.
- **ETP-SEM-002 UNSUPPORTED_REQUIRED_EXTENSION.** A consumer MUST refuse a plan
  when an entry of `requiredExtensions` is a namespace it does not implement.
  Reported at `/requiredExtensions/<i>` for each such entry.
- **ETP-SEM-003 UNKNOWN_TIME_ZONE.** `timeZone` MUST name a zone or link of the
  IANA Time Zone Database known to the validator. Reported at `/timeZone`.
- **ETP-SEM-004 DUPLICATE_VERSION_ID.** No two entries of `versions` have the
  same `id`. Reported at `/versions/<j>/id` for every entry after the first
  holding that `id`.
- **ETP-SEM-005 EMPTY_EFFECTIVE_RANGE.** When `effective.to` is present, it MUST
  be a later date than `effective.from`. Reported at `/versions/<i>/effective`.
- **ETP-SEM-006 VERSION_OVERLAP.** For any two versions _a_ and _b_, the ranges
  `[a.from, a.to)` and `[b.from, b.to)`, where an absent `to` is unbounded, MUST
  NOT share a date. Gaps between versions are allowed. Reported at
  `/versions/<j>/effective` for the later of the two in document order.
- **ETP-SEM-007 DUPLICATE_GROUP_ID.** Within one version, no two groups have the
  same `id`. Reported at `/versions/<i>/componentGroups/<j>/id`.
- **ETP-SEM-008 DUPLICATE_ELEMENT_ID.** Within one version, no two elements have
  the same `id`, whether in the same group or not. Reported at the second
  element's `id`.
- **ETP-SEM-009 DUPLICATE_CALENDAR_REFERENCE.** No two entries of
  `calendarReferences` have the same `calendarId`. Reported at
  `/calendarReferences/<j>/calendarId`.
- **ETP-SEM-010 UNKNOWN_CALENDAR_REFERENCE.** Every `conditions.calendarValue.calendarId`
  MUST equal the `calendarId` of an entry of `calendarReferences`. Reported at
  the condition's `calendarId`.
- **ETP-SEM-011 UNKNOWN_CALENDAR_VALUE.** Every `conditions.calendarValue.value`
  MUST be one of the `values` of the referenced calendar. Reported at the
  condition's `value`. Not reported when ETP-SEM-010 already applies to the same
  condition.
- **ETP-SEM-012 EMPTY_TIME_WINDOW.** In every time window of a plan
  (`conditions.timeWindows`) and of a contract (`parameters.offPeakWindows`),
  `start` MUST be earlier than `end`, with `24:00` read as the end of the date.
  Reported at the window.
- **ETP-SEM-013 SUBSCRIPTION_WITH_CONDITION.** An element holding a component of
  dimension `SUBSCRIPTION` MUST NOT have a `calendarValue`, `yearlyPeriods`,
  `daysOfWeek`, `timeWindows`, `publicHoliday` or `contractTimeBand` condition. Reported at the element's
  `conditions`.
- **ETP-SEM-014 DUPLICATE_DIMENSION_IN_ELEMENT.** No two components of one
  element have the same `dimension`. Reported at the second component.
- **ETP-SEM-015 CONTRACT_PLAN_MISMATCH.** When a contract is used with a plan,
  its `tariffPlanId` MUST equal the plan's `id`; the consumer refuses the pair
  otherwise. Reported at the contract's `/tariffPlanId`.
- **ETP-SEM-016 SUBSCRIBED_POWER_MISMATCH.** When a contract with
  `parameters.subscribedPowerKva` is used with a version that has
  `parameters.subscribedPowerKva`, the two decimals MUST be numerically equal
  (`"6"` equals `"6.0"`); the consumer refuses the pair otherwise. A resolver
  checks the versions effective during the requested period; a validator given no period
  checks every version (Section 7.4). Reported at the contract's
  `/parameters/subscribedPowerKva`.
- **ETP-SEM-017 OBSERVATION_CALENDAR_MISMATCH.** Every entry of `days` has a
  `calendar` equal to the snapshot's `calendar`. Reported at
  `/days/<i>/calendar`.
- **ETP-SEM-018 CONFLICTING_DAY_OBSERVATIONS.** When a snapshot holds more than
  one entry of `days` for one `tariffDay`, a consumer MUST treat entries with the
  same source, status and value as one, and MUST treat the day as `UNKNOWN` when
  they differ. It MUST NOT pick one of the differing entries. Reported at
  `/days/<j>` for each entry whose source, status and value differ from those
  of every earlier entry of its `tariffDay`.
- **ETP-SEM-019 OBSERVATION_TIME_ZONE_MISMATCH.** A snapshot used to resolve a
  plan MUST have the same `timeZone` as the plan. A resolver refuses the
  request otherwise and produces no schedule, not even one made only of gaps,
  as for ETP-SEM-002 (Section 11); it does not drop the snapshot and resolve
  without it. Reported at the snapshot's `/timeZone`.
- **ETP-SEM-020 UNDECLARED_OBSERVED_VALUE.** When a snapshot is used with a plan,
  an observed `value` that is not among the `values` of the plan's calendar
  reference with the same `calendarId` MUST NOT select an element; the day is
  treated as missing (`MISSING_CALENDAR_VALUE` gap) and the consumer reports it.
  Reported at the snapshot's `/days/<i>/value`. A snapshot whose calendar the
  plan does not reference is not checked by this rule.
- **ETP-SEM-021 NON_CONFIRMED_OBSERVATION_USED.** A resolver MUST evaluate a
  `calendarValue` condition only from a `CONFIRMED` observation. A span whose
  tariff day has only `PROVISIONAL` or `UNKNOWN` observations, or none, is a
  `MISSING_CALENDAR_VALUE` gap, never an interval.
- **ETP-SEM-022 LOSSLESS_WITH_LOSS.** A report with status `LOSSLESS` MUST NOT
  hold a finding whose category marks a loss (Section 12.2). Reported at
  `/status`.
- **ETP-SEM-023 STATUS_WITHOUT_FINDING.** A report with status `PARTIAL` or
  `UNSUPPORTED` MUST hold at least one finding. Reported at `/findings`.
- **ETP-SEM-024 SCHEDULE_INTERVAL_ORDER.** In a resolved schedule, each interval
  has `startTime` earlier than `endTime` and each gap has `start` earlier than
  `end`; intervals are sorted by `start`, and gaps are sorted by `start`; no two
  entries overlap, intervals and gaps taken together; each interval and each gap
  lies within `period`; and each `versionId` of an interval appears in
  `versionIds`. Reported at an offending interval or gap.
- **ETP-SEM-025 SCHEDULE_COVERAGE.** In a resolved schedule, `period.start` is
  earlier than `period.end`, and the intervals and gaps taken together, each
  clipped to `period`, leave no instant of `period` uncovered. Overlaps and
  entries outside `period` are ETP-SEM-024 defects and do not by themselves
  break this rule. Reported at `/period`: once for an empty or inverted period
  (coverage is then not checked), otherwise once per maximal uncovered span,
  whose bounds the detail gives.
- **ETP-SEM-026 SEVERAL_CALENDAR_REFERENCES.** A resolver MUST refuse to
  resolve a plan whose `calendarReferences` holds more than one entry: the 0.1
  resolution model has one calendar per resolution, which sets the period
  start (Section 7.1) and the single `calendarValue` of an interval
  (Section 7.5). It refuses the request and produces no schedule, as for
  ETP-SEM-002 (Section 11). The references of plans resolved together
  (Section 7.6) count as one when they have the same `calendarId` and the same
  `dayStartsAt`. The rule constrains resolution, not the plan: such
  a plan is a valid document, and a validator does not report this code for
  it.
- **ETP-SEM-027 SEVERAL_EXCLUSIVE_SUBSCRIPTIONS.** An `EXCLUSIVE` group MUST NOT
  hold more than one element with a component of dimension `SUBSCRIPTION`: such
  elements have no conditions (ETP-SEM-013), so all of them would always apply.
  Charges that add up go in a `SUM` group or in separate groups. Reported at
  each such element after the first.
- **ETP-SEM-028 SCHEDULE_SUBSCRIPTIONS.** In a resolved schedule, each entry of
  `subscriptions` has `start` earlier than `end` and lies within `period`; the
  entries are sorted by `start`; and no two of them have the same `tariffId`,
  `versionId` and `elementId`, whatever their `groupId`, since an element id is unique
  within a version (ETP-SEM-008). Reported at each offending entry.
- **ETP-SEM-029 EMPTY_YEARLY_PERIOD.** In every entry of
  `conditions.yearlyPeriods`, `from` MUST differ from `to`. Equal bounds could
  mean no date or every date; an element that applies all year has no
  `yearlyPeriods`. Reported at the entry.
- **ETP-SEM-030 UNDECLARED_PUBLIC_HOLIDAY_CALENDAR.** A plan with a
  `publicHoliday` condition MUST have a `publicHolidayCalendarId`. Reported at
  the condition.
- **ETP-SEM-031 PUBLIC_HOLIDAY_COVERAGE.** `coverage.from` MUST precede
  `coverage.to`, every `holidays` date MUST lie in `[from, to)`, and each date
  MUST follow the one before it. Reported at `coverage` or at the date.
- **ETP-SEM-032 DUPLICATE_ENERGY_MIX_YEAR.** In the `energyMixes` of a plan,
  and in those of its `provider`, no two entries have the same `year`, and at
  most one has none. The two lists are checked apart. Reported at each later
  entry.
- **ETP-SEM-033 COMPLEMENTARY_PLANS_MISMATCH.** When a contract is used with
  complementary plans, or names some, the `id`s of the plans given MUST be those
  of its `complementaryPlanIds`, in any order. A consumer refuses the request
  when one is missing or is not named, and adds none by itself. Reported at the
  contract's `/complementaryPlanIds`.
- **ETP-SEM-034 INCOMPATIBLE_COMPLEMENTARY_PLAN.** Plans composed together MUST
  have the same `currency`, the same `timeZone` and the same `priceBasis`; the
  consumer refuses them otherwise (Section 7.6). Reported at the member of the
  complementary plan that differs.
- **ETP-SEM-035 OVERLAPPING_PRICE_SCOPE.** Every one of the plans composed
  together MUST state its `priceScope`, and no part MUST appear in two of them;
  the consumer refuses them otherwise (Section 9.6). Reported at the
  `/priceScope` of the plan that repeats a part, or at the root of a plan that
  has none.
- **ETP-SEM-036 UNKNOWN_SCHEDULE_PLAN.** In a resolved schedule, the `tariffId`
  of a contribution, of a subscription and of a conditional credit MUST be one of the
  `complementaryPlanIds`. Reported at that `tariffId`.
- **ETP-SEM-037 REPEATED_PLAN.** A plan is named once: no entry of
  `complementaryPlanIds` equals the `tariffPlanId` of its contract or the
  `tariffId` of its schedule. Plans composed together, with or without a
  contract, MUST have distinct `id`s, even when they price different parts: a
  schedule names each by its `id`. The consumer refuses them otherwise. Reported
  at the repeated entry, or at the `/id` of the later plan.
- **ETP-SEM-054 DUPLICATE_CREDIT_ID.** Within one version, no two entries of
  `conditionalCredits` have the same `id`. Reported at the `id` of each later
  entry.
- **ETP-SEM-055 SCHEDULE_CREDITS.** In a resolved schedule, each entry of
  `conditionalCredits` has `start` earlier than `end` and lies within `period`; the
  entries are sorted by `start`; and no two of them have the same `tariffId`,
  `versionId` and `credit.id`. Reported at each offending entry.

## 14. Security and privacy considerations

A contract, combined with a delivery point, is personal data (Section 5);
plans, snapshots and public holiday calendars are public. A consumer MUST validate a document against
its schema and Section 13 before use, and SHOULD bound the periods it resolves.

## 15. Conformance

A **conforming document** validates against its schema and violates no
**document** rule of Section 13. A **conforming consumer** refuses
non-conforming documents, applies the **use** rules and, when it resolves
plans, follows Sections 6.3, 6.4, 7 and 8.

Language-independent cases are described in
[`conformance/README.md`](conformance/README.md). OETM 0.1 ships schema,
semantic, resolution and identity cases for the pivot; source formats add
conversion and round-trip cases of their own. The compatibility matrix of
this repository's components is generated from these cases
([`docs/compatibility/`](../docs/compatibility/README.md)).

## Annex A. EV-charging profile (non-normative)

Public EV charging prices sessions: a fee per session, prices per hour plugged
in or parked, minimum and maximum session prices, step sizes and reservation
fees. None belongs to an energy supply offer or to the OETM core. Such features
stay in the native OCPI passthrough (Section 12.4) and the OCPI exporter,
which reports in its conversion report any feature it cannot carry. A later
version may define an EV profile as an extension namespace (Section 11) using
dimensions of Annex C.

## Annex B. Comparison with OCPI Tariffs (non-normative)

OCPI 2.2.1 defines how a charge point operator publishes the price of a
charging session to roaming partners. OETM is a supply-tariff model that this
project exports to OCPI, so the two share some concepts. This annex compares
them in this project's own words; it reproduces no text or schema of OCPI.
Facts about OCPI are taken from
[docs/research/ocpi-tariffs.md](../docs/research/ocpi-tariffs.md) (spec tag
`v2.2.1-d2`, commit `d7d82b6`).

| Concept                                     | OCPI 2.2.1                                           | OETM 0.1                                                  | Verdict           |
| ------------------------------------------- | ---------------------------------------------------- | --------------------------------------------------------- | ----------------- |
| Tariff with currency                        | One tariff object per offer and validity window      | Plan with several versions                                | Generalized       |
| Validity period                             | Start and end as UTC timestamps on the tariff        | Half-open local-date ranges per version                   | Generalized       |
| Element with price components               | Elements listing components and restrictions         | Elements inside groups, with conditions                   | Retained          |
| Combination of elements                     | First matching element per dimension, dimensions add | `EXCLUSIVE`, `FIRST_MATCH` or `SUM` per group, groups add | Generalized       |
| No matching element                         | The dimension costs nothing                          | `NO_APPLICABLE_COMPONENT` gap, except in a `SUM` group    | Generalized       |
| Energy price per kWh                        | Energy dimension                                     | `ENERGY`                                                  | Retained          |
| Session fee, time, parking time             | Flat, time and parking-time dimensions               | Not in core                                               | Profile (Annex A) |
| Standing subscription charge                | Absent                                               | `SUBSCRIPTION` per day, month, quarter, half-year or year | OETM only         |
| Time-of-day restriction                     | Start and end time in the location's zone            | `timeWindows` in the plan's zone, `24:00` allowed         | Retained          |
| Day-of-week restriction                     | Days of the week in the location's zone              | `daysOfWeek` on the local date in the plan's zone         | Retained          |
| Date restrictions                           | Present                                              | Versions; `yearlyPeriods` for a yearly season; see #87    | Generalized       |
| Energy, power, current, duration thresholds | Present                                              | Absent in 0.1                                             | Not supported     |
| Reservation restriction                     | Present                                              | Absent                                                    | Profile (Annex A) |
| Public holidays                             | Absent                                               | `publicHoliday` on a named public holiday calendar        | OETM only         |
| Categorical calendar (Tempo colour)         | Absent                                               | `calendarReferences` and `calendarValue`                  | OETM only         |
| Contract-defined peak hours                 | Absent                                               | `contractTimeBand` with contract windows                  | OETM only         |
| Tax                                         | Prices exclude VAT, optional VAT rate per component  | Plan-wide `priceBasis`, optional `vatRatePercent`         | Generalized       |
| Step size, minimum and maximum price        | Present                                              | Absent                                                    | Profile (Annex A) |
| Time zone                                   | Carried by the location, not the tariff              | Carried by the plan                                       | Generalized       |
| Unknown price                               | Not representable                                    | `null` price, `UNKNOWN_PRICE` gap                         | OETM only         |
| Energy mix                                  | One per tariff, with a green flag and names          | `energyMixes` per year, of the offer or the supplier      | Generalized       |
| Conversion loss reporting                   | Not part of the protocol                             | Conversion reports                                        | OETM only         |

The OCPI exporter projects a resolved schedule onto OCPI tariff elements over
a bounded period; it reports every OETM feature it cannot carry. The mapping of
an OCPI 2.2.1 tariff into OETM is specified field by field in
[docs/sources/ocpi-2.2.1.md](../docs/sources/ocpi-2.2.1.md).

## Annex C. Registered future dimensions (non-normative)

These dimension names are reserved for later versions or profiles. The 0.1
schema rejects them (Section 4.7), so no 0.1 document holds them.

| Dimension         | Intended meaning                                                  |
| ----------------- | ----------------------------------------------------------------- |
| `FLAT`            | A fixed amount per occurrence (per session in the EV profile).    |
| `TIME`            | A price per unit of elapsed time while a service is used.         |
| `CAPACITY`        | A price per unit of subscribed or contracted capacity per period. |
| `DEMAND`          | A price per unit of measured peak power over a billing period.    |
| `REACTIVE_ENERGY` | A price per kvarh of reactive energy beyond an allowance.         |
| `FEED_IN_ENERGY`  | A price per kWh of energy injected into the grid.                 |

## Annex D. PriceIndex (reserved, non-normative)

Dynamic offers derive prices from a published index (a day-ahead market price
plus a margin, say). The name `PriceIndex` is reserved for that future object;
0.1 defines nothing under it. Design work is tracked in #26.

## Annex E. Open questions

| #   | Question                                                                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #21 | Should a version take effect at 00:00 local or at the calendar's day start? How are contract changes (segments) dated?                                      |
| #20 | How are off-peak windows sourced, dated and validated per delivery point?                                                                                   |
| #71 | Which deterministic rule resolves nonexistent and repeated local boundaries instead of refusing them?                                                       |
| #26 | How are index-based (dynamic) prices represented (Annex D)?                                                                                                 |
| #84 | How is a levy set as a percentage of another charge represented, such as the French CTA on the fixed network charge? In 0.1 a plan carries its amount only. |
| #89 | How are consumption-tiered prices represented (Section 1.2)?                                                                                                |
| #88 | How are demand (power-based) charges represented (`DEMAND`, Annex C)?                                                                                       |
| #22 | Content-addressed identifiers beyond version hashes.                                                                                                        |

## Annex F. References

### Normative

- [RFC2119] RFC 2119, Key words for use in RFCs to Indicate Requirement Levels.
- [RFC8174] RFC 8174, Ambiguity of Uppercase vs Lowercase in RFC 2119 Key Words.
- [RFC3339] RFC 3339, Date and Time on the Internet: Timestamps.
- [RFC6901] RFC 6901, JavaScript Object Notation (JSON) Pointer.
- [RFC8259] RFC 8259, The JavaScript Object Notation (JSON) Data Interchange Format.
- [RFC8785] RFC 8785, JSON Canonicalization Scheme (JCS).
- [FIPS 180-4] NIST, "Secure Hash Standard (SHS)", FIPS PUB 180-4, August 2015.
- [ISO 8601-1] ISO, "Date and time, Representations for information interchange,
  Part 1: Basic rules".
- [ISO 4217] ISO, "Codes for the representation of currencies".
- [ISO 3166-1] ISO, "Codes for the representation of names of countries and
  their subdivisions, Part 1: Country code".
- [IANA TZ] IANA Time Zone Database, <https://www.iana.org/time-zones>.
- [JSON Schema] JSON Schema draft 2020-12, <https://json-schema.org/draft/2020-12>.
- [SPDX] SPDX Specification 2.3, Annex D (license expressions), and the SPDX
  License List, <https://spdx.org/licenses/>.

### Informative

- [ISO 17442] ISO, "Legal entity identifier (LEI)".

Research notes of this repository, each recording the upstream revision it
inspected:

| Note                                                                      | Subject                                   | Pinned revision                                       |
| ------------------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------------------- |
| [benchmark.md](../docs/research/benchmark.md)                             | Cross-project comparison                  | see each note                                         |
| [ocpi-tariffs.md](../docs/research/ocpi-tariffs.md)                       | OCPI 2.2.1 Tariffs, `ocpi-tariffs` crate  | spec `v2.2.1-d2` (`d7d82b6`); crate `0.54.0`          |
| [gladys-energy-contracts.md](../docs/research/gladys-energy-contracts.md) | Gladys contract catalogue and rule engine | `207bf96`; Gladys core `6632ec8`                      |
| [french-tariff-data.md](../docs/research/french-tariff-data.md)           | CRE price history, Tempo and EJP rules    | CRE files of 2026-11-30 (sha256 in note)              |
| [tariff-core.md](../docs/research/tariff-core.md)                         | Plan, version and contract schema (AU)    | `28e9335` (`2026.10.1`)                               |
| [tariff-catalogue.md](../docs/research/tariff-catalogue.md)               | Append-only tariff catalogue              | `c006d7d`                                             |
| [energieid-energy-cost.md](../docs/research/energieid-energy-cost.md)     | Bill calculator, Belgian data             | `52f477b` (`v0.9.0`)                                  |
| [open-energy-tariffs.md](../docs/research/open-energy-tariffs.md)         | Community tariff database                 | `0fcb9f1`                                             |
| [bo4e-mako.md](../docs/research/bo4e-mako.md)                             | BO4E schemas, mako, billing (DE)          | BO4E `v202607.1.0`; mako `v0.48.0`; billing `v0.17.0` |
| [ratebook.md](../docs/research/ratebook.md)                               | US tariff schema and dataset              | `d6acd29` (`v0.2.0`)                                  |
| [edf-simulateur-prix.md](../docs/research/edf-simulateur-prix.md)         | French offer comparator, Tempo and EJP    | `fedfe3f`                                             |

OCPI is used as a conceptual reference only. Its specification text is
licensed CC BY-ND 4.0 (`ocpi/ocpi`, `copyright.asciidoc` at `3979887793d9`);
this document contains none of it.
