# MyElectricalData offers → OETM 0.1 mapping

Status: implemented by `src/importers/myelectricaldata/`. It reads every offer type of the public
catalogue, and applies the rules the answer gives in `offer_rules`. Without a rule, it refuses the
offers with a price for announced peak days, and the night offers whose hours the caller does not
state.
Gaps: [docs/research/gaps/myelectricaldata.md](../research/gaps/myelectricaldata.md).
Qualification of the source:
[qualification.json](../../conformance/qualifications/myelectricaldata/qualification.json).

## Source

|                         |                                                                                                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project                 | https://github.com/MyElectricalData/myelectricaldata_new                                                                                                                                                                  |
| Rows pinned at          | `79eeddfab30b2e38928af9718ffa6d99f64cddaa` (2026-12-29): the fields of a row and what they mean                                                                                                                           |
| `conventions` pinned at | `a9dad2f1a21c992695d9dce86b7bbbaa2238dfd1` (2026-12-30): the member added beside `data`                                                                                                                                   |
| `offer_rules` pinned at | `0b9a6157453c6a5a6cb6d171b9b1cec5941d2bc7` (2027-01-02): `offer_rules` beside `data`, `missing_prices` in the rows                                                                                                        |
| Input format            | The JSON answer of `GET /api/energy/offers`, `{ success, conventions, offer_rules, data: [offer, …] }`; `?include_history=true` adds the past rows                                                                        |
| Code licence            | Apache-2.0 (`LICENSE`)                                                                                                                                                                                                    |
| Data licence            | CC BY 4.0 since 2026-12-31 ([`LICENSE-DATA.md`](https://github.com/MyElectricalData/myelectricaldata_new/blob/eef8678a194de3dc2562aaf1a0811f5af97c7ed7/LICENSE-DATA.md)). See [Licence of the data](#licence-of-the-data) |
| Format id               | `myelectricaldata/energy-offers` (`MYELECTRICALDATA_OFFERS_FORMAT`)                                                                                                                                                       |

`importMyElectricalDataOffer(answer, key, options)` reads one offer at one subscribed power from the
already parsed answer. It does no I/O, runs no upstream code, and no catalogue data is copied here.

### Licence of the data

Since 2026-12-31 the prices, subscriptions, validity dates and offer descriptions of the public
catalogue, past rows included, are under CC BY 4.0. A reuse names MyElectricalData with a link to
https://www.myelectricaldata.fr, names the licence and says when the data was changed. An imported
plan is such a change.

The licence covers only the rights MyElectricalData holds. It gives no guarantee for the rights of the
suppliers, and says that EDF declares no licence for the price lists of the regulated tariffs. It
excludes the documents, marketing texts, brands and logos of the suppliers.

The answer itself does not state the licence, so the importer does not assume it: pass
`licence: 'CC-BY-4.0'` for an answer of the public catalogue.

## Inputs besides the answer

| Input                                                         | Req. | Rule                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key.providerId`, `key.name`, `key.offerType`, `key.powerKva` | yes  | Select the rows; every row that matches is one version. An incomplete key is `INVALID_OFFER_KEY`, no matching row is `MISSING_OFFER`.                                                                                                                                                                                                                                                        |
| `key.formerNames`                                             | no   | Earlier names of the same offer. See [Renamed offers](#renamed-offers).                                                                                                                                                                                                                                                                                                                      |
| `provider`                                                    | no   | The supplier (RFC §4.1) without its `id`, which is the key's `providerId`. The rows give only that id; `GET /api/energy/providers` gives `name`, `website` and `logo_url` (`logo` here, left out when null), and nothing of the company behind the brand. Without it `plan.provider` is unset, with the `ASSUMPTION` `PROVIDER_NAME_NOT_STATED`. Anything else is `INVALID_PROVIDER_OPTION`. |
| `weekendScope`                                                | no   | Offers with a weekend price only: on which days it applies. See [Weekend prices](#weekend-prices) and [Offer rules](#offer-rules). Anything else is `INVALID_WEEKEND_SCOPE_OPTION`.                                                                                                                                                                                                          |
| `offPeakHours`                                                | no   | `'CONTRACT'`, or the off-peak windows the supplier sets. Required for an `HC_NUIT_WEEKEND` offer without a rule, accepted where a [rule](#offer-rules) has `off_peak`. Anything else is `INVALID_OFF_PEAK_HOURS_OPTION`.                                                                                                                                                                     |
| `licence`                                                     | no   | Terms of the data, `'CC-BY-4.0'` for the public catalogue. Without it the plan states that none is known.                                                                                                                                                                                                                                                                                    |
| `uri`, `retrievedAt`                                          | no   | Copied to `provenance` once checked.                                                                                                                                                                                                                                                                                                                                                         |

## Field mapping

| Upstream                                                                                                                                 | OETM 0.1                                                                                         | Notes                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `provider_id`, `name`, `offer_type`, `power_kva`                                                                                         | `plan.id`, `provenance.sourceId`                                                                 | `<provider_id>/<name>/<offer_type>/<power>kVA`, each part percent-encoded.                                            |
| `name`                                                                                                                                   | `plan.name`                                                                                      |                                                                                                                       |
| `power_kva`                                                                                                                              | `parameters.subscribedPowerKva` of each version and of the contract                              |                                                                                                                       |
| `valid_from`, `valid_to`                                                                                                                 | `versions[].effective`                                                                           | See [Validity](#validity).                                                                                            |
| `subscription_price`                                                                                                                     | group `subscription-group`, `SUBSCRIPTION`, `period: MONTH`                                      | Proration is not stated.                                                                                              |
| `base_price`                                                                                                                             | group `energy-group`, element `energy`                                                           |                                                                                                                       |
| `hc_price`, `hp_price`                                                                                                                   | elements `energy-off-peak`, `energy-peak`, by contract time band                                 | The hours come from `Contract.parameters.offPeakWindows`: `ASSUMPTION` `CONTRACT_TIME_BANDS`.                         |
| `tempo_<colour>_hc`, `tempo_<colour>_hp`                                                                                                 | elements `energy-<colour>-off-peak`, `energy-<colour>-peak`, by value of the `FR_TEMPO` calendar | See [Tempo](#tempo).                                                                                                  |
| `base_price`, `base_price_weekend`; `hc_price_weekend`, `hp_price_weekend`                                                               | elements `energy-weekday…`, `energy-weekend…`, by `daysOfWeek`                                   | See [Weekend prices](#weekend-prices).                                                                                |
| `hc_price_<season>`, `hp_price_<season>`                                                                                                 | elements `energy-<season>…`, by `yearlyPeriods`; for Option Flex, by day type                    | See [Seasons](#seasons) and [Option Flex](#option-flex).                                                              |
| `ejp_normal`, `ejp_peak`                                                                                                                 | elements by value of the `FR_EJP` calendar                                                       | See [EJP](#ejp).                                                                                                      |
| `peak_day_price`                                                                                                                         | element `…-peak-day-peak`, by value of a calendar of the offer                                   | With a rule only, see [Peak days](#peak-days). Otherwise refused, `PEAK_DAYS_NOT_STATED`.                             |
| `hc_schedules`                                                                                                                           | —                                                                                                | Set: refused, `OFFER_HOURS`. No row set it on 2026-12-29.                                                             |
| `missing_prices`                                                                                                                         | —                                                                                                | Reported, `MISSING_PRICES_STATED`. See [Offers known to be incomplete](#offers-known-to-be-incomplete).               |
| `id`, `name`, `description`, `offer_url`, `price_updated_at`, `created_at`, `is_active`, `source_url`, `source_read_on`, `source_sha256` | extension `MYELECTRICALDATA_EXTENSION`, per version                                              | Verbatim, not required. `is_active` is not read: past rows carry `true` too. See [Source document](#source-document). |
| Any other non-null field                                                                                                                 | —                                                                                                | Refused, `UNEXPECTED_FIELD`: a price of another offer type, or a field added since the pin.                           |

Prices are decimal strings and are kept digit for digit. A JSON number, a sign, an exponent or a
missing price is refused.

### Source document

`source_url`, `source_read_on` and `source_sha256` name the document a row was read from, the day it
was read (Paris date, no time) and its SHA-256. They are in the public answer since 2026-12-31, but
not in the pinned revision, and are `null` when unknown: 187 of 4,622 rows had them that day, mostly
Tarif Bleu and Tempo. A set value must be an absolute URI, a real
`YYYY-MM-DD` date and 64 lowercase hexadecimal digits, or the import is refused
(`MALFORMED_FIELD`). The hash is what the source asserts: the importer does not fetch the document, so
it proves nothing until someone downloads it and compares. They stay in the extension, one set per version: `plan.provenance` describes
the answer, has no hash, and is one for the whole plan (#95).

### Stated conventions

Since [`a9dad2f`](https://github.com/MyElectricalData/myelectricaldata_new/commit/a9dad2f1a21c992695d9dce86b7bbbaa2238dfd1)
the answer has a `conventions` member beside `data`, which this mapping reads at that revision and not
at the one of the rows. The importer compares it with what it applies:

| `conventions`                                 | Applied                |
| --------------------------------------------- | ---------------------- |
| `currency`                                    | `EUR`                  |
| `price_basis`                                 | `TAX_INCLUDED`         |
| `subscription_price_period`                   | `MONTH`                |
| `energy_price_unit`                           | `kWh`                  |
| `time_zone`                                   | `Europe/Paris`         |
| `tempo.day_starts_at`, `tempo.off_peak_hours` | `06:00`, `22:00-06:00` |

These are declarations of the catalogue about all its rows. `price_basis: TAX_INCLUDED` says how the
maintainer means the prices, not that each offer was checked against its supplier's price list.

What the answer states is no longer reported as an assumption. Another value, or a convention the
importer does not know, is refused with `UNSUPPORTED_CONVENTION`, since it may change what a price
means. `tempo` is read for a Tempo offer only. An answer without `conventions`, or a `null` one, is
read as below.

### Context the format fixes

An answer without `conventions` does not state these; the format does
([ADR 0004](../adr/0004-importer-policy-for-unstated-context.md)). Each is an `ASSUMPTION`.

| Context     | Value          | Upstream                                                                                                                                                                                                |
| ----------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time zone   | `Europe/Paris` | [`offer_grids.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/services/offer_grids.py) dates a price list at midnight in Paris |
| Currency    | `EUR`          | [`energy_provider.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/models/energy_provider.py): €/month and €/kWh                |
| Price basis | `TAX_INCLUDED` | [offers guide](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/docs/server-mode/offers/README.md): every price is TTC                            |

### Validity

A row starts at midnight in Paris and ends at 23:59:59, the last second of its last day, so
`effective.to` is the next day. Two other cases occur:

- a row that ends when it starts never applied: it is a correction to ignore, as the maintainer
  [confirmed](https://github.com/MyElectricalData/myelectricaldata_new/issues/295#issuecomment-8217643504).
  It gives no version, with the `ASSUMPTION` `ROW_NEVER_EFFECTIVE`. A row that ends before it starts
  is refused (`MALFORMED_FIELD`);
- a row opened or closed during a day: the time is that of an edit of the database, not one at
  which the supplier says its price changes, so only the whole days are kept and the result is `PARTIAL` with `EFFECTIVE_DATES`.

An offer with no whole day left is refused (`NO_EFFECTIVE_VERSION`), and so are rows that overlap
(`OVERLAPPING_VERSIONS`). A period no row covers stays a gap at resolution.

### Offer rules

Since [`0b9a615`](https://github.com/MyElectricalData/myelectricaldata_new/blob/0b9a6157453c6a5a6cb6d171b9b1cec5941d2bc7/docs/server-mode/offers/README.md#r%C3%A8gles-propres-%C3%A0-certaines-offres)
the answer has `offer_rules` beside `data`: for some offers, when each price applies, with the
documents that prove it. A rule is found by `provider_id`, `offer_type` and `name`, and holds for
every power. An offer without an entry is read by its type, as the sections below say: no entry means
that nothing was checked, not that the offer has no rule.

| Member                                | Plan                                                                                                                                                                                                             |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seasons`                             | `yearlyPeriods`. The last day is included upstream, and excluded in the plan                                                                                                                                     |
| `reduced_days.weekdays`               | Elements `…-weekend`, by `daysOfWeek`, at the price `price_fields` names, all day long                                                                                                                           |
| `reduced_days.public_holidays`        | `true`: elements `…-holiday`, and `publicHolidayCalendarId: 'FR'`, the 11 national holidays; `weekendScope` may name another calendar. `null`: `PARTIAL`, `WEEKEND_SCOPE_NOT_STATED`, unless `weekendScope` says |
| `reduced_days.chosen_weekday_options` | A `contractOptions` entry `REDUCED_WEEKDAY`; the contract gives the choice in `options` (`ASSUMPTION` `CONTRACT_OPTION`)                                                                                         |
| `off_peak.hours_source`               | `OFFER`: `timeWindows` from the rule. `METER` and `METER_BY_DEFAULT`: those of the contract. `null`: those of the contract, `PARTIAL`, `OFF_PEAK_HOURS_NOT_STATED`, unless `offPeakHours` says                   |
| `day_types`                           | Option Flex: the calendar `FR_ZEN_FLEX`, with the price fields the rule names. Still `PARTIAL`, `BONUS_DAY_REWARD_NOT_STATED`                                                                                    |
| `peak_days`                           | See [Peak days](#peak-days) and [EJP](#ejp)                                                                                                                                                                      |
| `valid_from`, `valid_to`              | Both included. Each row takes the rule whose dates hold it; a rule that changes within a row is refused, `RULE_CHANGES_WITHIN_ROW`                                                                               |
| `sources`                             | The whole entry is in the extension, `offerRules`                                                                                                                                                                |

The order is the one upstream sets: day type, reduced day, off-peak hours, peak days. What a rule
states is no longer an assumption. Three cases are reported:

- the rule was read after the prices of a closed row stopped. Upstream applies it to them without a
  check, and so does the plan: `ASSUMPTION` `RULE_NOT_VERIFIED_FOR_PAST_ROWS`;
- the rule has a member this importer does not know. Upstream asks readers to ignore it and will
  announce those that change a price; the plan is `PARTIAL`, `UNKNOWN_RULE_MEMBER`, until the importer
  reads it;
- a block is not what the price fields of the row need. The import is refused: `MALFORMED_FIELD`,
  `UNSUPPORTED_OFFER_RULE`, `REDUCED_PRICE_NOT_STATED`, or `RULE_CONTRADICTS_ROW`, for a price of the
  row that the rule never applies, for instance.

An option that contradicts the rule is refused too, `OPTION_CONTRADICTS_RULE`. So are two rules of one
offer that let the customer choose between different weekdays, or define its peak days differently:
a plan declares these once for all its versions (`INCOMPATIBLE_RULES`).

### Peak days

Enercoop's FlexiWatt with "Pointe Mobile" has a dearer price on days announced in advance. Its rule
applies `peak_day_price` to the peak hours of such a day (`PEAK_HOURS`). A peak day that falls on a
weekend or a public holiday stays at the reduced price.

The supplier publishes no list of these days, which the rule says with `calendar: null`. The plan
refers to a calendar of the offer, `<provider_id>/<name>/PEAK_DAYS`, with the values `NORMAL` and
`PEAK` and days that start at midnight: `ASSUMPTION` `PEAK_DAYS_NOT_PUBLISHED`. The caller supplies the
days as calendar observations. A day without one is a gap in its peak hours, never a normal day: the
group is `FIRST_MATCH`, with the elements that read no calendar first. The
limits the rule gives, 15 days a year and 3 in a row, are in the extension and change no price. A rule
that limits such days to a part of the year (`period`) is refused, `UNSUPPORTED_OFFER_RULE`: none does
yet, and the peak price would apply all year.

### Renamed offers

The catalogue has no offer id that survives a new name: the EDF Tempo rows were named "Tarif Bleu"
until August 2026 and are named "Tempo" since. The importer never merges two names by itself. The
caller lists the earlier ones in `key.formerNames`: the rows then form one plan, with the
`ASSUMPTION` `FORMER_NAME_FROM_CALLER`, the id of the current name, and the name of each row in the
extension. Without it, a Tempo offer whose supplier has rows under another name at the same power
says so with `OTHER_TEMPO_NAMES`. A former name without a row is `FORMER_NAME_NOT_FOUND`.

### Offers known to be incomplete

A row can name the prices of the offer that the catalogue leaves out, as in
`"missing_prices": ["super_off_peak"]`. The importer reports them as `MISSING_DATA`
`MISSING_PRICES_STATED`: the plan is `PARTIAL` and must not be used for billing. Anything but a list of
lowercase names is refused (`MALFORMED_FIELD`). Since 2027-01-02 the public answer has it on the rows
of TotalEnergies' Charge'Heures.

In an answer without the field, the importer knows Charge'Heures by its name and reports
`KNOWN_MISSING_PRICE`, with the same effect. Another offer with the same defect is not recognised
until its rows say so (GAP-001).

### Tempo

The rows give six prices and no hours. MyElectricalData itself prices off-peak from 22:00 to 06:00
and starts the Tempo day at 06:00
([`home_assistant.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/services/exporters/home_assistant.py)); the importer does
the same, and says so with `TEMPO_HOURS_FROM_FORMAT` unless `conventions` states these hours. Resolving the plan needs the day colours as
calendar observations; a missing colour is a gap, never a blue day.

### Weekend prices

This section and the next ones are about an offer without a [rule](#offer-rules).

`BASE_WEEKEND`, `HC_WEEKEND` and `HC_NUIT_WEEKEND` rows state no days. MyElectricalData applies the
weekend prices on Saturday and Sunday
([`home_assistant.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/services/exporters/home_assistant.py)):
`ASSUMPTION` `WEEKEND_DAYS_FROM_FORMAT`. Several suppliers also apply them on public holidays, or on
a weekday the customer chooses, and nothing in a row says so. The plan is therefore `PARTIAL`, with
`MISSING_DATA` `WEEKEND_SCOPE_NOT_STATED`: a holiday that falls on a weekday is priced as a weekday.

A caller who has read the terms of the offer states them with `weekendScope`, and the loss becomes
the `ASSUMPTION` `WEEKEND_SCOPE_FROM_CALLER`:

| `weekendScope` | no | Offers with a weekend price only: on which days it applies. See [Weekend prices](#weekend-prices) and [Offer rules](#offer-rules). Anything else is `INVALID_WEEKEND_SCOPE_OPTION`. |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `{ days: 'SATURDAY_SUNDAY_HOLIDAYS', publicHolidayCalendarId: 'FR' }` | Saturday, Sunday and the holidays of that calendar; elements `energy-holiday…` |
| `{ days: 'SATURDAY_SUNDAY' }` | Saturday and Sunday; a public holiday is priced like any other day |
| absent | Saturday and Sunday, with the loss above |

Another shape, an unknown member included, is refused: a misspelt calendar must not read as "no
holiday". The option holds for every version of the plan, so the terms have to be the same over its
whole history.

Resolving a plan that names a calendar needs its dates: see
[public-holidays.md](public-holidays.md), which also says which calendar French suppliers mean.
Without a rule, this importer does not carry a weekday chosen by the customer. Never use the option
for such an offer, EDF's Zen Week-End Plus for one: it would hide that the chosen day is missing.

When both weekend prices are the same, one element covers the whole weekend and needs no hours.
Otherwise, and on weekdays, the peak and off-peak hours depend on the type:

- `HC_WEEKEND`: those of the meter, from the contract, as the maintainer
  [says](https://github.com/MyElectricalData/myelectricaldata_new/issues/295#issuecomment-8217643504)
  of EDF's Zen Week-End.
- `HC_NUIT_WEEKEND`: the type covers offers with different rules, and nothing in a row tells them
  apart. Enercoop's FlexiWatt Nuit & Week-end is off-peak from 23:00 to 06:00 whatever the meter
  says; OHM's offer follows the meter by default. The caller states the rule of the offer with
  `offPeakHours`, and the plan says so with the `ASSUMPTION` `OFF_PEAK_HOURS_FROM_CALLER`:
  `[{ start: '23:00', end: '06:00' }]` puts these hours in the plan, whatever the contract holds;
  `'CONTRACT'` leaves them to the contract. Without it the import is refused, `MISSING_DATA`
  `OFFER_HOURS_NOT_STATED`: hours of the meter would give wrong prices.

### Seasons

`SEASONAL` rows have winter and summer prices and no dates. MyElectricalData takes November to March
as winter and April to October as summer
([`seasonal.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/services/offers/seasonal.py)), which
become `yearlyPeriods`: `ASSUMPTION` `SEASON_DATES_FROM_FORMAT`. No new row is needed for the next
year.

When peak and off-peak prices differ, the hours come from the contract, the same every day. Some
offers set their own hours, by season, or make weekends off-peak, and the rows do not say which: the
plan is `PARTIAL` with `MISSING_DATA` `SEASONAL_HOURS_NOT_STATED`.

### Option Flex

EDF's Option Flex has announced day types, not seasons, but the catalogue files its prices under the
season names of a `SEASONAL` row. The importer follows MyElectricalData, which knows the option by
its name and reads the set with the dearer peak price as that of the "Sobriété" days, with peak hours
from 08:00 to 13:00 and from 18:00 to 20:00 every day
([`home_assistant.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/services/exporters/home_assistant.py),
[`tariff.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/services/exporters/tariff.py)):
`ASSUMPTION` `ZEN_FLEX_DAYS_FROM_FORMAT`. Two sets with the same peak price are refused
(`AMBIGUOUS_DAY_TYPES`).

The day types are the values `ECO`, `SOBRIETE` and `BONUS` of a calendar `FR_ZEN_FLEX`. A `BONUS`
day has the "Éco" prices, and what else it gives is not in the rows: `PARTIAL`, `MISSING_DATA`
`BONUS_DAY_REWARD_NOT_STATED`. This reading is provisional: the maintainer also confirmed that some
past rows link to the wrong document, with prices still to check. No provider of these days exists here; the caller supplies them as
calendar observations.

### EJP

`EJP` rows give a normal and a peak price, without hours. The regulated tariff that the type names
sets them: the peak price holds on 22 days, from 07:00 to 01:00 the next day
([CRE, deliberation 2026-147, annex B](https://www.cre.fr/fileadmin/Documents/Deliberations/2026/260715_2026-147_TRVE_Annexe_B.pdf)).
The plan uses the calendar `FR_EJP`, whose day starts at 07:00, with the values `NORMAL` and `PEAK`:
`ASSUMPTION` `EJP_HOURS_FROM_REGULATED_TARIFF`.

With a rule, the plan also has the season, from 1 November to 31 March, and follows
[edf-ejp.md](../research/edf-ejp.md#writing-the-plan): only 07:00 to 01:00 in the season reads the
calendar, and the hour after midnight belongs to the day before, so the peak of 31 March ends on 1 April
at 01:00. Other hours, or a rule without a season, are refused (`UNSUPPORTED_OFFER_RULE`). `FR_EJP` names
the days of EDF: it is used when the supplier is EDF and the rule points to upstream's list of them
(`/api/ejp/days`). Any other rule gets a calendar of the offer, `<provider_id>/<name>/PEAK_DAYS`, with
`PEAK_DAYS_NOT_PUBLISHED`. Without a rule, the season is not known: each day needs an observation.

This is the one place where the importer does not
follow MyElectricalData, whose simulator applies the peak price from midnight to midnight
([`ejp.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/services/offers/ejp.py)).

## Offer types

Offers of the public catalogue on 2027-01-02, history included (5,106 rows, 2,739 offers at one
power, 15 rules), imported without options:

| `offer_type`            | Offers | `LOSSLESS` | `PARTIAL` | `UNSUPPORTED` (no whole day) |
| ----------------------- | ------ | ---------- | --------- | ---------------------------- |
| `BASE`                  | 1,147  | 1,118      | 20        | 9                            |
| `HC_HP`                 | 1,190  | 1,132      | 50        | 8                            |
| `TEMPO`                 | 15     | 15         | 0         | 0                            |
| `SEASONAL`              | 262    | 108        | 137       | 17                           |
| `SEASONAL`, Option Flex | 8      | 0          | 8         | 0                            |
| `HC_NUIT_WEEKEND`       | 70     | 36         | 34        | 0                            |
| `BASE_WEEKEND`          | 26     | 26         | 0         | 0                            |
| `HC_WEEKEND`            | 16     | 16         | 0         | 0                            |
| `EJP`                   | 5      | 5          | 0         | 0                            |

The same answer without its `offer_rules` gives 2,306 `LOSSLESS` offers instead of 2,456, and 140
refusals instead of 34. What stays `PARTIAL` for want of a rule is the public holidays of OHM's
"Week-end" (34 offers) and the off-peak hours of seasonal offers. A type
unknown to the importer is refused with `UNSUPPORTED_OFFER_TYPE`.

`LOSSLESS` means the plan says what the rows say. It does not show that the rows match the
supplier's price list, nor that they hold every condition of the offer (GAP-001, GAP-002).

## Tests

- `tests/importers/myelectricaldata.test.ts` and `conformance/sources/myelectricaldata/`, on a
  synthetic answer with invented prices.
- `tests/integration/myelectricaldata-release.test.ts`, gated by `MYELECTRICALDATA_OFFERS_JSON`:
  every offer of a downloaded answer gives a valid plan, contract and report or a documented refusal,
  and `conventions` removes only the assumptions it states. It passed on
  the public answer of 2027-01-02, which held `conventions`, `offer_rules` and `missing_prices`.
