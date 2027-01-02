# Open Energy Tariff Model (OETM) 0.1

| Field    | Value                                                                              |
| -------- | ---------------------------------------------------------------------------------- |
| Status   | **Experimental draft — not stable, not community-approved**                        |
| Version  | 0.1 (`specVersion: "0.1"`)                                                         |
| Revision | `0.1.0-alpha.3`, in preparation, not tagged (Section 10.3)                         |
| Date     | 2027-01-01                                                                         |
| Tracking | [#23](https://github.com/ovarilo/open-energy-tariff-model/issues/23)               |
| Licence  | This document: [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)           |
| Schemas  | [`schemas/0.1/`](schemas/0.1/) (Apache-2.0)                                        |
| Examples | [`examples/0.1/`](examples/0.1/), [`conformance/0.1/`](conformance/0.1/) (CC0-1.0) |

SPDX-License-Identifier: CC-BY-4.0. Copyright the Open Energy Tariff Model
contributors. This draft may change incompatibly in any 0.x release.

## Abstract

The Open Energy Tariff Model (OETM) is a neutral, JSON-based representation of
electricity supply tariffs: a public offer, its successive versions, the price
components of each version, for the energy consumed and the energy fed into the
grid, and the external calendars (such as the French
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

OETM 0.1 defines seven document types:

| Document                      | Schema                                      | Purpose                                                             |
| ----------------------------- | ------------------------------------------- | ------------------------------------------------------------------- |
| Tariff plan                   | `tariff-plan.schema.json`                   | A public offer with its immutable versions.                         |
| Contract                      | `contract.schema.json`                      | Private parameters of one subscription to a plan.                   |
| Calendar observation snapshot | `calendar-observation-snapshot.schema.json` | Observed per-day values of an external calendar, from one source.   |
| Public holiday calendar       | `public-holiday-calendar.schema.json`       | The public holidays of one named set, over the dates it covers.     |
| Price index snapshot          | `price-index-snapshot.schema.json`          | Prices that one source states for one index, each over an interval. |
| Resolved schedule             | `resolved-schedule.schema.json`             | Energy prices of a plan over a bounded period, with gaps.           |
| Conversion report             | `conversion-report.schema.json`             | Outcome of an import or export, with every loss or assumption.      |

`common.schema.json` holds value shapes shared by the seven schemas; it is not a
document schema.

### 1.2 Non-goals

- OETM is not a rating or billing engine, and not a tariff catalogue: the
  examples and conformance cases are synthetic.
- OETM 0.1 has no expression language. A price that follows an index has one fixed
  form, a constant plus factors times indexes (Section 4.7.3); OETM neither
  computes an index nor forecasts one.
- OETM computes no tax. It carries the VAT rates a source states (Section 9.3)
  and the amounts of the other levies it publishes (Section 9.6); a levy set as
  a percentage of another charge has no rate member.
- OETM 0.1 has no price relative to another price of the same plan: a discount or a
  surcharge is written into the prices it changes (Section 9.5). It does not say whether a customer obtains a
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
- **Price index**: a price that someone else sets and publishes, such as a
  day-ahead market price or a regulated tariff, from which an offer may derive
  its own.
- **Observation**: what one source reported, with a status: the value of one
  tariff day of one calendar, or the price of one interval of one price index.
- **Span**: a half-open stretch of local wall-clock time `[start, end)` within
  one local date, over which every condition that selects the resolved prices is
  constant.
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

Decimal quantities (prices, powers, consumptions) are JSON strings matching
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
- An **effective bound** says when terms start or stop to apply. It is either a
  local date, which means the start of that date in the plan's zone, or an
  instant to the minute, for example `2026-08-01T10:00:00+02:00`. Its seconds
  are `00` and have no fraction. A bound is a term that the source states; the
  date on which someone saw a price is not one (Section 8.1).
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
(Section 6), in a price index snapshot (Section 6.5) and in a conversion report (Section 12.1).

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
| `contractTimeBands`       | no   | Bands whose hours each contract states: `[{ id, name? }]` (Section 4.6).   |
| `contractOptions`         | no   | Options the customer chooses: `[{ id, name?, values }]` (Section 4.6).     |
| `energyMixes`             | no   | Where the electricity of this offer comes from (Section 4.8).              |
| `applicability`           | no   | Where, when and to whom the plan is offered (Section 4.10).                |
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

| Field                | Req. | Meaning                                                                                                         |
| -------------------- | ---- | --------------------------------------------------------------------------------------------------------------- |
| `id`                 | yes  | Identifier of the version, unique within the plan (ETP-SEM-004).                                                |
| `effective.from`     | no   | Effective bound (Section 3.3) at which the version starts to apply; absent means that its prices have no start. |
| `effective.to`       | no   | Effective bound at which it no longer applies; absent means open-ended.                                         |
| `parameters`         | no   | `{ subscribedPowerKva? }`: the subscribed power the version is priced for.                                      |
| `componentGroups`    | yes  | At least one group (Section 4.4).                                                                               |
| `conditionalCredits` | no   | Amounts a customer may be credited later (Section 4.9).                                                         |

Effective ranges are half-open and read in the plan's zone (Section 8.1).
Two versions of one plan MUST NOT share an instant (ETP-SEM-006); they may share
a local date when one replaces the other during it.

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
| `namedTimeBand`    | The span lies inside the contract's windows of this band, one of the plan's `contractTimeBands`.                                     |
| `contractOption`   | The contract states `value` as the customer's choice for the option `optionId`, one of the plan's `contractOptions`.                 |
| `contractAge`      | At every instant of the span, the contract has run for at least `from` and for less than `to` (at least one of them).                |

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
`effective` range still bounds the condition: a season is priced only where
its version applies. Two seasons that share the year are written as two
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
element prices, the contract says when each band applies (Section 5.2).

`namedTimeBand` does the same for any other band whose hours are set per delivery
point, such as the peak hours that a network operator chooses locally. The plan
declares the band once in `contractTimeBands`, with an `id` of its own
(ETP-SEM-095) and a `name` for people to read, and a condition names it by that
`id` (ETP-SEM-094). The name of a band gives it no meaning: what it costs is in the
elements that read it. Hours that the offer itself fixes are `timeWindows`, not a
band. There is no condition for "outside a named band": an element that applies the
rest of the time follows it in a `FIRST_MATCH` group (Section 7.2).

`contractOption` prices what a customer chooses inside one offer, such as the weekday
that gets a lower price. The plan declares each option in `contractOptions`, with its
`id` (ETP-SEM-095), a `name` for people to read, and every one of its `values`, each
once; a condition names one option and one value (ETP-SEM-096). The contract states
the choice (Section 5.3). A choice gives prices only through the elements that read
it, and nothing here prices the act of choosing. An option is for a choice that
changes prices within one plan: offers that a supplier sells under separate names, or
prices per subscribed power, remain separate plans. Limits that the offer puts on the
choice, such as two changes a year, are not stated.

For example, a weekend price that also applies on a weekday of the customer's choice is
a `FIRST_MATCH` group: the weekend, then one element per weekday offered, each with a
`daysOfWeek` and a `contractOption`, then the other days.

`contractAge` prices a term that runs from the start of each customer's contract,
such as a price fixed for two years or an increase after the first one. `from`
and `to` are ages: `P` followed by a whole number of years (`P2Y`) or of
months (`P18M`), from 1 to 9999, `P1Y` and `P12M` being the same age. The limit makes every
anniversary a date that implementations can compute; a term without an end is written without `to`. The range is half-open;
without `from` it starts at the commencement of the contract (Section 5.1), and
without `to` it does not end. `to` MUST be a greater age than `from`
(ETP-SEM-092).

A contract reaches an age at an **anniversary**: the local date of its
commencement plus the years or months, at the start of that date, or at the same
local time when the commencement is an instant. An anniversary whose day does not
exist falls on the last day of its month. Each one is counted from the
commencement, never from the one before: a commencement on 31 January gives 28
February, then 31 March. A skipped or repeated local time at an anniversary is
read as RFC 5545 does: a skipped one moves later by the length of the gap, and the
first of two repeated ones is taken.

A plan states these ages because they are part of the offer; the date they are
counted from is private and stays in the contract. After the last age that a plan
prices, the span is a gap. A producer MUST NOT extend a price past the term for
which the source guarantees it.

### 4.7 Price component

| Field              | Req.                                          | Meaning                                                                                                                                      |
| ------------------ | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `dimension`        | yes                                           | `ENERGY`, `FEED_IN_ENERGY`, `SUBSCRIPTION`, `CAPACITY` or `DEMAND`.                                                                          |
| `price`            | yes, unless one of the next two               | Decimal string, or `null` when unknown (Section 9.4).                                                                                        |
| `consumptionTiers` | `ENERGY` only                                 | Prices that depend on the quantity consumed, instead of `price` (Section 4.7.2).                                                             |
| `priceFormula`     | the energy dimensions and `SUBSCRIPTION` only | How the price follows an index, instead of `price` (Section 4.7.3).                                                                          |
| `vatRatePercent`   | no                                            | VAT rate of this price, or of every price of its `consumptionTiers`, as its source states it: a decimal from `"0"` to `"100"` (Section 9.3). |
| `period`           | all but the energy dimensions                 | `DAY`, `MONTH`, `QUARTER`, `HALF_YEAR` or `YEAR`. Forbidden for the energy dimensions.                                                       |
| `proration`        | no                                            | `PER_STARTED_PERIOD` or `PRO_RATA`, see below. Forbidden for the energy dimensions.                                                          |
| `powerUnit`        | `CAPACITY` and `DEMAND`                       | `KW` or `KVA` (Section 4.7.1). Forbidden for the others.                                                                                     |
| `measurement`      | no                                            | How a peak is measured (Section 4.7.1). `DEMAND` only.                                                                                       |

Units and measurement of each dimension:

| Dimension        | Measured quantity                                          | Unit of price                           | Aggregation                                                        | Billing period |
| ---------------- | ---------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------ | -------------- |
| `ENERGY`         | Active energy consumed (withdrawn) at the delivery point   | `currency` per kWh                      | Energy of each span times the price that applies over it           | Not applicable |
| `FEED_IN_ENERGY` | Active energy injected into the grid at the delivery point | `currency` per kWh                      | Energy of each span times the price that applies over it           | Not applicable |
| `SUBSCRIPTION`   | Time the subscription is held                              | `currency` per `period`                 | One charge per `period`; a period held in part follows `proration` | `period`       |
| `CAPACITY`       | Subscribed power, over the time it is held                 | `currency` per `powerUnit` per `period` | As `SUBSCRIPTION`, times the subscribed power                      | `period`       |
| `DEMAND`         | Peak of the power measured at the delivery point           | `currency` per `powerUnit` per `period` | As `SUBSCRIPTION`, times the peak that `measurement` describes     | `period`       |

All prices follow the plan's `priceBasis`.

**Sign.** Every price, whatever its dimension, is what the customer pays. A
`FEED_IN_ENERGY` price is therefore negative when the customer is paid for the
energy injected and positive when injecting it is charged. `"0"` means that the
energy is injected without payment, and `null` that a price exists but is not
known (Section 9.4). A producer whose source states what the customer receives
MUST change its sign.

`FEED_IN_ENERGY` prices the energy the meter records as injected, not the
energy produced: what the customer consumes on site is neither withdrawn nor
injected. It takes the same conditions as `ENERGY`, and its windows need not be
the same. The two dimensions are independent. A plan without a
`FEED_IN_ENERGY` component says nothing about injected energy: a consumer MUST
NOT read that as zero, nor as the `ENERGY` price, and the reverse holds for a
plan that prices only injected energy.

OETM 0.1 does not say how injected energy is measured or offset against
consumed energy (net metering), nor carries a quantity above which a feed-in
price changes or stops: consumption tiers (Section 4.7.2) do not apply to it. A producer that reads such a limit
reports it as a loss.

_Note (non-normative)._ One dimension with a sign covers purchase contracts
(France, Belgium), free surplus, and the two-way network tariffs of Australia,
which charge injection around midday and reward it in the evening
([Ausgrid](https://cdn.ausgrid.com.au/Your-Energy-Use/Understanding-tariffs/Two-way-solar-pricing)).
A price paid per kWh injected is not a price of consumed energy that became
negative: both may apply in the same hour, to two different quantities. Among
the formats studied, tariff-core and EnergieID already use this sign;
open-energy-tariffs states the amount received.

A `SUBSCRIPTION`, `CAPACITY` or `DEMAND` price is stated for the period its
source uses. A producer MUST NOT convert it to another period: 30 per quarter is
not written as 10 per month, because the two differ as soon as a period is held
in part. A period the list above does not hold is reported as a loss
(`FIXED_SUBSCRIPTION_CHARGE`, Section 12.2).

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
power without being proportional to it, such as a price list with one amount per
power, gives one plan per power, each version declaring its
`parameters.subscribedPowerKva`: a version has one power, and two versions of a
plan never share an instant (ETP-SEM-006). A charge proportional to the power is a
`CAPACITY` component, and one plan then covers every power.

A `SUBSCRIPTION` or `CAPACITY` component MUST sit in an element whose only
conditions, if any, are `contractAge` and `contractOption` (ETP-SEM-013): a standing
charge does not depend on the hour, the day of the week or the calendar, but it may
change on an anniversary of the contract and with a choice of the customer.

Other dimensions are registered for later versions (Annex C) and are rejected
by the 0.1 schema.

#### 4.7.1 Power

`CAPACITY` prices the power the contract subscribes; `DEMAND` prices a peak of
the power measured. They are two dimensions because one is known from the
contract and the other only from a meter. OETM states both prices and computes
neither amount.

`powerUnit` is the unit the source states: `KW` for real power, `KVA` for
apparent power. A consumer MUST NOT convert one to the other: their ratio, the
power factor, depends on the installation. The contract gives a subscribed power
in kVA only (Section 5); a consumer that needs one in kW obtains it elsewhere.

The conditions of an element with a `DEMAND` component say which measurements
count, not when the charge exists: a peak priced from 17:00 to 20:00 is the
highest power measured inside those hours. A measurement counts when the
conditions hold over its whole averaging interval. A peak period in which no
measurement counts has no peak and gives no charge. Each `DEMAND` component is a
charge of its own, with its own peak, so it MUST sit in a `SUM` group
(ETP-SEM-040): two charges on two windows add up, and neither hides the other.

`measurement` says how the peak is measured, in at least one member:

| Field              | Req. | Meaning                                                                                                                             |
| ------------------ | ---- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `averagingMinutes` | no   | Minutes over which the power is averaged, as a positive integer string (`"15"`).                                                    |
| `peakPeriod`       | no   | Period whose highest average is one peak: `DAY`, `MONTH`, `QUARTER`, `HALF_YEAR`, `YEAR` or `BILLING_PERIOD`.                       |
| `averagedPeaks`    | no   | How many successive peaks, the current one included, are averaged into the billed power. `"1"` says that each peak is billed alone. |
| `minimumPower`     | no   | Power, in `powerUnit`, below which the billed power never goes.                                                                     |

`period` and `peakPeriod` are independent: a price per kW per year may apply to
the mean of twelve monthly peaks. `BILLING_PERIOD` is the span between two
invoices, whatever its length. A member that is absent is not stated by the
source, or does not exist in the offer; a consumer MUST NOT assume a usual value,
such as 15 minutes, in its place. Peak periods start and continue as the periods
of consumption tiers do (Section 4.7.2).

Other rules are not expressible: a power above which the charge starts, the mean
of the highest peaks of one period, the highest peak of the last twelve months, a
cap on the amount, several subscribed powers by time of use, a penalty for
exceeding the subscribed power, and reactive energy (Annex C). A producer that
meets one MUST report it (`POWER_BASED_CHARGE`, Section 12.2), and MUST NOT write
the charge without it when that would change the amount.

> **Note (non-normative).** EnergieID describes the Flemish capacity tariff with
> a measurement period, a billing period and a number of periods to average
> ([capacity.py](https://github.com/EnergieID/energy-cost/blob/860a497b3e92f9c34a4673ee05df4734e2feadeb/src/energy_cost/capacity.py#L11-L22));
> tariff-core gives a demand its own schedule, an interval in minutes and a unit,
> kW or kVA
> ([schema.md](https://github.com/cabberley/tariff-core/blob/28e9335d6dd9eecdf7fa384ceb9141db8d6a746d/docs/schema.md#L197-L221)).

#### 4.7.2 Consumption tiers

`consumptionTiers` replaces `price` in an `ENERGY` component whose price per kWh
depends on the quantity consumed.

| Field       | Req. | Meaning                                                                                                   |
| ----------- | ---- | --------------------------------------------------------------------------------------------------------- |
| `selection` | no   | How a quantity selects a price: `PROGRESSIVE`, `WHOLE_VOLUME` or `DECLARED_ANNUAL`, below.                |
| `period`    | no   | Period over which the consumption is counted, from zero: the same values as `peakPeriod` (Section 4.7.1). |
| `counts`    | no   | Consumption counted: `ALL_ENERGY` or `ELEMENT_ENERGY`, below.                                             |
| `steps`     | yes  | At least two steps `{ upToKwh, price }`, by increasing bound.                                             |

A step holds the quantities above the bound of the step before, up to its own
`upToKwh` **included**. Bounds MUST increase strictly, and the last step, and only
it, has none (ETP-SEM-041). A source that prices nothing beyond its last bound
gets a last step with a `null` price. A `price` of a step follows the rules of any
other price (Section 9.4): a free first step is `"0"`.

| `selection`       | Price of a kWh                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------ |
| `PROGRESSIVE`     | That of the step it falls in: the first 100 kWh at one price, the next ones at another.                      |
| `WHOLE_VOLUME`    | That of the step which holds the total of the `period`, for every kWh of the `period`.                       |
| `DECLARED_ANNUAL` | That of the step which holds the contract's `declaredAnnualConsumptionKwh` (Section 5), whatever is metered. |

`period` and `counts` describe a metered quantity and are forbidden with
`DECLARED_ANNUAL`. `counts` matters when prices also depend on the time:
`ALL_ENERGY` counts all the energy withdrawn at the delivery point, whatever
prices it, and `ELEMENT_ENERGY` only the energy withdrawn while the element
applies.

**When the count restarts.** `DAY`, `MONTH`, `QUARTER`, `HALF_YEAR` and `YEAR` are
civil periods in the plan's `timeZone`: they start at 00:00 on, respectively, each
local date, the 1st of each month, 1 January, April, July and October, 1 January
and July, and 1 January. `BILLING_PERIOD` starts with each invoice. The count
restarts at these instants and at no other, except that a contract which starts
within a period counts from its own start; the bounds of the steps are not reduced
for a period held in part.

**What is counted together.** A change of version within a period does not restart
the count: each kWh is priced by the steps in force when it is withdrawn, at the
total reached since the period started. With `WHOLE_VOLUME`, the total of the whole
period selects a step in each version, for the kWh withdrawn under it. With
`ELEMENT_ENERGY`, each element has its own count, which the element of the same
`id` in the next version of the plan continues; an `id` the version before does not have starts
at zero. Two elements never share a count, so a producer MUST write a band that is
counted as one in a single element.

A source with another rule, such as a year that starts on the contract's
anniversary, a count that a price change restarts, bounds reduced for a partial
period or one count over several elements, is not expressible. A producer MUST NOT
write its `period` or `counts` as if it were one of the above: it leaves the member
out and reports the rule (`CONSUMPTION_TIERS`, Section 12.2).

> **Example (non-normative).** `PROGRESSIVE`, `MONTH`, `ALL_ENERGY`, with steps up to
> 100 kWh and beyond. Version A prices them 0.10 and 0.20, version B, from 15 March,
> 0.11 and 0.22. A site withdraws 80 kWh from 1 to 14 March and 50 kWh from 15 to
> 31 March.
>
> | Withdrawn         | Total reached  | Price of a kWh |
> | ----------------- | -------------- | -------------- |
> | 80 kWh, version A | 0 to 80 kWh    | 0.10           |
> | 20 kWh, version B | 80 to 100 kWh  | 0.11           |
> | 30 kWh, version B | 100 to 130 kWh | 0.22           |
>
> On 1 April the count is zero again. With `WHOLE_VOLUME`, the total of 130 kWh
> selects the second step of both versions: 80 kWh at 0.20 and 50 kWh at 0.22. If a
> price change did restart the count, the 50 kWh would all cost 0.11; such a source is
> reported, not written this way.

A member that is absent is not stated by the source. A producer MUST NOT fill it
with a likely value, and a consumer MUST NOT assume one: the same steps give
different amounts per month and per year. A daily allowance that is added up over
the billing period does not restart every day and is not a `DAY` period; OETM
cannot express it.

Resolution knows no metered quantity. Tiers priced by the declared consumption
resolve to a price; any others are a gap (`PRICE_DEPENDS_ON_CONSUMPTION`, Section
7.3), never the price of the first step. A consumer that has the metered
consumption reads the steps in the plan.

These tiers count the consumption of a household or a site over a long period.
The energy thresholds of a charging session are another thing (Annex A).

> **Note (non-normative).** EnergieID totals consumption over a band period and
> splits it over the bands or prices all of it with one band, whose upper bound is
> included
> ([tiered.py](https://github.com/EnergieID/energy-cost/blob/860a497b3e92f9c34a4673ee05df4734e2feadeb/src/energy_cost/formula/tiered.py#L27-L54));
> mako picks one step from the yearly consumption of the contract
> ([clients.rs](https://github.com/hupe1980/mako/blob/8ddaf4f1c703b2074b300f0a9815a9dacbe08e04/services/billingd/src/clients.rs#L310-L343)).
> The BO4E description of its step bound reads as both included and excluded; a
> producer that has to choose reports an `ASSUMPTION`.

#### 4.7.3 Indexed prices

`priceFormula` replaces `price` in an `ENERGY`, `FEED_IN_ENERGY` or `SUBSCRIPTION`
component whose price follows an index: a market price, its monthly average, or
the price of a regulated tariff. The plan states the formula. The values of the
index are observations (Section 6.5), which change without a new version of the
plan.

| Field      | Req. | Meaning                                                                        |
| ---------- | ---- | ------------------------------------------------------------------------------ |
| `constant` | yes  | Signed decimal added to the terms; `"0"` when the source adds none.            |
| `terms`    | yes  | At least one `{ indexId, factor }`, each index once (ETP-SEM-075).             |
| `minimum`  | no   | The price is never below this signed decimal.                                  |
| `maximum`  | no   | The price is never above this one, which is not below `minimum` (ETP-SEM-076). |

The price is `constant` plus the sum, over the terms, of `factor` times the value
of the index. When that is below `minimum` or above `maximum`, the price is that
bound. There is no other operation.

- `indexId` is the `index.id` of a price index snapshot, compared as an exact
  string.
- `constant`, `minimum` and `maximum` have the unit, the currency and the
  `priceBasis` of any price of the component.
- `factor` is a decimal other than zero, without unit: `"1"` is the index itself,
  `"0.89"` the index less 11 %. It applies to the value of the index brought to the
  unit of the price, which for an index per MWh is its value divided by 1000. A
  producer whose source mixes units, such as `0.102 × index + 1` in cents per kWh
  from an index in euros per MWh, writes the factor without them: `"1.02"`, and the
  constant `"0.01"`.
- An index MUST have the currency and the price basis of the plan, and the unit of
  the price: per kWh or per MWh for the energy dimensions, per `period` for a
  `SUBSCRIPTION` (ETP-SEM-077). Nothing else is converted: neither a currency, nor a
  tax basis, nor a yearly amount to a monthly one.

A `FEED_IN_ENERGY` price is what the customer pays (Section 4.7), so a producer
changes the sign of the whole formula: a remuneration of the index less 0.01188
has the factor `"-1"` and the constant `"0.01188"`, and a guaranteed least
remuneration is a `maximum`.

Conditions select an indexed component as any other. A peak surcharge is
therefore an element of its own with a larger `constant`, and an offer that changes
the peak and the off-peak price of a regulated tariff by two amounts has two elements,
each with its own index.

A producer writes a formula only when the source states the index, every factor
and amount, and whether they apply before or after taxes, and when it holds for
every customer of the plan over the whole effective range of the version, as
Section 9.5 requires of a discount. Otherwise the price is `null` and the
indexation is reported as a loss. A label such as "indexed" is not a formula. A
producer MUST NOT write the last known value of an index as the `price` of an
open-ended version.

The values come from observations only. A resolver MUST refuse a price index snapshot
that breaks ETP-SEM-070 or ETP-SEM-071, before it selects any value from it. A
value is used through one of the views of Section 6.5.5, confirmed only unless the caller asks for
planning, and at an instant that the caller gives, the instant replayed for a replay:

- a snapshot retrieved after it is not used;
- a value that the view excludes, a stale one included, gives no price;
- a value whose interval does not start and end on a whole minute, as exact instants, is
  refused: a schedule holds whole minutes, and no bound is rounded;
- without that instant, a value that has an `expiresAt` MUST NOT be used, nor the
  planning view (ETP-SEM-079). A resolver never reads a clock in its place.

What an index averages or weights, when its
values are published and to which hours each applies belong to the index, not to the
formula: a day-ahead price and its monthly average are two indexes. A formula with
an operation that is not above, such as a factor that depends on the sign of the
index, a bound over a billing period, a rounding of the result or a value of the
index that is taken on an anniversary and kept for a year, is not expressible and
is reported. Two formulas that follow each other at an anniversary are two elements
with a `contractAge` condition.

> **Example (non-normative).** Formulas published by suppliers, read in December 2026
> and January 2027. Prices before tax, per kWh.
>
> | Offer                                                                                                                                                    | Stated as                                | `factor` | `constant` | Other                    |
> | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | -------- | ---------- | ------------------------ |
> | [Eneco Power Dynamic](https://cdn.eneco.be/downloads/fr/general/tk/BC_032_012609_FR_ENECO_POWER_DYNAMIC.pdf) (BE)                                        | 0.102 × BELPEX-H + 1 c€                  | `1.02`   | `0.01`     | VAT 6 %, stated apart    |
> | Same, energy injected                                                                                                                                    | receives 0.1 × BELPEX-H − 1.188 c€       | `-1`     | `0.01188`  |                          |
> | [aWATTar HOURLY](https://www.awattar.at/tariffs/hourly) (AT)                                                                                             | EPEX Spot AT + 1.5 c€                    | `1`      | `0.015`    | VAT 20 %                 |
> | [Octopus Agile](https://octopus.energy/blog/agile-pricing-explained/) (GB), London, 16:00 to 19:00                                                       | min(2.00 × W + 12, 95) pence             | `2.00`   | `0.12`     | `maximum` `0.95`         |
> | [TotalEnergies Online](https://www.totalenergies.fr/fileadmin/Digital/Documents-contractuels/GT/grille-tarifaire-online-particuliers.pdf) (FR), off-peak | regulated off-peak price less 11.7 €/MWh | `1`      | `-0.0117`  |                          |
> | [Mint Online & Green](https://www.mint-energie.com/wp-content/uploads/2026/07/MINT_ENERGIE_Fiche_Tarifs_21912_ONLINE_GREEN.pdf) (FR)                     | regulated price less 11 %                | `0.89`   | `0`        | subscription: factor `1` |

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
subscribed under an earlier version keeps its credits is a matter of contract,
which OETM does not state. A condition on who may subscribe to the offer is part of its
applicability (Section 4.10), not a condition of a credit.

Some offers also reward a customer for using less, or more, than usual on days the
supplier announces. The reward depends on a reference computed from that customer's
past meter readings, so it is not tariff data and OETM does not carry it. A
producer that meets one MUST report it (`UNSUPPORTED_FEATURE`) and MUST NOT write
it as a price, as a calendar value that changes no price, or as a credit of this
section. The energy prices of those days are carried as usual.

### 4.10 Applicability

`applicability` says where, when and to whom the supplier offers the plan. It
helps a consumer find the plans open to a delivery point. Resolution (Section 7)
never reads it: a plan gives the same schedule with and without it.

| Field                  | Req. | Meaning                                                                |
| ---------------------- | ---- | ---------------------------------------------------------------------- |
| `areas`                | no   | Areas where the plan is offered: the delivery point is in one of them. |
| `customerTypes`        | no   | `RESIDENTIAL`, `BUSINESS` or both.                                     |
| `subscriptionPeriod`   | no   | `{ from?, to? }`: local dates on which a contract can be subscribed.   |
| `annualConsumptionKwh` | no   | Range of the yearly consumption, in kWh, of a customer of the plan.    |
| `requires`             | no   | Criteria that all hold for a customer of the plan.                     |
| `excludes`             | no   | Criteria none of which holds for a customer of the plan.               |

At least one member is present, and a customer meets every member present. An
absent member means that no restriction is stated, not that there is none.

An area is a `country`, an ISO 3166-1 alpha-2 code, narrowed by every other
member it has:

| Field                 | Req. | Meaning                                                                 |
| --------------------- | ---- | ----------------------------------------------------------------------- |
| `country`             | yes  | Country of the delivery point.                                          |
| `subdivisions`        | no   | ISO 3166-2 codes of that country (ETP-SEM-052).                         |
| `postalCodes`         | no   | Whole postal codes, in capitals, as the country writes them.            |
| `excludedPostalCodes` | no   | Postal codes where the plan is not offered.                             |
| `gridAreas`           | no   | Grid areas or service territories, as `{ scheme, value }` pairs.        |
| `networkOperators`    | no   | Operators of the local network: `{ name, identifiers? }` (Section 4.1). |

The delivery point matches one value of each list present, and none of
`excludedPostalCodes`.

A prefix is not a postal code: `K1A`, the first half of a Canadian code, stands
for many codes such as `K1A 0B1`. The schema cannot tell them apart, so a
producer MUST check the codes against the format of the country.

The `scheme` of a grid area says what issued its code, and `value` is the code
as the scheme writes it: `EIC`, `GB-GSP` for a group of grid supply points of
Great Britain (`_B`), `US-EIA` for the territory of a utility of the United
States.

`subscriptionPeriod` is half-open and holds at least one date (ETP-SEM-051). It
is not the effective range of a version, which says when prices apply: a plan
closed to new customers has a `to` in the past while its versions go on. When
each price grid stays with the customers who subscribed under it, each grid is a
plan of its own with its own `subscriptionPeriod`. When a new grid applies to
existing customers too, it is a new version of the same plan. The time for which a
customer keeps a price is not stated here but by `contractAge` (Section 4.6).

`annualConsumptionKwh` is the energy withdrawn at the delivery point over a year
that the supplier asks for, such as at most 5,000 kWh:

| Field         | Req. | Meaning                                                                    |
| ------------- | ---- | -------------------------------------------------------------------------- |
| `min`         | no   | Lower bound: a decimal of zero or more, without a sign (Section 3.2).      |
| `minIncluded` | no   | Whether a consumption equal to `min` is accepted; only present with `min`. |
| `max`         | no   | Upper bound, written as `min`.                                             |
| `maxIncluded` | no   | Whether a consumption equal to `max` is accepted; only present with `max`. |

It has a `min`, a `max` or both, and the range is not known to be empty
(ETP-SEM-053). A consumption strictly between the bounds is accepted and one
beyond a bound is not. At a bound, the answer is that of its `minIncluded` or
`maxIncluded`:

| Source              | Written as                                    | At exactly 5,000 kWh |
| ------------------- | --------------------------------------------- | -------------------- |
| at most 5,000 kWh   | `{ "max": "5000", "maxIncluded": true }`      | accepted             |
| under 5,000 kWh     | `{ "max": "5000", "maxIncluded": false }`     | not accepted         |
| "maximum 5,000 kWh" | `{ "max": "5000" }`, if the source is unclear | cannot be decided    |

An absent `minIncluded` or `maxIncluded` means that the source does not say. A
producer MUST NOT choose for it, and a consumer MUST NOT assume either answer. A
range such as `{ "min": "5000", "max": "5000" }` is therefore valid, since it may
hold 5,000 kWh, but it does not say that a customer at 5,000 kWh is accepted.

Zero is a consumption like any other: a `max` of zero, included, is a delivery
point that withdraws nothing, and a `min` of zero, excluded, one that withdraws
something. A `min` of zero with `minIncluded` of `true` restricts nothing, so a
producer SHOULD leave it out. Without `minIncluded`, a producer keeps it: whether
the plan is open at exactly zero cannot be decided, and leaving the bound out would
hide that.

The plan does not say how the yearly consumption is established: last year's
readings or an estimate, say. A consumer MUST NOT infer it, and cannot decide
whether the plan matches when it does not know the yearly consumption. A limit
over another period, or on part of the energy only, such as the off-peak hours, is
an `OTHER` criterion.

This range never selects a price. When the yearly consumption changes the price of
one plan, the plan has tiers (Section 4.7.2); when it gives right to a credit, the
credit has a condition (Section 4.9).

A criterion is `{ type, description? }`:

| Type                  | The customer or the delivery point                                                       |
| --------------------- | ---------------------------------------------------------------------------------------- |
| `ELECTRIC_VEHICLE`    | has an electric or plug-in hybrid vehicle.                                               |
| `COMMUNICATING_METER` | has a meter that is read remotely.                                                       |
| `GRID_INJECTION`      | produces electricity and injects some into the grid.                                     |
| `NEW_CUSTOMER`        | is not supplied by the provider of the plan.                                             |
| `EXISTING_CUSTOMER`   | is already supplied by the provider of the plan.                                         |
| `NEW_CONNECTION`      | is being connected to the grid.                                                          |
| `MAIN_HOME`           | is the main home of the customer.                                                        |
| `SECOND_HOME`         | is a home of the customer other than the main one.                                       |
| `MEMBERSHIP`          | belongs to the organisation, or has joined the group purchase, that `description` names. |
| `OTHER_PURCHASE`      | takes the other product or contract that `description` names.                            |
| `OTHER`               | meets the criterion that `description` states.                                           |

`description` is required with `MEMBERSHIP`, `OTHER_PURCHASE` and `OTHER`.

`NEW_CUSTOMER`, `EXISTING_CUSTOMER` and `NEW_CONNECTION` hold or not when the
contract is subscribed, as for `subscriptionPeriod`: a customer does not lose the
plan by being supplied under it. What the supplier counts as new, such as no
contract in the last twelve months, goes in `description`. A customer who is not
new is not always an existing one in the sense of the supplier, so a producer MUST
NOT replace one of these types with the exclusion of the other.

`description` carries what narrows the criterion, in the words of the supplier,
such as the proof asked for. A consumer SHOULD show it.

The type alone is not enough when a `description` narrows it. The criterion then
holds when both the type and the description hold, and does not when either does
not. A consumer that knows that the type holds, and cannot evaluate the
description, MUST treat the criterion as unknown, in `requires` and in `excludes`
alike: it MUST NOT take the customer for eligible, nor for excluded. A consumer
that cannot tell whether a description narrows the type treats it as if it did.

For example, with `NEW_CUSTOMER` and the description "no contract in the last
twelve months":

| The customer                                | Criterion     | In `requires`     | In `excludes`     |
| ------------------------------------------- | ------------- | ----------------- | ----------------- |
| is supplied by the provider                 | does not hold | does not match    | is not excluded   |
| is not, and had no contract for two years   | holds         | meets it          | does not match    |
| is not, and the consumer knows nothing more | unknown       | cannot be decided | cannot be decided |

When a charge is due by some customers only, the offer is published as one plan
per case, as for subscribed power (Section 4.3): the plan with the charge
`requires` the criterion and the plan without it `excludes` it. `applicability`
restricts who may hold a plan. A condition that triggers a credit or a discount
within one plan (Section 4.9) MUST NOT be written there.

A producer writes what its source states, and MUST NOT deduce it from the name
or the identifier of an offer. What was observed is not what is offered: prices
read for one network or one postal code do not show that the plan is limited to
it, nor that it is open elsewhere, so they belong to `provenance.notes`.

A restriction that the source states and that no other member can hold, such as
a region known only by its name or a list of postal code prefixes, MUST NOT be
left out: the plan would pass for one open to more customers than it is. The
producer writes it as an `OTHER` criterion of `requires`, or of `excludes`, and a
converter also reports it with a finding. A program cannot decide an `OTHER`
criterion, so no such plan matches by itself.

A consumer that selects plans MUST tell apart a plan that matches, one that
does not, and one it cannot decide because it does not know whether a member
holds. It MUST NOT present the last as open to the customer.

## 5. Contract

A contract completes a plan with the parameters of one subscription.

| Field                                     | Req. | Meaning                                                                                                                                                                       |
| ----------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `specVersion`                             | yes  | `"0.1"`.                                                                                                                                                                      |
| `tariffPlanId`                            | yes  | `id` of the plan the contract subscribes to (ETP-SEM-015).                                                                                                                    |
| `complementaryPlanIds`                    | no   | `id`s of the plans that price the parts of the bill the subscribed plan leaves out (Section 7.6; ETP-SEM-033). At least one when present, each once.                          |
| `commencement`                            | no   | Effective bound (Section 3.3) at which the terms of the offer start to run, usually the start of supply (Section 5.1).                                                        |
| `effective`                               | no   | `{ from?, to? }`: when this document holds (Section 5.1; ETP-SEM-090).                                                                                                        |
| `revisions`                               | no   | `[{ from, parameters }]`: later parameters under the same plans, at least one when present (Section 5.1; ETP-SEM-091).                                                        |
| `parameters`                              | yes  | Contract parameters; may be an empty object. They hold until the first revision.                                                                                              |
| `parameters.subscribedPowerKva`           | no   | Subscribed power in kVA, a positive decimal (Section 3.2; ETP-SEM-016).                                                                                                       |
| `parameters.declaredAnnualConsumptionKwh` | no   | Yearly consumption agreed with the supplier, in kWh: a decimal of zero or more, without a sign. It selects `DECLARED_ANNUAL` tiers (Section 4.7.2), and is not a measurement. |
| `parameters.offPeakWindows`               | no   | Off-peak windows of the delivery point (Section 5.2). At least one window when present.                                                                                       |
| `parameters.timeBands`                    | no   | Windows of the named bands of the plans: an object whose members are band `id`s, each with at least one window (Section 5.2).                                                 |
| `parameters.options`                      | no   | What the customer chose for the options of the plans: an object whose members are option `id`s, each with the value chosen (Section 5.3).                                     |

`complementaryPlanIds` names plans of other parties that bill the same delivery
point, such as its network tariff. The parameters describe the delivery point,
so they hold for every plan of the contract.

A contract is private data. Producers and consumers MUST NOT publish it with
the plan or in a public catalogue.

### 5.1 Dates and revisions

Every date of a contract is an effective bound (Section 3.3) in the zone of its
plan.

`commencement` is the bound from which the terms of the offer are counted
(`contractAge`, Section 4.6). It is stated by the contract, and is not the date of
its signature nor that of its first bill. A producer that does not know it omits
it.

`effective` says when this document holds. Without `from` it holds from the
commencement, or has no start when the contract states none; without `to` it has
no end. It holds at one instant at least, and never before the commencement
(ETP-SEM-090). Outside its range a resolver prices nothing and lists no charge
(`NO_EFFECTIVE_CONTRACT`, Section 7.5). `effective.to` is the end of this document, not
of a commitment: a contract that goes on after its first term has no `to`.

`parameters` hold until the first entry of `revisions`, and the parameters of each
revision from its `from` until the next. The entries are in time order, and each
starts after the parameters before it and before the end of the contract
(ETP-SEM-091). A revision gives the **complete** parameters: one that it leaves out
is unknown from then on, and a consumer MUST NOT read the earlier value in its
place. A change that only takes effect later, such as new off-peak hours that the
network operator announces, is a revision as soon as its date is known.

A revision never changes the plans. A customer who moves to another plan, such as
that of another subscribed power, has a second contract document with its own
`effective` range. It keeps the `commencement` of the first when the terms of the
offer go on, and has a new one when they start again.

### 5.2 Hours of the delivery point

A window of a contract is `{ start, end, yearlyPeriods? }`: a time window
(Section 3.3) in the plan's local time, and the yearly periods it holds in. Without
`yearlyPeriods` it holds on every date. The season of a window is that of the local
date, as for the condition of the same name (Section 4.6). Off-peak hours that
differ between summer and winter are two windows or more:

| `start` | `end`   | `yearlyPeriods`                    |
| ------- | ------- | ---------------------------------- |
| `23:00` | `24:00` | `[{ from: "11-01", to: "04-01" }]` |
| `00:00` | `07:00` | `[{ from: "11-01", to: "04-01" }]` |
| `02:00` | `06:00` | `[{ from: "04-01", to: "11-01" }]` |
| `12:00` | `16:00` | `[{ from: "04-01", to: "11-01" }]` |

`offPeakWindows` are the off-peak hours that `contractTimeBand` reads; on a date
that one of them holds on, peak is every other hour of that date. `timeBands` gives
the windows of each band that `namedTimeBand` reads. The windows of a band hold for
every plan of the contract that declares its `id`; a band that no plan declares is
not read.

The plans of a contract therefore share the ids of their bands (Section 7.6): a supply
plan and a network plan that declare the same `id` read the same hours, which is how
a supplier prices the peak hours of the network. A band that has nothing to do with
those of other plans needs an `id` that they would not use, such as one that begins
with the name of its author. Nothing in the documents can show that two plans meant
different hours by one `id`.

What a contract does not state is unknown, never empty:

- an absent `offPeakWindows`, or a band absent from `timeBands`, means that the
  contract does not provide these hours. An empty list is invalid: it is not a way
  to say that a delivery point has no off-peak hours;
- on a date that no window of a band holds on, its hours are unknown too. A contract that
  states winter hours only says nothing of the summer, and a resolver MUST NOT
  price a summer date as if it had peak hours only.

Two windows of one band MUST NOT overlap (ETP-SEM-093); windows of different bands
may, and the order of the plan's elements says which price is taken. A window of the whole date, `00:00–24:00`, is
valid. The number of hours that a tariff promises, such as eight a day, is a rule of
the offer that OETM does not check.

Hours that change on a given date, once, are not a season but a revision
(Section 5.1).

> **Note (non-normative).** From 2026, the off-peak hours of some French customers
> differ between the summer, from 1 April to 31 October, and the winter
> (CRE decision 2025-78, [network-hours](../conformance/qualifications/turpe-7/qualification.json)). The operator announces the new hours
> of a delivery point ahead, which makes a revision with seasonal windows.

### 5.3 Choices of the customer

`options` states the choice for the `contractOptions` of the plans (Section 4.6), and
holds for every plan of the contract that declares the option. The choice MUST be one
of the `values` that each of these plans declares (ETP-SEM-097); an option that no plan
declares is not read. A change of choice is a revision (Section 5.1), from the date or the
instant at which it takes effect, not that of the request.

The plans of a contract share the ids of their options, as those of their bands
(Section 5.2): one `id` is one choice, made once for all of them, such as the formula
that a supplier and a network operator both price. An option that has nothing to do
with those of other plans needs an `id` that they would not use, such as one that
begins with the name of its author. Two plans that declare one `id` may offer different
`values`: a choice that only one of them knows is refused, never ignored by the other.

A choice that the contract leaves out is unknown. A plan MUST NOT be read as if it had a
default: one that the offer grants to a customer who chooses nothing is a choice like
another, and the contract states it. The choice is private, as is the rest of the
contract; the values on offer are public.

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

### 6.5 Price index snapshot

A price index snapshot holds what one source stated about one price index, as
retrieved once. It is an input to a price, not a tariff: plans and contracts
never carry observations, and a new observation never creates a plan version.
How a plan derives a price from an index is defined in Section 4.7.3.

| Field          | Req. | Meaning                                                                |
| -------------- | ---- | ---------------------------------------------------------------------- |
| `specVersion`  | yes  | `"0.1"`.                                                               |
| `index`        | yes  | What is priced (Section 6.5.1).                                        |
| `source`       | yes  | Who states it (Section 6.5.2).                                         |
| `retrievedAt`  | yes  | Instant at which the producer asked the source.                        |
| `expiresAt`    | no   | Instant after which the snapshot is stale.                             |
| `observations` | yes  | Statements of the source (Section 6.5.3), in time order; may be empty. |
| `findings`     | yes  | Problems the producer met: `{ code, start?, end?, detail }`.           |

Three identities are kept apart: `index.id` names what is priced, `source.id`
names who reports it, and the content identity of the document (Section 10.1)
names one immutable snapshot.

A finding has the code `UNEXPECTED_VALUE` (the source gave something that is not
a price), `INCONSISTENT_INTERVAL` (its dates or durations contradict each other)
or `DUPLICATE_OBSERVATION` (it gave one interval twice with different content).
A producer that cannot tell which price is right writes the interval as
`UNKNOWN`; it MUST NOT choose one silently.

#### 6.5.1 Index

| Field        | Req. | Meaning                                                                                       |
| ------------ | ---- | --------------------------------------------------------------------------------------------- |
| `id`         | yes  | Identifier of the index, compared as an exact string.                                         |
| `market`     | no   | Market that sets the price; absent when no market does.                                       |
| `product`    | no   | What is priced there, such as the day-ahead auction.                                          |
| `zone`       | no   | `{ scheme, code }`: the zone the price is set for, such as an `EIC` code.                     |
| `currency`   | yes  | Currency of the values.                                                                       |
| `unit`       | yes  | What a value is the price of: `KWH`, `MWH`, `DAY`, `MONTH`, `QUARTER`, `HALF_YEAR` or `YEAR`. |
| `priceBasis` | yes  | `TAX_INCLUDED` or `TAX_EXCLUDED` (Section 9.3).                                               |

`KWH` and `MWH` price energy, the other units a fixed charge per period. A
regulated tariff is an index like another: it has no market, and its values last
for months.

An index whose price differs by zone MUST state its `zone`. A country is not a
bidding zone: Italy has several, and one covers Germany and Luxembourg. A
producer whose source gives a national average MUST give that average an `id` of
its own, and a consumer MUST NOT read it in place of a zonal price.

Everything that changes what a value means makes another index: another zone,
another auction, another averaging period. Snapshots that state the same
`index.id` MUST state the same definition, member for member (ETP-SEM-060). `id`
SHOULD name the publisher, the product and the zone, as in
`SYNTHETIC-DAY-AHEAD-FR`.

#### 6.5.2 Source

`source` is `{ id, authority, uri?, licence, attribution }`, with `licence` as in
Section 3.6. `authority` says what the source is for this index:

- `AUTHORITATIVE`: it sets the price or is its official publisher.
- `MIRROR`: it republishes the values of another source.
- `FORECASTER`: it computes its own forecasts. It confirms nothing, so all its
  observations are `FORECAST` or `UNKNOWN`.

Authority does not say how far a value is committed to, which is the status of
each observation: an official publisher may forecast too. Neither says whether
the snapshot is fresh.

#### 6.5.3 Price observation

| Field            | Req.           | Meaning                                                                 |
| ---------------- | -------------- | ----------------------------------------------------------------------- |
| `start`, `end`   | yes            | Instants that bound the half-open interval `[start, end)`.              |
| `status`         | yes            | `CONFIRMED`, `PROVISIONAL`, `FORECAST` or `UNKNOWN`.                    |
| `value`          | yes            | Decimal price, or `null` if and only if the status is `UNKNOWN`.        |
| `publishedAt`    | for `FORECAST` | When the source published or updated the value, or issued the forecast. |
| `sourceRevision` | no             | Opaque revision label given by the source.                              |

`value` is the price over the whole interval, not a reading at one instant. It
may be zero or negative, and keeps the digits of the source (Section 9.2).
Intervals of different lengths may follow each other in one snapshot; no
resolution is stated, and none may be assumed.

- `CONFIRMED`: the source commits to the price.
- `PROVISIONAL`: the source has published the price and may still revise it.
- `FORECAST`: an estimate of a price that is not published.
- `UNKNOWN`: the interval is known to have a price, but none is usable.

A time that no observation covers is not known either; a producer writes nothing
for it. An observation always has an `end`. When a price holds until further
notice, as regulated prices do, the producer ends the interval where the source
stops stating the price, and a later snapshot extends it. A consumer MUST NOT
carry a price past its `end`.

#### 6.5.4 Revisions and replay

A snapshot is immutable. A corrected price is a new snapshot of the same source
with a later `retrievedAt`, and the earlier one is kept. From the snapshots of
one index and one source, a consumer retains at every instant:

1. the statement retrieved last among those that are not a `FORECAST`, when it
   has a value;
2. otherwise the `FORECAST` retrieved last, which remains a `FORECAST`;
3. otherwise the `UNKNOWN` statement retrieved last, or nothing when no
   statement covers the instant.

So a correction replaces only the time it covers, a forecast never replaces a
published price, and a withdrawn price is not replaced by its earlier value.
When two statements retrieved at the same instant compete and differ in status
or value, the consumer MUST refuse the snapshots (ETP-SEM-061). The same holds
when they state the same price and their snapshots differ in `expiresAt`, compared as
instants, or when only one has it: nothing says until when the price may be used.
An `UNKNOWN` statement has no price to expire. Nor does a consumer
choose between two forecasts that differ only in `publishedAt`, compared as instants: it
is the issue that gives a forecast its age (Section 6.5.5). Statements that agree count as
one, and the snapshot with the smallest content identity is kept. Forecasts compete
only where no published price is retained: where one is, forecasts that differ
change nothing and are not refused.

The result is a list of intervals, sorted and without overlap:

| Field                            | Meaning                                                                       |
| -------------------------------- | ----------------------------------------------------------------------------- |
| `start`, `end`                   | Bounds as instants. A later snapshot may have cut the interval of the source. |
| `status`, `value`, `publishedAt` | As in the statement retained.                                                 |
| `retrievedAt`                    | `retrievedAt` of the snapshot that holds the statement.                       |
| `expiresAt`                      | `expiresAt` of that snapshot; absent when it has none.                        |
| `sourceId`                       | `source.id` of the snapshot that holds the statement.                         |
| `snapshotId`                     | Content identity of that snapshot.                                            |

To replay a past decision, a consumer reads only the snapshots whose
`retrievedAt` is not later than the instant replayed. The same snapshots and the
same instant always give the same result, in whatever order they are given. A
price published before that instant but retrieved after it was not known, so
`publishedAt` plays no part.

An output that needs the time of its data, such as the last update of an
exported tariff, takes the `publishedAt` of the prices it uses and, where one is
absent, its `retrievedAt`. A price that consecutive snapshots state again without a
change of status or value MAY keep the time of the first of them. It never reads a clock,
so that a replay gives the same output.

Selection and freshness are separate. Selection, with or without an instant to
replay, retains a price whatever its `expiresAt`, and reports it: an archived
price remains what the source had stated. So a `CONFIRMED` price is not
necessarily a fresh one. A consumer that uses prices for a current decision, such
as a tariff it publishes or bills from now on, MUST judge their freshness at an
instant it states, and MUST NOT use as current a price whose `expiresAt` that
instant has passed, even if it is `CONFIRMED`. A replay judges freshness at the
instant replayed, never at the present one.

When new snapshots change a retained price, a consumer that reports the change
MUST tell these apart:

- a price that was `PROVISIONAL`, `FORECAST`, `UNKNOWN` or not stated becomes
  `CONFIRMED`: the price is published;
- a `CONFIRMED` price becomes another `CONFIRMED` one, or a `PROVISIONAL` one: the
  price is corrected;
- a `CONFIRMED` or `PROVISIONAL` price becomes `UNKNOWN`, or a `FORECAST` because
  an earlier forecast is retained in its place: the price is withdrawn, and the
  forecast does not replace it as a published price.

Snapshots of several sources are combined as Section 6.5.6 says, never as if
they came from one.

#### 6.5.5 Views

A consumer uses the retained prices through one of two views, and states which:

- **Confirmed only**, to bill, to publish a tariff or to feed a reader that takes
  every price as final. Only `CONFIRMED` prices are used.
- **Planning**, to decide when to use energy. `CONFIRMED`, `PROVISIONAL` and
  `FORECAST` prices are used, and each keeps its status.

There is no other view: a consumer MUST refuse a name it does not know, and not fall back
to one of these. A view changes no value and no status. An interval whose price it does not use
is excluded for one of these reasons:

| Reason        | View           | Meaning                                                     |
| ------------- | -------------- | ----------------------------------------------------------- |
| `PROVISIONAL` | confirmed only | The source may still revise the price.                      |
| `FORECAST`    | confirmed only | The price is an estimate.                                   |
| `UNKNOWN`     | both           | No price is usable.                                         |
| `STALE`       | both           | The price is too old at the instant it is used (see below). |

An excluded interval has no price: neither zero, nor its neighbour's price, nor
an earlier one. In particular, a `CONFIRMED` price that a `PROVISIONAL` one
replaced does not come back. A time that no snapshot covers is in no list, and
has no price either.

A view is taken at one instant, that the prices are used at, which the caller
gives; for a replay it is the instant replayed (Section 6.5.4). The same instant selects
the prices and judges their freshness in both views: a consumer MUST NOT apply a view
to prices that were selected with snapshots retrieved after it. A later correction would
otherwise hide the price that was known then. At that instant a price is stale:

- when its snapshot has passed its `expiresAt`, whatever its status, except for a
  `CONFIRMED` price of an interval that has already ended: it is history, not a
  current price;
- in the planning view, when it is a `FORECAST` issued (`publishedAt`) longer ago
  than the limit the consumer sets, if it sets one.

A stale price is excluded even when it is `CONFIRMED`; the consumer asks the
source again.

The horizon of a forecast is the time from its `publishedAt` to the `start` of
its interval. It is computed, not stored.

A flag on a price is not a substitute for the confirmed-only view: some readers
ignore it and pick the cheapest hour, forecast or not. A producer that serves
such a reader gives it a schedule resolved from the confirmed-only view.

#### 6.5.6 Several sources

A consumer may read one index from several sources, for instance to go on when
one of them is down. It then ranks the sources it accepts, by `source.id`, and
states what it does with conflicts. The ranking and that policy are its own:
neither a plan nor a snapshot carries them, and a schedule resolved with them
records them (Section 7.5). A consumer that reads several indexes, such as the market price and the
network fee of one formula, has one ranking and policy by default and MAY have others for
an index it names. Those then hold whole: nothing of the default completes them. It MUST refuse
a ranking for an index that no plan follows (ETP-SEM-066). A snapshot whose source is not ranked MUST be
refused, not ignored (ETP-SEM-063).

All snapshots MUST state the same `index` (ETP-SEM-060). So a price for a country
never fills the gaps of a bidding zone, nor does an hourly average fill those of
a product sold by quarter of an hour: each is another index.

`source.authority` decides what follows, so it belongs to what a `source.id`
names: all snapshots of one source MUST state the same (ETP-SEM-064). A source
whose role changes takes another `id`, and the consumer ranks it again. A consumer that asks a source
MUST check that the answer states the `source` it configured, member for member: a
mirror MUST NOT become an authority by its own word. It MUST also refuse an answer that breaks
ETP-SEM-070 or ETP-SEM-071 before it stores it, or that snapshot would have those of
every other source refused with it.

Each source is first read on its own (Section 6.5.4). At every instant the
consumer then retains the first of these that exists, in ranking order:

1. a `CONFIRMED` price;
2. a `PROVISIONAL` price;
3. a `FORECAST`, which remains a `FORECAST`;
4. a price of these three kinds, in the same order, that is stale (see below);
5. an `UNKNOWN` statement.

So both views of Section 6.5.5 give the same confirmed prices, and the planning view adds
estimates where no source confirms one. The result has the fields of Section 6.5.4, so that each interval names the
source and the snapshot it comes from. Four rules complete the ranking:

- **Order of arrival.** It plays no part. A preferred source that answers late
  takes its rank back, and only its rank; a replay still reads what was known at
  the instant replayed.
- **Withdrawal.** When a source that had published a price now states `UNKNOWN`,
  the price is withdrawn. A consumer MUST NOT take a published price from a
  source ranked after it, nor from any `MIRROR` when the source that withdrew it
  is `AUTHORITATIVE`. When a source that had confirmed a price now states a
  `PROVISIONAL` one, it withdraws its confirmation: the same holds for the
  `CONFIRMED` prices of those sources. An interval that was `UNKNOWN` or
  `PROVISIONAL` from the start is not withdrawn: the next source is read.
- **Staleness.** When the consumer gives the instant the prices are used at, or replayed, a price
  that is stale at that instant (Section 6.5.5), because its snapshot has expired
  or because the forecast is older than the limit of the planning view, gives way
  to one that is not. It is retained only when no source has a current price, and the
  view then excludes it. Inside one source nothing changes: a
  stale published price does not bring back a forecast it replaced.
- **Conflict.** Sources conflict where the price retained is `CONFIRMED` and not stale, and
  another source confirms a numerically different one, unless a withdrawal sets
  it aside. The price retained is used in these cases, and the consumer reports which:
  - `AUTHORITY`: it is that of an `AUTHORITATIVE` source, and the current prices
    that differ are all from a `MIRROR`;
  - `FRESHNESS`: every price that differs is stale;
  - `RANK`: neither holds, and the consumer has chosen beforehand to follow its ranking.

  Otherwise the interval has no price, and no estimate takes its place. In every case the consumer MUST report
  the interval with each price and its source; it MUST NOT choose silently, nor
  average the prices.

Stale prices alone are not a conflict, since none is used. Neither are different
forecasts, nor a `PROVISIONAL` price that differs from a `CONFIRMED` one.

A source that gives no answer, because it is down or refuses the credentials,
gives no snapshot: the failure is not an observation, and MUST NOT be written as
an `UNKNOWN` price.

### 6.6 Coverage of price observations

Price observations cover a period when every instant of it lies in exactly one
observation whose price is known. Coverage is a comparison of half-open spans of
instants. A consumer MUST NOT infer it from a number of observations nor from
local time labels: twenty observations of a quarter of an hour cover five hours,
not a day.

- Inside one document, every observation ends after it starts (ETP-SEM-070), and
  observations are sorted by `start` and do not overlap (ETP-SEM-071). Their
  durations MAY differ: observations of 15, 30 and 60 minutes stand in one list,
  and no resolution is stated for the whole.
- An instant that no observation covers is **absent**. An instant of an
  observation that is `UNKNOWN` is **unknown**. Both are gaps, reported apart, and
  neither is a price of zero, which is an observation with the value `"0"`.
- An observation that runs past the period counts for its part inside it.
- A local date only says which period is wanted: from its 00:00 to the 00:00 of
  the next date, 23, 24 or 25 hours of `Europe/Paris`, hence 92, 96 or 100
  quarters of an hour. Inside it, the two passes of a repeated local hour are
  different instants, and both are needed.
- An observation is not aligned on any grid. One whose bounds are shifted shows as
  a gap or an overlap with its neighbours.

A consumer MUST NOT repair a series to make it cover a period: it does not move a
bound, drop a duplicate, or extend a price to a neighbouring gap.

### 6.7 Prices over other spans

The price of an observation holds at every instant of its span (Section 6.5). A
consumer keeps the spans of the source by default. When it needs others, only the
following are defined.

**Cutting.** A span inside one observation has the price of that observation,
copied as written. Prices of different durations are read together by cutting the
period at every bound of each: an hourly price and a price per quarter of an hour
give four spans, and no mean. This loses nothing.

**Time-weighted mean.** The price of a span that several observations cover is the
mean of their prices, each weighted by the time it covers in the span.

- The observations MUST cover all of the span with known prices. When a part is
  absent or unknown the span is a gap, never the mean of the rest (ETP-SEM-072).
- They MUST be prices of one index, with one definition (Section 6.5.1): its zone,
  `currency`, `unit` and `priceBasis` included (ETP-SEM-073).
- An exact mean is written without rounding, with the largest number of fractional
  digits among its terms or as many more as it needs: the mean of `1` and `2` is
  `1.5`, and that of `10.00` and `20.00` is `15.00`. A mean that no finite decimal
  writes, such as a third, is refused unless the caller states a number of
  fractional digits; it is then the nearest decimal, marked as rounded
  (ETP-SEM-074).
- Its status is the weakest of those it reads, in the order `CONFIRMED`,
  `PROVISIONAL`, `FORECAST`: one forecast makes the mean a forecast.
- It names the observations it reads. Averaging prices that differ is reported with
  category `PRECISION_LOSS`, since the prices of the source cannot be found again.

A time-weighted mean is not the cost of energy divided by its quantity, which
depends on when the energy is used. A consumer MUST NOT present one as the other,
nor use a mean in place of the prices a contract applies, unless the contract
itself is priced on that mean, such as a monthly mean of an index.

A consumer MUST NOT interpolate between two observations. A value computed that way
is an estimate, which only a source can publish, as a forecast (Section 6.5).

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
00:00, at 24:00, at the `dayStartsAt` of the plan's calendar reference, where
one version replaces another or stops (Section 8.1), where the contract starts,
stops or changes its parameters (Section 5.1), at each anniversary that a
`contractAge` of those elements names, at each clock change (Section 8.7), at
every boundary of every time window of the effective version's elements that
price the resolved energy dimension (Section 7.5) and, when one of them has a
`contractTimeBand` or a `namedTimeBand`, at every boundary of the windows of that band
that hold on the date (Section 5.2). Every
condition of those elements is constant over a span. A window that only selects
another dimension, `DEMAND` included, cuts nothing.

A span whose selected prices have a `priceFormula` is cut again wherever one of their
indexes changes value or stops having one. These cuts are instants, given with their
offset by the observations, so Section 8.7 does not apply to them. The same holds for a cut at
an effective bound that is an instant.

The period is a half-open range of tariff days `[from, to)` (Section 8.3). It
starts on local date `from` at the `dayStartsAt` of the plan's calendar
reference, or at 00:00 for a plan without calendar reference, and ends on local
date `to` at the same local time. The resolved schedule gives these two bounds
as its `period` (Section 7.5).

For each span, the resolver determines:

1. that the contract, when one is given, holds over the span (Section 5.1); if it
   does not, the span is a `NO_EFFECTIVE_CONTRACT` gap;
2. the version effective over the span (Section 8.1); none gives a
   `NO_EFFECTIVE_VERSION` gap;
3. for each dimension, the contribution of each group (Section 7.2);
4. the price of the span for that dimension: the sum of the groups'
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
It MUST however run the checks without which it would choose by itself, and refuse the
request when one fails: that the versions of each plan have distinct ids and do not share an
instant, and that none is empty (ETP-SEM-004 to ETP-SEM-006); that each `calendarValue`
condition names a declared calendar and one of its values (ETP-SEM-010, ETP-SEM-011); that
no element has two prices for one dimension (ETP-SEM-014); and that each snapshot holds
days of its own calendar only (ETP-SEM-017).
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
`contractOption`, `publicHoliday`, `contractTimeBand`, `namedTimeBand`, `contractAge`; evaluation of the element stops at the first condition that
does not hold. `yearlyPeriods`, `daysOfWeek` and `timeWindows` have no input
that can be missing. Testing them after `calendarValue` keeps a missing
calendar value a gap even on a day the element does not select; testing them
before `publicHoliday`, `contractTimeBand` and `namedTimeBand` lets a day the element
does not select stop the evaluation before a missing holiday calendar or missing
contract windows are reached. So does `contractOption`, tested before them: a customer
who chose a single price needs no off-peak hours. For the same reason a weekday element needs no holiday calendar
on a Saturday. A condition whose
input is missing does not evaluate to false: it makes the whole span a gap,
`MISSING_CALENDAR_VALUE` for a calendar value (Section 6.3),
`MISSING_PUBLIC_HOLIDAY_CALENDAR` for a public holiday (Section 6.4) or
`MISSING_CONTRACT_PARAMETER` for a band without contract windows, or without one
that holds on the date, for an option without a choice and for a contract age without
`commencement`.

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
no group of the version contributes any component of _d_ to a span, for
instance because its only group is a `SUM` group with no match, the span is a
`NO_APPLICABLE_COMPONENT` gap (Section 7.3): the absence of any energy price
is never read as a zero price. A plan that prices consumed
energy only gives such gaps when it is resolved for `FEED_IN_ENERGY`.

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
has no price that resolution can know, the span is a gap too:

- `UNKNOWN_PRICE` when its price, or that of the step its tiers select, is `null`
  (Section 9.4);
- `MISSING_CONTRACT_PARAMETER` when its tiers are `DECLARED_ANNUAL` and no
  contract gives `declaredAnnualConsumptionKwh`;
- `PRICE_DEPENDS_ON_CONSUMPTION` when it has any other `consumptionTiers`
  (Section 4.7.2);
- `MISSING_INDEX_VALUE` when it has a `priceFormula` and one of its indexes has no
  value that the view uses for the span (Section 6.5.5). The rest of the formula is never
  used alone, and no earlier value is carried forward, even when a `minimum` or a
  `maximum` would bound the price.

When several gap reasons apply to one span, the resolver reports the first one
met in this order: `NO_EFFECTIVE_CONTRACT`,
`NO_EFFECTIVE_VERSION`, then the
groups in document order, each giving `MISSING_CALENDAR_VALUE`,
`MISSING_PUBLIC_HOLIDAY_CALENDAR`, `MISSING_CONTRACT_PARAMETER`, `NO_APPLICABLE_COMPONENT` or
`AMBIGUOUS_COMPONENTS` as found, then `NO_APPLICABLE_COMPONENT` when no group
contributed, then the reason of the first selected component, in document order,
whose price is one of the four above. Within one group, a missing input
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
equal to the `subscribedPowerKva` of every version that declares one and is
effective during the requested period while those parameters hold (ETP-SEM-016). A resolver refuses the request otherwise; it does not pick the
nearest power.

Which versions are checked depends on what the check knows. A resolver applies
ETP-SEM-016, a **use** rule, to the versions effective during the requested
period only, that is at one instant of the period at least, whether or not they price an interval: for this rule, a version outside the period neither prices nor
refuses the request. A structural or **document** fault in that version still
refuses it (Section 7.1).

A validator MAY take a **usage period**, a range of tariff days like that of a
resolution (Section 7.1). It then applies ETP-SEM-016 to the versions effective during
it, as a resolver does, and ETP-SEM-018 and ETP-SEM-020 to the observations of its
tariff days only. The **document** rules hold for the whole documents all the same. A validator
MUST refuse a usage period that holds no tariff day, rather than find nothing to report. A
validator given no period has no such bound: it treats every version of the plan as
effective and every observation as used, checks each version against the parameters that hold
while it is effective (Section 5.1), and may report a fault that a resolution over a
given period would not meet.

### 7.5 Resolved schedule

A resolved schedule records the prices of one energy dimension of a plan over a
period, and the plan's `SUBSCRIPTION` charges and prices of power. Its optional `dimension` is
`FEED_IN_ENERGY` when the intervals price the energy injected; it is absent
when they price the energy consumed (`ENERGY`). A schedule never mixes the two
directions: a plan that prices both gives two schedules, each with its own
intervals and gaps, and a price missing in one does not affect the other. A
consumer MUST NOT read a schedule of one direction as the other (ETP-SEM-045).
A schedule of consumed energy does not report the feed-in prices of its plan,
and the reverse: a caller that needs both resolves the plan for both. The
`subscriptions`, `powerCharges` and `conditionalCredits` belong to the plan, not to a direction:
both schedules list the same ones, and a consumer that uses both schedules MUST
count each once.

A schedule names the plan (`tariffId`), copies its `currency`, `timeZone`,
`priceBasis` and `priceScope`, gives the requested `period` `[start, end)` as zoned date-times,
and lists the priced `intervals` (ETP-SEM-024), the `versionIds`, the
`subscriptions` and `powerCharges` (ETP-SEM-028) and the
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
summed price of the schedule's energy dimension), its `priceStatus` when that price
is an estimate (see below), the `versionId`, its `contributions` and, when a
calendar value selected it, `calendarValue { calendar, calendarDay, value }`.
`contributions` lists every matching element that adds to `pricePerKwh`, as
`{ groupId, elementId, price }`, groups in document order and, inside a `SUM`
group, elements in document order, with the component's `vatRatePercent` when it
has one; it holds at least one entry, and the
`price` values add up to `pricePerKwh`. A consumer that needs the total, such
as the OCPI exporter, reads `pricePerKwh`. Adjacent spans with the same price,
`priceStatus`, version, contributions and calendar value MAY be merged into one interval.

`priceStatus` is `PROVISIONAL` or `FORECAST` when `pricePerKwh` derives from an
index price of that status (Section 6.5.5), and `FORECAST` when it derives from
both. It is absent when no price it derives from is an estimate; a schedule
resolved from the confirmed-only view never has one. An entry of `subscriptions`
has a `priceStatus` by the same rule: a forecast of a monthly price is as little a
final price as one of a price per kWh, and the schedule is an estimate even when every
interval is confirmed. A schedule that has one is
valid, for planning only: a consumer that bills it or publishes its prices as
a tariff MUST refuse it (ETP-SEM-062).

Intervals are not contiguous in general: a span that could not be priced is
absent from `intervals` and listed in `gaps` instead. Intervals and gaps
together are ordered, never overlap and lie within `period` (ETP-SEM-024), and
together they cover `period`: every instant of the period lies in an interval
or in a gap (ETP-SEM-025). A resolver MUST NOT leave a span of the period
unaccounted for, and a consumer MUST NOT read an uncovered span, or a gap, as a
zero or default price. An explicit price of `0` is an interval; a price that is
not known is a gap (`UNKNOWN_PRICE`).

Validity, price availability and fitness for use are distinct. A schedule that
satisfies the schema, ETP-SEM-024, ETP-SEM-025, ETP-SEM-028 and ETP-SEM-080 is valid whatever its gaps; a
schedule made only of gaps is valid and prices nothing. Prices are available
for the spans of its intervals only. Whether a schedule may be billed or
exported is decided by its consumer (see below), not by its validity.

Carrying the gaps inside the schedule, and giving each gap an `end`, is new in
0.1. The reference implementation's resolver, `resolvePlan`, returns the
schedule in this shape, gaps included, each with its `start` and `end`.

Two field names of the schedule follow the reference implementation rather
than the plan: `tariffId` holds the plan's `id`, and `calendarValue.calendar`
holds the `calendarId` of a calendar reference (Section 4.2).

A window, a value of an index or a contract may start or stop inside the hour that a clock
change repeats, or next to the one it skips. `endTime` is then the local time one
minute after the last minute of the interval: on the date the clock goes back at 03:00,
the quarter that starts at the first 02:45 ends at `03:00`, and the next one starts at
`02:00`. Two intervals of that date may have the same local times, and `start` and `end`
tell them apart.

The local fields repeat what the zoned bounds say, and MUST NOT say anything else
(ETP-SEM-080): a reader may use either. Every zoned date-time of the schedule is written in
the schedule's `timeZone` with the offset that zone has at that instant. A schedule may
otherwise give one price at two different hours, depending on which field is read.

A contribution whose price comes from a `priceFormula` also has `indexValues`: one
`{ indexId, value, snapshotId }` per term, in the order of the formula, with the value
as the snapshot writes it and the content identity of that snapshot (Section 10.1).
A price the plan states itself has no `indexValues`. Spans that read different values are not
merged, even at the same price.

`priceIndexSnapshotIds` lists the content identity (Section 10.1) of every price index
snapshot the resolver was given for an index that one of the plans follows, each once,
sorted. It also lists the snapshots that gave no price: one may have withdrawn a price,
and without it an earlier price would come back. A resolver given the same plans,
contract, period and other observations, and the snapshots listed here and no other,
gives the same schedule, gaps included, provided it uses them at the same instant:
`pricesUsedAt` states it (Section 4.7.3), and is absent when the caller gave none. It also
takes them through the same view: `priceIndexView` gives its `name`, `CONFIRMED_ONLY` or `PLANNING`, and
the `maxForecastAgeSeconds` of a planning view that limits the age of forecasts. It is present
exactly when `priceIndexSnapshotIds` is. A schedule of the planning view has `pricesUsedAt`
(ETP-SEM-079), and only such a schedule has a `priceStatus`, on an interval or a subscription:
an estimate always comes with the view, the instant and the snapshots that gave it.

When the caller ranks several sources (Section 6.5.6), `priceIndexSources` gives the
`ranking` and, for the indexes that have their own, `byIndex`: an object that gives the `ranking` and the
`onConflict` of each by `index.id`. The policy `onConflict` is `EXCLUDE`, which gives no price
where sources confirm different ones, or `PREFER_RANK`. `priceIndexConflicts` then lists the
intervals of the period for which they do, as
`{ indexId, start, end, retainedSourceId, settledBy, statements }`, by index then `start`, whatever the order
the snapshots came in, with every price
confirmed as `{ sourceId, snapshotId, value }`. `retainedSourceId` and `settledBy` are absent where no price was
retained, which leaves a gap; otherwise `settledBy` is `AUTHORITY`, `FRESHNESS` or `RANK`
(Section 6.5.6). The list is absent when the sources agree. The one who resolved the schedule
may have followed a ranking in order to plan: a consumer that bills it or publishes its prices
as a tariff MUST refuse a price settled by `RANK` unless its own caller accepts it, and
reports the others (ETP-SEM-065).

`priceIndexView` and
`priceIndexSnapshotIds` are absent when no plan has a `priceFormula`;
`priceIndexSnapshotIds` is `[]` when no snapshot was given (ETP-SEM-078).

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
one at a time, ETP-SEM-027). Only the time during which the contract holds counts
(Section 5.1). A component whose element has a `contractAge` or a `contractOption` is
listed over the time during which the contract has that age and states that choice, and
not at all when that time is outside
the period; a revision that changes neither does not cut it. When the contract does not
state its `commencement`, or its choice, whether such a component applies is unknown: the resolver lists it with a `null` price, and in an
`EXCLUSIVE` or `FIRST_MATCH` group only the first one, in place of those after it. The two schedules of a plan list the same charges: a
consumer that reads both counts each `tariffId`, `versionId`, `elementId` and `start` once. Each
entry gives:

| Field                               | Req. | Meaning                                                                                                                                                           |
| ----------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `versionId`, `groupId`, `elementId` | yes  | Where the charge comes from in the plan.                                                                                                                          |
| `price`                             | yes  | The component's price as written, or `null` when unknown, in the schedule's `currency` and `priceBasis`.                                                          |
| `period`                            | yes  | The component's `period`.                                                                                                                                         |
| `proration`                         | no   | The component's `proration`; absent exactly when the component has none.                                                                                          |
| `vatRatePercent`                    | no   | The component's `vatRatePercent`; absent exactly when the component has none.                                                                                     |
| `indexValues`                       | no   | As in a contribution, for a price that comes from a `priceFormula`.                                                                                               |
| `tariffId`                          | no   | The complementary plan that makes the charge (Section 7.6); absent for the resolved plan's own.                                                                   |
| `subscribedPowerKva`                | no   | The version's `subscribedPowerKva`; absent exactly when the version has none.                                                                                     |
| `start`, `end`                      | yes  | Zoned date-times of the time during which the version is effective (Section 8.1), the contract holds and the element applies, clipped to the schedule's `period`. |

A `SUBSCRIPTION` with a `priceFormula` gives one entry for each part of that span over
which its indexes keep their values, and one with a `null` price for each part where
one of them has no value that the view uses.

Entries are ordered by `start`, then in document order; entries of two versions
are never merged, even at the same price. They are prices with the span they
apply to, not amounts due: a resolver MUST NOT multiply, prorate or add them,
nor include them in `pricePerKwh`. A subscription whose `price` is `null` is
not a gap, since the energy prices stay usable: the resolver keeps the entry
and reports an `UNKNOWN_SUBSCRIPTION_PRICE` finding of category `MISSING_DATA`.

`powerCharges` lists the `CAPACITY` and `DEMAND` prices in the same way, and is
absent exactly when there are none. An entry has the fields of a subscription,
its `dimension` and its `powerUnit`; its `price` is per `powerUnit` and per
`period`. Entries are selected and ordered like subscriptions, each dimension on
its own, and the components of one element follow their order there. The
conditions of a `DEMAND` are not evaluated: its entry is listed for the whole
span of the version, and a consumer MUST read the element in the plan for its
`conditions` and its `measurement` before it uses the price. A resolver MUST NOT
multiply a price by a power, whether the contract states one or not. It reports
a `null` price as `UNKNOWN_POWER_PRICE`, of category `MISSING_DATA`.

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
| `NO_EFFECTIVE_CONTRACT`           | The contract given does not hold at that time (Section 5.1).                                                                           |
| `NO_EFFECTIVE_VERSION`            | No version of the plan covers the local date.                                                                                          |
| `NO_APPLICABLE_COMPONENT`         | An `EXCLUSIVE` or `FIRST_MATCH` group prices the dimension but none of its elements applies, or no group contributes to the dimension. |
| `AMBIGUOUS_COMPONENTS`            | Several elements of an `EXCLUSIVE` group apply.                                                                                        |
| `MISSING_CONTRACT_PARAMETER`      | An element needs a contract parameter that is not given.                                                                               |
| `UNKNOWN_PRICE`                   | The selected price is `null` (Section 9.4).                                                                                            |
| `PRICE_DEPENDS_ON_CONSUMPTION`    | The selected price depends on a metered consumption (Section 4.7.2).                                                                   |
| `MISSING_INDEX_VALUE`             | The selected price follows an index that has no value to use for the span (Section 4.7.3).                                             |

A schedule with at least one gap is not a complete projection: a consumer MUST
NOT bill or export the gapped spans, and SHOULD NOT export a schedule with gaps
at all. An exporter whose format has no recurring charge reports each entry of
`subscriptions` (`FIXED_SUBSCRIPTION_CHARGE`) and of `powerCharges`
(`POWER_BASED_CHARGE`); it MUST NOT drop them silently
nor write them as another kind of fee on its own. When the caller asks for it, it
MAY add an annualized allocation estimate of the subscriptions, spread over a quantity the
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
  fee of a meter, adds only its subscriptions,
  power charges and credits.
- In a feed-in schedule (Section 7.5), a plan without any `FEED_IN_ENERGY` price
  adds nothing to the sum. When only some versions of a plan have one, a span of
  the others is a `NO_APPLICABLE_COMPONENT` gap: what the plan no longer states
  is not zero.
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
and its subscriptions, power charges and conditional credits give its `tariffId`
(ETP-SEM-036), since two plans may use the same version and element ids.

`priceScope` speaks of the energy that the schedule prices (Section 7.5). A plan
that prices only the other direction says nothing about this one, so its scope is
left out, and a plan with no energy price at all counts for consumed energy
only. A feed-in schedule of a supply plan with a network plan that prices only
consumption therefore has the scope of the supply plan alone.

Each plan counts its own consumption tiers (Section 4.7.2), over its own periods
and with its own steps. Elements of two plans never share a count, even with the
same `id`, and the version of one plan changes nothing in the count of another.
`ALL_ENERGY` is the energy withdrawn at the delivery point in each of them, and
`declaredAnnualConsumptionKwh` holds for all of them.

The scopes need not cover the whole bill: a supply plan with the network plan
and no levy plan resolves, and its `priceScope` shows what is missing. OETM does
not say which network or levy plan applies to a delivery point; whoever writes
the contract knows it.

## 8. Temporal semantics

### 8.1 Effective dates

A version applies to every instant from `effective.from` on and before
`effective.to`, for its energy prices, its subscriptions and its prices of power
alike. Without `to` it has no end, and without `from` its prices have no start:
the version applies to any earlier instant.

Each bound is an effective bound (Section 3.3). A local date means the start of
that date in the plan's zone, 00:00 on most dates. An instant means itself,
whatever its offset: `2026-08-01T08:00:00Z` and `2026-08-01T10:00:00+02:00` are
the same bound, and a bound in the hour that a clock change repeats needs no
further rule.

A consumer MUST NOT move a bound to the start of a tariff day. For a calendar
whose tariff day starts later, such as Tempo, a version that starts on a local
date prices the slice 00:00–06:00 of that date, which still has the calendar
value of the previous tariff day. When the source says that the prices change
with the tariff day, or at any other hour, the producer writes the instant.
Where the source gives a date and no hour, the producer writes the date.

A producer MUST NOT write as an effective bound a date that only says when a
document was published, retrieved or seen (Section 8.4). It omits `from` only
when the source gives prices that it does not limit in the past. When prices
have a start that the source does not give, the producer reports the loss
(Section 12.2).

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
covers local time from _D_ at _s_ to _D + 1 day_ at _s_ (Section 8.7 says when _s_ is, where
the clock skips or repeats it). A span that starts on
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
detect the change and re-export. Corrected prices of an index follow
Section 6.5.4.

### 8.6 Time zones and local time

Every local date and time of a plan is in the plan's `timeZone`, and every
local time of a contract is in the zone of the plan it subscribes to. Time
windows and off-peak windows are wall-clock times: `22:00–24:00` covers two
hours on most days and their exact instants follow the zone's offset.

A calendar observation snapshot used with a plan MUST be dated in the plan's
zone (ETP-SEM-019). Given a snapshot in another zone, a resolver refuses the
request and produces no schedule.

### 8.7 Daylight saving time

On the date of a daylight saving transition, the clock skips some local times or
shows them twice. One rule covers both: **a span of local time holds the instants at
which the local clock shows a time inside it.** A window `[start, end)` of a plan or
of a contract therefore:

- begins at the clock change when its `start` is skipped, and stops there when its `end` is:
  in Paris on 2026-03-29, `02:00–06:00` and `02:30–06:00` both begin at 03:00, and
  `00:00–02:30` stops when the clock passes from 02:00 to 03:00;
- holds no instant of a date whose clock skips it whole;
- holds both passages of a time that is repeated: on 2026-10-25, `02:00–06:00` lasts
  five hours, and `00:00–02:30` holds the first 00:00 to 02:30, then 02:00 to 02:30
  again. The half hour between them, from the first 02:30 to the change, is outside.

A local date and a tariff day are not windows: each starts once, and lasts until the next one
starts. A date starts at its first instant, which is not 00:00 where the clock skips
midnight. A tariff day starts at the first instant of its date at which the clock shows
`dayStartsAt` or later, and so does a resolved period; when the clock repeats that time,
it does not go back to the day before.

A resolver cuts a date at each clock change, and MAY merge the parts as any adjacent
spans (Section 7.5). A bound that is an instant (Section 3.3) needs no rule.

> **Note (non-normative).** The rule gives no choice between two instants. Reading a
> skipped boundary as the time one hour later, or a repeated one as the first or the
> second, was rejected: a window could then end before it starts, two windows that meet
> could leave a hole or overlap, and the clock would show times of a window that the
> window does not hold. How a meter counts the changed
> hour is outside OETM: a plan states the local times that its source states.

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

`priceBasis` and `vatRatePercent` hold for `FEED_IN_ENERGY` too; a feed-in price to
which no tax applies is the same number in both bases.

### 9.4 Zero, negative and unknown prices

`"0"` is a valid price meaning "free". A negative `ENERGY` price is valid and
means the customer is paid for consumption. A negative `FEED_IN_ENERGY` price is
the ordinary case: the customer is paid for injection (Section 4.7). None is a
placeholder.

`price: null` means the price exists but is not known to the producer. It MUST
NOT be read as zero, and a consumer MUST NOT fill it from another version,
another element or a default. A span whose selected energy component has a
`null` price is an `UNKNOWN_PRICE` gap; a `SUBSCRIPTION` with a `null` price
stays in the schedule as `null` (Section 7.5). A producer MUST use `null` rather than omit a
component it knows exists without knowing its price.

### 9.5 Discounts and surcharges

OETM has no component that multiplies another: a price of a plan is written as an
amount, after the discounts it includes, or as a formula on an index that is observed
outside the plan (Section 4.7.3). A surcharge or a discount stated as an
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
loss (Section 12.2), so the result is not `LOSSLESS`. A discount that lasts for a time
counted from the start of the contract is a price with a `contractAge`
(Section 4.6). A loss is the case of a discount reserved to some
customers when the plan does not stand for them alone, and of a price relative to
another tariff when the source does not say which price of it, or by how much.

A percentage off a regulated tariff is not a modifier in this sense when the source
names the price it applies to: that price is an index, and the discount the `factor` of
a formula.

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
revision is computed the same way over the whole plan document, and that of a
price index snapshot over the whole snapshot, `retrievedAt` included: the same
prices retrieved twice are two snapshots.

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

Codes are never reused, and need not be contiguous. A rule withdrawn in a later version keeps its number,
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
| ETP-SEM-029 | EMPTY_YEARLY_PERIOD                | tariff plan, contract              | document |
| ETP-SEM-030 | UNDECLARED_PUBLIC_HOLIDAY_CALENDAR | tariff plan                        | document |
| ETP-SEM-031 | PUBLIC_HOLIDAY_COVERAGE            | public holiday calendar            | document |
| ETP-SEM-032 | DUPLICATE_ENERGY_MIX_YEAR          | tariff plan                        | document |
| ETP-SEM-033 | COMPLEMENTARY_PLANS_MISMATCH       | contract with plans                | use      |
| ETP-SEM-034 | INCOMPATIBLE_COMPLEMENTARY_PLAN    | plans composed                     | use      |
| ETP-SEM-035 | OVERLAPPING_PRICE_SCOPE            | plans composed                     | use      |
| ETP-SEM-036 | UNKNOWN_SCHEDULE_PLAN              | resolved schedule                  | document |
| ETP-SEM-037 | REPEATED_PLAN                      | contract, schedule, plans composed | document |
| ETP-SEM-040 | DEMAND_OUTSIDE_SUM_GROUP           | tariff plan                        | document |
| ETP-SEM-041 | CONSUMPTION_TIER_BOUNDS            | tariff plan                        | document |
| ETP-SEM-045 | SCHEDULE_DIMENSION_MISMATCH        | resolved schedule                  | use      |
| ETP-SEM-051 | EMPTY_SUBSCRIPTION_PERIOD          | tariff plan                        | document |
| ETP-SEM-052 | SUBDIVISION_OF_ANOTHER_COUNTRY     | tariff plan                        | document |
| ETP-SEM-053 | EMPTY_CONSUMPTION_RANGE            | tariff plan                        | document |
| ETP-SEM-054 | DUPLICATE_CREDIT_ID                | tariff plan                        | document |
| ETP-SEM-055 | SCHEDULE_CREDITS                   | resolved schedule                  | document |
| ETP-SEM-060 | PRICE_INDEX_MISMATCH               | price index snapshots combined     | use      |
| ETP-SEM-061 | SIMULTANEOUS_PRICE_STATEMENTS      | price index snapshots combined     | use      |
| ETP-SEM-062 | ESTIMATED_PRICE                    | resolved schedule                  | use      |
| ETP-SEM-063 | UNRANKED_PRICE_SOURCE              | price index snapshots combined     | use      |
| ETP-SEM-064 | PRICE_SOURCE_AUTHORITY_CHANGED     | price index snapshots combined     | use      |
| ETP-SEM-065 | DISPUTED_PRICE                     | resolved schedule                  | use      |
| ETP-SEM-066 | UNFOLLOWED_RANKED_INDEX            | plans with ranked price sources    | use      |
| ETP-SEM-070 | EMPTY_PRICE_OBSERVATION            | price index snapshot               | document |
| ETP-SEM-071 | PRICE_OBSERVATIONS_OVERLAP         | price index snapshot               | document |
| ETP-SEM-072 | INCOMPLETE_PRICE_MEAN              | price index snapshots              | use      |
| ETP-SEM-073 | INCOMPATIBLE_PRICES                | price index snapshots              | use      |
| ETP-SEM-074 | UNSTATED_ROUNDING                  | price index snapshots              | use      |
| ETP-SEM-075 | REPEATED_INDEX_TERM                | tariff plan                        | document |
| ETP-SEM-076 | CONTRADICTORY_PRICE_BOUNDS         | tariff plan                        | document |
| ETP-SEM-077 | INDEX_MISMATCH                     | price index snapshot with plan     | use      |
| ETP-SEM-078 | UNLISTED_PRICE_INDEX_SNAPSHOT      | resolved schedule                  | document |
| ETP-SEM-079 | UNSTATED_PRICE_USE_INSTANT         | price index snapshot with plan     | use      |
| ETP-SEM-080 | SCHEDULE_LOCAL_TIME_MISMATCH       | resolved schedule                  | document |
| ETP-SEM-090 | CONTRACT_RANGE                     | contract with plan                 | use      |
| ETP-SEM-091 | CONTRACT_REVISION_ORDER            | contract with plan                 | use      |
| ETP-SEM-092 | EMPTY_CONTRACT_AGE                 | tariff plan                        | document |
| ETP-SEM-093 | OVERLAPPING_CONTRACT_WINDOWS       | contract                           | document |
| ETP-SEM-094 | UNDECLARED_TIME_BAND               | tariff plan                        | document |
| ETP-SEM-095 | DUPLICATE_CONTRACT_DECLARATION     | tariff plan                        | document |
| ETP-SEM-096 | UNDECLARED_CONTRACT_OPTION         | tariff plan                        | document |
| ETP-SEM-097 | UNKNOWN_CONTRACT_CHOICE            | contract with plan                 | use      |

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
  be later than `effective.from`, when that is present too. The two are compared
  as instants in the plan's zone (Section 8.1). Reported at
  `/versions/<i>/effective`.
- **ETP-SEM-006 VERSION_OVERLAP.** For any two versions _a_ and _b_, the ranges
  `[a.from, a.to)` and `[b.from, b.to)`, where an absent bound is unbounded, MUST
  NOT share an instant. Gaps between versions are allowed. Reported at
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
  (`conditions.timeWindows`) and of a contract (`offPeakWindows` and `timeBands`, in
  `parameters` and in every revision),
  `start` MUST be earlier than `end`, with `24:00` read as the end of the date.
  Reported at the window.
- **ETP-SEM-013 SUBSCRIPTION_WITH_CONDITION.** An element holding a component of
  dimension `SUBSCRIPTION` or `CAPACITY` MUST NOT have a `calendarValue`, `yearlyPeriods`,
  `daysOfWeek`, `timeWindows`, `publicHoliday`, `contractTimeBand` or
  `namedTimeBand` condition. It MAY
  have a `contractAge` and a `contractOption`. Reported at the element's
  `conditions`.
- **ETP-SEM-014 DUPLICATE_DIMENSION_IN_ELEMENT.** No two components of one
  element have the same `dimension`. Reported at the second component.
- **ETP-SEM-015 CONTRACT_PLAN_MISMATCH.** When a contract is used with a plan,
  its `tariffPlanId` MUST equal the plan's `id`; the consumer refuses the pair
  otherwise. Reported at the contract's `/tariffPlanId`.
- **ETP-SEM-016 SUBSCRIBED_POWER_MISMATCH.** When a contract with
  `parameters.subscribedPowerKva` is used with a version that has
  `parameters.subscribedPowerKva`, the two decimals MUST be numerically equal
  (`"6"` equals `"6.0"`); the consumer refuses the pair otherwise. Only the versions
  effective at an instant at which those parameters hold (Section 5.1) are checked. A resolver
  checks the instants of the requested period only, and a validator those of its usage period; a
  validator given no period checks them all (Section 7.4). Reported at the
  `subscribedPowerKva` of the contract's `parameters` or of the revision.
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
  hold two elements with a component of dimension `SUBSCRIPTION`, nor two with a
  component of dimension `CAPACITY`, that can apply to one contract at once: an
  element without `contractAge` applies at every age, one without `contractOption`
  whatever the choice, and two with other values of one option never together.
  Charges that add up go in a `SUM` group or in separate groups. Reported at
  each such element that meets an earlier one.
- **ETP-SEM-028 SCHEDULE_SUBSCRIPTIONS.** In a resolved schedule, each entry of
  `subscriptions` and of `powerCharges` has `start` earlier than `end` and lies
  within `period`; the entries of each list are sorted by `start`; and no two of
  them have the same `tariffId`, `versionId`, `elementId` and, in `powerCharges`,
  `dimension`, whatever their `groupId`, since an element id is unique
  within a version (ETP-SEM-008). Two entries MAY share these
  members when they do not overlap and some time lies between them, since a charge whose
  condition stops holding may be replaced and come back, or when one of them has a `null`
  price or, in `subscriptions`, `indexValues`. Reported at each offending entry.
- **ETP-SEM-029 EMPTY_YEARLY_PERIOD.** In every entry of
  `conditions.yearlyPeriods` and of the `yearlyPeriods` of a contract's window, `from`
  MUST differ from `to`. Equal bounds could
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
  of a contribution, of a subscription, of a power charge and of a conditional
  credit MUST be one of the `complementaryPlanIds`. Reported at that `tariffId`.
- **ETP-SEM-037 REPEATED_PLAN.** A plan is named once: no entry of
  `complementaryPlanIds` equals the `tariffPlanId` of its contract or the
  `tariffId` of its schedule. Plans composed together, with or without a
  contract, MUST have distinct `id`s, even when they price different parts: a
  schedule names each by its `id`. The consumer refuses them otherwise. Reported
  at the repeated entry, or at the `/id` of the later plan.
- **ETP-SEM-040 DEMAND_OUTSIDE_SUM_GROUP.** A component of dimension `DEMAND`
  MUST sit in a group whose `composition` is `SUM`. Reported at the component.
- **ETP-SEM-041 CONSUMPTION_TIER_BOUNDS.** In `consumptionTiers.steps`, every step
  but the last MUST have an `upToKwh` numerically greater than that of the step
  before, and the last MUST have none. Reported at each offending step.
- **ETP-SEM-045 SCHEDULE_DIMENSION_MISMATCH.** A consumer that prices consumed
  energy MUST refuse a schedule whose `dimension` is `FEED_IN_ENERGY`, and a
  consumer that prices injected energy MUST refuse one without it. Reported at
  `/dimension`.
- **ETP-SEM-051 EMPTY_SUBSCRIPTION_PERIOD.** When `subscriptionPeriod` has both
  `from` and `to`, `to` MUST be a later date than `from`. Reported at
  `/applicability/subscriptionPeriod`.
- **ETP-SEM-052 SUBDIVISION_OF_ANOTHER_COUNTRY.** Each of the `subdivisions` of
  an area MUST start with its `country`. Reported at the subdivision.
- **ETP-SEM-053 EMPTY_CONSUMPTION_RANGE.** `annualConsumptionKwh` MUST NOT be
  known to hold no consumption of zero or more, its bounds compared as numbers: `min` is
  not greater than `max`; when they are equal, neither `minIncluded` nor
  `maxIncluded` is `false`; and a `max` of zero has no `maxIncluded` of `false`.
  Reported at
  `/applicability/annualConsumptionKwh`.
- **ETP-SEM-054 DUPLICATE_CREDIT_ID.** Within one version, no two entries of
  `conditionalCredits` have the same `id`. Reported at the `id` of each later
  entry.
- **ETP-SEM-055 SCHEDULE_CREDITS.** In a resolved schedule, each entry of
  `conditionalCredits` has `start` earlier than `end` and lies within `period`; the
  entries are sorted by `start`; and no two of them have the same `tariffId`,
  `versionId` and `credit.id`. Reported at each offending entry.
- **ETP-SEM-060 PRICE_INDEX_MISMATCH.** Price index snapshots read together as
  one index MUST have equal `index` objects, compared in their canonical form
  (Section 10.1). The consumer refuses them otherwise. Reported at the `/index`
  that differs.
- **ETP-SEM-061 SIMULTANEOUS_PRICE_STATEMENTS.** When the statement to retain at
  an instant (Section 6.5.4) is to be chosen between several with the same
  source and the same `retrievedAt`, they MUST have the same `status`, the
  same `value`, unless that status is `UNKNOWN` the same `expiresAt` of their snapshots,
  and for a `FORECAST` the same `publishedAt`, both compared as instants. The consumer refuses the snapshots otherwise. Reported at the
  observations that differ.
- **ETP-SEM-062 ESTIMATED_PRICE.** A consumer that bills a schedule, or exports it
  as a tariff whose prices are final, MUST refuse a schedule in which an
  interval or a subscription has a `priceStatus`. It MUST NOT drop the status, nor export
  the rest alone. Reported at the first such `priceStatus`, intervals first.
- **ETP-SEM-063 UNRANKED_PRICE_SOURCE.** When price index snapshots of several
  sources are combined (Section 6.5.6), the consumer MUST have ranked the
  `source.id` of each. It refuses the snapshots otherwise. Reported at the
  `/source/id` that is not ranked.
- **ETP-SEM-064 PRICE_SOURCE_AUTHORITY_CHANGED.** Price index snapshots read together
  that have the same `source.id` MUST have the same `source.authority`. The
  consumer refuses them otherwise. Reported at the `/source/authority` that differs.
- **ETP-SEM-065 DISPUTED_PRICE.** An interval or a subscription rests on a conflict
  of `priceIndexConflicts` when one of its `indexValues` is of that index and their
  spans overlap. A consumer that bills a schedule, or exports it as a tariff whose prices are
  final, MUST refuse one that rests on a conflict whose `settledBy` is `RANK` or
  absent, unless its own caller has accepted disputed prices, and MUST report every
  other conflict that a price rests on. Reported at the entry of `priceIndexConflicts`.
- **ETP-SEM-066 UNFOLLOWED_RANKED_INDEX.** When a consumer ranks the sources of an index
  apart (Section 6.5.6), a `priceFormula` of one of the plans MUST follow that index. The
  consumer refuses the request otherwise, and does not fall back to its default ranking. Reported at the
  ranking.
- **ETP-SEM-070 EMPTY_PRICE_OBSERVATION.** In a price index snapshot, the `start`
  of every observation MUST be earlier than its `end`, as instants. Reported at the
  observation.
- **ETP-SEM-071 PRICE_OBSERVATIONS_OVERLAP.** In a price index snapshot,
  observations MUST be sorted by `start`, and none starts before an earlier one
  ends; an observation stated twice is an overlap. The same holds for a list of
  observations taken from several snapshots: a consumer chooses one price per
  instant (Section 6.5.4) before it reads the list, and refuses it otherwise. That
  choice is made between snapshots: a consumer MUST refuse a snapshot that breaks
  this rule or ETP-SEM-070, and not choose inside it. Reported at the later
  observation.
- **ETP-SEM-072 INCOMPLETE_PRICE_MEAN.** A consumer MUST NOT give a mean price to a
  span that known prices do not cover entirely (Section 6.7).
- **ETP-SEM-073 INCOMPATIBLE_PRICES.** Prices averaged together MUST be of one
  index, with one definition, member for member. The consumer refuses them otherwise
  and converts none by itself.
- **ETP-SEM-074 UNSTATED_ROUNDING.** A consumer MUST refuse a mean that no finite
  decimal writes, unless its caller states a number of fractional digits.
- **ETP-SEM-075 REPEATED_INDEX_TERM.** In the `terms` of a `priceFormula`, no two
  entries have the same `indexId`: a producer adds their factors. Reported at the
  `indexId` of each later entry.
- **ETP-SEM-076 CONTRADICTORY_PRICE_BOUNDS.** When a `priceFormula` has both, its
  `minimum` MUST NOT be numerically greater than its `maximum`. Reported at the
  `minimum`.
- **ETP-SEM-077 INDEX_MISMATCH.** An index that a `priceFormula` reads MUST have the
  `currency` and the `priceBasis` of the plan, and the unit of the price: `KWH` or `MWH`
  for an energy dimension, the `period` of the component for a `SUBSCRIPTION`. The
  consumer refuses the request otherwise (Section 4.7.3). Reported at the member of the
  snapshot's `/index` that differs.
- **ETP-SEM-078 UNLISTED_PRICE_INDEX_SNAPSHOT.** In a resolved schedule, every
  `snapshotId` of an `indexValues` or of a `priceIndexConflicts` MUST be in `priceIndexSnapshotIds`, which MUST be
  present when a gap has the reason `MISSING_INDEX_VALUE`. Reported at the `snapshotId`,
  or at the gap.
- **ETP-SEM-079 UNSTATED_PRICE_USE_INSTANT.** A consumer MUST NOT price a plan with an
  index value that has an `expiresAt` unless it states the instant it uses the value
  at (Section 4.7.3), nor take the planning view without it. Reported at the snapshot's
  `/expiresAt`, or at the request.
- **ETP-SEM-080 SCHEDULE_LOCAL_TIME_MISMATCH.** In a resolved schedule, every zoned
  date-time MUST name the schedule's `timeZone` and have the offset of that zone at
  the instant it denotes. The `date` and `startTime` of an interval MUST be the local
  date and time, to the minute, of its `start`, and its `endTime` the local time, on
  the same `date`, that the last minute before its `end` leads to (Section 7.5).
  Reported at each zoned date-time, `date`, `startTime` or `endTime` that disagrees. Not
  checked for a `timeZone` that breaks ETP-SEM-003.
- **ETP-SEM-090 CONTRACT_RANGE.** A contract used with a plan MUST hold at one instant
  at least, and at none before its `commencement`. Its bounds are read in the plan's
  zone (Section 5.1). Reported at the contract's `/effective`, or at its `from`.
- **ETP-SEM-091 CONTRACT_REVISION_ORDER.** Each entry of a contract's `revisions` MUST
  start after the parameters that it replaces, and before the end of the contract
  (Section 5.1). Reported at the entry's `from`.
- **ETP-SEM-092 EMPTY_CONTRACT_AGE.** When a `contractAge` condition has both bounds,
  `to` MUST be a greater age than `from`, one year being twelve months. Reported at the
  condition.
- **ETP-SEM-093 OVERLAPPING_CONTRACT_WINDOWS.** In the `offPeakWindows` of a contract,
  and in each list of its `timeBands`, no two windows share a local time of a date they
  both hold on, in any year. Windows that only meet do not overlap. Reported at each
  window that overlaps an earlier one.
- **ETP-SEM-094 UNDECLARED_TIME_BAND.** Every `conditions.namedTimeBand` MUST equal the
  `id` of an entry of `contractTimeBands`. Reported at the condition.
- **ETP-SEM-095 DUPLICATE_CONTRACT_DECLARATION.** No two entries of `contractTimeBands`
  have the same `id`, nor two of `contractOptions`. Reported at the `id` of each later entry.
- **ETP-SEM-096 UNDECLARED_CONTRACT_OPTION.** Every `conditions.contractOption` MUST name
  the `id` of an entry of `contractOptions` as its `optionId`, and one of the `values` of
  that entry as its `value`. Reported at the condition.
- **ETP-SEM-097 UNKNOWN_CONTRACT_CHOICE.** When a contract is used with a plan, each member
  of its `options`, in `parameters` and in every revision, whose name is the `id` of an entry
  of the plan's `contractOptions` MUST be one of the `values` of that entry. Reported at the
  member.

## 14. Security and privacy considerations

A contract, combined with a delivery point, is personal data (Section 5);
plans, snapshots and public holiday calendars are public, within the licence of
each source. A consumer MUST validate a document against
its schema and Section 13 before use, and SHOULD bound the periods it resolves.

## 15. Conformance

A **conforming document** validates against its schema and violates no
**document** rule of Section 13. A **conforming consumer** refuses
non-conforming documents, applies the **use** rules and, when it resolves
plans, follows Sections 6.3 to 6.5, 7 and 8.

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
| Price of energy injected into the grid      | Absent                                               | `FEED_IN_ENERGY`, refused by the exporter                 | OETM only         |
| Session fee, time, parking time             | Flat, time and parking-time dimensions               | Not in core                                               | Profile (Annex A) |
| Standing subscription charge                | Absent                                               | `SUBSCRIPTION` per day, month, quarter, half-year or year | OETM only         |
| Time-of-day restriction                     | Start and end time in the location's zone            | `timeWindows` in the plan's zone, `24:00` allowed         | Retained          |
| Day-of-week restriction                     | Days of the week in the location's zone              | `daysOfWeek` on the local date in the plan's zone         | Retained          |
| Date restrictions                           | Present                                              | Versions; `yearlyPeriods` for a yearly season; see #87    | Generalized       |
| Energy, power, current, duration thresholds | Present, within a session                            | Absent; `consumptionTiers` count a longer period          | Not supported     |
| Price of subscribed or peak power           | Absent                                               | `CAPACITY` and `DEMAND`                                   | OETM only         |
| Reservation restriction                     | Present                                              | Absent                                                    | Profile (Annex A) |
| Public holidays                             | Absent                                               | `publicHoliday` on a named public holiday calendar        | OETM only         |
| Categorical calendar (Tempo colour)         | Absent                                               | `calendarReferences` and `calendarValue`                  | OETM only         |
| Price that follows an index                 | Absent                                               | `priceFormula`; the exporter writes the observed values   | OETM only         |
| Contract-defined hours                      | Absent                                               | `contractTimeBand`, `namedTimeBand`, contract windows     | OETM only         |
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

| Dimension         | Intended meaning                                               |
| ----------------- | -------------------------------------------------------------- |
| `FLAT`            | A fixed amount per occurrence (per session in the EV profile). |
| `TIME`            | A price per unit of elapsed time while a service is used.      |
| `REACTIVE_ENERGY` | A price per kvarh of reactive energy beyond an allowance.      |

## Annex D. Prices derived from an index: an example (non-normative)

A supplier sells at the day-ahead price plus 2 %, plus 0.01 EUR/kWh. The plan
holds the formula (Section 4.7.3):

```json
{
  "dimension": "ENERGY",
  "priceFormula": {
    "constant": "0.01",
    "terms": [{ "indexId": "day-ahead-fr", "factor": "1.02" }]
  }
}
```

A snapshot of `day-ahead-fr`, in euros per MWh, states `85.40` from 12:00 to 12:15
(Section 6.5). The resolved price is 0.01 + 1.02 × 85.40 / 1000 = `0.0971080`, and the
contribution of the interval names the value and the snapshot:

```json
{
  "groupId": "energy",
  "elementId": "energy",
  "price": "0.0971080",
  "indexValues": [{ "indexId": "day-ahead-fr", "value": "85.40", "snapshotId": "…" }]
}
```

The schedule also lists every snapshot it was resolved from, in `priceIndexSnapshotIds`.
Nobody has to know how the market sets its price, and a schedule of the past is computed
again from the plan and these snapshots.

## Annex E. Open questions

| #    | Question                                                                                                                                                    |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #283 | How is a price stated that is set again from an index on each anniversary of a contract?                                                                    |
| #281 | From which source does a consumer obtain the off-peak windows of a delivery point?                                                                          |
| #84  | How is a levy set as a percentage of another charge represented, such as the French CTA on the fixed network charge? In 0.1 a plan carries its amount only. |
| #238 | How are several subscribed powers, one per time class, priced?                                                                                              |
| #239 | How is a charge for exceeding the subscribed power stated?                                                                                                  |
| #240 | May a tier bound depend on a quantity of the contract?                                                                                                      |
| #241 | Do consumption tiers apply to injected energy?                                                                                                              |
| #22  | Content-addressed identifiers beyond version hashes.                                                                                                        |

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
