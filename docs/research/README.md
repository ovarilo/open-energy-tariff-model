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
| [edf-tempo.md](edf-tempo.md) | EDF Tempo: the six prices against their primary documents, offline resolution, what is ready | CRE files of 2026-08-26 and annexes of 2026, EDF grid `63988fd8` | n/a | CRE: reproduction with integrity clause; RTE CGU for the colours |
| [edf-ejp.md](edf-ejp.md) | EDF EJP: days and hours of the tariff, sources of the announced days | CRE annexes of 2026, EDF grid `d4983343`, Selectra history of 2027-01-01 | n/a | CRE: reproduction with integrity clause; Selectra: Licence Ouverte 2.0, upstream rights unknown |
| [french-retail-offers.md](french-retail-offers.md) | Market offers of five French suppliers, Boncourant and MyElectricalData, against OETM | documents of 2026, read in December 2026; MyElectricalData `b911dbf` | MyElectricalData: Apache-2.0 in one metadata file, no LICENSE | Supplier documents: none stated; Boncourant: Licence Ouverte 2.0, upstream scope unknown |
| [ocpi-tariffs.md](ocpi-tariffs.md) | OCPI 2.2.1 Tariffs module and the `ocpi-tariffs` crate | spec `v2.2.1-d2` (`d7d82b6`); crate `0.54.0` | crate: MIT OR Apache-2.0; OpenAPI repo: no licence | Spec: CC BY-ND 4.0 |
| [evcc.md](evcc.md) | EV charging manager: reads an OETM resolved schedule as a custom tariff | `0.322.0` | MIT | n/a |
| [danish-dynamic-tariffs.md](danish-dynamic-tariffs.md) | Danish market price, network tariffs and duty, composed from four plans | Energi Data Service descriptions, 2027-01-01 | n/a | Network charges and duty: CC BY 4.0; market prices excluded |
| [market-price-sources.md](market-price-sources.md) | Day-ahead prices: Energy-Charts, SMARD, ENTSO-E, Energinet, RTE, EPEX SPOT | terms read on 2027-01-01 | n/a | Differs by source and by zone; no provider yet |

## Re-check of 2026-12-21

Before contacting maintainers, every finding used in
[../collaboration-proposal.md](../collaboration-proposal.md) was re-checked against each
project's default branch on 2026-12-21.

| Project | HEAD on 2026-12-21 | Changed since the inspected revision | Effect on the findings |
|---|---|---|---|
| tariff-core | `28e9335` | Nothing | All findings hold |
| tariff-catalogue | `c006d7d` | Nothing | All findings hold |
| Gladys energy-contracts | `207bf96` | Nothing on `main`; PR #23 adds the SIL provider | All findings hold; still no LICENSE file |
| Gladys core | `0e71c7e0` | 35 commits; `edf-tempo` now publishes tomorrow's colour (#3475) | A missing Tempo colour still selects the fallback without a warning; a missing calendar *price* warns (see the note) |
| EnergieID energy-cost | `e7bb794` (`v0.9.2`) | Capacity-rule fixes, 2027 network and excise data | All findings hold |
| open-energy-tariffs | `6babb72` | Scheduled data refreshes only | All findings hold; Tempo still skipped, French entries still `license: other` |
| hupe1980/mako | `c9a9142c` (`v0.58.0`) | Ten releases | Overlap constraint and refusal of missing inputs hold |
| BO4E-Schemas | `fb4a8ab` (`v202607.1.0`) | Nothing | All findings hold |
| ratebook | `d6acd29` | Nothing | All findings hold |
| EDF_Simulateur_Prix | `9dab2a4` | Price updates | Tempo and EJP still default to `bleu` |

The CRE dataset on data.gouv.fr still reports `license: notspecified` (API, 2026-12-21).
Popularity and authorship counts (stars, commit counts, AI-assisted commits) were removed from
the notes: they say nothing about a model's design.
