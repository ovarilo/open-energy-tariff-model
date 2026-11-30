# Fixtures

Test and conformance data only. This is not a tariff catalogue: do not add
offers here to make them available to users.

Every file is one of:

- **verbatim**: an unaltered excerpt of a third-party source;
- **derived**: written by this project from third-party values, in another
  layout;
- **synthetic**: invented by this project, released under CC0-1.0.

Values that come from third parties are not covered by the repository's
Apache-2.0 licence; their own terms apply and are listed below.

## Sources

### `sources/cre/` (verbatim)

| File                         | Source                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| `Option_Base.6kva-2026.csv`  | https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/Option_Base.csv  |
| `Option_HPHC.6kva-2026.csv`  | https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/Option_HPHC.csv  |
| `Option_Tempo.6kva-2026.csv` | https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/Option_Tempo.csv |

- **Source:** Commission de régulation de l'énergie (CRE), « Historique des
  tarifs réglementés de vente d'électricité pour les consommateurs
  résidentiels », reference page
  https://www.cre.fr/documents/open-data/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels.html,
  updated 26/08/2026.
- **Retrieved:** 2026-11-30. SHA-256 of the full files the rows were taken
  from:
  - Base `29e972a385129d24512db22d3fc9af5c973b9df34ec988113b4734c16729ee3a`;
  - HPHC `17f890286edf95b8543f550b64de56570262f7af7613fbb4e929e526824dde57`;
  - Tempo `3dc865d302c17ce02840cee208815075bef6677c23192ad5261540d9c4e0ab82`.
- **Content:** the header line and the two 6 kVA rows starting 01/02/2026 and
  01/08/2026, copied byte for byte (`;` separator, decimal comma, CRLF line
  endings, preserved by `.gitattributes`). Rows are not reordered, rounded or
  converted; unit conversions happen in test code only.
