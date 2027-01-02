# Licensing

Status on 2026-11-30, from the [research notes](research/README.md); the specification's
licences were added on 2026-12-07 and the review of the OCPI 2.2.1 schema and types on
2026-12-08 (issue #80). This is a record of what was
read, not legal advice. Software licences and dataset licences are kept apart: a permissive code
licence says nothing about the data a project ships, and the reverse.

## This repository

| Item                                             | Licence                                                   | Note                                                                                                                                                    |
| ------------------------------------------------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code                                             | Apache-2.0 ([LICENSE](../LICENSE))                        | Kept: [ADR 0001](adr/0001-rfc-first-energy-tariff-pivot.md) changes no existing licence; the JSON Schemas under `spec/schemas/` share it                |
| Synthetic fixtures (invented values, own format) | CC0-1.0 ([LICENSES/CC0-1.0.txt](../LICENSES/CC0-1.0.txt)) | **Decided** 2026-11-30: every fixture is synthetic and CC0-1.0 unless [fixtures/LICENSE.md](../fixtures/LICENSE.md) lists it as an exception            |
| Real third-party data in fixtures                | The source's terms, never Apache-2.0 or CC0-1.0           | Only the Tempo colour sample and its missing-day derivative (Licence Ouverte 2.0, « RTE, via Jour Tempo »); each states its source, date, URL and terms |

## Specification

The Open Energy Tariff Model specification under `spec/` carries its own licences, decided on
2026-12-07 in [ADR 0001](adr/0001-rfc-first-energy-tariff-pivot.md). No existing licence changes.

| Item                                                                   | Licence                                                                                      |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| RFC prose (`spec/open-energy-tariff-model-*.md`)                       | CC-BY-4.0 ([LICENSES/CC-BY-4.0.txt](../LICENSES/CC-BY-4.0.txt))                              |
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
below. The OCPI 2.2.1 types in `src/ocpi/v221` and the tariff JSON Schema in `schemas/ocpi/`,
written by this project, describe the format the importer and exporter exchange; they are not
part of the specification, and they are Apache-2.0 like the rest of the code. Their review is
recorded in the next section.

### OCPI 2.2.1 schema and types (issue #80)

Reviewed on 2026-12-08. This records what was compared and the reasoning; it is not legal
advice, and the conclusion is a reading of the licence, not a certainty.

**Licence.** `copyright.asciidoc` at the default branch commit
[`3979887793d934cdc64e2ca2c78b89cbbf79d56f`](https://github.com/ocpi/ocpi/blob/3979887793d934cdc64e2ca2c78b89cbbf79d56f/copyright.asciidoc)
(the commit the RFC cites) and at tag `v2.2.1-d2`
[`d7d82b6524106e0454101d8cde472cd6f807d9c7`](https://github.com/ocpi/ocpi/blob/d7d82b6524106e0454101d8cde472cd6f807d9c7/copyright.asciidoc)
both say « This document is made available under the _Creative Commons Attribution-
NoDerivatives 4.0 International Public License_ ». The
[CC BY-ND 4.0 legal code](https://creativecommons.org/licenses/by-nd/4.0/legalcode.txt),
Section 2(a)(1)(B), grants the right to « produce and reproduce, but not Share, Adapted
Material », and Section 1(a) defines Adapted Material as material « derived from or based
upon the Licensed Material and in which the Licensed Material is translated, altered,
arranged, transformed, or otherwise modified in a manner requiring permission under the
Copyright and Similar Rights held by the Licensor ». What matters is therefore whether a file
takes over protected expression, not whether it was written with the specification at hand.

**What was compared.** `mod_tariffs.asciidoc`, `types.asciidoc`, `mod_locations.asciidoc` and
`mod_cdrs.asciidoc` at tags `2.2.1` (`480973547169dee2fe6d12b1a0fe604623efcbb5`) and
`v2.2.1-d2` (`d7d82b6524106e0454101d8cde472cd6f807d9c7`), against the schema's `title` and
`description` strings, every comment in `src/ocpi/v221/`, and the whole of
[sources/ocpi-2.2.1.md](sources/ocpi-2.2.1.md). A script listed the word sequences the two
sides share, then each hit and each comment was read by hand.

**Findings.**

| Material                                                                                                                            | Reading                                                                                                                                                                                                                                                                                            | Action                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Object and field names, value types, required fields, cardinalities, enumeration values, length limits                              | Interoperability facts: a validator that accepts OCPI tariffs has to state them, and they leave no room for another expression. The schema arranges them in JSON Schema's own structure, not in the specification's tables                                                                         | Kept                                                                                                                                                                                                         |
| The `time` and `date` patterns of the schema                                                                                        | Equivalent to the regular expressions `mod_tariffs.asciidoc` gives for `start_time` and `start_date`, with minor syntactic changes (`[01]` for `[0-1]`, no group around the year, `^…$` anchors). Read as a functional format constraint: any correct pattern for these values is nearly identical | Kept on purpose. If this is disputed, re-derive them from the value format rather than attribute them: an edited copy would be Adapted Material, which BY-ND does not let anyone share even with attribution |
| Sequences of five or more words shared with OCPI in the schema or the types                                                         | None before the rewrite; after it, only the name of a standard (« language code (ISO 639-1) »). No sentence was copied                                                                                                                                                                             | None                                                                                                                                                                                                         |
| The schema's own description (« written by this project from the specification text »)                                              | Accurate about how it was made, but it read as an admission of adaptation and named no basis                                                                                                                                                                                                       | Rewritten: states what is taken from OCPI (facts only) and links here                                                                                                                                        |
| Comments on `price`, `vat`, `DisplayText`, `start_time`/`end_time`/`start_date`/`end_date`, and the `dateTime` description          | No copied sentence, but they followed OCPI's own wording and order closely (for example the `vat` comment against the `vat` row of the PriceComponent table)                                                                                                                                       | Rewritten in this project's words and structure                                                                                                                                                              |
| The `country_code`, `party_id`, `id` row of [sources/ocpi-2.2.1.md](sources/ocpi-2.2.1.md#tariff-identity-country_code-party_id-id) | Its phrasing tracked the Tariff table's descriptions (« of the CPO that owns »)                                                                                                                                                                                                                    | Rewritten                                                                                                                                                                                                    |
| Other shared sequences of four or five words in that document                                                                       | Field names split into words (`tariff_alt_text`), version numbers and common phrases (« a free of charge tariff », « is rounded up to »)                                                                                                                                                           | None                                                                                                                                                                                                         |

**Conclusion.** After the rewrite, the schema and the types read as an independent expression
of the data format: they carry no OCPI prose, and what they share with the specification is
what interoperating with it requires. This confirms the summary given when #60 closed
(« independently authored schema, licensing checked ») for the structure, and corrects it for
the comments, which needed the rewrite above. No OCPI prose or other protected expression is
redistributed: the `time` and `date` patterns are functional constraints equivalent to the
ones OCPI gives (see the table), not copied text. CC BY-ND 4.0 therefore asks for no
attribution and no NOTICE file is added. The schema and the types still name
the OCPI release they describe and its copyright holder, as a reference, and say that they are
not part of OCPI and not endorsed by the EVRoaming Foundation.

**Remaining uncertainty and remediation.**

- Whether the selection and arrangement of the Tariff data model as a whole is protected
  expression is a legal question this review does not settle. If a maintainer or the
  EVRoaming Foundation reads it otherwise, the paths are, from cheapest: ask the EVRoaming
  Foundation to confirm that a validating schema of the data format is not Adapted Material;
  drop the schema's `description` and the type comments down to names only; or stop shipping
  the schema and validate the few fields the importer reads in code.
- The OCPI OpenAPI repository has no licence (see the table below), so generating the schema
  from it is not an alternative.
- Quoting OCPI in documentation is still the open recommendation in the vendoring table below.

### Data licences inside OETM documents

The licence of a tariff's data travels with the data: every tariff plan records it in
`provenance.licence`, and calendar snapshots and conversion reports in `source.licence`, in one
of three forms (RFC Section 3.6, decided in issue #79):

| Case                                   | `licence`                            | Example in this repository                                       |
| -------------------------------------- | ------------------------------------ | ---------------------------------------------------------------- |
| The source grants a licence SPDX lists | Its SPDX license expression          | `CC0-1.0` (synthetic fixtures), `etalab-2.0` (Jour Tempo mirror) |
| The source states other terms          | Those terms, named in words          | `RTE CGU art. 9` (RTE Tempo API)                                 |
| The source states no licence           | Words saying so; no right is implied | `No licence stated by the source; no reuse right is implied`     |

A producer must not invent a licence, nor read one, or a right to redistribute, into a source
being publicly readable. The SPDX keywords `NOASSERTION` and `NONE` are refused by the schemas.
The SPDX specification gives them other meanings, quoted from `spdx/spdx-spec` tag `v2.3`
(commit `aadf3b0b8dbbabdb4d880b0fc714255fea436ff7`, `chapters/package-information.md`,
§7.13 and §7.15) and `spdx/spdx-3-model` tag `3.0.1` (commit
`a745f63e8643d5ae0f0851fcfa6836085308f80b`,
`model/ExpandedLicensing/Individuals/NoAssertionLicense.md`):

- SPDX 2.3, Declared License: « `NOASSERTION` if: the SPDX document creator has made no attempt
  to determine this field; or the SPDX document creator has intentionally provided no
  information (no meaning should be implied by doing so) ». The Concluded License field adds
  « the SPDX document creator has attempted to but cannot reach a reasonable objective
  determination ». The section states the options as « limited to » these values, with no
  RFC 2119 keyword.
- SPDX 3.0.1: « NoAssertionLicense should be used if » the same three cases; « NoneLicense should
  be used if the SPDX creator determines there is no license available for this Artifact ».
- SPDX 2.3, Declared License (§7.15): « `NONE`, if the package contains no license information
  whatsoever ». Its format row reads « `<SPDX License Expression>` | `NONE` | `NOASSERTION` »,
  where « `<SPDX License Expression>` is a valid SPDX License Expression as defined in Annex
  D ».

Both keywords are therefore values of an SPDX licence field, outside the license expression
grammar of Annex D that OETM's first form uses. Neither says what OETM's third form says:
`NOASSERTION` does not say that the producer looked, and `NONE` says that no licence
information was found, not that no reuse right is implied. Neither keeps apart the three cases
above, so OETM states the third one in words. The schemas refuse the two keywords spelled
in this exact spelling only.

The Gladys and native OCPI 2.2.1 importers write `LICENCE_NOT_STATED`
(`src/domain/pivot-common.ts`). The Gladys importer also notes that energy-contracts declares
no licence for its data, so reuse rights follow the upstream source (CRE for the EDF keys)
(`src/importers/gladys/shared.ts`, used by the v1 and v2 importers); an OCPI Tariff object has no licence field at all.

## Software and dataset licences per project

| Project                         | Software licence                                                                                                          | Dataset licence                                                                                                                                                                                                                                                                               | Note                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| tariff-core                     | MIT                                                                                                                       | No dataset; the AU fixtures state no licence                                                                                                                                                                                                                                                  | [tariff-core.md](research/tariff-core.md)                         |
| tariff-catalogue                | MIT                                                                                                                       | Not stated; harvested data lives in Cloudflare R2, not in git                                                                                                                                                                                                                                 | [tariff-catalogue.md](research/tariff-catalogue.md)               |
| Gladys energy-contracts         | **No LICENSE file.** `package.json:11` declares `ISC`; `lib/gladys/convertPriceRows.js:1-11` carries an Apache-2.0 header | None declared, no attribution. EDF rows are reformatted CRE files; other suppliers are hand-written JSON with no stated source                                                                                                                                                                | [gladys-energy-contracts.md](research/gladys-energy-contracts.md) |
| Gladys core                     | Apache-2.0                                                                                                                | n/a; Tempo colours come from the proprietary Gladys Plus gateway                                                                                                                                                                                                                              | same                                                              |
| EnergieID energy-cost           | MIT                                                                                                                       | Bundled Belgian data under the repo MIT; terms of the upstream sources (VREG, Fluxys, Synergrid…) not examined                                                                                                                                                                                | [energieid-energy-cost.md](research/energieid-energy-cost.md)     |
| open-energy-tariffs             | MIT text, GitHub `NOASSERTION` (data note appended, LICENSE:23-28)                                                        | Per entry `meta.license`; French entries `other` with the note "Licence Ouverte / Etalab 2.0"; LICENSE and LICENSING.md disagree on AER data                                                                                                                                                  | [open-energy-tariffs.md](research/open-energy-tariffs.md)         |
| MyElectricalData                | Apache-2.0 (`LICENSE` added on 2026-12-29)                                                                                | CC BY 4.0 since 2026-12-31 ([`LICENSE-DATA.md`](https://github.com/MyElectricalData/myelectricaldata_new/blob/eef8678a194de3dc2562aaf1a0811f5af97c7ed7/LICENSE-DATA.md)), for the rights of the project only: prices are copied from supplier price lists, whose rights it does not guarantee | [myelectricaldata.md](sources/myelectricaldata.md)                |
| BO4E-Schemas                    | No LICENSE file; `pyproject.toml` says MIT (BO4E-python: MIT)                                                             | n/a                                                                                                                                                                                                                                                                                           | [bo4e-mako.md](research/bo4e-mako.md)                             |
| hupe1980/mako, hupe1980/billing | MIT OR Apache-2.0                                                                                                         | n/a                                                                                                                                                                                                                                                                                           | same                                                              |
| ratebook                        | Apache-2.0                                                                                                                | CC0-1.0                                                                                                                                                                                                                                                                                       | [ratebook.md](research/ratebook.md)                               |
| EDF_Simulateur_Prix             | GPL-3.0                                                                                                                   | GPL-3.0; spot series CC BY 4.0 (energy-charts / SMARD); EDF Tempo/EJP API terms not cited                                                                                                                                                                                                     | [edf-simulateur-prix.md](research/edf-simulateur-prix.md)         |
| OCPI specification              | —                                                                                                                         | Spec text CC BY-ND 4.0 (`copyright.asciidoc`); OpenAPI repository has no licence                                                                                                                                                                                                              | [ocpi-tariffs.md](research/ocpi-tariffs.md)                       |
| `ocpi-tariffs` crate            | MIT OR Apache-2.0                                                                                                         | n/a                                                                                                                                                                                                                                                                                           | same                                                              |

## Public data sources

From [french-tariff-data.md](research/french-tariff-data.md) §3.

| Source                                                                             | Terms                                                                                                                                                                                                                                                                                                           | Consequence for fixtures                                                                                                                                |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CRE TRV history (`Option_*.csv`, page updated 26/08/2026)                          | No named open licence (data.gouv.fr: `notspecified`). CRE legal notice: reproduction allowed « à la condition de respecter l'intégrité des documents reproduits (pas de modification ni altération d'aucune sorte), de mentionner clairement la source et la date du document […] et de créer un lien lisible » | Not redistributed, neither excerpt nor derived values. A gated test downloads the files, checks their SHA-256 and transforms them in memory             |
| RTE Tempo API and Data portal                                                      | CGU art. 9: reuse allowed « sous réserve de mentionner la source »; modification of portal content forbidden; art. 7.1 requires RTE's agreement for other uses                                                                                                                                                  | A small sample cited "Source: RTE" is reuse with attribution; bulk redistribution is unclear                                                            |
| Jour Tempo mirror on data.gouv.fr                                                  | Licence Ouverte 2.0, attribution « RTE, via Jour Tempo »                                                                                                                                                                                                                                                        | Covers Jour Tempo's packaging only; RTE's CGU still apply. A small unaltered sample credited "RTE, via Jour Tempo" fits both                            |
| Jour Tempo API (`jourtempo.fr/api/v1`)                                             | RTE CGU art. 9 (mention the source) for the colours, Licence Ouverte 2.0 for Jour Tempo's files; credit « Couleurs Tempo : RTE, via Jour Tempo (https://jourtempo.fr) » with the update date. RTE portal: https://data.rte-france.com (the `.org` domain fails TLS)                                             | Read live by `tempo:live` and the gated `test:jourtempo`; no response is committed (RTE CGU art. 7.1), HTTP tests use synthetic fakes                   |
| « Jours fériés en France » (data.gouv.fr, Etalab)                                  | Licence Ouverte 2.0, attribution to Etalab                                                                                                                                                                                                                                                                      | Read by the gated `test:etalab-holidays` from a downloaded copy. Conformance calendars hold legal dates computed by this project, not rows of the files |
| « Historique des jours EJP d'EDF » (data.gouv.fr, Selectra)                        | Licence Ouverte 2.0, attribution to Selectra; it covers Selectra's work, and what EDF allows for its announcements is not established                                                                                                                                                                           | Read by `readSelectraEjpHistory` from a downloaded copy, never committed; the gated `test:selectra-ejp` checks the seasons. Tests use invented days     |
| Day-ahead market prices (Energy-Charts, SMARD, ENTSO-E, Energinet, RTE, EPEX SPOT) | Read on 2027-01-01. CC BY 4.0 stated by Energy-Charts for 16 zones, under review at SMARD; not in the ENTSO-E list of data open for re-use; restricted elsewhere. Details in [market-price-sources.md](research/market-price-sources.md)                                                                        | No provider and no real price. Fixtures are synthetic                                                                                                   |
| EDF price grids (PDF)                                                              | No reuse licence stated                                                                                                                                                                                                                                                                                         | Reference only; the only source for EJP prices                                                                                                          |
| api-couleur-tempo.fr                                                               | No licence found                                                                                                                                                                                                                                                                                                | Cross-check only, never vendored                                                                                                                        |

## What this repository vendors, and under what terms

| Material                           | Decision                                                                                                                                                                                                                                                                               | Terms                                                                                                     |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| CRE TRV rows                       | **Not vendored.** `bun run test:cre-source` reads the downloaded CSVs (SHA-256 pinned in [french-tariff-data.md](research/french-tariff-data.md)) and builds the Gladys v1 shape in memory                                                                                             | CRE reproduction terms; nothing is reproduced                                                             |
| Tempo colour sample                | Small unaltered sample, kept deliberately, plus a copy with one day removed to test a missing value                                                                                                                                                                                    | Licence Ouverte 2.0, credit « RTE, via Jour Tempo », plus RTE CGU attribution                             |
| Live Jour Tempo responses          | **Not vendored.** Read at run time only; the provider carries the attribution on every observation                                                                                                                                                                                     | RTE CGU art. 9; Licence Ouverte 2.0                                                                       |
| RTE Tempo API responses            | Not vendored in bulk                                                                                                                                                                                                                                                                   | RTE CGU                                                                                                   |
| Gladys `contracts.json`            | **Format reused, no Gladys or CRE data copied**: `fixtures/sources/gladys/contracts-v1.synthetic-6kva.json` is written by this project in the v1 shape with invented prices (CC0-1.0). The real release asset is only read by the gated `bun run test:gladys-release` (SHA-256 pinned) | energy-contracts has no LICENSE, so its release assets and hand-written JSON are not covered by any grant |
| Boncourant household file          | **Not vendored.** `bun run test:boncourant-release` reads a downloaded copy; the fixture has the same columns with invented suppliers and prices (CC0-1.0)                                                                                                                             | Licence Ouverte 2.0 stated by the publisher; right of third parties to republish not established          |
| EDF price grids                    | Not reused                                                                                                                                                                                                                                                                             | No reuse licence                                                                                          |
| GPL projects (EDF_Simulateur_Prix) | No code or fixture copied                                                                                                                                                                                                                                                              | GPL-3.0                                                                                                   |
| OCPI spec text                     | **Recommendation (not yet decided):** quote unmodified, with attribution, in documentation only                                                                                                                                                                                        | CC BY-ND 4.0                                                                                              |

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
  the gated `bun run test:rte` asserts invariants only and saves nothing, and `bun run rte:probe`
  prints no colour.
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

| Item                                                                         | Status                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does a CRE **excerpt** respect the "integrity" condition?                    | **RESOLVED** by non-redistribution: the excerpt was removed; the CSVs are only read from outside the repository                                                                                                                     |
| Bulk redistribution of the Tempo calendar                                    | **Open, does not block #3.** RTE CGU art. 7.1 forbids reconstituting the services' content without agreement. The repository ships one 15-day sample, not the calendar                                                              |
| Licence of Gladys energy-contracts data and code                             | **Open, does not block #3.** No LICENSE upstream; needs the maintainers' permission or an upstream LICENSE before any Gladys data is redistributed. None is today                                                                   |
| Whether the Gladys v1 **format** itself is protected                         | **Open, does not block #3.** Not examined; the synthetic fixture reuses the field names and structure only                                                                                                                          |
| open-energy-tariffs labels its French entries "Licence Ouverte / Etalab 2.0" | **Open, does not block #3.** The CRE source has no named licence (`notspecified`); the basis for that label is not established                                                                                                      |
| EJP prices                                                                   | **Open, does not block #3.** Only in EDF PDFs (no licence); the regulated HT barème is annex B of the CRE deliberations, adopted by the decisions in the JO, which may be reproduced unmodified ([edf-ejp.md](research/edf-ejp.md)) |
| A Gladys v1-shape fixture holding CRE prices                                 | **RESOLVED** by non-redistribution: the derived fixture and its IR golden files were replaced by synthetic ones; the CRE values are transformed in memory by the gated test                                                         |
| Licence for this repository's synthetic fixtures                             | **RESOLVED**: CC0-1.0                                                                                                                                                                                                               |
| Terms of EnergieID's upstream Belgian sources                                | **Open, does not block #3.** Not examined                                                                                                                                                                                           |
