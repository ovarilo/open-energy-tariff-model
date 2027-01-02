# Changelog

## Unreleased

### Changed

- **Breaking:** the importers keep the effective bounds of their source. An OCPI tariff or an
  open-energy-tariffs entry without a start gives a version without one, instead of `1970-01-01` or
  `0001-01-01`; an OCPI tariff or an EnergieID version that changes within a day keeps the instant. The
  findings `OPEN_START_DATE`, `NO_WHOLE_LOCAL_DAY` and `VERSION_START_NOT_LOCAL_MIDNIGHT` no longer
  exist, and the id of a version without a start ends in `@open`
  ([#94](https://github.com/ovarilo/open-energy-tariff-model/issues/94),
  [#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21)).
- **Breaking:** `importEnergieIdContract` returns `{ plan, contract }` instead of the plan, and reads the
  `start` and `end` of the contract. A segment of `importTariffCoreContract` has its dates in
  `contract.effective` instead of `from` and `to`, and is no longer reported as a loss
  ([#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21)).
- **Breaking:** price the dates on which a window or a tariff day starts or stops at a local time that
  a clock change skips or repeats, instead of an `AMBIGUOUS_LOCAL_TIME` gap. A window holds the instants
  at which the local clock shows a time inside it (RFC §8.7). The gap reason no longer exists: resolve
  again a schedule that has one ([#71](https://github.com/ovarilo/open-energy-tariff-model/issues/71)).
- **Breaking:** two off-peak windows of a contract that overlap are refused (ETP-SEM-093). Write the
  hours they cover once ([#20](https://github.com/ovarilo/open-energy-tariff-model/issues/20)).
- **Breaking:** `contractOption` joins the conditions of an element, a subscription and a capacity
  included ([#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21)).
- **Breaking:** `namedTimeBand` joins the conditions of an element, and a window of a contract may hold
  in some seasons only: a consumer that reads `offPeakWindows` without `yearlyPeriods` would apply
  summer hours in winter ([#20](https://github.com/ovarilo/open-energy-tariff-model/issues/20)).
- **Breaking:** `contractAge` joins the conditions of an element, `NO_EFFECTIVE_CONTRACT` the gap
  reasons, and a subscription or a capacity may have a condition: a consumer that lists the members of
  either type, or reads a subscription without its conditions, must handle them
  ([#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21)).
- **Breaking:** `effective.from` of a plan version may be absent, which means that its prices have no
  start, and `effective.from` and `effective.to` may be instants instead of dates (RFC §3.3, §8.1).
  The type of `effective` is now `EffectiveRange`. A consumer that compares the bounds as dates must
  convert them first. Existing documents stay valid and resolve to the same prices
  ([#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21),
  [#94](https://github.com/ovarilo/open-energy-tariff-model/issues/94)).
- **Breaking:** the experimental `PriceIndexObservation` type has a `status` and no longer names its
  index or its retrieval, which the snapshot states once. `PriceIndexProvider`, which returns a
  snapshot, replaces `PriceIndexObservationProvider`
  ([#185](https://github.com/ovarilo/open-energy-tariff-model/issues/185)).
- **Breaking:** require `subscriptions` in a resolved schedule, `[]` when the plan has none: one
  entry per fixed charge and version, with its price, period, proration, subscribed power and
  dates, never prorated nor added to the energy price (RFC §7.5). A schedule written by an earlier
  revision needs the member ([#174](https://github.com/ovarilo/open-energy-tariff-model/issues/174)).
- **Breaking:** resolution no longer reports `FIXED_SUBSCRIPTION_CHARGE`. A plan with subscriptions
  resolves as `LOSSLESS`, or `PARTIAL` with `UNKNOWN_SUBSCRIPTION_PRICE` when a price is `null`.
  The OCPI export reports the charge instead, once per entry and with a path (RFC §7.5)
  ([#174](https://github.com/ovarilo/open-energy-tariff-model/issues/174)).
- **Breaking:** refuse an `EXCLUSIVE` group with several subscriptions (ETP-SEM-027, RFC §7.5): use
  a `SUM` group or one group per charge. `resolvePlan` also refuses a subscription with a condition
  (ETP-SEM-013), which it used to ignore ([#136](https://github.com/ovarilo/open-energy-tariff-model/issues/136)).

- **Breaking:** `resolvePlan` refuses an invalid plan or snapshot where it used to choose silently: two
  versions that share a date or an id, or one without any date (ETP-SEM-004 to ETP-SEM-006); a
  condition on a calendar or a value the plan does not declare (ETP-SEM-010, ETP-SEM-011); two prices
  of one dimension in an element (ETP-SEM-014); and a snapshot with a day of another calendar, which
  now names its rule (ETP-SEM-017). An impossible effective date is refused instead of thrown. A
  resolver must now run these checks itself (RFC §7.1). Valid documents resolve as before; correct
  the others, which `validatePivotSemantics` already reported
  ([#19](https://github.com/ovarilo/open-energy-tariff-model/issues/19)).
- **Breaking:** a resolved schedule whose local fields and zoned bounds disagree is invalid
  (ETP-SEM-080, RFC §7.5): every zoned date-time has the schedule's `timeZone` and the offset of that
  zone at that instant, and the `date`, `startTime` and `endTime` of an interval are those of its
  bounds. The schedules of `resolvePlan` do not change. A producer that wrote a bound in UTC or with
  another offset writes it in the schedule's zone instead
  ([#110](https://github.com/ovarilo/open-energy-tariff-model/issues/110)).
- **Breaking:** `projectGladysTariffToOcpi221` no longer alters the calendar observations it is given.
  It kept the first snapshot of a calendar and ignored the others, and read every snapshot in the
  plan's time zone. Two sources that disagree on a day now leave it without a price, and the export
  is refused (RFC §6.3); a snapshot in another time zone is refused (ETP-SEM-019); and the gap of a
  value the plan does not declare is now `MISSING_CALENDAR_VALUE` (ETP-SEM-020). To keep the former
  result, choose the snapshot before the call and state its real time zone
  ([#104](https://github.com/ovarilo/open-energy-tariff-model/issues/104)).

- Export a price that returns on the same weekdays as one OCPI element with `day_of_week`, instead of
  one element per run of dates: a year of weekend prices takes 2 elements instead of 105. The prices
  do not change, and those that follow announced days, such as Tempo, keep their date ranges.
- Cut a date only at the time windows that energy prices read. A contract's off-peak window in the
  hour a clock change skips no longer makes a gap of a plan that has no off-peak price (RFC §7.1).
- Import the OCPI `energy_mix` into the plan instead of reporting it as a whole: the `/energy_mix`
  finding is replaced by findings on the members that are not carried
  ([#224](https://github.com/ovarilo/open-energy-tariff-model/issues/224)).
- **Migration, same revision label:** `greenDeclaration` now means exactly the `is_green_energy` of
  OCPI, and no longer any green statement of a publisher. The schema and the values are unchanged,
  so an older document stays valid but may now claim too much. If you wrote `GREEN` with a build of
  0.1.0-alpha.3 made before this change, from a label, a certificate or the name of an offer, remove
  the member: absent means unknown ([docs/green-claims.md](docs/green-claims.md)). Released
  revisions up to 0.1.0-alpha.2 do not have the member
  ([#227](https://github.com/ovarilo/open-energy-tariff-model/issues/227)).

- Import the `vat` of an OCPI energy price as `vatRatePercent` instead of reporting it: such a tariff
  can now be `LOSSLESS`. `TAXES` remains for the rates of components that are not carried
  ([#84](https://github.com/ovarilo/open-energy-tariff-model/issues/84)).
- Import a mako product as `LOSSLESS` when nothing else is lost: the plan states that it prices
  `SUPPLY` only, with a `MAKO_SUPPLY_PRICES` assumption instead of a `MISSING_DATA` finding
  ([#133](https://github.com/ovarilo/open-energy-tariff-model/issues/133)).
- Make the `vatRatePercent` option of `exportOcpiTariff221` optional when the prices state their rate.
  An option that contradicts them, prices with different rates and a rate OCPI cannot hold exactly
  are refused
  ([#84](https://github.com/ovarilo/open-energy-tariff-model/issues/84)).
- Read the tax basis that an open-energy-tariffs entry now states. The `priceBasis` option is only
  needed for the entries that state none, and one that contradicts the entry is refused,
  `PRICE_BASIS_CONFLICT`, as ADR 0004 says
  ([docs/sources/open-energy-tariffs.md](docs/sources/open-energy-tariffs.md)).

### Added

- The `cost:demo` example prices consumption from a downloaded CRE table (`--cre-table`), Base or Tempo. Each
  assumption of the import that decides a price must be accepted by name, and the result keeps the receipt
  of the import ([#315](https://github.com/ovarilo/open-energy-tariff-model/issues/315)).
- Resolve a Tempo plan, a contract and a saved colour snapshot offline with `bun run tempo:schedule`.
  The Tempo prices of 2026 are checked against the CRE schedules and the EDF grid, with six synthetic
  cases and an opt-in test on the real prices. Tempo stays `NO_GO` for a catalogue
  ([docs/research/edf-tempo.md](docs/research/edf-tempo.md),
  [#287](https://github.com/ovarilo/open-energy-tariff-model/issues/287)).
- Read the history of EDF's EJP days from a downloaded file of Selectra with `readSelectraEjpHistory`.
  The days are those of a mirror, so they need `acceptMirror`, and the caller says from which day a 0
  may only mean that nothing is announced yet ([docs/sources/selectra-ejp.md](docs/sources/selectra-ejp.md))
- An example, `bun run cost:demo`, that applies measured consumption to a resolved schedule and gives the
  energy charge, exact and traced to its plan versions. It gives no total when a price or a quantity is
  unknown, refuses the days of a mirror unless asked, keeps the hashes of its inputs, and is not
  shipped in the package
  ([#297](https://github.com/ovarilo/open-energy-tariff-model/issues/297)). Each line names the
  observation behind its calendar value, and cases cover the six Tempo prices
  ([#298](https://github.com/ovarilo/open-energy-tariff-model/issues/298)).
- Cost cases for the residential EJP option of EDF in that example: peak hours over midnight, the bounds of
  the season, clock changes, a withdrawn announcement and the days of a mirror
  ([#299](https://github.com/ovarilo/open-energy-tariff-model/issues/299)).
- Price what a customer chooses inside one offer, such as a weekday at the weekend price: a plan
  declares `contractOptions`, `contractOption` reads one, and the contract states the choice in
  `options`, which a revision changes (RFC §4.6, §5.3)
  ([#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21)).
- State off-peak hours that change with the season: a window of a contract may have `yearlyPeriods`. A
  date that no window holds on is a gap, never a day of peak hours (RFC §5.2)
  ([#20](https://github.com/ovarilo/open-energy-tariff-model/issues/20)).
- Name other time bands whose hours are set per delivery point: a plan declares them in
  `contractTimeBands`, `namedTimeBand` reads one, and the contract states its windows in `timeBands`
  (RFC §4.6) ([#20](https://github.com/ovarilo/open-energy-tariff-model/issues/20)).
- Date a contract: its `commencement`, the range over which it is `effective`, and `revisions` that
  each give the complete parameters from a date or an instant on, such as new off-peak hours. Outside
  its range nothing is priced, with the new gap reason `NO_EFFECTIVE_CONTRACT` (RFC §5.1)
  ([#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21)).
- Price an element by the age of the contract with `contractAge`: a price fixed for two years, a
  stated increase or the end of a discount after the first one, for the energy, the subscription and
  the capacity (RFC §4.6) ([#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21)).
- Start or stop the prices of a plan version at an exact instant, for a price that changes at 06:00
  or 10:00. The energy prices, subscriptions and prices of power all change at that instant (RFC §8.1)
  ([#21](https://github.com/ovarilo/open-energy-tariff-model/issues/21)).
- Read `offer_rules` in the answers of MyElectricalData: seasons, weekends and public holidays, the
  weekday a customer chooses, the off-peak hours an offer sets, EJP and the peak days of Enercoop's
  FlexiWatt, which was refused. An import option that contradicts a rule is refused
  (`OPTION_CONTRADICTS_RULE`) ([docs/sources/myelectricaldata.md](docs/sources/myelectricaldata.md)).
- Read `missing_prices` in the rows of MyElectricalData, which names the prices of an offer that the
  catalogue leaves out: the plan is `PARTIAL`, with `MISSING_PRICES_STATED`.
- Conformance cases of a Danish-like dynamic tariff: a market price per quarter of an hour, a network
  tariff by hour and season, a transmission price and a duty, each in a plan of its own. They need no
  change of the specification ([docs/research/danish-dynamic-tariffs.md](docs/research/danish-dynamic-tariffs.md),
  [#189](https://github.com/ovarilo/open-energy-tariff-model/issues/189)).
- Validate documents for the days they are used: `validatePivotSemantics` takes a `usagePeriod` and then
  checks the subscribed power against the versions effective during it only, with the rule of
  `resolvePlan`, and ignores the conflicting or undeclared observations of other days. Without a period
  nothing changes. Semantic conformance cases have an optional `usagePeriod` (RFC §7.4,
  [#82](https://github.com/ovarilo/open-energy-tariff-model/issues/82)).
- Two conformance cases for a republisher that gives quarter hours before all of their prices are
  available, `price-selection/republished-quarters-completed` and its replay. The rules do not change.
  They come with a study of the rights on day-ahead prices, which finds no source ready for a live
  provider ([docs/research/market-price-sources.md](docs/research/market-price-sources.md),
  [#26](https://github.com/ovarilo/open-energy-tariff-model/issues/26)).
- Qualify the French EJP option as a tariff of its own, with peak days from 07:00 to 01:00 the next
  day: a record of two offer families and 14 synthetic cases for season ends, a new year, clock
  changes, late or withdrawn announcements and a season cut short. The model carries the prices,
  hours and days as it is; no family is `GO`
  ([docs/research/edf-ejp.md](docs/research/edf-ejp.md),
  [#196](https://github.com/ovarilo/open-energy-tariff-model/issues/196)).

- Import the energy mixes of open-energy-tariffs: that of a plan, and that of everything its supplier
  sells from the provider record given as `providerRecord`, with the company behind the brand
  ([docs/sources/open-energy-tariffs.md](docs/sources/open-energy-tariffs.md#energy-mix)).

- Record the prices of an index, such as a day-ahead market price or a regulated tariff, in a new
  document, `price-index-snapshot`: the index with its zone, currency, unit and tax basis, the source,
  and one price per interval, confirmed, provisional, forecast or unknown (RFC §6.5,
  [ADR 0009](docs/adr/0009-price-index-observations.md),
  [#185](https://github.com/ovarilo/open-energy-tariff-model/issues/185)). `selectPriceObservations`
  keeps the latest statement at every instant, or the one known at a past instant, and names the
  snapshot it comes from. Snapshots that disagree on the index, or that contradict each other at the
  same instant, are refused (ETP-SEM-060, ETP-SEM-061).
- Say whether price observations cover a period, by exact spans of instants and not by their number:
  `assessPriceCoverage` reports absent and unknown spans apart, and repeated, overlapping or unsorted
  observations. Durations of 15, 30 and 60 minutes may be mixed, and local days of 23 and 25 hours
  count every instant. `selectPriceObservations` refuses a snapshot that overlaps itself instead of
  choosing inside it (RFC §6.6, ETP-SEM-070 and 071,
  [#188](https://github.com/ovarilo/open-energy-tariff-model/issues/188)).
- Price other spans than those observed: `resamplePrices` copies a price into the slots it covers,
  and gives the exact time-weighted mean of a slot that known prices cover entirely. A slot with a
  hole is a gap, a mean with a forecast is a forecast, and a mean that needs rounding is refused
  unless the caller states the digits. `alignPriceSeries` reads an hourly price with a price per
  quarter of an hour without any mean (RFC §6.7, ETP-SEM-072 to 074,
  [#186](https://github.com/ovarilo/open-energy-tariff-model/issues/186)).
- State a price that follows an index: `priceFormula` replaces `price` in an energy or subscription
  component with a constant, factors on one or more indexes, and an optional minimum and maximum.
  `resolvePlan` takes the `priceIndexSnapshots` and names in
  `indexValues` each value and the snapshot it comes from. `priceIndexSnapshotIds` lists every snapshot
  read, so that the schedule can be computed again, gaps and withdrawn prices included.
  A value that expires is used only at a stated instant, `pricesUsedAt`, and gives no price once stale. A
  missing value is a `MISSING_INDEX_VALUE` gap. Values per MWh are brought to the kWh exactly; an index
  of another currency, tax basis or unit is refused (RFC §4.7.3, ETP-SEM-075 to ETP-SEM-079,
  [ADR 0010](docs/adr/0010-price-formula-on-an-index.md),
  [#26](https://github.com/ovarilo/open-energy-tariff-model/issues/26),
  [#185](https://github.com/ovarilo/open-energy-tariff-model/issues/185)). The OCPI export freezes the
  values and reports `EXTERNAL_INDEX_DEPENDENCY`. A consumer of an earlier revision refuses a plan
  with a formula, and code that reads `price` must expect it to be absent.
- Keep the projections of any tariff plan current, not only those of a Gladys contract:
  `refreshPlanProjections` takes subscriptions that name a plan, its contract and an exporter, and
  `refreshProjections` takes the function that generates the tariff, for another output format.
  `projectPlanToOcpi221` resolves and exports any plan once. `refreshTempoProjections` keeps its behaviour,
  event ids, tariff ids and stored states. In TypeScript, a `RevisionPolicy` that reads the
  Gladys `input` or `ocpi` is now a `RevisionPolicy<ProjectionSubscription>`
  ([#70](https://github.com/ovarilo/open-energy-tariff-model/issues/70)).
- Refresh tariffs whose prices follow an index: `refreshPlanProjections` asks the source of each index,
  keeps every snapshot in an append-only archive (`JsonDirectoryPriceIndexSnapshotStore`), and emits a
  `price-index.updated` event that tells a published, corrected or withdrawn price from a replaced
  forecast. A published revision names the snapshots it was generated from, so its tariff can be
  generated again. A refresh needs a calendar, in its `calendar` member, only for plans that read one
  ([docs/tempo-live.md](docs/tempo-live.md#refresh-on-price-indexes))
  ([#26](https://github.com/ovarilo/open-energy-tariff-model/issues/26)).
- Keep forecasts apart from confirmed prices: `viewPriceObservations` takes the prices known at an
  instant either confirmed only, or for planning, where forecasts stay marked and stale ones are left
  out. `priceView` does it for prices already selected, and refuses one retrieved later (RFC §6.5.5,
  [#184](https://github.com/ovarilo/open-energy-tariff-model/issues/184)). `resolvePlan` takes the
  `priceIndexView`, confirmed only by default, and the schedule names it. A view of any other name is refused. An interval or a
  subscription has a `priceStatus` when its price is an estimate, and the OCPI export refuses such a
  schedule (ETP-SEM-062). Two forecasts retrieved together and issued at different instants are refused
  (ETP-SEM-061).
- Read one index from several ranked sources: `combinePriceSources` keeps the source of every price,
  never replaces a published price with a forecast, does not bring a withdrawn price back, and reports
  every interval for which sources confirm different prices. Such an interval has no price unless only
  mirrors disagree with the authority, or the caller chose to follow its ranking (RFC §6.5.6,
  [ADR 0011](docs/adr/0011-several-price-sources.md),
  [#187](https://github.com/ovarilo/open-energy-tariff-model/issues/187)). Unranked sources are refused
  (ETP-SEM-063), and so is a source whose authority changes (ETP-SEM-064). The OCPI export refuses a
  price that only the ranking selects unless `acceptDisputedPrices` is set, and reports the other
  disputed ones (ETP-SEM-065). `resolvePlan` takes `priceIndexSources`, with a
  ranking and a policy by default and, in `byIndex`, those of one index
  ([#252](https://github.com/ovarilo/open-energy-tariff-model/issues/252), ETP-SEM-066), and the schedule
  records it with every conflict of its period. `fetchPriceSnapshots` asks several providers and returns
  their failures as values.
- Add the prices of a supplier, a network operator and the state: a contract names the
  `complementaryPlanIds` of its delivery point, and `resolvePlan` takes them as `complementaryPlans`.
  Each plan keeps its own versions; a date one of them does not cover is a gap, never a smaller price.
  Subscriptions, prices of power and conditional credits name their plan, and a feed-in schedule adds
  the plans that price injection.
  Plans that differ in currency, time zone or price basis, or that price the same part twice, are
  refused (ETP-SEM-033 to ETP-SEM-037, RFC §7.6,
  [ADR 0008](docs/adr/0008-price-scope-and-plan-composition.md),
  [#133](https://github.com/ovarilo/open-energy-tariff-model/issues/133)). A consumer of an earlier
  revision refuses documents that use this member or the two below.
- Say which parts of the bill a plan prices: `priceScope` lists `SUPPLY`, `TRANSMISSION`,
  `DISTRIBUTION`, `METERING` and `LEVIES`, and an absent one is unknown, not the whole bill. The
  OCPI export reports the parts that are missing as `PRICE_SCOPE` (RFC §9.6,
  [#133](https://github.com/ovarilo/open-energy-tariff-model/issues/133)).
- State the VAT rate of a price: `vatRatePercent` on a price component, kept in the schedule for each
  contribution and subscription. No price is converted, and an absent rate is not zero (RFC §9.3,
  [#84](https://github.com/ovarilo/open-energy-tariff-model/issues/84)).
- Price the power of a contract: dimension `CAPACITY` for the power subscribed and `DEMAND` for a
  measured peak, each per kW or kVA and per period, with how the peak is measured when the source
  says so (RFC §4.7.1, ETP-SEM-040). A schedule lists them in the new optional `powerCharges`, as
  prices: resolution multiplies nothing. The OCPI export reports each one as `POWER_BASED_CHARGE`. A
  consumer of an earlier revision refuses a plan or a schedule that uses them
  ([#88](https://github.com/ovarilo/open-energy-tariff-model/issues/88)).
- Price energy by consumption tiers: `consumptionTiers` replaces `price` in an `ENERGY` component,
  with what is counted, over which period, and whether each kWh or the whole volume takes the price
  of its step (RFC §4.7.2, ETP-SEM-041). Tiers chosen by the contract's new
  `declaredAnnualConsumptionKwh` resolve to a price; those that need a meter are a gap with the new
  reason `PRICE_DEPENDS_ON_CONSUMPTION`, never the first step. A consumer of an earlier revision
  refuses a plan that uses them
  ([#89](https://github.com/ovarilo/open-energy-tariff-model/issues/89)).
- Price the energy a customer injects into the grid, with the new `FEED_IN_ENERGY` dimension. Every
  price is what the customer pays, so a remuneration is negative and an injection charge positive;
  a plan without such a price says nothing about injection (RFC §4.7, §9.4). `resolvePlan` resolves
  it with `dimension: 'FEED_IN_ENERGY'`, into a schedule that carries that `dimension` and that a
  consumer of consumption prices, such as the OCPI export, refuses (ETP-SEM-045, RFC §7.5). A
  consumer of an earlier revision refuses a plan that uses it
  ([#137](https://github.com/ovarilo/open-energy-tariff-model/issues/137)).
- Import the feed-in prices of tariff-core, EnergieID and open-energy-tariffs instead of dropping
  them, with their seasons, public holidays and day calendars
  ([#137](https://github.com/ovarilo/open-energy-tariff-model/issues/137)).
- Warn of a feed-in price that charges the customer, likely a wrong sign: `CHARGED_FEED_IN` in
  `lintTariffPlan` ([#137](https://github.com/ovarilo/open-energy-tariff-model/issues/137)).
- Say where, when and to whom a plan is offered: `applicability` takes areas (country, ISO 3166-2
  subdivisions, postal codes, grid areas, network operators), customer types, the dates on which a
  contract can be subscribed, and criteria the customer meets or not, such as an electric vehicle.
  It never changes a price, an absent member means "not stated", and a restriction that no member
  holds is an `OTHER` criterion, so that the plan does not pass for open to everyone (ETP-SEM-051,
  ETP-SEM-052, RFC §4.10). The open-energy-tariffs, tariff-core and Boncourant importers fill it with
  what their source states, the BO4E importers as text only, and the OCPI export reports it. A
  consumer of an earlier revision refuses a plan that uses it
  ([#138](https://github.com/ovarilo/open-energy-tariff-model/issues/138)).
- State more of who may hold a plan as criteria that a program can read: new or existing customer,
  new connection, main or second home, membership of an organisation, and another purchase, the
  last two with a description (RFC §4.10). Until now each was an `OTHER` criterion. A consumer of an
  earlier revision refuses a plan that uses them
  ([#138](https://github.com/ovarilo/open-energy-tariff-model/issues/138)).
- State the yearly consumption a customer must have to hold a plan: `annualConsumptionKwh` of
  `applicability`, with a `min`, a `max` or both, each included, excluded or not stated to be either
  (ETP-SEM-053, RFC §4.10). Until now it could only be an `OTHER` criterion, which no program can
  decide. It never selects a price. A consumer of an earlier revision refuses a plan that uses it
  ([#138](https://github.com/ovarilo/open-energy-tariff-model/issues/138)).
- Import what open-energy-tariffs says of who can take a plan (`restrictions`) as its `applicability`,
  and `priceScope: "energy"` as the `SUPPLY` scope, instead of refusing such an entry as malformed.
  Network charges import as `PARTIAL`, because the entry does not say which parts they cover.
  ([docs/sources/open-energy-tariffs.md](docs/sources/open-energy-tariffs.md#restrictions),
  [#138](https://github.com/ovarilo/open-energy-tariff-model/issues/138)).
- Import the `indexed` offers of open-energy-tariffs: each rate becomes a `priceFormula` on an index
  named `open-energy-tariffs/<id>`. The catalogue holds no index value, so the prices stay unknown
  until a caller gives observations under that id. Default hours with days that one band prices
  whole, such as a weekend at the night rate, import too, as `PARTIAL`. Prices that are for the
  contracts signed in one month are now reported as a loss, fixed ones included, and
  `openEnergyTariffsIndexSnapshotIssues` checks the periods of the values given for an index
  ([docs/sources/open-energy-tariffs.md](docs/sources/open-energy-tariffs.md#indexed-prices),
  [#26](https://github.com/ovarilo/open-energy-tariff-model/issues/26),
  [#303](https://github.com/ovarilo/open-energy-tariff-model/issues/303)).
- Import seasons and public holidays instead of refusing them. The tariff-core importer maps a
  seasonal usage price to `yearlyPeriods` and holidays priced as weekend days to `publicHoliday`;
  the open-energy-tariffs importer maps `seasonRates`, with the last month of a season read as
  included (`PARTIAL`). A seasonal fixed charge is still refused: a subscription has no condition
  ([#131](https://github.com/ovarilo/open-energy-tariff-model/issues/131),
  [#135](https://github.com/ovarilo/open-energy-tariff-model/issues/135)).
- Carry conditional bill credits: the optional `conditionalCredits` of a version states the amount of
  each credit, granted at most once per contract, its tax basis, the contract duration it needs and
  its other conditions. What the source leaves unclear, such as the start of that duration, stays
  unstated. A resolved schedule lists them as written; they are never granted, computed nor deducted from a price, and the
  OCPI export reports each one as `CONDITIONAL_CREDIT` (RFC §4.9, §7.5, ETP-SEM-054 and 055). A
  consumer of an earlier revision refuses a plan that uses them; plans without them are unchanged
  ([#208](https://github.com/ovarilo/open-energy-tariff-model/issues/208)).
- Say when a producer may write a percentage discount or surcharge into the prices, and when it
  reports it instead. OETM has no relative price (RFC §9.5,
  [#140](https://github.com/ovarilo/open-energy-tariff-model/issues/140)).
- Leave rewards computed from a customer's past consumption out of scope: a producer reports them
  (RFC §1.2, §4.9, [#209](https://github.com/ovarilo/open-energy-tariff-model/issues/209)).
- Say where the electricity comes from: `energyMixes` on a plan for the mix of the offer, and on its
  `provider` for the mix of everything the supplier sells, one entry per year with the share of each
  source, CO2, nuclear waste, the publisher's green declaration in the sense of OCPI and a link. A
  green label, a certificate or a renewable percentage is not such a declaration
  ([#227](https://github.com/ovarilo/open-energy-tariff-model/issues/227)). What is missing is
  unknown, not zero, and a year appears once (ETP-SEM-032, RFC §4.8). A consumer of an earlier
  revision refuses a plan that uses it
  ([#224](https://github.com/ovarilo/open-energy-tariff-model/issues/224)).
- Export the mix to the OCPI `energy_mix`, with the new `plan`, `planIsElectricityOffer` and
  `energyMixYear` options of `exportOcpiTariff221`. Shares that do not total exactly 100 % are
  reported as `ENERGY_MIX_TOTAL` ([#228](https://github.com/ovarilo/open-energy-tariff-model/issues/228)); what OCPI cannot hold is reported and never
  lowers the status ([docs/sources/ocpi-2.2.1.md](docs/sources/ocpi-2.2.1.md),
  [#224](https://github.com/ovarilo/open-energy-tariff-model/issues/224)).
- Describe the supplier of a plan: `provider` takes an optional `legalName`, `country`, `website`,
  `logo` and `identifiers`, a list of `{ scheme, value }` pairs such as `FR-SIREN`, `LEI` or `EIC`.
  The brand and the company behind it stay apart, since one company may sell under several brands
  (RFC §4.1). The EnergieID and MyElectricalData importers take them from the caller. A consumer of
  an earlier revision refuses a plan that uses them; plans without them are unchanged.
- Look for likely mistakes in a tariff plan without resolving it: `lintTariffPlan` warns of two
  prices for one moment, a moment without a price, an element that never applies, a placeholder
  price, dates between two versions and unused calendars. The findings are advice: they are not
  part of the specification and never make a plan invalid ([docs/lint.md](docs/lint.md),
  [#217](https://github.com/ovarilo/open-energy-tariff-model/issues/217)).
- Import the Base and Tempo options of the French regulated tariffs from the tables that the CRE publishes:
  `importCreTrveTariff` turns one subscribed power and one tax basis into a tariff plan with every dated
  price, in the digits of the file, and a yearly subscription. The plan says that its prices are
  references, names no supplier, and leaves out the customers whose surcharge the file does not hold. The
  result is `PARTIAL`, since the hour of a price change is an assumption, and its report holds the SHA-256 of
  the text that was read
  ([docs/sources/cre-trve.md](docs/sources/cre-trve.md),
  [#61](https://github.com/ovarilo/open-energy-tariff-model/issues/61),
  [#300](https://github.com/ovarilo/open-energy-tariff-model/issues/300)).
- Import an offer of the Boncourant household survey, a weekly reading of the French supply offers:
  `listBoncourantOffers` names the offers of the file and `importBoncourantOffer` turns one into a
  tariff plan. The file dates its readings, not its prices, so the days around a price change or a missed
  weekly reading have no price and every import is `PARTIAL` ([docs/sources/boncourant.md](docs/sources/boncourant.md)).
- Add an estimate of the subscriptions to the OCPI export, when the caller gives the hours expected
  per month and whether they are hours of charging or of connection (`subscriptionSpread`): every
  element then has an hourly price. It is annualized and does not recover the exact amount of a
  month, so each subscription is still reported (RFC §7.5,
  [docs/sources/ocpi-2.2.1.md](docs/sources/ocpi-2.2.1.md#subscription-per-hour)).
- Price public holidays: the optional condition `publicHoliday` (`HOLIDAY` or `NOT_HOLIDAY`) reads
  the calendar named by the plan's new `publicHolidayCalendarId`. The dates come in a new document,
  the public holiday calendar, given to `resolvePlan` as `publicHolidayCalendars`; a date it does
  not cover is a `MISSING_PUBLIC_HOLIDAY_CALENDAR` gap, never an ordinary day (RFC §4.6, §6.4,
  ETP-SEM-030 and 031). A consumer of an earlier revision refuses a plan that uses it; plans
  without it are unchanged ([#135](https://github.com/ovarilo/open-energy-tariff-model/issues/135)).
- Read the French public holidays published by Etalab, Alsace-Moselle included, as public holiday
  calendars (`readEtalabPublicHolidays`,
  [docs/sources/public-holidays.md](docs/sources/public-holidays.md)).
- Price a season that recurs every year: the optional condition `yearlyPeriods` lists half-open
  `MM-DD` ranges, which may run over the end of the year and are read on the local date (RFC §3.3,
  §4.6, §7.2). A period whose bounds are the same day is refused (ETP-SEM-029). A consumer of an
  earlier revision refuses a plan that uses it; plans without it are unchanged
  ([#131](https://github.com/ovarilo/open-energy-tariff-model/issues/131)).
- Carry quarterly and half-yearly subscriptions (`QUARTER`, `HALF_YEAR`) and an optional
  `proration`, `PER_STARTED_PERIOD` or `PRO_RATA`, set only when the source documents it (RFC
  §4.7). The tariff-core, EnergieID and BO4E importers no longer drop these periods, and the Gladys
  v2 importer states `PRO_RATA` ([#136](https://github.com/ovarilo/open-energy-tariff-model/issues/136)).
- Show what OETM carries of real offers, and what it does not, in one generated
  [matrix](docs/compatibility/real-offers.md): 29 offer families of 11 sources against the
  capabilities of the model, each limit with its issue. Three new qualification records bring the
  cases the French offers lacked: network tariffs with prices per unit of power (TURPE 7), prices by
  monthly consumption (Ontario) and injected energy (S21). The page counts
  what the model carries apart from the go/no-go decisions. A record now fails the checks when a
  limit that changes a price names no issue, or when the missing feature was specified after the
  mechanism was assessed (`featureStatus`) ([#195](https://github.com/ovarilo/open-energy-tariff-model/issues/195)).
- Compare the market offers of five French suppliers, and the Boncourant and MyElectricalData
  datasets, with what OETM carries: seven qualification records, five conformance cases and a
  [coverage table](docs/research/french-retail-offers.md). No offer family qualifies yet
  ([#198](https://github.com/ovarilo/open-energy-tariff-model/issues/198)).
- Qualify a tariff source before proposing it to a catalogue: a record per source under
  `conformance/qualifications/` lists the mechanisms of each offer family, the documents and
  conformance cases behind them, the layer of each limitation and a go/no-go decision that is
  checked, not declared: it needs primary documents pinned by a hash, an import tested on those
  documents and the right to republish adapted data; the report is generated with the
  compatibility matrix. The French regulated tariffs published by the CRE are the first record
  ([#195](https://github.com/ovarilo/open-energy-tariff-model/issues/195)).
- Import the offers of the MyElectricalData catalogue, with their price history, as a tariff plan
  and contract (`importMyElectricalDataOffer`): single price, peak/off-peak, Tempo, weekend,
  seasonal, Option Flex and EJP. What the rows leave unsaid is reported; the caller can state how a
  weekend offer prices public holidays (`weekendScope`). Offers with a price for announced peak days
  are refused, and so are night offers when the caller does not state whose off-peak hours they
  follow (`offPeakHours`). The `conventions` an answer states replace the assumptions, and the
  document a row was read from is kept when it is named
  ([docs/sources/myelectricaldata.md](docs/sources/myelectricaldata.md)).
- Import the `daytype` entries of open-energy-tariffs, such as the French Tempo tariffs: their day
  calendar becomes a calendar reference, Tempo being read as `FR_TEMPO` so that existing colour
  observations resolve it ([docs/sources/open-energy-tariffs.md](docs/sources/open-energy-tariffs.md#day-calendars)).
- Read an RTE Tempo response downloaded beforehand with `readRteTempoCalendars`, without credentials
  or any request, by the rules of the live provider
  ([docs/tempo-live.md](docs/tempo-live.md#a-response-already-downloaded),
  [#30](https://github.com/ovarilo/open-energy-tariff-model/issues/30)).

### Fixed

- Import open-energy-tariffs entries again: the catalogue gained `providerId`, `customerType`,
  `taxBasis`, `energyMixes`, `sourceSha256`, `scheduleIsDefault` and `history`, and every entry with
  one of them was refused, 18,336 of 18,395 on 2027-01-01. Hours that an entry
  marks as a default become contract bands, which need the customer's own off-peak hours. Earlier
  prices, which the importer does not map yet, make the import `PARTIAL`
  ([docs/sources/open-energy-tariffs.md](docs/sources/open-energy-tariffs.md)).

## [0.1.0-alpha.2] - 2026-12-21

_First public revision, under the name Open Energy Tariff Model (OETM). The schemas move to the
addresses where they are served. The rule codes `ETP-SEM-NNN`, the `ETP-` case ids, the extension
URI and the refresh event source keep their ETP form for every revision of 0.1; they are renamed
with OETM 0.2, with a mapping (RFC §10.4)._

### Changed

- **Breaking:** move every JSON Schema `$id` from `https://ovarilo.github.io/energy-tariff-ocpi/`
  to `https://ovarilo.github.io/open-energy-tariff-model/`, path unchanged, so that each schema
  can be served at its `$id` (RFC §10.4, ADR 0007). Documents are unchanged and stay valid; a
  consumer that registers or looks up the schemas by `$id` must use the new form
  ([#109](https://github.com/ovarilo/open-energy-tariff-model/issues/109)).
- Rename the specification from Energy Tariff Pivot (ETP) to Open Energy Tariff Model (OETM), with
  the RFC at `spec/open-energy-tariff-model-0.1.md`. Editorial: schema `$id`s, `ETP-SEM-NNN` rule
  codes, conformance case ids and extension URIs keep their ETP form, so every 0.1 document and
  report stays valid (RFC §10.4, ADR 0006)
  ([#163](https://github.com/ovarilo/open-energy-tariff-model/issues/163)).
- Rewrite the README around OETM as a vendor-neutral model: problem, scope and non-goals,
  architecture, supported sources from the compatibility matrix, an offline
  Tempo → OETM → OCPI walkthrough and the alpha status
  ([#166](https://github.com/ovarilo/open-energy-tariff-model/issues/166)).

### Added

- Expose the OCPI helpers a rating consumer needs to check an exported tariff: `energyElementAt`,
  `utcInstant`, `UNVERIFIABLE_RESTRICTIONS` and `exportedOcpiEnergyPrice`
  ([#164](https://github.com/ovarilo/open-energy-tariff-model/issues/164)).
- Package the reference implementation for npm as `@ovarilo/oetm`, under the `alpha` dist-tag: an ESM
  build with declarations, `exports` for the API and the 0.1 JSON Schemas, Node 26 or later,
  a packed-artifact smoke test in CI and a manual trusted-publishing workflow with provenance
  under the `alpha` dist-tag; type-only exports are pinned too (docs/package.md)
  ([#165](https://github.com/ovarilo/open-energy-tariff-model/issues/165),
  [#81](https://github.com/ovarilo/open-energy-tariff-model/issues/81)).
- Serve every JSON Schema at its `$id` on GitHub Pages, deployed from the tag of each published
  release (`bun run schemas:site`, workflow `schemas-pages.yml`); live once the repository is
  public ([#109](https://github.com/ovarilo/open-energy-tariff-model/issues/109)).

### Removed

- **Breaking:** remove the client of the external pricing service, with its session guard and
  charge-curve helpers, and the sample-session pricing of `tempo:live` and `tempo:refresh`:
  rating stays outside this repository, which exports OCPI tariffs for any rating engine
  ([#164](https://github.com/ovarilo/open-energy-tariff-model/issues/164)).

## [0.1.0-alpha.1] - 2026-12-20

_First published revision of the ETP 0.1 draft, and first release of the reference
implementation._

### Changed

- **Breaking:** add the non-loss finding category `DISPLAY_FIELD` (RFC §12.1-§12.3, schema
  enum): a field that prices nothing is still reported when it is not carried, and a report can
  stay `LOSSLESS`. Gladys v2 `DISPLAY_FIELDS_NOT_CARRIED` and the OCPI `tariff_alt_text`,
  `tariff_alt_url` and `energy_mix` findings move from `UNMAPPED_FIELD` to `DISPLAY_FIELD`, so an
  OCPI tariff with an alternative text can import `LOSSLESS`. Localized names stay for alpha.2
  ([#139](https://github.com/ovarilo/open-energy-tariff-model/issues/139)).
- **Breaking:** every importer reads a price that reaches it as a parsed JSON number by one
  rule (RFC §9.1): from its lexeme when it has the source text, otherwise as the shortest decimal
  that reads back to the same double, reported once per import with the `ASSUMPTION`
  `DECIMAL_FROM_JSON_NUMBER`, which does not lower the status. tariff-core accepts fractional
  JSON numbers instead of refusing them (`FLOATING_POINT_NUMBER` is gone); EnergieID's
  `FLOAT_PRICES_READ_AS_SHORTEST_DECIMAL` becomes `DECIMAL_FROM_JSON_NUMBER`; Gladys v2,
  open-energy-tariffs and the OCPI object input add it; BO4E reads a number in exponent form
  (`1e-7`) instead of refusing it
  ([#134](https://github.com/ovarilo/open-energy-tariff-model/issues/134)).
- **Breaking:** `refreshTempoProjections` no longer saves the refresh state before returning:
  its result has a `commit()` the caller invokes once it has handled the events. A crash before
  the commit re-emits the same event ids on the next run, so delivery is at least once instead
  of at most once. `commit()` refuses to overwrite a state another refresh committed since.
  `tempo:refresh` commits after printing ([#53](https://github.com/ovarilo/open-energy-tariff-model/issues/53)).
- **Breaking:** importers handle an unstated time zone, currency or price basis by one policy
  ([ADR 0004](docs/adr/0004-importer-policy-for-unstated-context.md)): document, then the format's
  documentation (`*_FROM_FORMAT`), then a caller option (`*_FROM_CALLER`), else `*_NOT_STATED`.
  EnergieID's contract importer refuses a contract without `timezone` instead of reading it in
  UTC, unless the caller passes `timeZone`, and refuses a caller zone that contradicts the
  contract (`TIME_ZONE_CONFLICT`). Codes are renamed: BO4E `CALLER_TIME_ZONE` and
  `CALLER_PRICE_BASIS` become `TIME_ZONE_FROM_CALLER` and `PRICE_BASIS_FROM_CALLER`; EnergieID
  `TIME_ZONE_REQUIRED` and `PRICE_BASIS_FROM_MODEL` become `TIME_ZONE_NOT_STATED` and
  `PRICE_BASIS_FROM_FORMAT`; Gladys v2 `PRICE_BASIS_ASSUMED` becomes `PRICE_BASIS_FROM_FORMAT`;
  tariff-core `MISSING_TIMEZONE`, `MISSING_CURRENCY` and `MISSING_TAX_BASIS` become
  `TIME_ZONE_NOT_STATED`, `CURRENCY_NOT_STATED` and `PRICE_BASIS_NOT_STATED`. Gladys v1 reports
  `TIME_ZONE_FROM_FORMAT` and `PRICE_BASIS_FROM_FORMAT`; open-energy-tariffs reports `LOSSLESS`
  with a caller basis instead of `PARTIAL`
  ([#141](https://github.com/ovarilo/open-energy-tariff-model/issues/141)).
- **Breaking:** the tariff model is now the Energy Tariff Pivot 0.1. The legacy intermediate
  representation, `resolveTariff`, `nativeOcpiToTariffDefinition` and the unversioned schemas
  `schemas/tariff-definition.schema.json`, `schemas/calendar-observations.schema.json` and
  `schemas/contract-parameters.schema.json` are removed; use the 0.1 types (`TariffPlan`,
  `Contract`, `CalendarObservationSnapshotDocument`, `ResolvedScheduleDocument`), `resolvePlan`
  instead of `resolveTariff`, `nativeOcpiToTariffPlan` instead of
  `nativeOcpiToTariffDefinition`, and the schemas in `spec/schemas/0.1/`.
- **Breaking:** native OCPI 2.2.1 tariffs map their elements to one ordered `FIRST_MATCH`
  group, which keeps OCPI's first-match rule, instead of an `EXCLUSIVE` group with an
  `ELEMENT_ORDER` finding; the `ELEMENT_ORDER` code is removed from `UnmappedFeatureCode`. The
  mapping also changes plans: prices keep at least 4 decimals, `last_updated` becomes
  `provenance.publishedAt`, a validity boundary inside a local day leaves that day as a gap, an
  invalid time zone gives no plan, and an element with a restriction the pivot cannot evaluate
  becomes an unknown price instead of being dropped
  ([what changed](docs/sources/ocpi-2.2.1.md#current-importer-and-what-changes)).
- **Breaking:** a resolver must refuse to resolve a plan that declares more than one calendar
  reference, under the new use rule `ETP-SEM-026 SEVERAL_CALENDAR_REFERENCES` (RFC §7.1, §13):
  the 0.1 model has one period start and one calendar value per interval. Such a plan stays a
  valid document. `resolvePlan` already refused it; its refusal now starts with the rule code,
  and `SEMANTIC_RULE_CODES` and `SEMANTIC_RULE_NAMES` gain the code.
- **Breaking:** a resolved schedule whose intervals and gaps do not cover its whole period, or
  whose period is empty or inverted, is now invalid (`ETP-SEM-025 SCHEDULE_COVERAGE`). The
  `export/empty` conformance case is removed: its input is no longer a conformant schedule.
- **Breaking:** ETP 0.1 §3.6 now defines a data licence in three forms (an SPDX
  license expression, other stated terms in words, or words saying the source states no
  licence) and refuses the SPDX keywords `NOASSERTION` and `NONE` in `provenance.licence` and
  in the `source.licence` of calendar snapshots and conversion reports. Documents that used
  either keyword are now invalid; write the case in words instead. The Gladys and native OCPI
  2.2.1 importers write the new exported `LICENCE_NOT_STATED` (« No licence stated by the
  source; no reuse right is implied ») instead of `NOASSERTION`, and no reuse or
  redistribution right is inferred from a source being public. Their plans' content hash
  (`planContentHash`) changes with the provenance; version content hashes do not.
- **Breaking:** ETP-SEM-019 (RFC §13, §8.6) now says that a resolver given a snapshot in
  another time zone than the plan refuses the whole request and produces no schedule, as the
  `resolution/refused-observation-in-other-time-zone` case and the reference resolver already
  did; it previously said the consumer refuses the snapshot.
- **Breaking:** RFC §7.5 defines a schedule's `versionIds` as the versions that price at least
  one interval, in the order of the first interval each prices, so a schedule made only of gaps
  lists none. "Versions used" also admitted listing a version that is effective during the
  period but prices no interval; a schedule that does so no longer conforms, even though the
  conformance cases and `resolvePlan` already wrote the new form. `SUBSCRIPTION` components are
  reported for those versions. ETP-SEM-016 (§7.1, §7.4, §13) keeps checking every version
  effective during the requested period, now named so instead of "versions used".
- **Breaking:** RFC §1.3 requires a validator of ETP documents to assert the `date`,
  `date-time`, `uri` and `json-pointer` formats, which JSON Schema 2020-12 leaves optional, and
  §3.6 says a `uri` is absolute. A relative `provenance.uri` or `source.uri` (such as
  `data/tempo.csv`), or a relative extension namespace, passed the schema and broke no prose
  before; it is now invalid. For `date`, `date-time` and `json-pointer` nothing changes: §3.3
  and §12 already required valid dates, RFC 3339 instants and JSON Pointers. The new schema
  cases `schema/invalid/instant-without-offset` and `schema/invalid/provenance-uri-relative`
  show it.
- **Breaking:** RFC §9.2 states the written form of a sum of prices, which conformance compares
  as an exact string: no leading zero beyond one integer digit, no sign on a zero total, and a
  single term copied as written. A schedule that wrote a sum as `07.60` or `-0.00` conformed
  before and no longer does, even though `resolvePlan` already wrote the new form. The
  resolution case `resolution/sum-written-form` shows it.
- **Breaking:** RFC §7.3 says that inside one group a missing input on any evaluated candidate
  wins over `NO_APPLICABLE_COMPONENT` and `AMBIGUOUS_COMPONENTS`, and that the first candidate
  meeting one gives the reason. "As found" admitted either reason when an `EXCLUSIVE` ambiguity
  and a missing calendar value met; a schedule that gave `AMBIGUOUS_COMPONENTS` there no longer
  conforms, even though `resolvePlan` already gave the new reason. The resolution case
  `resolution/exclusive-missing-input-over-ambiguity` shows it;
  `resolution/exclusive-missing-inputs-calendar-first` and
  `resolution/exclusive-missing-inputs-contract-first` show the first-candidate rule, with the
  same two candidates in both orders.
- **Breaking:** `resolvePlan` refuses a plan, a contract or a calendar snapshot document whose
  `specVersion` it does not implement, such as `0.2`, `1.0` or a value that is not
  `MAJOR.MINOR`, with an `ETP-SEM-001 UNSUPPORTED_SPEC_VERSION` warning and no schedule, instead
  of resolving it and labelling the schedule `0.1`. An in-memory snapshot without `specVersion`
  is resolved as before.
- **Breaking:** `resolvePlan` refuses a plan time window or a contract off-peak window whose start
  is not earlier than its end (`ETP-SEM-012 EMPTY_TIME_WINDOW`), in every version of the plan,
  instead of reading `22:00–06:00` as wrapping midnight and silently skipping `10:00–10:00`, which
  let the next `FIRST_MATCH` element price the window's minutes. Write a window that crosses
  midnight as two windows (`22:00–24:00`, `00:00–06:00`), as the Gladys→OCPI pipeline and the
  OCPI importer already do. A plan window whose bound is not `HH:MM` now refuses the request too,
  instead of never applying. Two `refused` resolution conformance cases cover ETP-SEM-012.
- The package entry lists its public API by name instead of re-exporting whole modules;
  anything not listed in `src/index.ts` is internal.
- Ship synthetic fixtures under CC0-1.0 instead of CRE-derived tariff data; real CRE and Gladys
  files are only read by opt-in tests (`test:cre-source`, `test:gladys-release`).
- Every finding of the OCPI 2.2.1 schedule exporter now has a category, so
  `toConversionReport` accepts any export result: a rounding is `PRECISION_LOSS`, a
  tax-included price and a calendar dependency are `UNSUPPORTED_FEATURE`, and a refusal is
  reported under `EMPTY_SCHEDULE`, `VAT_RATE_INVALID`, `PERIOD_INVALID`, `PRICE_INVALID` or
  `OCPI_OUTPUT_INVALID`. Statuses, public types and warning texts are unchanged.
- `gaplessSchedule`, which the pipeline and the conformance export run before exporting, now
  refuses a span in no interval and no gap as `SCHEDULE_UNCOVERED` (`MISSING_DATA`) instead of
  letting the exporter refuse it as `OCPI_OUTPUT_INVALID`, and refuses an empty, inverted or
  unreadable period as `PERIOD_INVALID` instead of passing it or throwing.
- The categories that mark a loss are defined once: the ETP 0.1 findings table (§12.2) gains a
  `Marks a loss` column that §12.3 and ETP-SEM-022 refer to, with an unchanged meaning, and
  `validatePivotSemantics` applies the same predicate as `toConversionReport`. A finding built in
  memory whose category is missing or not one of §12.2 now counts as a loss for both: a LOSSLESS
  report holding one is reported under ETP-SEM-022 and refused by `toConversionReport`.
  Schema-valid reports are unaffected.
- The conformance manifest schema refuses a conversion or round-trip case that expects
  `UNSUPPORTED` and names an `output`, which no implementation could pass; no existing case is
  judged differently and no manifest changes version.
- The OCPI 2.2.1 tariff JSON Schema and TypeScript types now state that they take only
  interoperability facts (names, types, enumeration values, limits, patterns) from OCPI and
  reproduce none of its prose (the two time and date patterns are functional constraints
  equivalent to OCPI's); comments that followed the specification's wording were
  rewritten. The licensing review (CC BY-ND 4.0) and its open questions are recorded in
  [docs/licensing.md](docs/licensing.md#ocpi-221-schema-and-types-issue-80). Validation is
  unchanged.
- RFC editorial fixes: §8.4 now says a producer MUST NOT write `publishedAt` in place of
  `retrievedAt` or the reverse, where "Neither MUST be substituted" was not a well-formed BCP 14
  requirement; it already forbade the substitution in plain words, so no document or producer
  changes class. Non-normative Annex C no longer holds a MUST NOT (the schema rejection of §4.7
  is the rule); Annex E cites #84 for tax rates, driven by #63 and #65, and adds tiers (#89) and
  demand charges (#88).
- The ETP 0.1 schema patterns spell a digit `[0-9]` instead of `\d`, and RFC §3.2 says a digit
  is ASCII `0` to `9`: a validator whose regular expressions are not ECMA-262 (Python `re`, for
  one) no longer accepts other Unicode digits in prices, dates or times. Not breaking: JSON
  Schema reads patterns in the ECMA-262 dialect, where `\d` already meant `[0-9]`, so a
  document with another Unicode digit never conformed.
- Every gap reason and the resolver's ETP-SEM-016 refusal now have a resolution case:
  `NO_EFFECTIVE_VERSION` between two versions, `MISSING_CONTRACT_PARAMETER` without a contract,
  `NO_APPLICABLE_COMPONENT` from an `EXCLUSIVE` group with no match next to a group that
  contributes, and `resolution/refused-subscribed-power-mismatch`. Not breaking: each case
  expects an outcome the RFC already required. `resolvePlan`'s power mismatch refusal now starts
  with `ETP-SEM-016 SUBSCRIBED_POWER_MISMATCH`, so the conformance runner can read its code; the
  refusal itself is unchanged.

### Added

- Add conformance manifests and capability declarations for the `gladys-contracts-v2`,
  `tariff-core`, `energieid`, `open-energy-tariffs` and `bo4e` importers, with hand-written
  expected plans, so the compatibility matrix lists all seven source importers
  ([#143](https://github.com/ovarilo/open-energy-tariff-model/issues/143)).
- Add `--window HH:MM-HH:MM` (or `rte`, 10:40-12:00) and `--outside-interval` to the
  `tempo:live` and `tempo:refresh` loops, so they call the source inside a daily window around
  RTE's publication instead of all day; a fixed `--interval` keeps working
  ([#55](https://github.com/ovarilo/open-energy-tariff-model/issues/55)).
- Draft the Energy Tariff Pivot (ETP) 0.1 RFC, a neutral representation of supply tariffs, their
  versions and the calendars that select their prices, with JSON Schemas for its five document
  types, synthetic examples and conformance cases (schema, semantic and resolution). It is an
  experimental draft, not a stable format ([spec/README.md](spec/README.md)).
- Label each published revision of the ETP 0.1 draft `0.1.0-alpha.N`, starting with
  `0.1.0-alpha.1`, in the RFC status table and the `$comment` of every 0.1 schema. A revision is
  pinned by the git tag `v<label>` and released in this changelog with the package at the same
  version (ADR 0005); editorial changes keep the label, normative ones raise
  it, and incompatible ones are marked **Breaking:**. Documents keep `specVersion: "0.1"` and schema `$id`s are
  unchanged ([revision policy](spec/README.md#revisions-of-01), ADR 0003, RFC Section 10.3).
- Record the RFC-first approach and the module boundaries in
  [ADR 0001 and 0002](docs/adr/README.md); a test enforces the dependency rules between modules.
- Validate ETP documents against their schemas and against the RFC's semantic rules, each
  reported with a stable `ETP-SEM-NNN` code and a JSON Pointer.
- Resolve component groups as `EXCLUSIVE` (exactly one element applies), `FIRST_MATCH` (the
  first applicable element in document order) or `SUM` (every applicable element adds). Each
  resolved interval lists the elements that contributed to its price; a missing input, an
  unknown price or a span with no energy price is a gap, never a zero. Prices that add up are
  summed exactly, whatever their number of digits. A plan that requires an extension the caller
  does not list in `implementedExtensions` is refused (`ETP-SEM-002`) instead of resolved, and
  so is a plan with a price that is not a decimal string.
- Compute the content identity of a plan version and of a plan (`versionContentHash`,
  `planContentHash`) as SHA-256 over strict RFC 8785 canonical JSON. Refresh hashes keep their
  earlier serialisation, so published revisions do not move.
- Serialise any conversion result into an ETP 0.1 conversion report (`toConversionReport`), with
  a category per finding.
- Import Gladys energy-contracts v1 `contracts.json` tariffs (BASE, HP/HC, Tempo) into an ETP
  plan and contract terms, and map native OCPI 2.2.1 tariffs to an ETP plan, reporting every
  loss; French fixtures are credited per source.
- Resolve tariffs over a bounded period against calendar observations: Tempo days run from
  06:00 to 06:00, daylight saving time changes are handled, and a missing Tempo colour stops the
  resolution instead of being defaulted.
- Export resolved schedules as OCPI 2.2.1 tariffs, one per period, and validate them: schema
  checks plus a coverage check that ENERGY elements price every local date exactly once.
- Accept native OCPI 2.2.1 tariffs verbatim and report what an energy-model mapping would lose.
- Add `bun run demo`, which projects a Tempo contract onto an OCPI tariff and shows the pipeline
  stopping on a missing calendar day.
- Document the architecture, the benchmark of existing tariff models and licensing.
- Read live Tempo colours from the public Jour Tempo API as per-day observations (confirmed,
  provisional or unknown) with their source and authority. Only confirmed days reach the
  resolver, and days from a mirror source such as Jour Tempo only when the caller accepts them
  explicitly; an unpublished colour stays missing instead of becoming blue.
- Cache observations between refreshes in memory or in a versioned JSON file: a failed refresh
  keeps the last good data, and a corrected colour keeps its earlier revisions. A new projection
  uses today's and later Tempo days only from fresh data; stale data still serves past days and
  historical replays.
- Add `bun run tempo:live`, which projects the latest confirmed Tempo days onto an OCPI tariff
  ([Live Tempo observations](docs/tempo-live.md)), and the gated live suite
  `bun run test:jourtempo`.
- Read Tempo colours from RTE's own API, the authoritative source, with your RTE Data
  credentials: `tempo:live --provider rte`, or `--provider rte,jourtempo` to combine both
  sources, where RTE wins and a disagreement leaves the day out. The gated live suite is
  `bun run test:rte` ([RTE setup](docs/tempo-live.md#rte-setup)).
- Refresh on a schedule with `tempo:live --interval <seconds>`, which repeats the refresh and
  projection while respecting the cache policy, until Ctrl+C.
- Refresh Tempo projections as the calendar changes: each changed day emits a
  `calendar.updated` event, only the bounded projections it affects are regenerated, and a new
  content gets a new OCPI tariff id announced by `projection.updated`. Event ids and revisions
  derive from content and event ids chain per subject, so an unchanged poll emits nothing, a
  repeated event keeps its id for deduplication, and a published tariff id is never reused for
  other content
  ([Refresh and events](docs/tempo-live.md#refresh-and-events)).
- Add `bun run tempo:refresh`, which prints the refresh events and projections as JSON, once or
  in watch mode. It takes
  the same `--provider` sources as `tempo:live` (`rte`, `jourtempo`, `static`, comma lists).
- Add a `daysOfWeek` condition to ETP 0.1 elements (RFC Section 4.6): a non-empty list of
  distinct days `MONDAY` to `SUNDAY`, matched on the civil local date of the priced instant in
  the plan's time zone, not on the tariff day. It is tested after `calendarValue` and before
  `timeWindows` (Section 7.2), and a `SUBSCRIPTION` element may not carry it (ETP-SEM-013).
  `specVersion` stays `"0.1"`: validators of earlier 0.1 drafts reject documents that use the
  condition, and documents that do not use it are unaffected.
- Publish a language-independent conformance framework: identity cases join the pivot cases,
  each source format has its own manifest of conversion cases under `conformance/sources/`,
  each component declares its capabilities under `conformance/capabilities/`, and
  `bun run conformance:matrix` generates the
  [compatibility matrix](docs/compatibility/README.md), refusing any claim that no passing case
  backs. [Adding a source importer](docs/compatibility/README.md#adding-a-source-importer)
  walks through the steps.
- Import native OCPI 2.2.1 tariffs from their bytes (`importNativeOcpiTariff221Source`), reading
  every price from its source lexeme so that no digit goes through binary floating point, and
  emit them again byte for byte (`exportNativeOcpiTariff221Source`). Emitting the parsed object
  instead reports each number that lost digits (`NUMBER_PRECISION_LOST`). RFC Section 12.4
  specifies this native preservation.
- Add round-trip conformance cases: native bytes, native object, and semantic round-trips that
  import an OCPI tariff, resolve it and export it again, comparing the schedule and prices
  excluding VAT. Export conversion cases check the OCPI 2.2.1 schedule exporter, which now has
  its own capability claims in the matrix.
- Import the Gladys energy-contracts v2 release asset (`contracts-v2.json` rule-engine
  templates) with `importGladysContract`, which detects the format (`detectGladysFormat`,
  `GLADYS_V2_FORMAT`). A v2 import is always `PARTIAL`: the back-filled history and the
  display-only fields are reported ([mapping](docs/sources/gladys.md)).
- Import tariff-core plans and contracts (`importTariffCorePlan`, `importTariffCoreContract`,
  tariff-core `2026.10.1`); the opt-in `test:tariff-core-release` checks a downloaded upstream
  plan ([mapping](docs/sources/tariff-core.md)).
- Import BO4E `Tarif` and `Tarifpreisblatt` objects and hupe1980/mako productd products
  (`importBo4e`, which detects the shape); every other recognised BO4E object is refused as
  `UNSUPPORTED` with the reason. The opt-in `test:bo4e-release` checks the BO4E schemas and
  mako shapes ([mapping](docs/sources/bo4e.md)).

### Fixed

- **Breaking:** the BO4E, Gladys (v1 and v2) and tariff-core importers refuse caller provenance
  options the 0.1 schema rejects instead of returning a plan that fails validation: an empty,
  `NONE` or `NOASSERTION` `licence` (`INVALID_LICENCE_OPTION`), a `retrievedAt` that is not an
  RFC 3339 date-time with an offset, such as a plain date (`INVALID_RETRIEVED_AT_OPTION`), and a
  `uri` that is not absolute (`INVALID_URI_OPTION`), each with an `UNSUPPORTED` report. A
  tariff-core document with an empty `plan_id` is refused as `EMPTY_PLAN_ID`. The importers
  share the EnergieID importer's rules through one check ([#146](https://github.com/ovarilo/open-energy-tariff-model/issues/146)).
- The OCPI 2.2.1 exporter reports `PRICE_PRECISION` (`PRECISION_LOSS`) for a tax-included price
  whose VAT quotient needs more than 20 significant digits, such as
  `0.14808000000000000000000012` at 20 % VAT exported as `0.1234`: the loss is decided exactly,
  as `rounded × (1 + VAT) ≠ price`, and the quotient keeps as many digits as the price and the
  divisor hold.
- The Gladys importer looks input values up among own properties only: a contract key, day type
  or calendar value such as `constructor` or `__proto__` is refused as unknown instead of
  matching an inherited member. The BO4E and tariff-core importers follow the same rule, bound
  the magnitude of the decimals they read, and refuse hostile input with an `UNSUPPORTED`
  report instead of throwing.

### Notes

- Prices are decimal strings computed with `decimal.js`, never binary floating point. OCPI prices
  exclude VAT: tax-included sources are converted with an explicit VAT rate, and rounding to
  4 decimals is reported with its delta.
- Every import, resolution and export returns a conversion report (`LOSSLESS`, `PARTIAL`,
  `UNSUPPORTED`) that names each unmapped feature, such as subscriptions, taxes and calendar
  dependencies; nothing is dropped silently.
- OCPI 2.2.1 limits that stay: a tariff without `start_date_time` gets a version starting on
  1970-01-01 with an `OPEN_START_DATE` loss (#94), `last_updated` is read as the publication
  instant (#95), and a tariff handed over already parsed cannot reveal digits lost before the
  import ([round-trips and limitations](docs/sources/ocpi-2.2.1.md#round-trips-and-limitations)).

[0.1.0-alpha.2]: https://github.com/ovarilo/open-energy-tariff-model/releases/tag/v0.1.0-alpha.2
[0.1.0-alpha.1]: https://github.com/ovarilo/open-energy-tariff-model/releases/tag/v0.1.0-alpha.1
