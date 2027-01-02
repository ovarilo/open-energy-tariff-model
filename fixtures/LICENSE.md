# Fixture licences

The repository's code is licensed under [Apache-2.0](../LICENSE). The data
files under `fixtures/` are licensed separately.

## CC0-1.0 (default)

Every file under `fixtures/` is synthetic data written by this project and is
dedicated to the public domain under
[CC0-1.0](../LICENSES/CC0-1.0.txt), except the files listed below. This
covers the synthetic Gladys v1- and v2-shape inputs, the synthetic
MyElectricalData offers, the synthetic Boncourant survey, the synthetic CRE tables, the synthetic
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

## MIT (EnergieID energy-cost examples)

These files are JSON renderings of example tariffs of EnergieID energy-cost
(https://github.com/EnergieID/energy-cost, `examples/tariffs/scheduled.yml` and
`examples/tariffs/fixed.yml` at `860a497b3e92f9c34a4673ee05df4734e2feadeb`):

- `sources/energieid/tariff.upstream-scheduled-example.json`;
- `sources/energieid/tariff.upstream-fixed-example.json`.

They keep the upstream MIT licence, reproduced in full:

```text
MIT License

Copyright (c) 2026 EnergieID cvso

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

The synthetic `sources/energieid/tariff.synthetic-distributor.json` is CC0-1.0
like the other synthetic files.

## open-energy-tariffs entries (exceptions)

Two entries of the open-energy-tariffs catalogue
(https://github.com/botts7/open-energy-tariffs, commit
`2c18d5bfc0e0cfdf7d0882b05e1f07e1265c42b7`) are copied verbatim under the
licence their own `meta.license` states,
[CC0-1.0](../LICENSES/CC0-1.0.txt):
`sources/open-energy-tariffs/upstream/ca-on-ontario-oeb-rpp-time-of-use-winter.json`
and `sources/open-energy-tariffs/upstream/us-al-alabama-power-co-family-dwelling-service.json`.

The other files under `sources/open-energy-tariffs/` are synthetic (CC0-1.0).
The Danish network tariff is one of them: the upstream Cerius entry says
CC-BY-4.0 only in its own `meta.license` and notes, and neither the
catalogue's attribution files nor a cited Energinet licence back that
statement, so its rates are not copied. `synthetic/dk-network-tou.synthetic.json`
has invented rates and keeps `meta.license: "CC-BY-4.0"` to exercise the
importer's attribution path.

## No other third-party data

No file under `fixtures/` contains CRE tariff values, data from the Gladys
energy-contracts repository or the Boncourant survey, or an open-energy-tariffs entry other than the
two above. Tests that check the code against those sources
read the files from outside the repository; see
[README.md](README.md#real-sources-used-by-gated-tests).
