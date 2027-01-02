# Architecture

Status: experimental. The repository holds the draft
[Open Energy Tariff Model (OETM) 0.1](../spec/open-energy-tariff-model-0.1.md) and its TypeScript reference
implementation. OETM 0.1 is a draft RFC that may change incompatibly; nothing here is stable.
The decisions behind this layout are recorded in
[ADR 0001](adr/0001-rfc-first-energy-tariff-pivot.md) (RFC first, name, licences, sources of
truth) and [ADR 0002](adr/0002-internal-modules-and-dependency-rules.md) (internal modules and
dependency rules).

## Responsibilities

| #   | Responsibility                                                                            | Owner                                                                                                                                                                                                                                                                             |
| --- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Tariff directory: suppliers, offers, versions, contract parameters, provenance, licensing | Existing catalogues (Gladys energy-contracts, open-energy-tariffs, tariff-catalogue…). This repo only keeps test fixtures.                                                                                                                                                        |
| 2   | Tariff representation: the OETM specification, its schemas and conformance cases          | **This repo** (`spec/`)                                                                                                                                                                                                                                                           |
| 3   | Tariff resolution: applicable prices from contractual rules, dates and calendars          | **This repo** (lightweight, bounded periods)                                                                                                                                                                                                                                      |
| 4   | Tariff conversion: import/export between representations, including OCPI                  | **This repo**                                                                                                                                                                                                                                                                     |
| 5   | Rating: amounts from measured consumption                                                 | A consumer, such as an OCPI rating engine built on [`ocpi-tariffs`](https://crates.io/crates/ocpi-tariffs). `examples/consumption-cost/` is a reference one for the energy charge, outside the core and the package ([ADR 0015](adr/0015-reference-consumption-cost-consumer.md)) |
| 6   | Billing: evidence, invoicing, payments, reimbursement                                     | The billing system                                                                                                                                                                                                                                                                |
| 7   | Protocol transport: OCPI credentials, synchronisation, routing                            | OCPI Gateway                                                                                                                                                                                                                                                                      |

The resolver produces prices per span of time; it never computes an amount.

## Sources of truth

From [ADR 0001](adr/0001-rfc-first-energy-tariff-pivot.md) and
[spec/README.md](../spec/README.md#sources-of-truth), in order of precedence:

1. **RFC prose** ([`spec/open-energy-tariff-model-0.1.md`](../spec/open-energy-tariff-model-0.1.md)) is
   normative. A disagreement between the prose and anything below it is a defect of the lower
   layer, or of the draft.
2. **JSON Schemas** ([`spec/schemas/0.1/`](../spec/schemas/0.1/)) enforce structure: members,
   types, enumerations, string shapes.
3. **Semantic rules** cover what a schema cannot express. Each has a stable `ETP-SEM-NNN` code,
   listed once in RFC Section 13 and in `SEMANTIC_RULE_CODES` (`src/domain/semantic-rules.ts`),
   and is enforced by `validatePivotSemantics` (`src/validation/pivot/semantic.ts`).
4. **TypeScript types** in `src/domain` are the reference implementation, not a specification.
   Tests keep them aligned: every example and conformance case under `spec/` validates
   (`tests/spec/`), and the schema enumerations equal the code's constant arrays
   (`COMPOSITIONS`, `PRICE_DIMENSIONS`, `GAP_REASONS`…).

## Modules and boundaries

The boundaries are folders under `src/`, not workspace packages (ADR 0002). Each folder may
import only what its row allows; `tests/architecture/boundaries.test.ts` resolves every
`import … from` and `export … from` of `src/**/*.ts` and fails on any other edge.

| Layer       | Modules                                                                                                    | May import                                                                                                                                                                                                             |
| ----------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Core        | `domain`                                                                                                   | `decimal.js`; `node:crypto` from `domain/identity.ts` only                                                                                                                                                             |
| Core        | `resolution`                                                                                               | `domain`, `decimal.js`                                                                                                                                                                                                 |
| Core        | `validation/pivot`                                                                                         | `domain`, `spec/schemas`, `ajv`, `ajv-formats`                                                                                                                                                                         |
| Advice      | `lint`                                                                                                     | `domain`, `decimal.js`; no other module imports it                                                                                                                                                                     |
| Formats     | `ocpi/v221` (types), `validation/ocpi`, `importers/<format>`, `exporters/<format>`                         | The core and their own format; an importer never imports another importer, an exporter never imports an importer                                                                                                       |
| Composition | `calendar-sync`, `price-sync`, `pipeline`, `refresh`, `integrations/<service>`, `src/index.ts`, `scripts/` | What they compose, as listed in the test's table (`scripts/` composes freely and is not checked by the boundary test, which scans only `src/`); network code lives only in `integrations` (`http`, `jourtempo`, `rte`) |

The core never imports `ocpi`, `importers`, `exporters`, `pipeline`, `refresh`, `calendar-sync`
or `integrations`. A new module, or a new edge, is a reviewed change to the test's table.

```text
spec/              OETM 0.1 RFC, JSON Schemas, examples, conformance cases (see spec/README.md)
src/domain/        OETM 0.1 types, calendar observations, provider port, conversion results and
                   reports, content identity (no I/O)
src/resolution/    TariffPlan + Contract + observation snapshots -> resolved schedule
src/validation/    pivot/ (OETM schema and semantic rules), ocpi/ (OCPI 2.2.1 schema and coverage)
src/lint/          advice on a TariffPlan alone, outside the specification (docs/lint.md)
src/ocpi/v221/     OCPI 2.2.1 tariff types, shared by the OCPI importer and exporter
src/importers/     gladys/ (Gladys v1 or v2 -> TariffPlan + Contract), ocpi/ (native OCPI 2.2.1),
                   bo4e/ (BO4E Tarif, Tarifpreisblatt, mako product), tariff-core/
                   (tariff-core plan and contract), myelectricaldata/ (MyElectricalData offers),
                   boncourant/ (Boncourant household CSV), cre-trve/ (CRE tables of the French
                   regulated tariffs)
src/exporters/     ocpi/ (resolved schedule -> OCPI 2.2.1 tariff, native passthrough)
src/pipeline/      compositions: plan or Gladys contract -> resolution -> OCPI, once or kept current
                   by refresh
src/calendar-sync/ observation cache, its stores (memory, JSON file) and the static provider
src/price-sync/    asks several price index providers, one snapshot each
src/refresh/       calendar and price index diffs, refresh events, projection revisions, their state
                   stores and the archive of price index snapshots
src/integrations/  network code: http/, jourtempo/, rte/; and etalab/ and selectra/, which
                   read the text of a downloaded file: public holidays, EJP days
examples/          consumption-cost: a consumer of the public API that prices measured energy (ADR 0015)
scripts/           demo and tempo:schedule (offline), tempo:live, tempo:refresh, and conformance/
                   (case runner, reference bindings, compatibility matrix generator)
conformance/       source manifests and capability declarations of this repository's components
docs/compatibility/ generated compatibility matrix
schemas/ocpi/      OCPI 2.2.1 tariff JSON Schema read by validation/ocpi
fixtures/          verbatim, derived and synthetic fixtures with provenance
tests/             unit, architecture, spec and integration tests
```

## Data flow

```text
Gladys contracts.json (v1) / -v2.json (v2)   OCPI 2.2.1 Tariff (native)
        |                                       |                 |
        v                                       v                 v
importers/gladys                         importers/ocpi     importers/ocpi
  -> TariffPlan + Contract terms           nativeOcpiTo-      import (verbatim)
        |                                  TariffPlan               |
        |   + CalendarObservationSnapshot       |                   |
        v                                       v                   |
resolution (resolvePlan) <───────────── TariffPlan                  |
        |                                                           |
        v                                                           v
ResolvedSchedule ──> exporters/ocpi ──> OCPI 2.2.1 Tariff <── exporters/ocpi passthrough
                           |
                           v
                 validation/ocpi (schema + coverage of every local date)
                           |
                           v
            an OCPI rating engine (outside this repository)
```

- **Import.** `importGladysContract` turns one Gladys contract into a `TariffPlan` and the
  contract terms (subscribed power, off-peak windows). It detects the release asset format
  (`detectGladysFormat`: v1 price rows, or v2 rule-engine templates) and dispatches to
  `src/importers/gladys/v1.ts` or `v2.ts`; the v2 mapping is in
  [docs/sources/gladys.md](sources/gladys.md). `nativeOcpiToTariffPlan` maps an OCPI 2.2.1
  tariff's ENERGY elements, in document order, to one `FIRST_MATCH` group, so the first matching
  element wins as in OCPI; an element under a restriction the pivot cannot evaluate keeps its
  place with an unknown price. It reports what it cannot carry (other dimensions and their VAT rates, session
  restrictions, partial validity days, OCPI's free energy where no element applies) and
  refuses a time zone that is not an IANA zone name (`src/importers/ocpi/mapping.ts`,
  [docs/sources/ocpi-2.2.1.md](sources/ocpi-2.2.1.md)). `importNativeOcpiTariff221`
  keeps a native tariff verbatim (`LOSSLESS`) for the passthrough export. The BO4E and
  tariff-core importers each return a `TariffPlan` with a conversion report, and the
  MyElectricalData importer a `TariffPlan` and a `Contract` with one; their mappings
  and losses are in [docs/sources/](sources/).
- **Resolution.** `resolvePlan` (`src/resolution/resolve-tariff.ts`) applies RFC Section 7: spans
  cut at midnight, calendar day starts and window boundaries; per group, `EXCLUSIVE` (exactly
  one matching element, otherwise a gap), `FIRST_MATCH` (first match in document order) or `SUM`
  (all matching elements add; none matching contributes nothing); the groups of a version always
  add. Each interval carries its total ENERGY price and the `contributions`
  (`groupId`, `elementId`, `price`) that add up to it. A missing input, a `null` price or a span
  where no group prices energy is a gap, never a zero price. Intervals and gaps together cover
  the requested period (ETP-SEM-025). `subscriptions` lists the fixed charges of every version
  effective in the period, without prorating or adding them, and `conditionalCredits` the credits
  they offer, without evaluating their conditions (RFC §4.9). `dimension: 'FEED_IN_ENERGY'` resolves
  the prices of injected energy instead, in a schedule of their own. The pipeline and the conformance export run
  `gaplessSchedule` (`src/resolution/gapless-schedule.ts`) before the exporter: it refuses a
  schedule with a declared gap (`SCHEDULE_GAP`) or with a span in no interval and no gap
  (`SCHEDULE_UNCOVERED`, `MISSING_DATA`), and gives `PERIOD_INVALID` for an empty, inverted or
  unreadable period.
- **Price observations.** `assessPriceCoverage` (`src/domain/price-coverage.ts`) finds the absent
  and unknown spans of a period (RFC §6.6). `resamplePrices` and `alignPriceSeries`
  (`src/resolution/`) give prices over other spans (RFC §6.7). They take one price per instant:
  choosing between sources, or between a forecast and a published price, comes before.
- **Export.** `exportOcpiTariff221` reads the interval totals; the projection rules are below.
- **Pipeline.** `projectGladysTariffToOcpi221` (`src/pipeline/gladys-to-ocpi.ts`) chains the
  three steps for a Gladys contract. It gives the observations to `resolvePlan` unchanged, so sources
  that disagree on a day leave a gap (RFC §6.3) and a snapshot in another time zone is refused
  (ETP-SEM-019). Every gap stops the export through `gaplessSchedule`.

### Conversion reports

Every import, resolution and export returns a `ConversionResult` (`src/domain/conversion.ts`)
with a status (`LOSSLESS`, `PARTIAL`, `UNSUPPORTED`), classified warnings and the features it
could not carry. Statuses accumulate: a pipeline is never better than its worst step.
`toConversionReport` (`src/domain/conversion-report.ts`) serialises a result into an OETM 0.1
conversion report (RFC Section 12): every finding has a category and, where possible, a JSON
Pointer to the source member; a report that is not `LOSSLESS` must hold at least one finding
(ETP-SEM-023).

A source that states no time zone, currency or price basis is handled the same way by every
importer ([ADR 0004](adr/0004-importer-policy-for-unstated-context.md)): the value comes from the
document, else from the format's own documentation (`*_FROM_FORMAT`), else from a caller option
(`*_FROM_CALLER`), else the import is refused (`*_NOT_STATED`). These assumptions never lower a
status, and an upstream library default (EnergieID's UTC) is never read as a stated value. The
codes are built by `src/domain/stated-context.ts`.

### Conformance and compatibility

The language-independent cases under `spec/conformance/` test the pivot alone. Each source
format adds its own conversion and round-trip cases under `conformance/sources/`, and each
component declares what it supports under `conformance/capabilities/`.
`scripts/conformance/` runs every manifest against the reference implementation and generates
the [compatibility matrix](compatibility/README.md); a claim without a passing case is refused.
Qualification records under `conformance/qualifications/` apply the same evidence to the offer
families of a real tariff source ([Source qualification](compatibility/qualification.md)).
A new importer or exporter follows
[adding a source importer](compatibility/README.md#adding-a-source-importer).

## Hashing: refresh hashes and content identity

Two canonical JSON functions live in `src/domain/identity.ts`, the only core file allowed to
import `node:crypto`:

| Function           | Serialisation                                                                                                                              | Used by                                                                                                                                                                                                                                                                    |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `canonicalJson`    | `JSON.stringify` with members sorted by UTF-16 code units. **Not RFC 8785** for integer-like member names, which JavaScript iterates first | `contentHash` and the refresh layer: event ids, day revisions, `tariffContentHash`, `subscriptionHash`; the conflicting-day rule of the snapshot validation (`validation/pivot/semantic/snapshot-rules.ts`). Kept byte-identical so that pinned refresh hashes do not move |
| `jcsCanonicalJson` | Strict RFC 8785 (JCS), integer-like names included                                                                                         | `versionContentHash` and `planContentHash`, the content identity of RFC Section 10.1. Internal: only the two hash functions are public                                                                                                                                     |

The pinned subscription hashes cover data keyed by subscribed power in kVA (`"6"`, `"9"`…),
exactly the integer-like names on which the two serialisations differ. The RFC defines content identity
with RFC 8785 and does not describe the refresh hashes.

## Public API

`src/index.ts` names every public symbol explicitly; there is no `export *`, so a module's new
export stays internal until it is listed there, and `tests/public-api.test.ts` pins its runtime exports (type-only exports are not pinned).
In outline:

- OETM 0.1 types and constants (`TariffPlan`, `Contract`, `CalendarObservationSnapshotDocument`,
  `ResolvedScheduleDocument`, `ConversionReport`, `SEMANTIC_RULE_CODES`…), conversion results
  and `toConversionReport`;
- content identity: `versionContentHash`, `planContentHash`;
- validation: `validatePivotDocument`, `validatePivotSemantics`, `jsonPointer`,
  `validateOcpiTariff221`; advice on a plan: `lintTariffPlan` ([linter](lint.md));
- importers, resolver and exporters: `importGladysContract`, `importNativeOcpiTariff221`,
  `nativeOcpiToTariffPlan`, `importBo4e`, `importTariffCorePlan`, `importTariffCoreContract`,
  `importEnergieIdTariff`, `importEnergieIdContract`, `importCreTrveTariff`, `resolvePlan`, `exportOcpiTariff221`,
  `exportNativeOcpiTariff221`,
  `projectPlanToOcpi221`, `projectGladysTariffToOcpi221`;
- calendar observations, providers (static, Jour Tempo, RTE) and the observation cache;
- the OCPI helpers a rating consumer needs (`energyElementAt`, `utcInstant`,
  `UNVERIFIABLE_RESTRICTIONS`, `exportedOcpiEnergyPrice`); the refresh layer, including
  `canonicalJson` and `contentHash`.

The package `@ovarilo/oetm` is unpublished and experimental ([package](package.md)): the list
makes the surface reviewable, it does not promise stability.

## Calendar observations

Live calendars reach the resolver as calendar observation snapshots
(details in [Live Tempo observations](tempo-live.md)):

```text
provider (Jour Tempo, RTE, static) ──> CalendarObservationSnapshot ──> calendar-sync cache + store
                                                                                |
                                               confirmedCalendarObservations <──┘
                                                             |
                                                             v
                           confirmed CalendarObservationSnapshot ──> resolution (resolvePlan)
```

- Each day is `CONFIRMED`, `PROVISIONAL` or `UNKNOWN` (no value); each source is
  `AUTHORITATIVE` or `MIRROR`; a snapshot is `FRESH` or `STALE`, and a projection judges each
  operational day's freshness from its own observation.
- Only `CONFIRMED` days are projected, mirror days only with an explicit `acceptMirror`. Every
  other day is listed as excluded and stays absent, so the resolver reports
  `MISSING_CALENDAR_VALUE`; a provisional or unknown colour is never billed.
- Price index observations follow the same split (RFC §6.5,
  [ADR 0009](adr/0009-price-index-observations.md)): one immutable snapshot per retrieval, and
  `selectPriceObservations` retains one statement per instant, each with the snapshot it comes from.
  A plan holds a formula on the index, never a value, and the schedule names the values it read
  ([ADR 0010](adr/0010-price-formula-on-an-index.md)).
- Calendar observations stay separate from tariff definitions: a new Tempo colour is an
  observation, not a new plan version.
- Several providers can feed one cache: on a day both answer, the authoritative source wins and
  a disagreement excludes the day.

`src/refresh/` sits on top of the cache and knows no source nor exporter: `refreshProjections` diffs each
refreshed calendar against the previous state, regenerates only the bounded projections a changed
day affects, and returns `calendar.updated`, `projection.updated` and `tariff.version.published`
events with a `commit()` that saves the state once the caller has handled them (at-least-once
delivery). Event ids and tariff revisions derive from content, never from the clock; a published
tariff id is never reused for other content. Its state (diffed calendar, published revisions,
last event id per subject) lives in a `RefreshStateStore` kept apart from the observation store.
That state records tariff ids and content hashes, not the OCPI tariffs: it is not a financial
archive: the billing system (or the caller) archives the applied tariff.

The caller of `refreshProjections` passes the `project` function that turns a subscription and the
confirmed observations into a tariff. `src/pipeline/` provides two (#70): `refreshPlanProjections`,
whose subscriptions name a `TariffPlan` of any importer, its contract and an exporter, and
`refreshTempoProjections`, whose subscriptions name a Gladys contract.

The price indexes a plan follows are refreshed the same way, with `price-index.updated` events. Their
snapshots go to an append-only `PriceIndexSnapshotStore`, and a revision records which ones it was
generated from and the instant their prices were used at, so its tariff can be generated again
([docs/tempo-live.md](tempo-live.md#refresh-on-price-indexes)).

## Temporal semantics

RFC Section 8 is normative; the implementation notes:

- Dates, times and calendars are interpreted in the plan's IANA time zone with `Temporal` and the
  runtime IANA database; OCPI timestamps are emitted in UTC.
- Tempo: a tariff day runs from 06:00 to 06:00 (`dayStartsAt`). Peak hours are 06:00–22:00 and
  off-peak hours 22:00–06:00, so 00:00–06:00 on date D carries the colour of D−1. Daylight saving
  time makes the 00:00–06:00 slice 5 h (spring) or 7 h (autumn).
- A window holds the instants at which the local clock shows a time inside it: from 02:00 or 02:30, it
  starts at 03:00 on the date those times are skipped, and it holds both hours on the date 02:00 to
  03:00 is repeated (RFC Section 8.7). `src/domain/local-clock.ts` reads a date that way.
- A version starts and stops at a local date, which means the start of that date, or at an exact
  instant. A bound is never moved to the start of a tariff day: a version that starts on a date
  prices the Tempo 00:00–06:00 slice that still carries the previous day's colour
  ([ADR 0012](adr/0012-contract-lifecycle-and-effective-instants.md)).

## OCPI projection

Findings from [the OCPI and ocpi-tariffs research](research/ocpi-tariffs.md) drive the export
shape. A rating engine built on `ocpi-tariffs` behaves as follows:

1. It prices a session with **one** tariff: the first active at session start. Colour
   changes during a session must therefore be expressed inside one tariff.
2. A period for which no element matches **costs zero without warning**.
3. Restrictions are evaluated at the start of each charging period, in the local time of the
   request time zone.

So the exporter emits one OCPI 2.2.1 tariff per requested period, with ENERGY elements restricted
by `start_date`/`end_date` (inclusive/exclusive), `start_time`/`end_time` and, when a price returns
on the same weekdays, `day_of_week`: a year of weekend prices is two elements, and a public holiday
splits them. Prices that follow announced days, such as Tempo, keep date ranges. The validator
checks that for every local date of the period the ENERGY elements cover the 24 hours exactly
once. Consequences:

- A gap makes the export `UNSUPPORTED` and names the first unresolved tariff day. Truncating
  `end_date_time` before the gap was rejected: a rating engine prices a session that starts inside the
  window in full, so the gap would be priced at zero.
- OCPI prices exclude VAT. Tax-included sources are converted with the VAT rate the plan states, or
  else an explicit one (`price = TTC / (1 + rate)`), never an assumed one; rounding to 4 decimals is reported as `PARTIAL` with the delta.
  This is not CRE's HT price, which also excludes excise and CTA.
- The schedule lists `SUBSCRIPTION` charges in `subscriptions`, apart from the energy intervals, as
  prices with the span they apply to. OCPI has no recurring charge: the exporter reports each one
  as `FIXED_SUBSCRIPTION_CHARGE` (status `PARTIAL`), never as a `FLAT` session fee. They are spread over sessions only when the caller gives the hours per month, of
  charging or of connection (`subscriptionSpread`), as a price per hour that is an annualized
  estimate, and are still reported. A conditional credit is reported as `CONDITIONAL_CREDIT`.
- A price that sources of its index contradict is reported as `DISPUTED_PRICE`. It is refused when only
  the ranking of the sources selects it, unless the caller sets `acceptDisputedPrices` (ETP-SEM-065).
- Identifiers and `last_updated` come from the inputs, never from the clock: the same inputs give
  byte-identical output.
- **Callers must export a period that covers the whole session.** A rating engine checks
  `start_date_time`/`end_date_time` only at session start. The ENERGY elements' `end_date` stops
  at the end of the period, so the part of a session that runs past it matches no element and
  costs zero without warning.

Known rating-side limitation: a CDR or `charge_curve` that is not split at price boundaries is
priced with the restriction that matches the start of each period. Callers must split sessions
at 06:00, 22:00, local midnight and version changes.
