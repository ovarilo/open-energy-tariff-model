# Licensing

Status on 2026-11-30, from the [research notes](research/README.md); the specification's
licences were added on 2026-12-07. This is a record of what was
read, not legal advice. Software licences and dataset licences are kept apart: a permissive code
licence says nothing about the data a project ships, and the reverse.

## This repository

| Item                                             | Licence                                                   | Note                                                                                                                                                    |
| ------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code                                             | Apache-2.0 ([LICENSE](../LICENSE))                        | Kept: [ADR 0001](adr/0001-rfc-first-energy-tariff-pivot.md) changes no existing licence; the JSON Schemas under `spec/schemas/` share it                |
| Synthetic fixtures (invented values, own format) | CC0-1.0 ([LICENSES/CC0-1.0.txt](../LICENSES/CC0-1.0.txt)) | **Decided** 2026-11-30: every fixture is synthetic and CC0-1.0 unless [fixtures/LICENSE.md](../fixtures/LICENSE.md) lists it as an exception            |
| Real third-party data in fixtures                | The source's terms, never Apache-2.0 or CC0-1.0           | Only the Tempo colour sample and its missing-day derivative (Licence Ouverte 2.0, « RTE, via Jour Tempo »); each states its source, date, URL and terms |

## Specification

The Energy Tariff Pivot specification under `spec/` carries its own licences, decided on
2026-12-07 in [ADR 0001](adr/0001-rfc-first-energy-tariff-pivot.md). No existing licence changes.

| Item                                                                   | Licence                                                                                      |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| RFC prose (`spec/energy-tariff-pivot-*.md`)                            | CC-BY-4.0 ([LICENSES/CC-BY-4.0.txt](../LICENSES/CC-BY-4.0.txt))                              |
| JSON Schemas (`spec/schemas/`)                                         | Apache-2.0 ([LICENSE](../LICENSE)), like the code                                            |
| Examples and conformance cases (`spec/examples/`, `spec/conformance/`) | CC0-1.0 ([LICENSES/CC0-1.0.txt](../LICENSES/CC0-1.0.txt)): synthetic data, like the fixtures |

