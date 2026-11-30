# Changelog

## Unreleased

### Added

- Import Gladys energy-contracts v1 `contracts.json` tariffs (BASE, HP/HC, Tempo) into an
  experimental tariff model, with JSON Schemas and French fixtures credited per source.
- Resolve tariffs over a bounded period against calendar observations: Tempo days run from
  06:00 to 06:00, daylight saving time changes are handled, and a missing Tempo colour stops the
  resolution instead of being defaulted.
- Export resolved schedules as OCPI 2.2.1 tariffs, one per period, and validate them: schema
  checks plus a coverage check that ENERGY elements price every local date exactly once.
- Accept native OCPI 2.2.1 tariffs verbatim and report what an energy-model mapping would lose.
- Price exported tariffs with the EV Charge Ledger estimate API, splitting sessions at every price
  boundary; the end-to-end tests run only against a local Ledger
  ([Ledger integration](docs/ledger-integration.md)).
- Add `bun run demo`, which projects a Tempo contract onto an OCPI tariff and shows the pipeline
  stopping on a missing calendar day.
- Document the architecture, the benchmark of existing tariff models, licensing and the roadmap.

### Changed

- Ship synthetic fixtures under CC0-1.0 instead of CRE-derived tariff data; real CRE and Gladys
  files are only read by opt-in tests (`test:cre-source`, `test:gladys-release`).

### Notes

- Prices are decimal strings computed with `decimal.js`, never binary floating point. OCPI prices
  exclude VAT: tax-included sources are converted with an explicit VAT rate, and rounding to
  4 decimals is reported with its delta.
- Every import, resolution and export returns a conversion report (`LOSSLESS`, `PARTIAL`,
  `UNSUPPORTED`) that names each unmapped feature, such as subscriptions, taxes and calendar
  dependencies; nothing is dropped silently.
