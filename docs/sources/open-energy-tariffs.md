# open-energy-tariffs → OETM 0.1 mapping

Status: implemented by `src/importers/open-energy-tariffs/` (issue #64).
Gaps: [docs/research/gaps/open-energy-tariffs.md](../research/gaps/open-energy-tariffs.md).
Prior survey: [docs/research/open-energy-tariffs.md](../research/open-energy-tariffs.md)
(revision `0fcb9f1`).

## Source

|                 |                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository      | https://github.com/botts7/open-energy-tariffs                                                                                                                                                                                                                                                                                                                                      |
| Pinned revision | `c10e49107b6306892910919bbe4552df1d748a49` (2027-01-02), no tag or release                                                                                                                                                                                                                                                                                                         |
| Input format    | One JSON entry per plan under `tariffs/<CC>/…`, canonical schema v1 `schema/v1/tariff.schema.json` (`meta.schemaVersion: "1"`). Since `2c18d5b` the schema has a third `tariff.kind`, `daytype` ([PR 95](https://github.com/botts7/open-energy-tariffs/pull/95)); `flat` and `tou` are unchanged. A fourth, `indexed`, came on 2027-01-02 (see [Indexed prices](#indexed-prices)). |
| Size at the pin | 19,081 entries in 72 country directories, 35 currencies; 17,369 AU (AER CDR), 322 US (OpenEI URDB)                                                                                                                                                                                                                                                                                 |
| Code licence    | MIT text with an appended data note; GitHub reports `NOASSERTION` (LICENSE:23-28)                                                                                                                                                                                                                                                                                                  |
| Data licence    | Per entry, `meta.license`: `CC0-1.0` (351), `CC-BY-4.0` (114), `other` (18,616)                                                                                                                                                                                                                                                                                                    |
| Format id       | `open-energy-tariffs/v1` (`OPEN_ENERGY_TARIFFS_V1_FORMAT`)                                                                                                                                                                                                                                                                                                                         |

The importer reads one already-parsed entry (`importOpenEnergyTariffsEntry`).
It does no I/O, runs no upstream code and copies no catalogue data. Upstream's
own semantics are read from the schema and, where the schema is silent, from
the SDK (`packages/sdk-js/cost.mjs`, `daytype.mjs`, `index.mjs`).

## Inputs besides the entry

| Option               | Req.                         | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `priceBasis`         | if `meta.taxBasis` is absent | Whether rates include taxes. Without either the result is `UNSUPPORTED`, `MISSING_DATA` `PRICE_BASIS_NOT_STATED`. Read from the option, an `ASSUMPTION` `PRICE_BASIS_FROM_CALLER` records it, which does not lower the status. An option that contradicts the entry is refused, `MISSING_DATA` `PRICE_BASIS_CONFLICT` ([ADR 0004](../adr/0004-importer-policy-for-unstated-context.md)): to import the whole catalogue, pass it only for the entries without `meta.taxBasis`. |
| `providerRecord`     | no                           | The parsed `providers/<CC>/<slug>.json` that `meta.providerId` names: the company and the mix of everything it sells. Read it at the same `revision` as the entry. A record of another provider, or one that breaks the upstream schema, is refused: `UNSUPPORTED`, `UNMAPPED_FIELD` `INVALID_IMPORT_OPTION`.                                                                                                                                                                 |
| `revision`           | no                           | Catalogue commit SHA; goes to `provenance.notes` and, through `openEnergyTariffsReportSource(entry, revision)`, to the report's `source.revision`.                                                                                                                                                                                                                                                                                                                            |
| `uri`, `retrievedAt` | no                           | Copied to `provenance`. A `uri` that is not an absolute URI, a `retrievedAt` that is not an RFC 3339 date-time with an offset, or an empty `revision` is refused: `UNSUPPORTED`, `UNMAPPED_FIELD` `INVALID_IMPORT_OPTION`.                                                                                                                                                                                                                                                    |

## Field mapping

| Upstream                                                                                                                                                                                                       | OETM 0.1                                                                                          | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `meta.id`                                                                                                                                                                                                      | `plan.id`, `provenance.sourceId`, report `sourceId`                                               | Upstream's stable, repo-unique slug. A whole `-`-separated token `winter` or `summer` marks one season's schedule applied all year: unmapped `PRICING_RESTRICTION` (`UNSUPPORTED_FEATURE`), `PARTIAL` (GAP-016).                                                                                                                                                                                                                                                                                                                                 |
| `meta.schemaVersion`                                                                                                                                                                                           | —                                                                                                 | Must be `"1"`, else `UNSUPPORTED_SCHEMA_VERSION`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `meta.plan`                                                                                                                                                                                                    | `plan.name`                                                                                       |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `meta.provider`                                                                                                                                                                                                | `plan.provider.name`                                                                              | Kept as the entry writes it, also when a record is given.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `meta.providerId`                                                                                                                                                                                              | `plan.provider.id`                                                                                | The id upstream gives the retailer, such as `fr-edf`. Its record stays upstream unless the caller passes it.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `providerRecord`: `legalName`, `country`, `website`, `logo`, `identifiers`, `energyMixes`                                                                                                                      | the same members of `plan.provider` (RFC §4.1)                                                    | The mix is that of everything the retailer sells, never that of the plan.                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `meta.energyMixes`                                                                                                                                                                                             | `plan.energyMixes` (RFC §4.8)                                                                     | See [Energy mix](#energy-mix).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `meta.customerType`                                                                                                                                                                                            | `applicability.customerTypes`                                                                     | `residential` or `business`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `meta.taxBasis`                                                                                                                                                                                                | `plan.priceBasis`                                                                                 | `included` or `excluded`. `mixed` has no equivalent: `UNSUPPORTED` `PRICE_BASIS_MIXED`, whatever the caller says.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `meta.currency`                                                                                                                                                                                                | `plan.currency`                                                                                   | ISO 4217 as is.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `meta.timezone`                                                                                                                                                                                                | `plan.timeZone`                                                                                   | Missing: `TIME_ZONE_NOT_STATED`; not a known IANA zone: `TIME_ZONE_UNKNOWN` (both `MISSING_DATA`, `UNSUPPORTED`). Never inferred from `country`. Written in the IANA database's case (`europe/paris` → `Europe/Paris`).                                                                                                                                                                                                                                                                                                                          |
| `meta.unit`                                                                                                                                                                                                    | —                                                                                                 | Absent or `kWh`; anything else is `UNSUPPORTED_UNIT`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `meta.license`, `meta.source`                                                                                                                                                                                  | `provenance.licence`, `attribution`, a `LICENSING` finding                                        | See [Licences](#licences).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `meta.notes`                                                                                                                                                                                                   | `provenance.notes`                                                                                | Verbatim, with the revision and, unless `verified` is true, a "not verified" note.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `meta.country`, `region`, `regions`, `distributor`, `source`, `sourceUrl`, `sourceId`, `sourceUpdated`, `sourceSha256`, `updated`, `verified`, `verifiedAgainst`, `contributor`, `coverage`, `unit`, `license` | extension `meta`                                                                                  | Verbatim, in the non-required extension `OPEN_ENERGY_TARIFFS_EXTENSION`. `updated` is a verification date, not `publishedAt`.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `meta.country`, `region`, `regions`, `distributor`, `coverage`                                                                                                                                                 | `applicability` (RFC §4.10)                                                                       | Also verbatim in the extension. State codes of AU, CA and US become subdivisions; whole postal codes of AU, CA, FR and US become `postalCodes` and `excludedPostalCodes`; `gsp` is a `GB-GSP` grid area and `utilityId` a `US-EIA` one. Anything else that restricts the area, such as a postal code prefix, a named region or the `distributor` of a plan with several `regions`, is an `OTHER` criterion with the finding `APPLICABILITY_AS_TEXT`.                                                                                             |
| `meta.restrictions`                                                                                                                                                                                            | `applicability.requires`, `annualConsumptionKwh` (RFC §4.10)                                      | See [Restrictions](#restrictions). Also verbatim in the extension.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `meta.priceScope`                                                                                                                                                                                              | `plan.priceScope` (RFC §9.6)                                                                      | `energy`, the retailer's part, is `["SUPPLY"]`. `network` is not split into transmission, distribution and metering, which the entry does not do either: the plan has no `priceScope`, and an unmapped `PRICE_SCOPE` (`UNMAPPED_FIELD`) makes it `PARTIAL`. Absent: not stated. Also verbatim in the extension.                                                                                                                                                                                                                                  |
| `tariff.validFrom`                                                                                                                                                                                             | `versions[0].effective.from`                                                                      | Absent ("always"): no `from`, the prices have no start (RFC §8.1). No `effective.to`: the entry is the current one.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| —                                                                                                                                                                                                              | `versions[0].id`                                                                                  | `<meta.id>@<effective.from>`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `tariff.kind: flat`, `import.flatRate`                                                                                                                                                                         | group `energy-group` (EXCLUSIVE), element `import-flat`, `ENERGY`                                 |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `tariff.kind: tou`, `import.bands` + `import.schedule`                                                                                                                                                         | group `energy-group` (EXCLUSIVE), one element per band and day set                                | See [Schedule](#schedule).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `tariff.kind: daytype`, `calendars`, `interval.dayType`                                                                                                                                                        | `calendarReferences`, `conditions.calendarValue`                                                  | As `tou`, with one element per calendar value. See [Day calendars](#day-calendars).                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `tariff.kind: indexed`, `indices`, `band.formula`                                                                                                                                                              | as `tou`, with a `priceFormula` in place of `price`; extension `indices`                          | See [Indexed prices](#indexed-prices).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `band.name`, `role`, `color`, an unused band                                                                                                                                                                   | extension `importBands`                                                                           | Verbatim band list.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `calendars[].name`, `sourceUrl`, an unread calendar                                                                                                                                                            | extension `calendars`                                                                             | Verbatim calendar list.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `band.seasonRates`, `tariff.seasons`                                                                                                                                                                           | `conditions.yearlyPeriods`                                                                        | One element per season and one with the default rate for the other months, as yearly periods from the first day of `from` to the last day of `to`: `SEASON_END_MONTH_INCLUDED` (assumption that sets a price, `PARTIAL`). Unknown season id: `UNKNOWN_SEASON`; seasons of one band that share a month: `OVERLAPPING_SEASONS`; both `UNSUPPORTED`. `seasons` also travel in the extension, checked against the closed v1 shape (string `id` and `name`, months `from`/`to` 0–11); otherwise `MALFORMED_FIELD` or `UNKNOWN_MEMBER`, `UNSUPPORTED`. |
| `tiers`, `tierPeriod`, of a band or beside `flatRate`                                                                                                                                                          | `consumptionTiers`                                                                                | See [Step prices](#step-prices).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `tariff.seasonal[]`                                                                                                                                                                                            | `conditions.yearlyPeriods`; extension `seasonal`                                                  | See [Parts of the year](#parts-of-the-year).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `tariff.discounts[]`                                                                                                                                                                                           | the prices themselves; extension `discounts`                                                      | See [Discounts and fees](#discounts-and-fees).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tariff.fees[]`                                                                                                                                                                                                | group `fees-group` (SUM), elements `fee-1`…, `SUBSCRIPTION` `period: YEAR`; extension `fees`      | The names stay in the extension.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `meta.availableUntil`                                                                                                                                                                                          | `applicability.subscriptionPeriod.to` (RFC §4.10)                                                 | The day after, since the period is half-open. It ends the sign-ups, not the prices.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `tariff.supply.daily`                                                                                                                                                                                          | group `supply-group`, element `supply`, `SUBSCRIPTION` `period: DAY`                              | Absent: no component (never `"0"`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `tariff.export`                                                                                                                                                                                                | group `feed-in-group` (EXCLUSIVE), elements `export-…`, `FEED_IN_ENERGY`; extension `exportBands` | As `tariff.import`, seasons and calendar included, with the sign changed: a rate paid to the customer is a negative price, zero stays `"0"`. An export structure that cannot be mapped is dropped with unmapped `OTHER` (`UNSUPPORTED_FEATURE`), the import prices kept: `PARTIAL`. Not an object: `MALFORMED_FIELD`, `UNSUPPORTED`.                                                                                                                                                                                                             |
| `tariff.controlledLoad`                                                                                                                                                                                        | —                                                                                                 | Non-empty: unmapped `OTHER` (`UNSUPPORTED_FEATURE`): `PARTIAL`. Not an array of objects: `MALFORMED_FIELD`, `UNSUPPORTED`.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `tariff.demand`                                                                                                                                                                                                | —                                                                                                 | Non-empty: unmapped `POWER_BASED_CHARGE` (`UNSUPPORTED_FEATURE`): `PARTIAL`. Not an array of objects: `MALFORMED_FIELD`, `UNSUPPORTED`.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `history`                                                                                                                                                                                                      | —                                                                                                 | Non-empty: unmapped `OTHER` (`UNSUPPORTED_FEATURE`): `PARTIAL`. The plan has the current prices only, from `validFrom`; without a `validFrom`, `MALFORMED_FIELD`, `UNSUPPORTED`.                                                                                                                                                                                                                                                                                                                                                                 |
| any other member                                                                                                                                                                                               | —                                                                                                 | The v1 schema is closed: `UNKNOWN_MEMBER`, `UNSUPPORTED`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

`calendarReferences` is empty except for a `daytype` entry.

### Restrictions

A customer must meet every item of `meta.restrictions`, as every member of
`applicability`.

| Upstream `type`                                                                                                            | OETM                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `new-customer`, `existing-customer`, `new-connection`, `membership`, `other-purchase`, `main-home`, `second-home`, `other` | the criterion of the same name, with its `description`                                                      |
| `min-consumption`, `max-consumption`, without `description`                                                                | `annualConsumptionKwh`, with `minIncluded` and `maxIncluded` true: upstream says that the limit is included |
| `min-power`, `max-power`, `equipment`                                                                                      | an `OTHER` criterion in words, with the finding `APPLICABILITY_AS_TEXT`                                     |

- Of several limits on one side, the narrowest is kept. A least consumption of
  zero restricts nothing and is left out.
- A consumption limit with a `description` is an `OTHER` criterion too, with its
  amount and unit, and sets no bound. Upstream does not say that the words only
  add to the yearly total: a limit on the off-peak hours, read as one on the
  whole consumption, would exclude customers who can take the plan.
- `LOSSLESS` says that nothing the entry states was lost, not that a program can
  tell whether a customer is eligible: an `OTHER` criterion is for a person to
  judge.
- The words of `equipment` are free text, so no type such as
  `COMMUNICATING_METER` is deduced from them.
- An item that breaks the upstream schema, or limits that no consumption meets,
  is `MALFORMED_FIELD`, `UNSUPPORTED`: a restriction is never dropped.

### Indexed prices

An `indexed` entry states a rate as `factor` times a price index plus a
`constant`, and declares each index by id, name, unit and period. That is a
`priceFormula` with one term (RFC §4.7.3): in both formats the factor has no unit
and applies to the index brought to the unit of the price.

- **The plan holds no index value, and the catalogue has none.** Without
  observations, every hour that follows an index is a `MISSING_INDEX_VALUE` gap,
  never zero (see [Values of an index](#values-of-an-index)).
- **Index id.** `open-energy-tariffs/<index id>`, with the `ASSUMPTION`
  `INDEX_ID_SCOPED`. Upstream gives one id to one index in the whole catalogue, so
  the plans that follow the same index share its observations. The gated run checks
  that each id has one definition. To price a plan, publish a price index snapshot
  under that id, in the currency and unit of the index, with the price basis
  `TAX_EXCLUDED`.
- **Period.** `month`, `quarter`, `hour` or `quarter-hour`. It changes no formula,
  since each observation has its own bounds; a month or a quarter is that of
  `meta.timezone`. The last two are those of the dynamic offers.
- **Feed-in.** Both signs of the formula change, as for any export rate: receiving
  `0.8 × index − 0.02` is paying `−0.8 × index + 0.02`.
- **Taxes.** An index has the price basis of its plan (ETP-SEM-077), and upstream
  applies a formula before taxes. An entry whose prices include them is
  `UNSUPPORTED` `INDEXED_PRICES_WITH_TAXES`.
- A band may keep a fixed `rate`, and an export side a `flatRate`. An undeclared
  index is `UNKNOWN_INDEX`; an index in another currency `INDEX_CURRENCY_MISMATCH`;
  a formula, an index or season rates where the kind has none `INCONSISTENT_KIND`
  or `UNKNOWN_INDEX`. As upstream, an entry without any formula is `INCONSISTENT_KIND`
  and a declared index that no formula follows `UNUSED_INDEX`. All are `UNSUPPORTED`, or the loss of the export side alone
  when only that side has the fault.
- The names, periods and addresses of the indices stay in the extension, as
  `indices`.

#### Which contracts have the prices

The prices of a Flemish entry, formulas and fixed ones alike, are for the contracts
signed in the month of `validFrom`. The entry says so in its notes only, and the
schema has no member for it. **Such a plan is a quotation of the offer, not the
verified price of an existing contract:** for a customer who signed earlier, a
resolver returns the price of the offer all the same, since nothing in the plan
tells that customer apart.

- The result is `PARTIAL`, with an unmapped `PRICING_RESTRICTION`
  (`UNSUPPORTED_FEATURE`) at `/tariff/validFrom`. Every `indexed` entry has it,
  since none can say in a structured way whether its formulas also apply to earlier
  contracts; an entry of another kind has it when its notes hold the sentence that
  the Flemish importer writes.
- OETM writes such a grid as a plan with its own `subscriptionPeriod` (RFC §4.10).
  The importer does not fill it: the entry states no end, and none is guessed.
- Choosing the plan by the date of the contract is [#303](https://github.com/ovarilo/open-energy-tariff-model/issues/303).

#### Values of an index

Two things are kept apart:

- **The resolver** uses an observation exactly between the bounds it states, and
  leaves a gap elsewhere. It does not know the period of the index: an OETM plan
  names an index by id only, so a "monthly" value given for two months prices both.
- **Whoever builds the snapshot** answers for the bounds. `month` and `quarter` are
  calendar periods in `meta.timezone`, from local midnight to local midnight; `hour`
  and `quarter-hour` start on a whole hour or quarter of an hour in UTC.

`openEnergyTariffsIndexSnapshotIssues(plan, snapshot)` checks that a snapshot fits
the index that the entry declares: its currency, unit and price basis, and one whole
period per observation. Call it before resolving. A bound that is no instant with an
offset is reported at its own path. A missing period is no issue, and the values are
not checked. It reads the declaration in the extension of the plan, so
it applies to this catalogue only: OETM gives no period to an index.

### Energy mix

A plan and a provider record write a mix in the same way, and the two stay apart.

- `nuclear`, `coal`, `gas`, `oil`, `solar`, `wind`, `water`, `biomass` and
  `geothermal` keep their name in capitals; `other-fossil` becomes
  `GENERAL_FOSSIL` and `other-green` `GENERAL_GREEN`. Shares and impacts are
  read like a price and never completed to 100.
- `sourceUrl` becomes `uri`. A mix of a plan without one takes `meta.sourceUrl`,
  which upstream says it stands for, when that is a web address.
- Neither format has a green flag, and a share of 100 % is not one: no
  `greenDeclaration` is written ([green claims](../green-claims.md)).
- Years go from 2000 to 2100. The mix of a provider needs its `year` and its
  `sourceUrl`, as upstream; that of a plan may leave both out.
- A year or a source listed twice, or a share above 100, is refused: in an entry
  `MALFORMED_FIELD`, in a record `INVALID_IMPORT_OPTION`.

**Version and licence of a record.** `meta.license` and `provenance.licence`
cover the entry, not the record nor the supplier's report behind a mix, for
which upstream states no licence. A note of the plan's `provenance` says so and
names the record. A record has no version of its own: callers must read it at
the commit of the entry, which `revision` names for both, and each mix keeps
the address of its report in `uri`.

### Prices

Every rate is a non-negative JSON number within 1e±30 (zero included); a rate
outside the bound (`1e300`, `5e-324`) is `MALFORMED_FIELD`, `UNSUPPORTED`. It
becomes the decimal string of its shortest round-trip representation, with no
rounding and no exponent (`1e-08` → `"0.00000001"`, `0.39656364` stays as
is). The entry arrives parsed, so a lexeme already lost by JSON parsing, before
the importer sees it, cannot be detected and no `PRECISION_LOSS` is reported.
Every report says so with the `ASSUMPTION` `DECIMAL_FROM_JSON_NUMBER` (RFC
§9.1), which does not lower the status; the importer keeps every digit of the
number it receives.

### Schedule

- `days`: `all` → no `daysOfWeek`; `weekday` → MONDAY–FRIDAY; `weekend` →
  SATURDAY–SUNDAY (as the SDK's `WD`/`WE`); a list of `mon…sun` → those days in
  ISO order, duplicates removed.
- `from`/`to`: `HH:MM`, `to` exclusive, `24:00` only as an end. A time past
  `24:00` (the pattern allows `24:59`) is refused.
- `from > to` wraps midnight: `[from, 24:00)` and `[00:00, to)` (ETP-SEM-012).
- `from == to`: undefined by the schema; read as the whole day like the SDK,
  with `ASSUMPTION` `EQUAL_BOUNDS_WHOLE_DAY` and status `PARTIAL`.
- A band's windows are merged day by day, whatever day sets name them, so a
  band listed under day sets that intersect (off-peak every night and all
  weekend) is one price over the union of its windows, not an overlap. The
  days whose merged windows are identical share one element
  `import-<band id>-<all|weekday|weekend|mon-…>`, with windows sorted,
  ordered by the first interval that paints them. Ids and content are
  therefore stable under a reordering of `days`.
- Minutes no interval covers: `SCHEDULE_NOT_COVERED` (`MISSING_DATA`,
  `PARTIAL`); resolution gives `NO_APPLICABLE_COMPONENT` gaps, never a default
  band (the SDK falls back to the first band).
- Minutes two bands claim: `OVERLAPPING_INTERVALS` (`UNSUPPORTED_FEATURE`,
  `PARTIAL`); resolution gives `AMBIGUOUS_COMPONENTS` gaps (the SDK lets the
  last interval win). None occurs at the pin.
- An interval naming an unknown band: `UNKNOWN_BAND`, `UNSUPPORTED`.
- `scheduleIsDefault: true`: the hours are a default, such as the off-peak hours
  of a French offer, which depend on the connection. As time windows they would
  pass for those of the customer, so each price takes a `contractTimeBand`
  instead (RFC §4.6), by the band's `role`, with the `ASSUMPTION`
  `CONTRACT_TIME_BANDS`. The plan has no price until a contract gives its
  `offPeakWindows`. The default hours stay in the extension, as
  `defaultImportSchedule` or `defaultExportSchedule`, for display or as a first
  value the customer confirms. Only one `peak` and one `offpeak` band that share
  their days in one way can be written so, since a contract has one list of
  windows for every day. A day that one band prices whole, such as a weekend at the
  night rate, keeps that price for every customer, under a `daysOfWeek` condition:
  the entry does not say whether its days are a default too, so this is the
  `ASSUMPTION` `DEFAULT_HOURS_WHOLE_DAYS`, which sets a price (`PARTIAL`). Anything
  else is `DEFAULT_SCHEDULE_NOT_MAPPED`, `UNSUPPORTED`, or the loss of the export
  side alone when the default is there.

### Parts of the year

A part `{ from, to, supply, import }` replaces the prices of the entry on its days,
both included, every year. Its elements have these days as `yearlyPeriods`, and those
of the entry the days that are left.

- A standing charge cannot depend on the season (ETP-SEM-013). When a part has another
  daily charge, the plan has none at all, and the unmapped `FIXED_SUBSCRIPTION_CHARGE`
  gives the amounts: `PARTIAL`.
- Two parts that share a day are `OVERLAPPING_SEASONS`; parts beside `seasons`, or in a
  `daytype` or `indexed` entry, `INCONSISTENT_KIND`. Both are `UNSUPPORTED`.

### Step prices

Steps are `PROGRESSIVE`, and the count restarts at each `tierPeriod`, a day when it is
absent. A band counts only its own kWh, which is `ELEMENT_ENERGY`. The price of a kWh
then depends on the metered consumption, so a resolved schedule has a
`PRICE_DEPENDS_ON_CONSUMPTION` gap: a consumer with readings applies the steps.

Three cases are `UNSUPPORTED` `CONSUMPTION_TIERS`, or the loss of the export side: a
band that counts over more than a day and has other hours on some days, whose count
OETM would split; a count over more than a day beside parts of the year, which may or may
not restart it; and steps of the feed-in price.

### Discounts and fees

The rates upstream are before the discounts, which every customer gets and which add up.
That is all RFC §9.5 asks to write the resulting prices, so **the plan has the prices
after the discounts**, as exact products. A `bill` discount applies to the energy and the
daily charge, a `usage` one to the energy, a `supply` one to the daily charge, and none
to a fee or to the feed-in price. Each is reported as `DISCOUNT_IN_PRICES`
(`DISPLAY_FIELD`), and the rates of `importBands` and `seasonal` in the extension
stay those before the discounts.

### Day calendars

A `daytype` entry declares day calendars (`tariff.calendars`), never their
observed values. An interval with a `dayType` applies only on the calendar days
whose value it lists.

- The calendar day runs from `dayStartsAt`, while `days`, `from` and `to` stay
  civil local dates and times. Both are the OETM reading (RFC §4.6, §8.3), so
  03:00 on a Tempo day takes the colour of the day before on both sides.
- Each listed value gives its own element,
  `import-<band id>-<value>-<all|weekday|…>`, with a `calendarValue` condition.
  An interval without `dayType` gives an element without that condition.
- **Tempo.** An observation matches a plan by exact calendar id and value (RFC
  §4.2), and the providers of this repository publish `FR_TEMPO` with `BLUE`,
  `WHITE` and `RED`. The calendar `tempo` is written that way when the entry has
  `country: "FR"`, zone `Europe/Paris`, `dayStartsAt: "06:00"`, exactly the
  values `blue`, `white` and `red`, and an `https` `sourceUrl` on RTE's
  `services-rte.com` or `rte-france.com`: an id is local to its entry, so the
  shape alone does not prove that RTE decides the colours. The `ASSUMPTION` `CALENDAR_IDENTIFIED` says
  so; it renames and changes no price, so it does not lower the status.
- Any other calendar keeps its values under the id
  `open-energy-tariffs/<meta.id>/<calendar id>`, with the `ASSUMPTION`
  `CALENDAR_ID_SCOPED`. Two entries may use one local id for different signals,
  so observations of one never price the other. To resolve such a plan, publish
  the entry's observations under that id, with the entry's own values; a signal
  that several entries share is published once per entry.
- Holes and overlaps are checked for every declared value, and reported with it
  (`tempo=red mon,…: 06:00-22:00`).
- `calendarReferences` lists only the calendar the schedule reads. Intervals
  reading two calendars: `MULTIPLE_CALENDARS`, `UNSUPPORTED`; upstream rejects
  them too, and a 0.1 resolver refuses such a plan (ETP-SEM-026).
- An undeclared calendar or value: `UNKNOWN_CALENDAR` or
  `UNKNOWN_CALENDAR_VALUE` (`MISSING_DATA`), `UNSUPPORTED`. `calendars` or
  `dayType` outside a `daytype` entry, or a `daytype` entry whose intervals read
  no calendar: `INCONSISTENT_KIND`, `UNSUPPORTED`.
- A day without an observed value is a `MISSING_CALENDAR_VALUE` gap, never
  another band.
- Intervals with and without `dayType` in one entry:
  `UNCONDITIONAL_PRICE_NEEDS_CALENDAR` (`UNSUPPORTED_FEATURE`), `PARTIAL`. On a
  day whose value is missing or undeclared, the upstream SDK still prices the
  intervals without `dayType`; RFC §7.2 leaves the whole day unpriced (GAP-017).
  No entry at the pin mixes them.

### Licences

| `meta.license`            | `provenance.licence`                               | `attribution`                                                                        | Finding                            |
| ------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------------------- |
| `CC0-1.0`                 | `CC0-1.0`                                          | —                                                                                    | none                               |
| `CC-BY-4.0`               | `CC-BY-4.0`                                        | `<provider>, via the open-energy-tariffs catalogue entry <id> (source: <sourceUrl>)` | `LICENSING` `ATTRIBUTION_REQUIRED` |
| `other`, `source: cdr`    | the AER CDR Product Reference Data terms, in words | the AER notice of upstream ATTRIBUTION.md                                            | `LICENSING` `ATTRIBUTION_REQUIRED` |
| `other`, any other source | words pointing at the terms in the entry notes     | —                                                                                    | `LICENSING` `LICENCE_NOT_OPEN`     |

The importer never turns free-text notes ("Licence Ouverte / Etalab 2.0",
"OGDL") into an SPDX id. `LICENSING` does not mark a loss: the licence alone
never lowers the status of an `other` entry.

## Feature compatibility

| Feature                                                       | Status                                                                                  | Entries at the pin |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------ |
| Identity, name, provider, currency, zone                      | LOSSLESS                                                                                | all with a zone    |
| Flat import rate                                              | LOSSLESS                                                                                | 8,208              |
| Time-of-use bands and weekly schedule, midnight wrap, `24:00` | LOSSLESS                                                                                | 10,735             |
| Day-type calendars (`daytype`: French Tempo)                  | LOSSLESS with ASSUMPTION for Tempo (calendar identified)                                | 8                  |
| `daytype` entry with intervals that read no calendar          | PARTIAL (known prices lost on a day without value)                                      | 0                  |
| Daily supply charge                                           | LOSSLESS (`SUBSCRIPTION` / `DAY`)                                                       | 18,826             |
| `validFrom`                                                   | LOSSLESS                                                                                | 18,730             |
| Missing `validFrom` ("always")                                | LOSSLESS (no `effective.from`)                                                          | 351                |
| Band labels, roles, colours, coverage keys, verification      | LOSSLESS (non-required extension)                                                       | all                |
| Equal-bound interval                                          | PARTIAL (ASSUMPTION, whole day)                                                         | 163                |
| Schedule holes                                                | PARTIAL (`MISSING_DATA`, gaps at resolution)                                            | 0                  |
| Feed-in (`export`)                                            | LOSSLESS (`FEED_IN_ENERGY`, sign changed)                                               | 16,211             |
| Controlled-load circuits                                      | PARTIAL (dropped, reported)                                                             | 10,206             |
| Demand charges                                                | PARTIAL (dropped, reported)                                                             | 2,718              |
| Seasonal rates                                                | PARTIAL (ASSUMPTION, `to` month included)                                               | 2                  |
| One season's schedule, named only in `meta.id`                | PARTIAL (`PRICING_RESTRICTION`, applied all year)                                       | 67                 |
| Step prices (`tiers`)                                         | LOSSLESS, but a price only with the metered consumption                                 | 1,352              |
| Parts of the year with their own prices (`seasonal`)          | LOSSLESS                                                                                | 2,184              |
| Daily charge that changes with the season                     | PARTIAL (`FIXED_SUBSCRIPTION_CHARGE`, no daily charge)                                  | 45                 |
| Discounts for every customer                                  | LOSSLESS, prices after them (`DISCOUNT_IN_PRICES`)                                      | 2,834              |
| Yearly fees                                                   | LOSSLESS (`SUBSCRIPTION` / `YEAR`)                                                      | 50                 |
| Last day to sign up                                           | LOSSLESS (`subscriptionPeriod`)                                                         | 1,032              |
| Missing time zone                                             | UNSUPPORTED                                                                             | 35                 |
| Tax basis                                                     | LOSSLESS, with ASSUMPTION when it is the caller's; `mixed` or none UNSUPPORTED          | all                |
| Mix of a plan                                                 | LOSSLESS                                                                                | 20                 |
| Provider id, company and mix                                  | LOSSLESS, company and mix from the record                                               | 18,336             |
| Default hours (`scheduleIsDefault`)                           | LOSSLESS, as contract bands (ASSUMPTION `CONTRACT_TIME_BANDS`)                          | 17                 |
| Default hours with days that one band prices whole            | PARTIAL (ASSUMPTION `DEFAULT_HOURS_WHOLE_DAYS`)                                         | 48                 |
| Formulas on a price index (`indexed`)                         | PARTIAL: formulas exact (ASSUMPTION `INDEX_ID_SCOPED`), no values, contracts not stated | 130                |
| Prices of the contracts signed in one month                   | PARTIAL (`PRICING_RESTRICTION`)                                                         | 174                |
| Restrictions on who can take the plan                         | LOSSLESS, some as text                                                                  | 52                 |
| Price scope `energy`                                          | LOSSLESS                                                                                | 349                |
| Price scope `network`                                         | PARTIAL (`PRICE_SCOPE`, parts not named)                                                | 51                 |
| Earlier prices (`history`)                                    | PARTIAL (dropped, reported)                                                             | 1,210              |

The status column describes each feature on its own. A tax basis that comes from
the caller, like every caller-stated context, never lowers a status on its own
([ADR 0004](../adr/0004-importer-policy-for-unstated-context.md), RFC §12.3), so
an entry whose other features are all carried is `LOSSLESS`.

`bun run test:open-energy-tariffs-release` imports the whole catalogue of a
local clone, with `priceBasis: TAX_INCLUDED` for the entries that state no basis. It asserts that every plan is
schema- and semantically valid and that every refusal is a documented one, and
prints the status and finding counts of the run.
Each entry is imported with the record of its provider.
At the pin it asserts the measured counts: 19,081 entries, 6,699 `LOSSLESS`,
12,347 `PARTIAL` and 35 `UNSUPPORTED`, all `TIME_ZONE_NOT_STATED`. No entry at the pin hits `TIME_ZONE_UNKNOWN`,
`DEFAULT_SCHEDULE_NOT_MAPPED`, `CONSUMPTION_TIERS`, `MALFORMED_FIELD`, `UNKNOWN_MEMBER` or a rate outside
the 1e±30 range.

## Versions and identity

One entry is one plan with one version. The plan id is `meta.id`, stable
across catalogue commits. The version id is `<meta.id>@<validFrom>`, or `<meta.id>@open` without one:

- a new `validFrom` with new rates gives a new version id and content hash;
- a rate corrected in place (same `validFrom`) keeps the version id and gets a
  new content hash, which is how RFC §8.2 detects a correction;
- a re-verification that only changes `meta.updated` keeps the version hash
  and changes the plan revision hash (the extension carries `updated`).

Upstream accepts earlier prices in `history[]` since 2026-12-30, and 1,182 entries
have some at the pin. They are reported, not carried (GAP-010).

## Tests and fixtures

- `tests/importers/open-energy-tariffs.test.ts`: two upstream entries
  copied verbatim (Ontario CAD CC0, Alabama USD CC0) and synthetic entries
  (a CC-BY-4.0 DKK network tariff shaped like the Cerius entry, French HP/HC, AU CDR with export, controlled load and an
  equal-bound interval, AU CDR with minute holes, Taipower-like seasons, a Tempo
  `daytype` entry resolved against the same tariff read by the Gladys importer, the
  upstream SDK test tariff). Plans are checked with the pivot schema and
  semantic validator and resolved with `resolvePlan`; the SDK test vector
  (`packages/sdk-js/cost.test.mjs:25-31`) is reproduced hour by hour.
- `tests/integration/open-energy-tariffs-release.test.ts`, gated by
  `OPEN_ENERGY_TARIFFS_DIR`: the whole catalogue of a local clone.
- Fixtures and their licences: [fixtures/README.md](../../fixtures/README.md).

## Limitations

- Prices in the catalogue are a mix of retail, network-only (DK `nettarif`)
  and regulated tariffs. Only the entries with a `priceScope`, 400 at the pin,
  say which; the others do so in notes at most.
- Upstream approximations are carried, not detected: URDB entries that flatten
  seasons ("used January"), French off-peak windows fixed to 22:00–06:00
  without `scheduleIsDefault` (GAP-012), kVA only in names (GAP-013), Taipower entries whose summer hours
  differ only in their notes. The one exception is a season
  token in `meta.id` (GAP-016), the only trace of a one-season entry.
- Upstream does not read from the Australian source the feed-in prices that vary with
  the time or the quantity, nor the steps and hours of controlled load
  (`importers/cdr/README.md`), so such an entry says nothing of them.
- Index values and Tempo colours are not stored upstream: resolving an indexed or a
  Tempo plan needs observations. No provider of this repository publishes the
  indices of the catalogue.