- **Licence:** no named open licence (data.gouv.fr lists it as
  `notspecified`). The CRE legal notice, « Droits de reproduction », allows
  reproduction « à la condition de respecter l'intégrité des documents
  reproduits (pas de modification ni altération d'aucune sorte), de mentionner
  clairement la source et la date du document […] et de créer un lien lisible
  sur la ou les pages de référence »
  (https://www.cre.fr/mentions-legales-et-politique-de-confidentialite.html).
- **Unresolved licensing item:** whether an excerpt of selected rows respects
  the « intégrité des documents reproduits » clause is not settled by that
  text. Until CRE confirms it, keep these files as unaltered excerpts and do
  not extend them.

### `sources/gladys/contracts-v1.edf-6kva.json` (derived)

- **Layout:** the Gladys Assistant energy-contracts `contracts.json` v1 format
  (https://github.com/GladysAssistant/energy-contracts, inspected at
  `207bf965dc12cbd954953d8e083a462d1e9cee43`, 2026-11-30): keys `edf-base`,
  `edf-peak-off-peak`, `edf-tempo`, subscribed power `"6"`, rows with the 8
  fields `contract`, `price_type`, `currency`, `start_date`, `end_date`,
  `price`, `hour_slots`, `day_type`.
- **Values:** the CRE TTC values of `sources/cre/`, converted the way the
  Gladys converters do: consumption price = TTC €/kWh × 10 000; subscription
  = annual TTC ÷ 12 × 10 000, rounded to an integer (`Math.round`). Two
  versions: 2026-02-01 to 2026-07-31 (inclusive `end_date`) and 2026-08-01
  open-ended. Tempo slots are the hard-coded Gladys half-hour lists
  (off-peak 22:00–06:00, peak 06:00–22:00).
- **Not copied from Gladys:** the energy-contracts repository and its release
  assets carry no licence, so no Gladys file is reproduced. This file was
  written by this project. `tests/fixtures.test.ts` checks every value against
  the CRE excerpts.
- **Licence:** the values are CRE data (terms above); the file layout is
  Gladys's format.

#### Real-source check

The importer was also run against a real Gladys release asset, which stays
outside the repository (no licence):

- **Asset:** `contracts.json` of the energy-contracts release
  `v2026-11-18-207bf96`, SHA-256
  `ecf48d380f3026e1bfbdaff1f40e188900abe1707fb6a63092c849cc8e4d8297`
  (`tests/integration/gladys-release.test.ts` checks it first).
- **Date:** 2026-11-30.
- **Command:**
  `GLADYS_CONTRACTS_JSON=/path/to/contracts.json mise exec -- bun run test:gladys-release`
  (5 passed).
- **EDF keys:** `edf-base`, `edf-peak-off-peak` and `edf-tempo` at 6 kVA import
  `LOSSLESS`, and their 2026-02-01 and 2026-08-01 versions are equal to the
  import of this derived fixture (components, prices, effective ranges).
- **All keys:** 15 keys and 187 key × kVA pairs, all `LOSSLESS`; 0 `PARTIAL`,
  0 `UNSUPPORTED`, so no reason to record. The asset needed no importer change
  (no duplicate, unsorted or overlapping rows were found).

## Calendars

### `calendars/fr-tempo-2026-03-22_2026-04-05.json` (verbatim values)

- **Source:** data.gouv.fr, « Historique des couleurs Tempo depuis 2014 »,
  published by Jour Tempo
  (https://www.data.gouv.fr/datasets/historique-des-couleurs-tempo-depuis-2014-jours-bleus-blancs-et-rouges),
  file https://jourtempo.fr/api/v1/tempo-historique.csv.
- **Retrieved:** 2026-11-30.
- **Licence:** Licence Ouverte 2.0 (`etalab-2.0`). Attribution: « RTE, via
  Jour Tempo ». The upstream RTE terms (https://data.rte-france.com/cgu,
  art. 9) allow reuse with the source named and forbid modification.
- **Content:** 15 consecutive days, colours unaltered; only the labels are
  mapped from `bleu`/`blanc`/`rouge` to `BLUE`/`WHITE`/`RED`. Includes the
  spring DST change of 2026-03-29.

### `calendars/synthetic/`

| File                                   | Kind      | Purpose                                                            |
| -------------------------------------- | --------- | ------------------------------------------------------------------ |
| `fr-tempo-spring-dst-2026.json`        | synthetic | WHITE / RED / BLUE around the 2026-03-29 DST change                |
| `fr-tempo-autumn-dst-2026.json`        | synthetic | WHITE / BLUE / WHITE around the 2026-10-25 DST change              |
| `fr-tempo-missing-day-2026-03-25.json` | derived   | The Jour Tempo sample with 2026-03-25 removed: a missing value     |
| `fr-tempo-version-change-2026-08.json` | synthetic | 2026-07-30..2026-08-02, colours across the 2026-08-01 price change |

Synthetic files are CC0-1.0 and say `synthetic` in `provenance.notes`. They are
not realistic: real red days never fall on weekends and are only drawn between
1 November and 31 March. The missing-day file keeps the Jour Tempo licence and
attribution, since its remaining values are real.

## OCPI

### `ocpi/native-charging-tariff.v221.json` (synthetic, CC0-1.0)

A native OCPI 2.2.1 charging tariff (`country_code` FR, `party_id` OVA, EUR)
with FLAT, ENERGY, TIME and PARKING_TIME components, step sizes other than 1,
a restriction crossing midnight, `day_of_week`, `min_kwh`/`max_kwh`,
`min_power`, `max_duration`, `min_duration` and `tariff_alt_text`. Prices are
invented. It carries no provenance block so that it stays a valid OCPI
object.

## Research (synthetic, CC0-1.0)

Neutral descriptions of tariffs the IR does not cover, kept to document its
gaps. Tests assert that none of them is a valid IR `TariffDefinition`.

| File                                             | Tariff                                                    |
| ------------------------------------------------ | --------------------------------------------------------- |
| `research/fr-ejp-synthetic.json`                 | EJP: 22 mobile peak days, 07:00 to 01:00 the next day     |
| `research/agile-like-dynamic-day-synthetic.json` | Octopus-Agile-like half-hourly dynamic prices for one day |
| `research/business-demand-charge-synthetic.json` | Business contract with a kW demand charge and seasons     |
| `research/solar-feed-in-synthetic.json`          | Solar feed-in (export) tariff                             |

All prices are invented. EDF's EJP price grid states no reuse licence, so its
values are not reproduced.

## IR golden files (`ir/`)

Expected `TariffDefinition` output of the Gladys importer for
`sources/gladys/contracts-v1.edf-6kva.json`. Derived from CRE values (terms
above).
