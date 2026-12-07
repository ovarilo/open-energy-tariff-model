# Roadmap

Provisional. Milestones are directions, not commitments, and each is reconsidered at the end of
the previous one. Responsibilities (directory, representation, resolution, conversion, rating,
billing, transport) and their owners are defined in
[architecture.md](architecture.md#responsibilities).

The project is now RFC-first ([ADR 0001](adr/0001-rfc-first-energy-tariff-pivot.md)): the
[Energy Tariff Pivot](../spec/README.md) specification comes first, and the TypeScript code is
its reference implementation. ETP 0.1 is a draft RFC, not a stable format.

## M0 — Discovery and interoperability proof of concept (done)

Gladys energy-contracts v1 import, Tempo resolution with a 06:00 day start, time-bounded OCPI
2.2.1 export with a coverage validator, native OCPI passthrough, live Tempo observations (Jour
Tempo, RTE), refresh events, and pricing through the EV Charge Ledger estimate API. Evidence:
[research/benchmark.md](research/benchmark.md), [licensing.md](licensing.md).

## M1 — Energy Tariff Pivot 0.1 and its reference implementation

Delivered by #23 (RFC v0.1) and #58 (TypeScript reference implementation), both still open
until their review is done:

- the draft RFC [`spec/energy-tariff-pivot-0.1.md`](../spec/energy-tariff-pivot-0.1.md), its
  JSON Schemas (`spec/schemas/0.1/`), synthetic examples and conformance cases (schema, semantic
  and resolution cases with a manifest);
- ADRs [0001](adr/0001-rfc-first-energy-tariff-pivot.md) (RFC first, name, licences, sources of
  truth) and [0002](adr/0002-internal-modules-and-dependency-rules.md) (internal modules, with
  dependency rules enforced by `tests/architecture/boundaries.test.ts`);
- the 0.1 types in `src/domain`, schema and semantic validation with stable `ETP-SEM-NNN` codes
  (`src/validation/pivot`), content identity (`versionContentHash`, `planContentHash`, RFC
  8785);
- a resolver of component groups (`EXCLUSIVE`, `FIRST_MATCH`, `SUM`) whose intervals list their
  contributions;
- the Gladys and native OCPI importers emitting 0.1 plans, conversion reports serialised to the
  0.1 shape, and the legacy model and its three unversioned schemas removed;
- an explicit public API in `src/index.ts`.

## Next steps

| Issue | Title                                                                      | What it adds                                                                                                                                                           |
| ----- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| #59   | Publish language-independent conformance fixtures and compatibility matrix | Extends the minimal `spec/conformance/0.1/` cases into a suite other implementations can run, and a matrix of what each one supports                                   |
| #60   | Modularize native OCPI import as the pivot baseline                        | Splits the native OCPI importer; mapping OCPI elements to a `FIRST_MATCH` group would keep OCPI's first-match order and remove the `ELEMENT_ORDER` loss reported today |
| #70   | Decouple refresh from the Gladys to OCPI pipeline                          | Refresh subscriptions would reference a pivot plan and an exporter instead of `GladysToOcpiInput` (`src/refresh/refresh.ts`, `src/refresh/plan.ts`)                    |
| #71   | Specify resolution of nonexistent and repeated local boundaries (DST)      | A deterministic rule for such boundaries; 0.1 refuses them with an `AMBIGUOUS_LOCAL_TIME` gap                                                                          |

Other open work that the 0.1 draft leaves out on purpose:

| Issue    | Title                                                                             | Relation to ETP 0.1                                                                                      |
| -------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| #63, #65 | Implement an EnergieID energy-cost importer; Implement a BO4E / hupe1980 importer | These sources drive the tax model (VAT, excise, CTA as components with rates), which 0.1 does not define |
| #26      | Support dynamic calendar observations, market prices and change notifications     | Index-based prices; the name `PriceIndex` is reserved (RFC Annex D)                                      |
| #21      | Confirm and represent the contractual tariff change instant                       | 0.1 assumes 00:00 local on the effective date; contract segments are not modelled                        |
| #20      | Validate delivery-point off-peak windows and historical applicability             | 0.1 checks a contract window's shape (ETP-SEM-012), not the delivery point's rules                       |
| #22      | Make version identifiers content-addressed and conversion provenance reproducible | Partly delivered: content identity of versions and plans                                                 |
| #19      | Validate contract and calendar references before resolution                       | Partly delivered: semantic rules for contract and snapshot references                                    |
| #66      | Extract a dedicated OCPI exporter from the reference core                         | The OCPI exporter still lives in this repository's `src/exporters/ocpi`                                  |
| #37      | Support runtimes without native Temporal and fix the Gladys provenance note       | The code needs Node 26's native `Temporal`                                                               |

The RFC lists its own open questions in
[Annex E](../spec/energy-tariff-pivot-0.1.md#annex-e-open-questions).

## Implementation limitations

These concern the reference implementation, not the specification:

- **`SUBSCRIPTION` components are not resolved.** `resolvePlan` reports each one of a version it
  uses as a `FIXED_SUBSCRIPTION_CHARGE` unmapped feature, with a `PARTIAL` status; the resolved
  schedule and the OCPI export carry ENERGY prices only (`src/resolution/resolve-tariff.ts`).
- **Native OCPI order is not kept.** `nativeOcpiToTariffPlan` maps OCPI elements to an
  `EXCLUSIVE` group and always reports `ELEMENT_ORDER`: overlapping elements become an
  `AMBIGUOUS_COMPONENTS` gap where OCPI would take the first (#60).
- **DST-ambiguous boundaries are refused** with an `AMBIGUOUS_LOCAL_TIME` gap (#71).
- **The Gladys→OCPI pipeline keeps its pre-0.1 behaviour**: the first snapshot of a calendar
  wins and is read in the plan's time zone, and a confirmed value counts whether the plan
  declares it or not (`src/pipeline/gladys-to-ocpi.ts`).
- **Gated suites not run on the 0.1 migration.** `test:ledger` (needs a local EV Charge Ledger)
  and `test:gladys-release` (needs the downloaded Gladys release asset) were not run on the
  changes of #23 and #58; run them before relying on the Ledger or the real Gladys data.

## Later milestones

- **M2 — Import/export adapters and conformance tests**: adapters for more formats (#60, #63,
  #65, #66) and the shared conformance suite (#59).
- **M3 — Catalogue interoperability**: read offers from several existing catalogues through the
  pivot, keeping each catalogue's provenance and data licence per entry. This repository does
  not become a catalogue.
- **M4 — Dynamic calendars, prices and change notifications** (#26).
- **M5 — Optional tariff management API**, for users who do not want to run the library
  themselves; the library remains usable on its own.
- **M6 — Progressive extraction of operational OCPI tariff management from the Ledger, if
  justified.** Rating and billing stay in the Ledger.
- **M7 — Managed commercial services, if justified**, within the boundaries below.

Ledger-side follow-up candidates are listed in
[ledger-integration.md](ledger-integration.md#ledger-side-follow-up-candidates).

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