OCPI is a conceptual reference only. Its specification is under CC BY-ND 4.0
(`ocpi/ocpi`, `copyright.asciidoc` at tags `2.2.1` `480973547169dee2fe6d12b1a0fe604623efcbb5`,
`v2.2.1-d2` `d7d82b6524106e0454101d8cde472cd6f807d9c7`, `v2.3.0`
`5a675d3a21c045c64b7b0d00abbd422fe9947060` and `2.3.0-ed2`
`f7f053ae79b3d2a95d38164e69e0226748909900`; see
[sources/ocpi-2.2.1.md](sources/ocpi-2.2.1.md#upstream-sources)), which
does not allow distributing adapted material, so no OCPI prose, table or schema is copied or
adapted into `spec/`. Quoting OCPI in documentation stays under the recommendation recorded
below. The OCPI 2.2.1 types in `src/ocpi/v221` and the tariff JSON Schema in `schemas/ocpi/`, written
by this project, describe the format the exporter targets; they are not part of the
specification.

### Data licences inside ETP documents

The licence of a tariff's data travels with the data: every tariff plan records it in
`provenance.licence`, as an SPDX identifier or, when the source states none, in words (RFC
Section 3.6). A producer must not invent one. The Gladys importer sets `NOASSERTION` and adds a
note that energy-contracts declares no licence for its data, so reuse rights follow the upstream
source (CRE for the EDF keys) (`src/importers/gladys/import-contract.ts`).

## Software and dataset licences per project

| Project                         | Software licence                                                                                                          | Dataset licence                                                                                                                              | Note                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| tariff-core                     | MIT                                                                                                                       | No dataset; the AU fixtures state no licence                                                                                                 | [tariff-core.md](research/tariff-core.md)                         |
| tariff-catalogue                | MIT                                                                                                                       | Not stated; harvested data lives in Cloudflare R2, not in git                                                                                | [tariff-catalogue.md](research/tariff-catalogue.md)               |
| Gladys energy-contracts         | **No LICENSE file.** `package.json:11` declares `ISC`; `lib/gladys/convertPriceRows.js:1-11` carries an Apache-2.0 header | None declared, no attribution. EDF rows are reformatted CRE files; other suppliers are hand-written JSON with no stated source               | [gladys-energy-contracts.md](research/gladys-energy-contracts.md) |
| Gladys core                     | Apache-2.0                                                                                                                | n/a; Tempo colours come from the proprietary Gladys Plus gateway                                                                             | same                                                              |
| EnergieID energy-cost           | MIT                                                                                                                       | Bundled Belgian data under the repo MIT; terms of the upstream sources (VREG, Fluxys, Synergrid…) not examined                               | [energieid-energy-cost.md](research/energieid-energy-cost.md)     |
| open-energy-tariffs             | MIT text, GitHub `NOASSERTION` (data note appended, LICENSE:23-28)                                                        | Per entry `meta.license`; French entries `other` with the note "Licence Ouverte / Etalab 2.0"; LICENSE and LICENSING.md disagree on AER data | [open-energy-tariffs.md](research/open-energy-tariffs.md)         |
| BO4E-Schemas                    | No LICENSE file; `pyproject.toml` says MIT (BO4E-python: MIT)                                                             | n/a                                                                                                                                          | [bo4e-mako.md](research/bo4e-mako.md)                             |
| hupe1980/mako, hupe1980/billing | MIT OR Apache-2.0                                                                                                         | n/a                                                                                                                                          | same                                                              |
| ratebook                        | Apache-2.0                                                                                                                | CC0-1.0                                                                                                                                      | [ratebook.md](research/ratebook.md)                               |
| EDF_Simulateur_Prix             | GPL-3.0                                                                                                                   | GPL-3.0; spot series CC BY 4.0 (energy-charts / SMARD); EDF Tempo/EJP API terms not cited                                                    | [edf-simulateur-prix.md](research/edf-simulateur-prix.md)         |
| OCPI specification              | —                                                                                                                         | Spec text CC BY-ND 4.0 (`copyright.asciidoc`); OpenAPI repository has no licence                                                             | [ocpi-tariffs.md](research/ocpi-tariffs.md)                       |
| `ocpi-tariffs` crate            | MIT OR Apache-2.0                                                                                                         | n/a                                                                                                                                          | same                                                              |
| EV Charge Ledger                | `AGPL-3.0-or-later OR LicenseRef-Commercial` (`LICENSE:1-17`)                                                             | No separate data licence stated                                                                                                              | [ev-charge-ledger.md](research/ev-charge-ledger.md)               |

## Public data sources

From [french-tariff-data.md](research/french-tariff-data.md) §3.

| Source                                                    | Terms                                                                                                                                                                                                                                                                                                           | Consequence for fixtures                                                                                                                    |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| CRE TRV history (`Option_*.csv`, page updated 26/08/2026) | No named open licence (data.gouv.fr: `notspecified`). CRE legal notice: reproduction allowed « à la condition de respecter l'intégrité des documents reproduits (pas de modification ni altération d'aucune sorte), de mentionner clairement la source et la date du document […] et de créer un lien lisible » | Not redistributed, neither excerpt nor derived values. A gated test downloads the files, checks their SHA-256 and transforms them in memory |
| RTE Tempo API and Data portal                             | CGU art. 9: reuse allowed « sous réserve de mentionner la source »; modification of portal content forbidden; art. 7.1 requires RTE's agreement for other uses                                                                                                                                                  | A small sample cited "Source: RTE" is reuse with attribution; bulk redistribution is unclear                                                |
| Jour Tempo mirror on data.gouv.fr                         | Licence Ouverte 2.0, attribution « RTE, via Jour Tempo »                                                                                                                                                                                                                                                        | Covers Jour Tempo's packaging only; RTE's CGU still apply. A small unaltered sample credited "RTE, via Jour Tempo" fits both                |
| Jour Tempo API (`jourtempo.fr/api/v1`)                    | RTE CGU art. 9 (mention the source) for the colours, Licence Ouverte 2.0 for Jour Tempo's files; credit « Couleurs Tempo : RTE, via Jour Tempo (https://jourtempo.fr) » with the update date. RTE portal: https://data.rte-france.com (the `.org` domain fails TLS)                                             | Read live by `tempo:live` and the gated `test:jourtempo`; no response is committed (RTE CGU art. 7.1), HTTP tests use synthetic fakes       |
| EDF price grids (PDF)                                     | No reuse licence stated                                                                                                                                                                                                                                                                                         | Reference only; the only source for EJP prices                                                                                              |
| api-couleur-tempo.fr                                      | No licence found                                                                                                                                                                                                                                                                                                | Cross-check only, never vendored                                                                                                            |

## What this repository vendors, and under what terms

| Material                                                    | Decision                                                                                                                                                                                                                                                                               | Terms                                                                                                     |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| CRE TRV rows                                                | **Not vendored.** `bun run test:cre-source` reads the downloaded CSVs (SHA-256 pinned in [french-tariff-data.md](research/french-tariff-data.md)) and builds the Gladys v1 shape in memory                                                                                             | CRE reproduction terms; nothing is reproduced                                                             |
| Tempo colour sample                                         | Small unaltered sample, kept deliberately, plus a copy with one day removed to test a missing value                                                                                                                                                                                    | Licence Ouverte 2.0, credit « RTE, via Jour Tempo », plus RTE CGU attribution                             |
| Live Jour Tempo responses                                   | **Not vendored.** Read at run time only; the provider carries the attribution on every observation                                                                                                                                                                                     | RTE CGU art. 9; Licence Ouverte 2.0                                                                       |
| RTE Tempo API responses                                     | Not vendored in bulk                                                                                                                                                                                                                                                                   | RTE CGU                                                                                                   |
| Gladys `contracts.json`                                     | **Format reused, no Gladys or CRE data copied**: `fixtures/sources/gladys/contracts-v1.synthetic-6kva.json` is written by this project in the v1 shape with invented prices (CC0-1.0). The real release asset is only read by the gated `bun run test:gladys-release` (SHA-256 pinned) | energy-contracts has no LICENSE, so its release assets and hand-written JSON are not covered by any grant |
| EDF price grids                                             | Not reused                                                                                                                                                                                                                                                                             | No reuse licence                                                                                          |
| GPL / AGPL projects (EDF_Simulateur_Prix, EV Charge Ledger) | No code or fixture copied. Ledger fixtures are not copied; the Ledger is called as an external service                                                                                                                                                                                 | GPL-3.0; AGPL-3.0-or-later OR commercial                                                                  |
| OCPI spec text                                              | **Recommendation (not yet decided):** quote unmodified, with attribution, in documentation only                                                                                                                                                                                        | CC BY-ND 4.0                                                                                              |

The fixture directory, its [README](../fixtures/README.md) and its [LICENSE.md](../fixtures/LICENSE.md)
are written alongside the code; this table records the decisions they implement.

## RTE Tempo API (`--provider rte`, issue #30)

- The API is governed by the « CGU des API RTE ». Neither its user guide nor its catalogue page
  names an open-data licence: RTE API data is not under the Licence Ouverte / Etalab 2.0.
- Tempo is a public-access API, so its colours read as Public Data under CGU art. 9: reuse is
  allowed « sous réserve de mentionner la source ». The CGU prescribe no wording; every `rte`
  observation carries the licence `RTE CGU art. 9` and the attribution
  « Source : RTE (data.rte-france.com) ». The final wording is tracked in #44.
- Nothing returned by the API is committed (art. 7.1): unit tests use synthetic CC0 responses,
  and the gated `bun run test:rte` asserts invariants only and saves nothing.
- Each user brings their own RTE account and application; the credentials stay in the
  environment (`RTE_CLIENT_ID`, `RTE_CLIENT_SECRET`) and are never committed.

## Decision of 2026-11-30 (PR #13, issue #3)

- Distributed fixtures are synthetic data released under CC0-1.0.
- Real data (the CRE CSVs, the Gladys release asset) is used only by gated tests that read files
  downloaded outside the repository and transform them locally. Nothing derived from it is written
  into the repository. [fixtures/README.md](../fixtures/README.md) records the source, version,
  retrieval date, SHA-256 and download command of each file.
- The 15-day Tempo colour sample and its missing-day derivative stay, under the Licence Ouverte 2.0
  with the attribution « RTE, via Jour Tempo ».
- Earlier commits of the unmerged `m0` branch contained a verbatim CRE excerpt and a file derived
  from it. They were deleted, and the history was not rewritten (maintainer's decision).

## Open and resolved items

None of the items still open below blocks #3: each concerns data this repository does not
redistribute.

| Item                                                                         | Status                                                                                                                                                                      |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does a CRE **excerpt** respect the "integrity" condition?                    | **RESOLVED** by non-redistribution: the excerpt was removed; the CSVs are only read from outside the repository                                                             |
| Bulk redistribution of the Tempo calendar                                    | **Open, does not block #3.** RTE CGU art. 7.1 forbids reconstituting the services' content without agreement. The repository ships one 15-day sample, not the calendar      |
| Licence of Gladys energy-contracts data and code                             | **Open, does not block #3.** No LICENSE upstream; needs the maintainers' permission or an upstream LICENSE before any Gladys data is redistributed. None is today           |
| Whether the Gladys v1 **format** itself is protected                         | **Open, does not block #3.** Not examined; the synthetic fixture reuses the field names and structure only                                                                  |
| open-energy-tariffs labels its French entries "Licence Ouverte / Etalab 2.0" | **Open, does not block #3.** The CRE source has no named licence (`notspecified`); the basis for that label is not established                                              |
| EJP prices                                                                   | **Open, does not block #3.** Only in EDF PDFs (no licence); the regulated HT barème is in a JO annex that was not extracted                                                 |
| A Gladys v1-shape fixture holding CRE prices                                 | **RESOLVED** by non-redistribution: the derived fixture and its IR golden files were replaced by synthetic ones; the CRE values are transformed in memory by the gated test |
| Licence for this repository's synthetic fixtures                             | **RESOLVED**: CC0-1.0                                                                                                                                                       |
| Terms of EnergieID's upstream Belgian sources                                | **Open, does not block #3.** Not examined                                                                                                                                   |
