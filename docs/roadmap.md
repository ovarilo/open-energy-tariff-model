# Roadmap

Provisional. M0 is the current milestone; M1–M7 are directions, not commitments, and each is
reconsidered at the end of the previous one.

Responsibilities (directory, resolution, conversion, rating, billing, transport) and their owners
are defined in [architecture.md](architecture.md#responsibilities).

## M0 — Discovery and interoperability POC

Import existing energy tariff representations (Gladys energy-contracts v1 `contracts.json`), resolve
the Tempo calendar, export time-bounded OCPI 2.2.1 tariffs and price them with the EV Charge
Ledger. No rating engine, no catalogue. Evidence and decisions:
[research/benchmark.md](research/benchmark.md), [architecture.md](architecture.md),
[licensing.md](licensing.md).

Issues to open once a GitHub repository exists (none exists yet):

- [x] **Repository scaffold**: TypeScript/Bun toolchain, CI, Apache-2.0 licence, DCO and Conventional Commits checks.
- [x] **Benchmark of existing tariff models**: record the research notes and the comparison matrix, with licences and inspected revisions.
- [ ] **Licensing review**: settle the open items of `docs/licensing.md` (CRE excerpt integrity, Tempo redistribution, Gladys data, fixture licence).
- [x] **French fixtures**: BASE, HP/HC and Tempo 6 kVA, a Tempo colour sample around DST changes, credited per source. First stored as a verbatim CRE excerpt; now synthetic (CC0-1.0), with the real CRE files checked by a gated test (see [fixtures/README.md](../fixtures/README.md)).
- [x] **Gladys importer**: read the v1 `contracts.json` shape into the IR, reporting TTC basis, integer scaling and inclusive end dates.
- [x] **Tempo resolution**: resolve a tariff over a period with a 06:00 day start; a missing colour is `MISSING_CALENDAR_VALUE`, never a default.
- [x] **OCPI exporter and validation**: one OCPI 2.2.1 tariff per period, ENERGY elements covering each local date exactly once, excl.-VAT prices from an explicit VAT rate.
- [x] **Native OCPI passthrough**: accept OCPI tariffs verbatim (`LOSSLESS`) and report what an energy-IR mapping would lose.
- [x] **Ledger integration**: price exported tariffs through `POST /api/v1/prices/estimate` with a `charge_curve` split at price boundaries.
- [x] **Conversion-semantics documentation**: document statuses, unmapped features, VAT conversion, day boundaries and the version-start assumption.

Ticked items are implemented on the M0 branch; the issues themselves are still to be opened. The
licensing review stays open: its unresolved items are listed in
[licensing.md](licensing.md#unresolved-items).

Follow-up candidates, drafts only (title and one line, not yet issues):

- **Resolve DST-ambiguous window boundaries**: M0 refuses a boundary in a nonexistent or
  repeated local time (`AMBIGUOUS_LOCAL_TIME`); define how such boundaries split the day instead.
- **Check contract parameters against the definition**: verify that `ContractParameters.tariffId`
  and the calendar time zone match the tariff definition.
- **Validate contract-defined off-peak windows**: check delivery-point off-peak windows against
  the Enedis rules instead of accepting any window.
- **Confirm the version-change instant**: a contractual version takes effect at 00:00, not
  06:00, even for the Tempo 00:00–06:00 slice; confirm against EDF and CRE sources.
- **Real RTE Tempo connector** (optional, M4): read Tempo colours from RTE instead of fixtures.

Ledger-side follow-up candidates are listed in
[ledger-integration.md](ledger-integration.md#ledger-side-follow-up-candidates).

## M1 — Shared specification or adoption of an existing model

Decide whether to adopt an existing model, extend one (the
[recommendation](research/benchmark.md#recommendation) is to propose a calendar-dependency
extension to tariff-core's versioning model) or join a neutral specification effort. Requires the
maintainers' interest, which has not been sought yet (see
[collaboration-proposal.md](collaboration-proposal.md)).

## M2 — Import/export adapters and conformance tests

Add adapters for the formats retained in M1 and publish shared fixtures with expected results, so
other implementations can check themselves against the same cases.

## M3 — Catalogue interoperability

Read offers from several existing catalogues through the shared shape, keeping each catalogue's
provenance and data licence per entry. This repository does not become a catalogue.

## M4 — Dynamic calendars, prices and change notifications

Live calendar observations (Tempo, EJP, others), dynamic market prices, and notifications when a
calendar value, a tariff version or a resolved projection changes.

## M5 — Optional tariff management API

An API to store and resolve tariffs and contract parameters, for users who do not want to run the
library themselves. Optional: the library remains usable on its own.

## M6 — Progressive extraction of operational OCPI tariff management from the Ledger, if justified

Move OCPI tariff storage and distribution out of the EV Charge Ledger only if M0–M5 show that the
separation pays for itself. Rating and billing stay in the Ledger.

## M7 — Managed commercial services, if justified

Hosted services built on the open components, only if there is demand. See the boundaries below.

## Open-source and commercial boundaries

| Open by default                              | Potential commercial offers                                |
| -------------------------------------------- | ---------------------------------------------------------- |
| Specifications and schemas                   | Managed APIs                                               |
| Fixtures and conformance tests               | Guaranteed freshness and coverage                          |
| Importers and exporters                      | SLA and support                                            |
| Public-data connectors                       | Verified historical datasets                               |
| Lightweight resolution (calendars, versions) | Proprietary connectors                                     |
| SDKs and validators                          | B2B integrations; financial and energy management services |

Rules:

- Commercial providers are optional and replaceable: every open component works without them.
- Public data is never assumed redistributable: each source's terms are checked and recorded
  ([licensing.md](licensing.md)).
- Private contracts (subscribed power, delivery-point off-peak hours, customer data) never enter a
  public catalogue.
