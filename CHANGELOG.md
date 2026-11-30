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
- Read live Tempo colours from the public Jour Tempo API as per-day observations (confirmed,
  provisional or unknown) with their source and authority. Only confirmed days reach the
  resolver, and days from a mirror source such as Jour Tempo only when the caller accepts them
  explicitly; an unpublished colour stays missing instead of becoming blue.
- Cache observations between refreshes in memory or in a versioned JSON file: a failed refresh
  keeps the last good data, and a corrected colour keeps its earlier revisions. A new projection
  uses today's and later Tempo days only from fresh data; stale data still serves past days and
  historical replays.
- Add `bun run tempo:live`, which projects the latest confirmed Tempo days onto an OCPI tariff
  and can price a sample session on a local Ledger
  ([Live Tempo observations](docs/tempo-live.md)), and the gated live suite
  `bun run test:jourtempo`.
- Read Tempo colours from RTE's own API, the authoritative source, with your RTE Data
  credentials: `tempo:live --provider rte`, or `--provider rte,jourtempo` to combine both
  sources, where RTE wins and a disagreement leaves the day out. The gated live suite is
  `bun run test:rte` ([RTE setup](docs/tempo-live.md#rte-setup)).
- Refresh on a schedule with `tempo:live --interval <seconds>`, which repeats the refresh and
  projection while respecting the cache policy, until Ctrl+C.

- Refresh Tempo projections as the calendar changes: each changed day emits a
  `calendar.updated` event, only the bounded projections it affects are regenerated, and a new
  content gets a new OCPI tariff id announced by `projection.updated`. Event ids and revisions
  derive from content and event ids chain per subject, so an unchanged poll emits nothing, a
  repeated event keeps its id for deduplication, and a published tariff id is never reused for
  other content
  ([Refresh and events](docs/tempo-live.md#refresh-and-events)).
- Add `bun run tempo:refresh`, which prints the refresh events and projections as JSON, once or
  in watch mode, and can price a sample session per new revision on a local Ledger. It takes
  the same `--provider` sources as `tempo:live` (`rte`, `jourtempo`, `static`, comma lists).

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
