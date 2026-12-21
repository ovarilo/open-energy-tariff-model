# Open Energy Tariff Model (OETM)

Experimental interoperability layer for energy supply tariffs, part of the Ovarilo ecosystem. It
holds:

1. the **Open Energy Tariff Model (OETM)** specification: a neutral, JSON-based representation of
   electricity supply tariffs, their versions and the external calendars (such as the French
   Tempo day colours) that select their prices, with JSON Schemas, examples and conformance
   cases ([`spec/`](spec/README.md));
2. its **TypeScript reference implementation**: importers from existing representations
   (Gladys energy-contracts v1 and v2, native OCPI 2.2.1 tariffs), validation, resolution over a
   bounded period, and an **OCPI 2.2.1 exporter** producing time-bounded tariffs that EV
   charging software, such as the [EV Charge Ledger](https://github.com/juherr/ev-charge-ledger),
   can price.

It deliberately does **not** provide a rating engine, a billing engine or a tariff catalogue.
Amounts are computed by the Ledger and its Rust dependency
[`ocpi-tariffs`](https://crates.io/crates/ocpi-tariffs); catalogues stay with their existing
maintainers.

> Status: **OETM 0.1 is a draft RFC**, experimental and not stable: it may change incompatibly.
> The package is private at version 0.0.0 and no API is stable.

## Quick start

```sh
mise install
mise exec -- bun install --frozen-lockfile
mise exec -- bun run check
mise exec -- bun run test
mise exec -- bun run demo
```

Run everything through `mise exec`: the code relies on Node 26's native `Temporal`.

`bun run demo` projects the EDF Tempo 6 kVA contract onto an OCPI 2.2.1 tariff over real Tempo
colours, prints the conversion report and the tariff, then shows the same pipeline stopping on a
missing calendar day. `bun run tempo:live` and `bun run tempo:refresh` read live Tempo colours
([Live Tempo observations](docs/tempo-live.md)).

`bun run test` skips the gated suites, which need a local service, downloaded data or
credentials: `test:ledger` (a local EV Charge Ledger, see
[Ledger integration](docs/ledger-integration.md)), `test:cre-source` and `test:gladys-release`
(see [fixtures/README.md](fixtures/README.md)), `test:jourtempo` and `test:rte` (live APIs).

## What works

- **Specification**: the [OETM 0.1 draft](spec/open-energy-tariff-model-0.1.md) with JSON Schemas for
  tariff plans, contracts, calendar observation snapshots, resolved schedules and conversion
  reports, synthetic examples, and conformance cases run by `tests/spec`.
- **Validation**: schema validation and the semantic rules (`ETP-SEM-NNN`) of the RFC.
- **Gladys import**: a Gladys energy-contracts v1 or v2 contract into an OETM plan and contract
  terms, with a conversion report (tax-included basis, integer scaling, inclusive end dates; for
  v2, first-match rules, back-filled spans and calendar fallbacks, see
  [docs/sources/gladys.md](docs/sources/gladys.md)).
- **Native OCPI import**: OCPI 2.2.1 tariffs kept verbatim for passthrough, emitted again byte
  for byte from their bytes (RFC Section 12.4), and mapped to an OETM plan with OCPI's first-match
  order and every loss reported.
- **Resolution**: BASE, HP/HC and Tempo resolved over a bounded period, with the Tempo 06:00 day
  start and daylight saving time changes; component groups compose as `EXCLUSIVE`,
  `FIRST_MATCH` or `SUM`; a missing calendar value or price is a gap, never a default.
- **OCPI 2.2.1 export**: one tariff per period, excl.-VAT prices from an explicit VAT rate, and a
  validator that checks the schema and that ENERGY elements cover every local date exactly once.
- **Conformance**: language-independent cases for the pivot and for each source format
  (conversion, export and round-trip cases), and a
  [compatibility matrix](docs/compatibility/README.md) generated from the passing cases.
- **Live Ledger pricing**: exported tariffs priced by the EV Charge Ledger estimate API, with
  sessions split at every price boundary; `estimateProjected` refuses a session that would be
  mispriced.

## Known limitations

- Implementation limitations (unresolved subscription charges, OCPI features mapped as losses,
  daylight saving boundaries) and what comes next: the
  [milestones](https://github.com/ovarilo/open-energy-tariff-model/milestones) and their issues.
- OCPI 2.2.1: a tariff without `start_date_time` starts on 1970-01-01 with a reported loss,
  `last_updated` is read as the publication instant, and a tariff handed over already parsed
  cannot reveal digits lost before the import; unknown prices are gaps, never zero
  ([round-trips and limitations](docs/sources/ocpi-2.2.1.md#round-trips-and-limitations)).
- Open questions of the specification: [RFC Annex E](spec/open-energy-tariff-model-0.1.md#annex-e-open-questions).
- Temporal semantics, VAT conversion and the OCPI projection:
  [architecture](docs/architecture.md#temporal-semantics).
- Ledger-side behaviours the export works around (one tariff per session, unmatched periods
  priced at zero, restrictions evaluated at the start of each period):
  [Ledger integration](docs/ledger-integration.md#observed-ledger-behaviours).

## Documentation

- [Specification](spec/README.md) and [architecture decision records](docs/adr/README.md)
- [Architecture](docs/architecture.md)
- [Licensing](docs/licensing.md)
- [Ledger integration](docs/ledger-integration.md)
- [Research and benchmark](docs/research/README.md)
- [Fixtures and their sources](fixtures/README.md)
- [Contributing](CONTRIBUTING.md)

## Licence

Code and JSON Schemas are licensed under [Apache-2.0](LICENSE). The RFC prose under `spec/` is
licensed under [CC-BY-4.0](LICENSES/CC-BY-4.0.txt). Fixtures, examples and conformance cases are
synthetic data released under [CC0-1.0](LICENSES/CC0-1.0.txt), except a real Tempo colour sample
that keeps the Licence Ouverte 2.0 and the attribution « RTE, via Jour Tempo »; see
[fixtures/LICENSE.md](fixtures/LICENSE.md). Real tariff data (CRE, Gladys) is not redistributed:
opt-in tests read it from downloaded files, as described in
[fixtures/README.md](fixtures/README.md). Details: [docs/licensing.md](docs/licensing.md).
