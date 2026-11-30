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
```

## Documentation

- [Architecture](docs/architecture.md)
- [Roadmap](docs/roadmap.md)
- [Research and benchmark](docs/research/README.md)
- [Contributing](CONTRIBUTING.md)

## Licence

Code is licensed under [Apache-2.0](LICENSE). Fixtures derived from third-party data keep the
licence and attribution of their source; see [fixtures/README.md](fixtures/README.md).
