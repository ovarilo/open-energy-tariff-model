# Fixture licences

The repository's code is licensed under [Apache-2.0](../LICENSE). The data
files under `fixtures/` are licensed separately.

## CC0-1.0 (default)

Every file under `fixtures/` is synthetic data written by this project and is
dedicated to the public domain under
[CC0-1.0](../LICENSES/CC0-1.0.txt), except the two files listed below. This
covers the synthetic Gladys v1-shape input, the IR golden files, the synthetic
calendars, the native OCPI tariff, the research fixtures and the example
`tempo:refresh` subscriptions.

## Licence Ouverte / Etalab 2.0 (exceptions)

These files hold real Tempo day colours:

- `calendars/fr-tempo-2026-03-22_2026-04-05.json`;
- `calendars/synthetic/fr-tempo-missing-day-2026-03-25.json` (the same sample
  with one day removed; its remaining values are real).

They are licensed under the
[Licence Ouverte / Open Licence 2.0](https://www.etalab.gouv.fr/licence-ouverte-open-licence/)
(`etalab-2.0`). Attribution: « RTE, via Jour Tempo ». Source and retrieval
date are in [README.md](README.md) and in each file's `provenance` block.

## No other third-party data

No file under `fixtures/` contains CRE tariff values or data from the Gladys
energy-contracts repository. Tests that check the code against those sources
read the files from outside the repository; see
[README.md](README.md#real-sources-used-by-gated-tests).
