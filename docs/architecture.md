# Architecture

Status: M0 proof of concept. Everything here is experimental.

## Responsibilities

| #   | Responsibility                                                                            | Owner                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| 1   | Tariff directory: suppliers, offers, versions, contract parameters, provenance, licensing | Existing catalogues (Gladys energy-contracts, open-energy-tariffs, tariff-catalogue…). This repo only keeps test fixtures. |
| 2   | Tariff resolution: applicable prices from contractual rules, dates and calendars          | **This repo** (lightweight, bounded periods)                                                                               |
| 3   | Tariff conversion: import/export between representations, including OCPI                  | **This repo**                                                                                                              |
| 4   | Rating: amounts from measured consumption                                                 | EV Charge Ledger + [`ocpi-tariffs`](https://crates.io/crates/ocpi-tariffs)                                                 |
| 5   | Billing: evidence, invoicing, payments, reimbursement                                     | EV Charge Ledger                                                                                                           |
| 6   | Protocol transport: OCPI credentials, synchronisation, routing                            | OCPI Gateway                                                                                                               |

Extracting operational tariff management from the Ledger is out of scope for M0 (see the
[roadmap](roadmap.md), M6).

## Pipeline

```text
Gladys contracts.json (v1)          OCPI 2.2.1 Tariff (native)
        |                                   |
        v                                   v
importers/gladys ──> TariffPlan          importers/ocpi ──> NativeOcpiTariff (verbatim)
        |                                   |
        | + Contract                        |
        | + CalendarObservationSnapshot     |
        v                                   |
resolution ──> ResolvedSchedule             |
        |                                   |
        v                                   v
exporters/ocpi ──> OCPI 2.2.1 Tariff <── passthrough (LOSSLESS)
        |
        v
validation/ocpi (schema + semantic coverage)
        |
        v
EV Charge Ledger  POST /api/v1/prices/estimate  (tariff_source: override)
```

Every arrow returns a `ConversionResult` (`src/domain/conversion.ts`) with a status
(`LOSSLESS`, `PARTIAL`, `UNSUPPORTED`), warnings and the list of unmapped features. Statuses
accumulate: a pipeline is never better than its worst step.

## Model

The intermediate representation (IR) lives in `src/domain/` and is specified by the Energy Tariff
Pivot 0.1, with its JSON Schemas in `spec/schemas/0.1/`. It is deliberately minimal and is **not** a proposal for a shared specification; the
[benchmark](research/benchmark.md) explains why no existing model was adopted as canonical in M0
and what M1 should converge on.

| Concept               | Type                          | Notes                                                                                                                    |
| --------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Public offer          | `TariffPlan`                  | Supplier, offer, currency, IANA time zone, price basis (tax-included or not), provenance and licence.                    |
| Contract version      | `TariffVersion`               | Immutable, half-open `[from, to)` effective local dates, subscribed power. A contractual price change creates a version. |
| Price                 | `EnergyCharge`, `FixedCharge` | Decimal strings only. Fixed charges are carried, never dropped.                                                          |
| Applicability         | `Applicability`               | Calendar value, explicit time windows, or a contract-defined band (HP/HC off-peak hours depend on the delivery point).   |
| Subscribed contract   | `Contract`                    | Subscribed power, off-peak windows. Private: never in a public catalogue.                                                |
| Calendar observations | `CalendarObservationSnapshot` | Separate from definitions. A new Tempo colour is an observation, not a version. A missing day is unknown.                |
| Projection            | `ResolvedSchedule`            | Local intervals split at local midnight with the version, component and calendar value that selected each price.         |

## Calendar observations

Live calendars reach the resolver as calendar observation snapshots
(details in [Live Tempo observations](tempo-live.md)):

```text
provider (Jour Tempo, static) ──> CalendarObservationSnapshot ──> calendar-sync cache + store
                                                                          |
                                         confirmedCalendarObservations <──┘
                                                       |
                                                       v
                     confirmed CalendarObservationSnapshot ──> resolution (resolvePlan)
```

- Each day is `CONFIRMED`, `PROVISIONAL` or `UNKNOWN` (no value); each source is
  `AUTHORITATIVE` or `MIRROR`; a snapshot is `FRESH` or `STALE`, and a projection
  judges each operational day's freshness from its own observation.
- Only `CONFIRMED` days are projected, mirror days only with an explicit `acceptMirror`.
  Every other day is listed as excluded and stays absent, so the resolver reports
  `MISSING_CALENDAR_VALUE`; a provisional or unknown colour is never billed.
- `resolvePlan()` reads only the confirmed snapshot.
- RTE (`src/integrations/rte/`, source `rte`, `AUTHORITATIVE`) is the second network provider
  next to Jour Tempo. Several providers can feed one cache: on a day both answer, the
  authoritative source wins and a disagreement excludes the day.

`src/refresh/` sits on top of the cache and the pipeline: `refreshTempoProjections` diffs each
refreshed calendar against the previous state, regenerates only the bounded projections a changed
day affects, and returns `calendar.updated`, `projection.updated` and `tariff.version.published`
events. Event ids and tariff revisions derive from content, never from the clock; a published
tariff id is never reused for other content. Its state (diffed calendar, published revisions,
last event id per subject)
lives in a `RefreshStateStore` kept apart from the observation store. That state records tariff
ids and content hashes, not the OCPI tariffs: it is not a financial archive, and the EV Charge
Ledger (or the caller) archives the applied tariff.

```text
calendar-sync cache ──> diff (calendar.updated) ──> affected projections
                                                          |
                                                          v
                         pipeline (Gladys -> OCPI) ──> revision policy ──> projection.updated
```

## Temporal semantics

- Dates, times and calendars are interpreted in the tariff time zone (`Europe/Paris` for French
  tariffs) with `Temporal` and the runtime IANA database; OCPI timestamps are emitted in UTC.
- Tempo: a tariff day runs from 06:00 to 06:00. Peak hours are 06:00–22:00 and off-peak hours
  22:00–06:00, so 00:00–06:00 on date D carries the colour of D−1. Periods are requested in tariff
  days. Daylight saving time makes the 00:00–06:00 slice 5 h (spring) or 7 h (autumn).
- A boundary that falls in a nonexistent (spring gap) or repeated (autumn overlap) local time
  within the requested period, such as a contract off-peak window starting at 02:30, is refused
  in M0: resolution is `UNSUPPORTED` with an `AMBIGUOUS_LOCAL_TIME` gap rather than moving the
  boundary or choosing one occurrence.
- **Assumption (open question):** a contractual version takes effect at 00:00 local time on its
  effective date, including for the Tempo 00:00–06:00 slice that still carries the previous
  day's colour.

## OCPI projection

Findings from [the OCPI and ocpi-tariffs research](research/ocpi-tariffs.md) and
[the Ledger research](research/ev-charge-ledger.md) drive the export shape:

1. The Ledger prices a session with **one** tariff: the first active at session start. Colour
   changes during a session must therefore be expressed inside one tariff.
2. A period for which no element matches **costs zero without warning**.
3. Restrictions are evaluated at the start of each charging period, in the local time of the
   request time zone.

So the exporter emits one OCPI 2.2.1 tariff per requested period, with ENERGY elements restricted
by `start_date`/`end_date` (inclusive/exclusive) and `start_time`/`end_time`, and the validator
checks that for every local date of the period the ENERGY elements cover the 24 hours exactly
once. Consequences:

- A missing calendar value makes the export `UNSUPPORTED` and names the first unresolved tariff
  day. Truncating `end_date_time` before the gap was rejected: the Ledger prices a session that
  starts inside the window in full, so the gap would be priced at zero.
- OCPI prices exclude VAT. Tax-included sources are converted with an explicit VAT rate
  (`price = TTC / (1 + rate)`); rounding to 4 decimals is reported as `PARTIAL` with the delta.
  This is not CRE's HT price, which also excludes excise and CTA.
- Fixed charges (subscriptions) are reported as unmapped. They are never allocated to sessions
  without an explicit business allocation policy.
- Identifiers and `last_updated` come from the inputs, never from the clock: the same inputs give
  byte-identical output.
- Native OCPI tariffs pass through verbatim (`LOSSLESS`). Mapping them to the energy IR is
  `PARTIAL` or `UNSUPPORTED` (TIME, PARKING_TIME, `step_size`, kWh/duration restrictions).
- **Callers must export a period that covers the whole session.** The Ledger checks
  `start_date_time`/`end_date_time` only at session start. The ENERGY elements' `end_date` stops
  at the end of the period, so the part of a session that runs past it matches no element and
  costs zero without warning. A session starting at 05:00 on the last tariff day's morning and
  ending at 07:00 pays only its first hour.

Known Ledger-side limitation: a CDR or `charge_curve` that is not split at price boundaries is
priced with the restriction that matches the start of each period. Callers must split sessions
at 06:00, 22:00, local midnight and version changes. The Ledger client's `estimateProjected`
enforces this against the `ResolvedSchedule` and refuses an unsplit or out-of-period session, or
a tariff that does not price the schedule intervals the session touches at their exported
prices, or that leaves the exporter's energy-only shape or VAT rate (`unsafe_session`), instead
of sending it.

## Code layout

```text
src/domain/        IR types, calendar observations, provider port, conversion result (no I/O)
src/importers/     source format -> IR
src/resolution/    IR + contract parameters + calendars -> ResolvedSchedule
src/exporters/     ResolvedSchedule -> OCPI
src/validation/    OCPI schema and semantic checks
src/calendar-sync/ observation cache, its stores (memory, JSON file) and the static provider
src/refresh/       calendar diffs, refresh events, projection revisions and their state stores
src/integrations/  network code only: ledger/ (EV Charge Ledger client), http/ (fetch with
                   timeout and bounded retry), jourtempo/ (Jour Tempo provider),
                   rte/ (RTE OAuth client and Tempo provider)
scripts/           demo (offline), tempo:live (live Tempo projection) and tempo:refresh
                   (refresh events and projection revisions, JSON)
schemas/ocpi/      OCPI 2.2.1 tariff JSON Schema read by validation/ocpi
fixtures/          verbatim, derived and synthetic fixtures with provenance
tests/             unit and integration tests
```
