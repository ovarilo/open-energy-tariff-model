# Conformance of the reference components

The pivot cases live in [`../spec/conformance/`](../spec/conformance/); an
implementation of the pivot alone runs them without anything from this
directory. This directory holds what is specific to the components of this
repository:

- `sources/<source>/manifest.json`: the conversion cases of one source format,
  a manifest whose `scope` is `{ "kind": "source", "source": "<source>", ... }`
  ([format](../spec/conformance/README.md#manifest)); a further component of
  the same source has its own `sources/<source>/<name>/manifest.json`. The
  reference converters and round-trips are bound by source id in
  [`scripts/conformance/sources.ts`](../scripts/conformance/sources.ts).
- `capabilities/`: what each component claims to support, feature by feature,
  with the cases that prove it. The
  [compatibility matrix](../docs/compatibility/README.md) is generated from
  these declarations.
- `qualifications/<source>/qualification.json`: whether OETM carries the offer
  families of a real tariff source, with documents and cases as evidence, and a
  go/no-go decision per family
  ([Source qualification](../docs/compatibility/qualification.md)). A record may
  have its own `manifest.json` of synthetic pivot cases, which any
  implementation of the pivot can run: `edf-ejp/` and `cre-trve/` do.
  `qualifications/capability-areas.json` groups their mechanisms into the columns
  of the [matrix of real offers](../docs/compatibility/real-offers.md).

To add a source, follow
[adding a source importer](../docs/compatibility/README.md#adding-a-source-importer),
which walks through the Gladys importer as a worked example.

`sources/gladys-contracts-v1/` converts the synthetic Gladys file
[`fixtures/sources/gladys/contracts-v1.synthetic-6kva.json`](../fixtures/README.md)
with the options `key` and `kva`, and compares the plans with the worked
examples of [`spec/examples/0.1/`](../spec/examples/0.1/).

The six other source importers have one directory each, with the source
documents written for their cases under `documents/` and the expected plans,
written by hand from the mapping in `docs/sources/<source>.md`, under
`plans/`; a case may also read a fixture of `fixtures/sources/`:

- `sources/gladys-contracts-v2/`: Gladys v2 templates; options `key` and
  `kva`, as for v1.
- `sources/tariff-core/`: tariff-core plan versions; no option is needed.
- `sources/energieid/`: energy-cost tariffs; options `id`, `name`,
  `timeZone` and `sourceId`, which a tariff file does not carry.
- `sources/myelectricaldata/`: rows of the MyElectricalData offers answer; options
  `providerId`, `name`, `offerType` and `powerKva` (the offer key) and `provider`.
- `sources/open-energy-tariffs/`: catalogue entries; option `priceBasis`,
  which the catalogue does not state.
- `sources/bo4e/`: BO4E `Tarifpreisblatt` documents and a mako product;
  options `timeZone` and `priceBasis`, which standard BO4E does not state.
- `sources/boncourant/`: the Boncourant household CSV; options `network`,
  `subscribedPowerKva`, `option`, `supplier` and `offer`, which select one
  offer. The converter reads the raw text.

`sources/ocpi-2.2.1/` imports OCPI 2.2.1 Tariff objects written for these
cases: one file per case under `tariffs/` (the time-zone cases and the replay
cases share one; `invalid-json.txt` is not JSON on purpose), the expected plans
under `plans/`.
The options are `timeZone` (the Location's IANA zone) and `offer` (the plan
name); the converter reads the raw bytes, which keep the price lexemes, unless
`input` is `"object"`, which selects the parsed document. The tariff files are
kept out of the formatter, which would rewrite their numbers. Each case id
`conversion/<name>` is the `ocpi:conversion/<name>` that
[`docs/sources/ocpi-2.2.1.md`](../docs/sources/ocpi-2.2.1.md) cites.

`sources/ocpi-2.2.1/native/` holds the round-trip cases of the native OCPI
exporter (component `exporter/ocpi-2.2.1-native`, specification section
12.4): each tariff under `native/tariffs/` is imported and emitted again from
its original bytes (`round-trip/bytes/<name>`, compared byte for byte) or from
the parsed document (`round-trip/object/<name>`, compared under JCS with
`native/expected/`). Two byte cases reuse the import cases' tariffs whose
pivot mapping is `PARTIAL` or `UNSUPPORTED`. The `native/tariffs/` files are
kept out of the formatter as well: their bytes are the expectation.

`sources/ocpi-2.2.1/export/` holds the cases of the schedule exporter
(component `exporter/ocpi-2.2.1`): `export/<name>` exports a resolved
schedule of `export/schedules/` with the options `countryCode`, `partyId`,
`tariffId`, `lastUpdated` and `vatRatePercent`, and compares the OCPI tariff,
when given, with `export/expected/`; `round-trip/semantic/<name>` imports a
tariff of `export/round-trip/tariffs/`, resolves it over the case's period
without calendar observations and exports it again, comparing the schedule
with `export/round-trip/schedules/` and, when given, the OCPI tariff with
`export/round-trip/expected/`. The
[OCPI 2.2.1 mapping](../docs/sources/ocpi-2.2.1.md#round-trips-and-limitations)
explains what these round-trips show and what they cannot.

## Licence

The files of this directory, and the fixtures and examples they reference, are
synthetic data invented by this project and released under
[CC0-1.0](../LICENSES/CC0-1.0.txt). They contain no real tariff and no text or
schema from the OCPI specification. The qualification records describe real
offers in our own words, quote no price and link the documents they cite, which
keep their own terms.
