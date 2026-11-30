# energy-tariff-ocpi

Experimental interoperability layer, part of the Ovarilo ecosystem, that:

1. imports energy supply tariffs from **existing** open representations,
2. resolves them over external calendars (for example the French Tempo day colours),
3. exports time-bounded **OCPI 2.2.1 tariffs** that EV charging software, such as the
   [EV Charge Ledger](https://github.com/juherr/ev-charge-ledger), can price.

It deliberately does **not** provide a rating engine, a billing engine or a tariff catalogue.
Rating stays in the Ledger and its Rust dependency
[`ocpi-tariffs`](https://crates.io/crates/ocpi-tariffs); catalogues stay with their existing
maintainers.

> Status: **M0 — discovery and proof of concept.** No API is stable.

## Quick start

```sh
mise install
mise exec -- bun install --frozen-lockfile
mise exec -- bun run check
mise exec -- bun run test
mise exec -- bun run demo
```

`bun run demo` projects the EDF Tempo 6 kVA contract onto an OCPI 2.2.1 tariff over real Tempo
colours, prints the conversion report and the tariff, then shows the same pipeline stopping on a
missing calendar day.

Pricing the exported tariffs against a live EV Charge Ledger (`bun run test:ledger`) needs a
local Ledger; see [Ledger integration](docs/ledger-integration.md).

## What works in M0

- **Gladys import**: Gladys energy-contracts v1 `contracts.json` into the tariff IR, with a
  conversion report (TTC basis, integer scaling, inclusive end dates).
- **Resolution**: Tempo, HP/HC and BASE resolved over a bounded period, with the Tempo 06:00 day
  start and daylight saving time changes; a missing Tempo colour is never defaulted.
- **OCPI 2.2.1 export**: one tariff per period, excl.-VAT prices from an explicit VAT rate, and
  a validator that checks the schema and that ENERGY elements cover every local date exactly
  once.
- **Native OCPI passthrough**: OCPI 2.2.1 tariffs accepted verbatim (`LOSSLESS`).
- **Live Ledger pricing**: exported tariffs priced by the EV Charge Ledger estimate API, with
  sessions split at every price boundary; `estimateProjected` refuses a session that would be
  mispriced.

## Known limitations

- Temporal semantics, VAT conversion and open assumptions (such as the instant a new version
  takes effect): [architecture](docs/architecture.md#temporal-semantics).
- Ledger-side behaviours the export works around (one tariff per session, unmatched periods
  priced at zero, restrictions evaluated at the start of each period):
  [Ledger integration](docs/ledger-integration.md#observed-ledger-behaviours).

## Documentation

- [Architecture](docs/architecture.md)
- [Ledger integration](docs/ledger-integration.md)
- [Roadmap](docs/roadmap.md)
- [Research and benchmark](docs/research/README.md)
- [Fixtures and their sources](fixtures/README.md)
- [Contributing](CONTRIBUTING.md)

## Licence

Code is licensed under [Apache-2.0](LICENSE). Fixtures are synthetic data released under
[CC0-1.0](LICENSES/CC0-1.0.txt), except a real Tempo colour sample that keeps the Licence Ouverte 2.0
and the attribution « RTE, via Jour Tempo »; see [fixtures/LICENSE.md](fixtures/LICENSE.md). Real
tariff data (CRE, Gladys) is not redistributed: opt-in tests read it from downloaded files, as
described in [fixtures/README.md](fixtures/README.md).
