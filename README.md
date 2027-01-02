# Open Energy Tariff Model (OETM)

[![CI](https://github.com/ovarilo/open-energy-tariff-model/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ovarilo/open-energy-tariff-model/actions/workflows/ci.yml)
[![Code licence: Apache-2.0](https://img.shields.io/badge/code-Apache--2.0-blue)](LICENSE)
[![Specification licence: CC BY 4.0](https://img.shields.io/badge/spec-CC%20BY%204.0-lightgrey)](LICENSES/CC-BY-4.0.txt)
[![Status: alpha](https://img.shields.io/badge/status-alpha-orange)](#status)

An open, vendor-neutral model for electricity supply tariffs, with a TypeScript reference
implementation. OCPI is one adapter among others, not the model itself.

## Status

> **Alpha, not stable.** OETM 0.1 is an experimental draft RFC; it is not community-approved and
> may change incompatibly in any 0.x revision. The reference implementation has no stable API.
> Feedback from tariff-format maintainers and implementers is welcome
> ([Feedback](#feedback)).

- Latest revision: [`v0.1.0-alpha.2`](https://github.com/ovarilo/open-energy-tariff-model/releases/tag/v0.1.0-alpha.2)
  (2026-12-21), the first public one ([changelog](CHANGELOG.md)). The previous revision,
  `v0.1.0-alpha.1`, was published under the former name Energy Tariff Pivot (ETP).
- The package: `npm install @ovarilo/oetm@alpha` ([package](docs/package.md)).

## The problem

Every tariff project defines its own model, and each covers a different part of the problem:
supplier catalogues have offers and versions, home-automation tools have categorical calendars
such as the French Tempo day colours, energy-market standards have taxes and network charges,
community datasets have per-entry licensing. No two families share a model, so a tariff written
for one cannot be read by another without a custom converter that often loses or invents data
silently (a missing Tempo colour read as a blue day, a missing price read as zero). The
[benchmark](docs/research/benchmark.md) records what was compared.

## Scope

OETM describes **prices**, not bills. Version 0.1 defines seven JSON document types:

| Document                      | Content                                                                                  |
| ----------------------------- | ---------------------------------------------------------------------------------------- |
| Tariff plan                   | A public offer, its successive immutable versions and their price components             |
| Contract                      | The private parameters of one subscription (subscribed power, off-peak windows)          |
| Calendar observation snapshot | Observed values of an external calendar, such as Tempo colours, with their provenance    |
| Price index snapshot          | Prices that one source states for an index, such as a day-ahead market price             |
| Resolved schedule             | The prices that apply over a bounded period, with explicit gaps where a value is unknown |
| Conversion report             | What a converter kept, lost, assumed or refused (`LOSSLESS`, `PARTIAL`, `UNSUPPORTED`)   |

Prices are decimal strings, dates use time zones and tariff days explicitly, and an unknown
calendar value or price is a gap, never a default.

### Non-goals

- **No rating or billing engine.** Amounts are computed by consumers of the exported tariffs,
  for example OCPI rating libraries such as [`ocpi-tariffs`](https://crates.io/crates/ocpi-tariffs).
  [`examples/consumption-cost/`](examples/consumption-cost/README.md) is a small one, for the energy
  charge of measured consumption.
- **No tariff catalogue.** Catalogues stay with their maintainers; the fixtures here exist for
  tests and conformance only.
- **No private customer data.** Contracts are private by definition and never published.
- **No transport protocol.** OETM is a document format; OCPI and others carry tariffs.

## Architecture

The repository holds two things, kept separate:

1. **The specification** ([`spec/`](spec/README.md)), normative and language-independent: the
   RFC, JSON Schemas, synthetic examples and conformance cases.
2. **The reference implementation** ([`src/`](src/index.ts)), which follows the specification:
   it is not normative.

```text
 source formats            OETM 0.1 core                        targets
 ───────────────     ─────────────────────────────────     ─────────────────
 Gladys, OCPI,   →   importers → plan + contract       →   OCPI 2.2.1 exporter
 tariff-core,        validation (schema, ETP-SEM rules)    (time-bounded tariffs)
 BO4E, EnergieID,    resolution over calendar snapshots
 open-energy-        → resolved schedule
 tariffs             every step → conversion report
```

Module boundaries are enforced by tests ([ADR 0002](docs/adr/0002-internal-modules-and-dependency-rules.md));
network code lives only in `src/integrations`. Details: [architecture](docs/architecture.md).

## Specification

- RFC: [OETM 0.1](spec/open-energy-tariff-model-0.1.md) (CC BY 4.0), with its semantic rules
  `ETP-SEM-NNN` (identifiers keep the former name, RFC Section 10.4).
- JSON Schemas (draft 2020-12): [`spec/schemas/0.1/`](spec/schemas/0.1/). Each `$id` is
  `https://ovarilo.github.io/open-energy-tariff-model/spec/0.1/<name>.schema.json`; the schemas
  are served there once the repository is public and a revision is released
  ([ADR 0007](docs/adr/0007-serve-schemas-at-their-id.md)). Until then, use the files of the
  release tag.
- Examples: [`spec/examples/0.1/`](spec/examples/0.1/); conformance cases:
  [`spec/conformance/`](spec/conformance/README.md).
- Revisions, tags and the change policy: [spec/README.md](spec/README.md#versioning) and
  [ADR 0003](docs/adr/0003-etp-draft-revision-policy.md).
- Open questions: [RFC Annex E](spec/open-energy-tariff-model-0.1.md#annex-e-open-questions).

## Reference implementation

TypeScript, ESM, running on Node 26 for its native `Temporal` (other runtimes:
[#37](https://github.com/ovarilo/open-energy-tariff-model/issues/37)); prices use `decimal.js`,
never binary floating point. The public API is the explicit list in [`src/index.ts`](src/index.ts),
experimental; installation, compatibility and the API contract are in [docs/package.md](docs/package.md).

```sh
git clone https://github.com/ovarilo/open-energy-tariff-model.git
cd open-energy-tariff-model
mise install                                # Node 26 and Bun, pinned in mise.toml
mise exec -- bun install --frozen-lockfile
mise exec -- bun run check                  # formatting, lint, type check
mise exec -- bun run test                   # offline suite
```

Without [mise](https://mise.jdx.dev/), install the Node and Bun versions of
[`mise.toml`](mise.toml) and run the same `bun` commands.

### Checking a plan for mistakes

A valid plan can still hold two prices for one moment, or none. `lintTariffPlan(plan)` looks for
such mistakes without a period, a contract or calendar data, and returns warnings: see
[docs/lint.md](docs/lint.md).

### Supported sources

From the [compatibility matrix](docs/compatibility/matrix.md), generated by
`bun run conformance:matrix` from conformance cases that pass. A feature not listed for a
component is either supported or not evaluated; the matrix has the full detail.
[Real offers against OETM](docs/compatibility/real-offers.md) shows what the model carries of
real offers, and the issue behind each limit.

| Component                                                                                                                                 | Cases   | Losses and refusals reported by the matrix                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Gladys energy-contracts v1](docs/sources/gladys.md) importer                                                                             | 6/6     | None                                                                                                                                                                                                                                                                   |
| [Gladys energy-contracts v2](docs/sources/gladys.md) importer                                                                             | 8/8     | Supported with loss for 14 features (calendars, time windows, versions, composition, subscription and its proration); time zones unsupported (the format has none)                                                                                                     |
| [OCPI 2.2.1](docs/sources/ocpi-2.2.1.md) importer                                                                                         | 47/47   | Supported with loss: price components, effective dates, unknown prices, schedule gaps, closed dimension set, energy mix                                                                                                                                                |
| [tariff-core](docs/sources/tariff-core.md) importer                                                                                       | 7/7     | Unknown prices supported with loss                                                                                                                                                                                                                                     |
| [BO4E / mako](docs/sources/bo4e.md) importer                                                                                              | 8/8     | None                                                                                                                                                                                                                                                                   |
| [EnergieID energy-cost](docs/sources/energieid.md) importer                                                                               | 7/7     | None                                                                                                                                                                                                                                                                   |
| [Boncourant household survey](docs/sources/boncourant.md) importer (a dataset, read as a source)                                          | 7/7     | Every plan supported with loss: the file dates its readings, not the prices                                                                                                                                                                                            |
| [CRE regulated tariffs](docs/sources/cre-trve.md) importer (French reference prices, Base and Tempo options)                              | 11/11   | Every plan supported with loss: the hour of a price change and the customers left out are assumptions                                                                                                                                                                  |
| [open-energy-tariffs](docs/sources/open-energy-tariffs.md) importer (a dataset, read as a source)                                         | 11/11   | None                                                                                                                                                                                                                                                                   |
| [MyElectricalData](docs/sources/myelectricaldata.md) importer (French offers: single price, peak/off-peak, Tempo, weekend, seasonal, EJP) | 20/20   | Effective dates supported with loss (whole days only). The rules the catalogue gives for an offer are applied; without one, weekend and hourly seasonal offers are partial, and night offers and announced peak days refused, unless the caller states what is missing |
| OCPI 2.2.1 exporter                                                                                                                       | 54/54   | Subscriptions unsupported (reported, never a session fee; spread over hours only if the caller gives them); arbitrary precision supported with loss (OCPI numbers); schedule gaps unsupported (a gap stops the export)                                                 |
| OCPI 2.2.1 native passthrough                                                                                                             | 21/21   | Passthrough only: a native tariff is emitted again byte for byte                                                                                                                                                                                                       |
| Reference core (validation, resolution, identity)                                                                                         | 327/327 | 8 features not evaluated, most of them outside 0.1 (for example dynamic prices)                                                                                                                                                                                        |

"None" means no reported loss among the features evaluated, not full coverage: each source
document lists what its format cannot express.

## Example: Tempo → OETM → OCPI

Offline, from a clone, with the synthetic Tempo 6 kVA Gladys contract and a real sample of
Tempo colours (« RTE, via Jour Tempo », Licence Ouverte 2.0):

```sh
mise exec -- bun run demo
```

1. **Import**: the Gladys v1 contract becomes an OETM tariff plan and contract terms, with a
   conversion report (`PARTIAL`: Gladys states no time zone, no price basis, and the
   subscription is not projected). An equivalent plan is in
   [`spec/examples/0.1/tariff-plan.gladys-synthetic-tempo-6kva.json`](spec/examples/0.1/tariff-plan.gladys-synthetic-tempo-6kva.json).
2. **Resolve**: the plan is resolved over tariff days 2026-03-27 to 2026-03-31 against the
   colour snapshot, with the Tempo day starting at 06:00 Europe/Paris and the daylight saving
   change of 2026-03-29.
3. **Export**: the schedule becomes one OCPI 2.2.1 tariff, prices excluding VAT from an explicit
   20 % rate, checked by a validator that every local date is covered exactly once.
4. **Missing value**: the demo runs again with one colour removed and stops with
   `UNSUPPORTED` instead of guessing a colour.

Live Tempo colours: `bun run tempo:live` and `bun run tempo:refresh`
([Live Tempo observations](docs/tempo-live.md)).

## Known limitations

- The specification is a draft: open questions are listed in
  [RFC Annex E](spec/open-energy-tariff-model-0.1.md#annex-e-open-questions), and features such as
  dynamic prices are outside 0.1. A levy set as a percentage of another
  charge, such as the French CTA, is carried as an amount only
  ([#84](https://github.com/ovarilo/open-energy-tariff-model/issues/84)).
- Subscription charges are not projected to OCPI; the OCPI export needs a VAT rate, from
  the plan or from the caller.
- OCPI 2.2.1 import: `last_updated` is read as the publication instant, and a tariff handed over already
  parsed cannot reveal digits lost before the import
  ([round-trips and limitations](docs/sources/ocpi-2.2.1.md#round-trips-and-limitations)).
- Gated suites (`test:*-release`, `test:jourtempo`, `test:rte` and others) need a local
  service, downloaded data or credentials, and do not run in CI
  ([AGENTS.md](AGENTS.md#commands), [fixtures/README.md](fixtures/README.md)).
- Temporal semantics and VAT conversion: [architecture](docs/architecture.md#temporal-semantics).

## Roadmap

The first goal is a useful calculation: given a residential contract and dated consumption, a
reproducible energy cost. OETM stays international and vendor-neutral, so tariffs from other
countries are studied in parallel, before the model is stabilized.

| Milestone                                                                                            | Outcome                                                                       | Waits for                                        |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------ |
| [MVP 1 — Base](https://github.com/ovarilo/open-energy-tariff-model/milestone/11)                     | Energy cost of a contract with a single price                                 | Nothing                                          |
| [MVP 2 — Tempo](https://github.com/ovarilo/open-energy-tariff-model/milestone/12)                    | Energy cost with confirmed Tempo colours                                      | MVP 1                                            |
| [MVP 3 — EJP](https://github.com/ovarilo/open-energy-tariff-model/milestone/13)                      | Energy cost with confirmed EJP event days                                     | MVP 1                                            |
| [Domain validation](https://github.com/ovarilo/open-energy-tariff-model/milestone/14)                | Tariff mechanisms of several countries and standards tested against the model | Nothing: runs in parallel                        |
| [Operational stabilization](https://github.com/ovarilo/open-energy-tariff-model/milestone/15)        | A reference release with documented compatibility                             | The MVPs and the main findings of the validation |
| [Network, production and sharing](https://github.com/ovarilo/open-energy-tariff-model/milestone/16)  | Model extensions, each backed by evidence                                     | The reference release                            |
| [Flexibility and interoperability](https://github.com/ovarilo/open-energy-tariff-model/milestone/17) | Optional profiles and adapters                                                | The standards benchmark                          |

The calculation is a consumer of the resolved prices: its place is decided in
[#296](https://github.com/ovarilo/open-energy-tariff-model/issues/296), and the non-goals
above still hold. Each milestone states its acceptance criteria and dependencies; the order of
the work and the list of tariff mechanisms are in
[#258](https://github.com/ovarilo/open-energy-tariff-model/issues/258). There are no due dates.

What the model can express, what the implementation supports, what a cost can be calculated from
and what a catalogue may publish are
[four separate questions](docs/compatibility/qualification.md#four-separate-questions).

## Feedback

OETM only becomes a shared model if other maintainers shape it. Open an
[issue](https://github.com/ovarilo/open-energy-tariff-model/issues) to report a tariff your
format carries that OETM 0.1 cannot express, a conversion that loses data, or a disagreement with
the RFC. A converter for another format is welcome: the conformance manifests and the
[compatibility matrix](docs/compatibility/README.md) explain how a component declares and proves
what it supports.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md): Developer Certificate of Origin sign-off, Conventional
Commits, tests first, synthetic fixtures only. Decisions are recorded as
[ADRs](docs/adr/README.md). Report a vulnerability privately as described in
[SECURITY.md](SECURITY.md), not in a public issue.

## Licence

| Item                                                      | Licence                             |
| --------------------------------------------------------- | ----------------------------------- |
| Code and JSON Schemas                                     | [Apache-2.0](LICENSE)               |
| RFC prose under `spec/`                                   | [CC BY 4.0](LICENSES/CC-BY-4.0.txt) |
| Synthetic fixtures, examples and conformance cases        | [CC0-1.0](LICENSES/CC0-1.0.txt)     |
| Real Tempo colour sample (« RTE, via Jour Tempo »)        | Licence Ouverte 2.0                 |
| Copied upstream examples (EnergieID, open-energy-tariffs) | Their upstream licence              |

Exceptions are listed in [fixtures/LICENSE.md](fixtures/LICENSE.md). Real tariff data (CRE,
Gladys, Boncourant) is not redistributed: opt-in tests read it from downloaded files. OCPI is a conceptual
reference only; no OCPI text is copied. Details: [docs/licensing.md](docs/licensing.md).
