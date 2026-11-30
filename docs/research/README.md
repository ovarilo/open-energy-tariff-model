# Research notes

Evidence gathered for M0, all inspected on 2026-11-30. Each note records the inspected revision,
the licences and `path:line` evidence. The cross-project comparison is in
[benchmark.md](benchmark.md); licensing consequences are in [../licensing.md](../licensing.md).

| Note | Subject | Revision inspected | Software licence | Data / spec licence |
|---|---|---|---|---|
| [tariff-core.md](tariff-core.md) | Python plan / version / contract schema and bill engine (AU) | `28e9335` (tag `2026.10.1`) | MIT | No dataset; fixtures carry no licence |
| [tariff-catalogue.md](tariff-catalogue.md) | Append-only catalogue pipeline built on tariff-core | `c006d7d` (no release) | MIT | Not stated |
| [gladys-energy-contracts.md](gladys-energy-contracts.md) | Gladys catalogue (`contracts.json` v1, `contracts-v2.json`) and Gladys core rule engine | energy-contracts `207bf96` (release `v2026-11-18-207bf96`); Gladys core `6632ec8` (`v5.3.6`) | energy-contracts: **no LICENSE** (`package.json` says ISC; one file Apache-2.0); Gladys core: Apache-2.0 | None declared; EDF rows come from CRE files |
| [energieid-energy-cost.md](energieid-energy-cost.md) | Python bill calculator, Belgian data | `52f477b` (`v0.9.0`) | MIT | Bundled data under the repo MIT; upstream source terms not examined |
| [open-energy-tariffs.md](open-energy-tariffs.md) | Community JSON tariff database (52 countries) | `0fcb9f1` (no release) | MIT text, GitHub `NOASSERTION` | Per entry (`meta.license`: CC0-1.0 / CC-BY-4.0 / other) |
| [bo4e-mako.md](bo4e-mako.md) | BO4E JSON schemas, hupe1980/mako and hupe1980/billing (DE) | BO4E-Schemas `v202607.1.0`; mako `v0.48.0`; billing `v0.17.0` | BO4E-Schemas: no LICENSE (`pyproject.toml` says MIT); mako, billing: MIT OR Apache-2.0 | n/a |
| [ratebook.md](ratebook.md) | US tariff schema, engine and URDB-derived dataset | `d6acd29` (`v0.2.0`) | Apache-2.0 | CC0-1.0 |
| [edf-simulateur-prix.md](edf-simulateur-prix.md) | Browser comparator of 141 French offers, Tempo/EJP calendars | `fedfe3f` (no release) | GPL-3.0 | GPL-3.0; spot series CC BY 4.0 |
| [french-tariff-data.md](french-tariff-data.md) | CRE TRV history, VAT/excise, Tempo and EJP rules, RTE Tempo API | CRE CSVs downloaded 2026-11-30 (sha256 in note) | n/a | CRE: no named licence, reproduction with integrity clause; RTE CGU; Jour Tempo: Licence Ouverte 2.0 |
| [ocpi-tariffs.md](ocpi-tariffs.md) | OCPI 2.2.1 Tariffs module and the `ocpi-tariffs` crate | spec `v2.2.1-d2` (`d7d82b6`); crate `0.54.0` | crate: MIT OR Apache-2.0; OpenAPI repo: no licence | Spec: CC BY-ND 4.0 |
| [ev-charge-ledger.md](ev-charge-ledger.md) | EV Charge Ledger price estimate API and its use of `ocpi-tariffs` | `6d0b423` (pins `ocpi-tariffs =0.51.0`) | AGPL-3.0-or-later OR commercial | n/a |
