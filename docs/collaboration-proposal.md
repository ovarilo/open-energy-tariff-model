# Collaboration proposal: a shared open tariff specification

> **Draft for discussion. Nothing has been sent.** No organization has been created, no
> maintainer has been contacted, and no upstream issue or pull request has been opened. Each of
> these steps needs explicit authorization first.

## Problem

Each project family inspected in the [benchmark](research/benchmark.md) defines its own tariff
model, and each covers a different part of the problem: tariff-core has contracts and versions,
Gladys has categorical calendars, EnergieID and BO4E have taxes and network charges,
open-energy-tariffs has per-entry data licensing. Exchange exists only inside a family
(tariff-catalogue reuses tariff-core's schema, Gladys core reads the energy-contracts release, mako
validates against BO4E); no two families share a model. The French Tempo tariff is
carried by only two of them (Gladys, EDF_Simulateur_Prix), both with a silent fallback on a missing
colour.

## Proposal

| Element                                 | Content                                                                                                                                                    |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Language-independent schemas            | JSON Schema for offers, immutable versions, subscribed contracts and calendar dependencies; no reference implementation is normative                       |
| Common fixtures and conformance tests   | Input tariffs, calendar observations, metered intervals and expected costs or projections, including DST days, missing calendar values and version changes |
| Federated catalogues                    | Each catalogue keeps its own data and publication pipeline; the specification defines the exchange shape and identifiers                                   |
| Shared collection where licences permit | Common importers for public sources (CRE, AU CDR, URDB, …), with provenance and licence carried per entry                                                  |
| Independent engines and products        | Rating engines, apps and services stay separate projects and compete or specialise freely                                                                  |
| Neutral governance                      | Specification, fixtures and conformance tests held outside any single vendor's repository, with a documented change process                                |

## Potential participants

What each could bring, according to the research notes. None has been asked.

| Project                          | What it brings                                                                                                                                                | Evidence                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| tariff-core (+ tariff-catalogue) | Plan / PlanVersion / Contract / ContractSegment model, content-addressed version IDs, Decimal-only money, append-only catalogue, `unmapped_features`          | [tariff-core.md](research/tariff-core.md), [tariff-catalogue.md](research/tariff-catalogue.md) |
| Gladys (energy-contracts + core) | Categorical calendars with `day_starts_at`, a rule grammar validated on many tariff families, French BASE / HP/HC / Tempo history since 2012                  | [gladys-energy-contracts.md](research/gladys-energy-contracts.md)                              |
| EnergieID energy-cost            | Distributor, fees and versioned taxes as first-class parts; injection; capacity tariff; index-based dynamic prices                                            | [energieid-energy-cost.md](research/energieid-energy-cost.md)                                  |
| open-energy-tariffs              | Per-entry licensing with CI enforcement, importers for many countries including the CRE file, 52-country coverage                                             | [open-energy-tariffs.md](research/open-energy-tariffs.md)                                      |
| hupe1980/mako (BO4E)             | BO4E-based product catalogue with immutable price versions and non-overlap constraint; "a missing input is a refusal, never a zero"; German taxes and feed-in | [bo4e-mako.md](research/bo4e-mako.md)                                                          |

## Position of this repository

This repository is a **consumer**, not the owner of the specification. It brings one concrete
external use case: projecting an energy tariff, resolved over an external calendar, into OCPI 2.2.1
tariffs that an EV charging rating engine prices with `ocpi-tariffs`. That use case tests three things a
specification must make explicit: calendar day boundaries, refusal on missing data, and the
separation of excl.-VAT, VAT and other taxes.

## Candidate upstream contributions (drafts, not filed)

| Target                  | Draft title                                     | One line                                                                                                                                     |
| ----------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| tariff-core             | Calendar dependency for day-category tariffs    | Proposal for a named categorical calendar with a day start (Tempo-like), referenced from schedule windows, instead of an opaque `RateSource` |
| tariff-core             | Version ID stable across closing a version      | `content_hash` covers `effective.to`, so setting it changes the version ID                                                                   |
| tariff-core             | Enforce documented validation rules             | 168 h coverage, window overlap, season coverage and version-ID/hash match are documented but not implemented                                 |
| tariff-core             | Refuse or warn when no contract segment matches | `bill` silently falls back to the top-level plan                                                                                             |
| Gladys energy-contracts | Add a LICENSE for code and data                 | No licence file; `package.json` says ISC; data provenance (CRE) unattributed                                                                 |
| Gladys energy-contracts | Keep HT prices next to TTC                      | CRE ships HT columns that the converters drop                                                                                                |
| Gladys core             | Option to refuse a missing calendar value       | A missing Tempo colour silently selects the blue off-peak fallback                                                                           |
| open-energy-tariffs     | Day-type dimension for Tempo/EJP                | Listed as "future" in ARCHITECTURE.md; could reuse the calendar-dependency shape                                                             |
| open-energy-tariffs     | Clarify the licence of French CRE entries       | Entries say "Licence Ouverte / Etalab 2.0"; data.gouv.fr lists the CRE dataset as `notspecified`                                             |
| Shared                  | French conformance fixtures                     | BASE, HP/HC and Tempo at 6 kVA, DST tariff days, missing colour, version change, with expected results                                       |
