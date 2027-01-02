# Fixtures

Test and conformance data only. This is not a tariff catalogue: do not add
offers here to make them available to users.

Every file here is **synthetic** (invented by this project) and released under
[CC0-1.0](../LICENSES/CC0-1.0.txt), except the real Tempo colour sample and
its missing-day derivative, which keep the Licence Ouverte / Etalab 2.0 and
their attribution, two EnergieID example tariffs, which keep the upstream
MIT licence, and two open-energy-tariffs catalogue entries copied
verbatim under their own entry licence (CC0-1.0). [LICENSE.md](LICENSE.md) states the licence of every file.

Real third-party data whose licence does not allow redistribution (CRE tariff
CSVs, the Gladys energy-contracts release, the Boncourant survey, open-energy-tariffs entries under
`license: "other"`) is never stored here. Gated tests read it from files downloaded outside the
repository and transform it in memory; see
[Real sources used by gated tests](#real-sources-used-by-gated-tests).

## Inventory

| File                                                              | Kind                    | Licence    | Version                                                             |
| ----------------------------------------------------------------- | ----------------------- | ---------- | ------------------------------------------------------------------- |
| `sources/bo4e/*.json`, `sources/bo4e/gaps/*.json`                 | synthetic               | CC0-1.0    | BO4E v202607.1.0, mako v0.53.0 shapes                               |
| `sources/boncourant/offres-particuliers.synthetic.csv`            | synthetic               | CC0-1.0    | Boncourant household columns, October 2026                          |
| `sources/cre-trve/*.synthetic.csv`                                | synthetic               | CC0-1.0    | CRE Base and Tempo columns, from 2026-02-01                         |
| `sources/energieid/tariff.upstream-scheduled-example.json`        | upstream example        | MIT        | energy-cost `860a497`, from 2025-01-01                              |
| `sources/energieid/tariff.upstream-fixed-example.json`            | upstream example        | MIT        | energy-cost `860a497`, 2024 to 2026                                 |
| `sources/energieid/tariff.synthetic-distributor.json`             | synthetic               | CC0-1.0    | from 2026-01-01, open                                               |
| `sources/gladys/contracts-v1.synthetic-6kva.json`                 | synthetic               | CC0-1.0    | 2026-02-01 to 2026-07-31; 2026-08-01, open                          |
| `sources/gladys/contracts-v2.synthetic-6kva.json`                 | synthetic               | CC0-1.0    | the same prices, in the v2 template format                          |
| `sources/myelectricaldata/offers.synthetic.json`                  | synthetic               | CC0-1.0    | MyElectricalData offers answer, `79eeddf`                           |
| `sources/myelectricaldata/offers-with-conventions.synthetic.json` | synthetic               | CC0-1.0    | MyElectricalData offers answer with `conventions` and source fields |
| `sources/open-energy-tariffs/upstream/*.json`                     | real, verbatim          | CC0-1.0    | open-energy-tariffs `2c18d5b`                                       |
| `sources/open-energy-tariffs/synthetic/*.json`                    | synthetic               | CC0-1.0    | open-energy-tariffs v1 shape                                        |
| `sources/open-energy-tariffs/gaps/*.json`                         | synthetic, experimental | CC0-1.0    | not a valid v1 entry                                                |
| `calendars/fr-tempo-2026-03-22_2026-04-05.json`                   | real                    | etalab-2.0 | Jour Tempo history, retrieved 2026-11-30                            |
| `calendars/synthetic/fr-tempo-missing-day-2026-03-25.json`        | real, one removed       | etalab-2.0 | derived from the sample above                                       |
| `calendars/synthetic/fr-tempo-spring-dst-2026.json`               | synthetic               | CC0-1.0    | 2026-03-28 to 2026-03-30                                            |
| `calendars/synthetic/fr-tempo-autumn-dst-2026.json`               | synthetic               | CC0-1.0    | 2026-10-24 to 2026-10-26                                            |
| `calendars/synthetic/fr-tempo-version-change-2026-08.json`        | synthetic               | CC0-1.0    | 2026-07-30 to 2026-08-02                                            |
| `ocpi/native-charging-tariff.v221.json`                           | synthetic               | CC0-1.0    | OCPI 2.2.1                                                          |
| `research/*.json`                                                 | synthetic               | CC0-1.0    | n/a                                                                 |
| `refresh/tempo-subscriptions.synthetic.json`                      | synthetic               | CC0-1.0    | `tempo:refresh` example subscriptions                               |

`sources/bo4e/gaps/*.json` are experimental: each demonstrates an OETM 0.1 gap
listed in [docs/research/gaps/bo4e.md](../docs/research/gaps/bo4e.md), and
`tests/importers/bo4e.test.ts` pins how the importer treats it today. They are
not conformance cases. `preis-trailing-zero.json` (#134) and
`tarif-two-regions.json` (#138) back open spec issues.

## EnergieID energy-cost input

Tariffs in the JSON form of the `Tariff` model of
[EnergieID energy-cost](https://github.com/EnergieID/energy-cost), inspected at
`860a497b3e92f9c34a4673ee05df4734e2feadeb` (`v0.9.1`); see
[docs/sources/energieid.md](../docs/sources/energieid.md).

- `sources/energieid/tariff.upstream-scheduled-example.json` (MIT):
  `examples/tariffs/scheduled.yml` rendered as JSON, values unchanged. The
  upstream tests `test_tariff_from_yaml_supports_scheduled_formula_dict` and
  `test_scheduled_formulas_support_multiple_masks` price this schedule.
- `sources/energieid/tariff.upstream-fixed-example.json` (MIT):
  `examples/tariffs/fixed.yml` rendered as JSON, values unchanged.
- `sources/energieid/tariff.synthetic-distributor.json` (synthetic, CC0-1.0):
  the shape of one version of
  `src/energy_cost/data/be/flanders/electricity/distributors/fluvius_imewo.yml`
  (capacity tariff, transmission, levies, meter-type-dependent public service
  fee, yearly data management) with invented prices. No bundled Belgian value
  is copied: their source terms are not stated upstream.

## Gladys v1-shape input

### `sources/gladys/contracts-v1.synthetic-6kva.json` (synthetic, CC0-1.0)

- **Layout:** the Gladys Assistant energy-contracts `contracts.json` v1 format
  (https://github.com/GladysAssistant/energy-contracts, inspected at
  `207bf965dc12cbd954953d8e083a462d1e9cee43`, 2026-11-30): rows with the 8
  fields `contract`, `price_type`, `currency`, `start_date`, `end_date`,
  `price`, `hour_slots`, `day_type`. Only the format is reused; no Gladys file
  is copied.
- **Keys:** `synthetic-base`, `synthetic-peak-off-peak`, `synthetic-tempo`,
  subscribed power `"6"`.
- **`contract` values:** `base`, `peak-off-peak` and `edf-tempo` are Gladys's
  own contract type names. They name a Gladys type, not a supplier offer: the
  prices are invented and make no claim about EDF's prices.
- **Values:** invented TTC prices, stored the way Gladys stores them (EUR ×
  10 000 integers, monthly subscription). Two versions: 2026-02-01 to
  2026-07-31 (inclusive `end_date`) and 2026-08-01 open-ended. Tempo slots are
  the Gladys half-hour lists (off-peak 22:00–06:00, peak 06:00–22:00).

## Gladys v2-shape input

### `sources/gladys/contracts-v2.synthetic-6kva.json` (synthetic, CC0-1.0)

- **Layout:** the energy-contracts `contracts-v2.json` release asset
  (`{ templates, calendars }`, one template per key and subscribed power), as
  `process-v2.js` writes it at `207bf965dc12cbd954953d8e083a462d1e9cee43`
  (re-inspected 2026-12-08). Only the format is reused; no Gladys file is
  copied.
- **Values:** the v1 synthetic fixture above, translated by hand with the
  algorithm of `process-v2.js` (`buildVariantTariff`, `uncoveredSpans`) and
  `lib/gladys/convertPriceRows.js`, never by running upstream code: the latest
  range gives the undated rules and the `fallback`, the 2026-02-01 range gives
  rules dated `{from: 2026-02-01, to: 2026-07-31}` placed first, and the
  back-filled `subscription-1970-01-01` copy covers 1970-01-01 to 2026-01-31.
  Prices are decimal EUR numbers (`0.18`, `15.5`), as `rowPrice` divides the
  v1 integers. `tests/importers/gladys-v2.test.ts` checks that both fixtures
  resolve to the same prices.

## MyElectricalData offers

`sources/myelectricaldata/offers.synthetic.json` has the shape of the answer of
`GET /api/energy/offers` of MyElectricalData, with invented offers, ids and prices. `offers-with-conventions.synthetic.json` adds
the `conventions` member and the announced `source_*` fields, with an invented hash. Mapping:
[docs/sources/myelectricaldata.md](../docs/sources/myelectricaldata.md).

## open-energy-tariffs entries

Inspected at `2c18d5bfc0e0cfdf7d0882b05e1f07e1265c42b7` of
https://github.com/botts7/open-energy-tariffs (2026-12-08). The catalogue
licenses each entry separately (`meta.license`); only entries whose own
licence allows redistribution are copied. See
[docs/sources/open-energy-tariffs.md](../docs/sources/open-energy-tariffs.md).

### `sources/open-energy-tariffs/upstream/` (real, verbatim)

| File                                                  | Upstream path                                                 | Licence               |
| ----------------------------------------------------- | ------------------------------------------------------------- | --------------------- |
| `ca-on-ontario-oeb-rpp-time-of-use-winter.json`       | `tariffs/CA/ON/ontario-oeb/rpp-time-of-use-winter.json`       | CC0-1.0               |
| `us-al-alabama-power-co-family-dwelling-service.json` | `tariffs/US/AL/alabama-power-co/family-dwelling-service.json` | CC0-1.0 (OpenEI URDB) |

The files are byte-identical to the upstream ones; only the file name changes.

### `sources/open-energy-tariffs/synthetic/` (synthetic, CC0-1.0)

Shaped exactly like v1 entries, with invented rates. Each file's
`meta.notes` names the upstream entry it mirrors: the Cerius DKK network
tariff (its `CC-BY-4.0` rests only on the entry's own `meta.license`, so its
rates are not copied; the synthetic file keeps that licence value to exercise
the attribution path), the EDF Tarif Bleu HP/HC
6 kVA entry (French, `license: "other"`), AU CDR entries with a `07:00-07:00`
interval, export and controlled load, or with one-minute holes (`other`), a
Taipower seasonal entry (`other`), and the `tou` tariff of the upstream SDK
test `packages/sdk-js/cost.test.mjs` (MIT code) wrapped in an entry.
`fr-tempo-6-kva.synthetic.json` is the `daytype` fixture this project wrote for
upstream from its own Tempo example (`packages/sdk-js/fixtures/daytype/`,
CC0-1.0), reformatted only, and `fr-tempo-6-kva.cases.synthetic.json` holds the
expected prices and gaps that go with it.

### `sources/open-energy-tariffs/gaps/` (synthetic, experimental)

`history-snapshots.experimental.json` carries the top-level `history[]` that
upstream's ARCHITECTURE.md describes but its v1 schema rejects. It is not a
valid v1 entry and is not validated as one.

## Real sources used by gated tests

These files are not in the repository and must not be added to it. The tests
below are skipped unless the environment variable points at the downloaded
files; they check the SHA-256 first and transform the data in memory only.

### CRE regulated tariff history (`bun run test:cre-source`)

- **Source:** Commission de régulation de l'énergie (CRE), « Historique des
  tarifs réglementés de vente d'électricité pour les consommateurs
  résidentiels », reference page
  https://www.cre.fr/documents/open-data/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels.html,
  updated 26/08/2026, retrieved 2026-11-30.
- **Licence:** no named open licence (data.gouv.fr: `notspecified`); the CRE
  legal notice allows reproduction only of unaltered documents, which is why
  no excerpt or derived file is stored here (see
  [docs/licensing.md](../docs/licensing.md)).
- **Files and SHA-256** (also recorded in
  [docs/research/french-tariff-data.md](../docs/research/french-tariff-data.md),
  which the test reads):

  | File               | SHA-256                                                            |
  | ------------------ | ------------------------------------------------------------------ |
  | `Option_Base.csv`  | `29e972a385129d24512db22d3fc9af5c973b9df34ec988113b4734c16729ee3a` |
  | `Option_HPHC.csv`  | `17f890286edf95b8543f550b64de56570262f7af7613fbb4e929e526824dde57` |
  | `Option_Tempo.csv` | `3dc865d302c17ce02840cee208815075bef6677c23192ad5261540d9c4e0ab82` |

- **Run:**

  ```sh
  mkdir -p /tmp/cre && cd /tmp/cre
  for f in Option_Base Option_HPHC Option_Tempo; do
    curl -fsSLO "https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/$f.csv"
  done
  shasum -a 256 Option_*.csv
  cd - && CRE_DATA_DIR=/tmp/cre mise exec -- bun run test:cre-source
  ```

- **What it checks:** the 6 kVA rows of 2026 are turned into the Gladys v1
  shape in memory (`tests/support/cre-source.ts`), imported, and projected
  onto OCPI. Each hour of three Tempo periods is also resolved without OCPI and
  compared with the CSV. The CRE importer then reads `Option_Base.csv` and `Option_Tempo.csv` at every power and
  tax basis, and each row is found again on its first day
  (`tests/integration/cre-trve-source.test.ts`). Last, hourly consumption is
  priced by `examples/consumption-cost/` and compared with amounts taken from the
  CSV, over a price change and both clock changes
  (`tests/integration/cre-cost-source.test.ts`). Every expected price is read
  from the CSV at run time. On 2027-01-02: 57 passed. The CRE updates these files in place: a new SHA-256
  makes the test fail until the recorded value is reviewed and updated.

### Gladys energy-contracts release (`bun run test:gladys-release`)

- **Source:** release `v2026-11-18-207bf96` of
  https://github.com/GladysAssistant/energy-contracts, asset `contracts.json`,
  SHA-256 `ecf48d380f3026e1bfbdaff1f40e188900abe1707fb6a63092c849cc8e4d8297`,
  retrieved 2026-11-30.
- **Licence:** none; the repository has no LICENSE file, so the asset is not
  redistributed.
- **Run:**

  ```sh
  curl -fsSL -o /tmp/contracts.json \
    https://github.com/GladysAssistant/energy-contracts/releases/download/v2026-11-18-207bf96/contracts.json
  shasum -a 256 /tmp/contracts.json
  GLADYS_CONTRACTS_JSON=/tmp/contracts.json mise exec -- bun run test:gladys-release
  ```

- **What it checks:** all 15 keys and 187 key × kVA pairs import `LOSSLESS`
  (0 `PARTIAL`, 0 `UNSUPPORTED`), and the `edf-base`, `edf-peak-off-peak` and
  `edf-tempo` 6 kVA versions have the same components, applicability and
  effective ranges as the synthetic fixture, prices left out. On 2026-11-30:
  5 passed.
- **v2 asset (optional):** set `GLADYS_CONTRACTS_V2_JSON` to the
  `contracts-v2.json` of the same release, SHA-256
  `9eea2109925f9f539e2f66e3c64e8dba85b75221ba633981c93d484b6fa8fef4`. The
  187 templates import `PARTIAL`, 0 `UNSUPPORTED`; each report holds the
  finding codes of the back-filled spans (`EFFECTIVE_DATES`), the dropped
  display fields (`DISPLAY_FIELDS_NOT_CARRIED`) and the assumptions, and no
  other code than the HP/HC and Tempo ones; every v1 row set imports too; the EDF 6 kVA versions have the shape of the synthetic v2
  fixture; and every template has the same version starts and the same energy
  and subscription prices per version as its v1 row set. On 2026-12-08, with
  both assets: 10 passed, 187 templates compared.

### BO4E-Schemas and mako seed data (`bun run test:bo4e-release`)

- **Sources:** BO4E-Schemas `v202607.1.0`
  (`fb4a8ab4b54807e3eba50cac37bd2aaa3e261502`, no LICENSE file) and
  hupe1980/mako `v0.53.0` (`8ddaf4f1c703b2074b300f0a9815a9dacbe08e04`,
  `MIT OR Apache-2.0`), see [docs/sources/bo4e.md](../docs/sources/bo4e.md).
- **Run:** `BO4E_SCHEMAS_DIR=<BO4E-Schemas>/src/bo4e_schemas MAKO_DIR=<mako checkout> mise exec -- bun run test:bo4e-release`
- **What it checks:** the synthetic `sources/bo4e/` BO4E fixtures, and every
  `sources/bo4e/gaps/` fixture whose `_typ` is `TARIF` or `TARIFPREISBLATT`,
  are valid against the schemas; mako's seed `data` and an offset-less switch time are
  not; the STROM seed product imports at 0.32 EUR/kWh and 0.20 EUR/day; the
  GAS seed and the grid price sheet are refused. On 2026-12-08: 7 passed;
  of the three seed documents imported, 0 `LOSSLESS`, 1 `PARTIAL` (STROM:
  `MAKO_PRICES_IN_CENTS`, `MAKO_TIME_ZONE`, `MAKO_NET_PRICES`) and 2
  `UNSUPPORTED` (GAS: `NOT_AN_ELECTRICITY_TARIFF`; `preisblatt-nb.json`:
  `BO4E_OBJECT_NOT_IMPORTED`).

### open-energy-tariffs catalogue (`bun run test:open-energy-tariffs-release`)

- **Source:** a clone of https://github.com/botts7/open-energy-tariffs, last
  run at `3651175dc26ce08b2ea2ec7731669b351c7cc3ae` (2027-01-02).
- **Licence:** per entry; most entries are `license: "other"` (AER CDR, CRE,
  Taipower…), so the catalogue is not redistributed.
- **Run:**

  ```sh
  git clone https://github.com/botts7/open-energy-tariffs /tmp/open-energy-tariffs
  OPEN_ENERGY_TARIFFS_DIR=/tmp/open-energy-tariffs mise exec -- bun run test:open-energy-tariffs-release
  ```

- **What it checks:** every entry under `tariffs/` gives a schema-valid
  conversion report, every plan is schema- and semantically valid, and every
  refusal is a documented one. It also checks the eight EDF Tempo entries one by
  one, prices included. It prints the status and finding counts of the run
  and asserts those measured at the pin: 18,862 entries, 6,534 `LOSSLESS`,
  12,293 `PARTIAL`, 35 `UNSUPPORTED` (`TIME_ZONE_NOT_STATED`).

### Boncourant household file (`bun run test:boncourant-release`)

- **Source:** https://boncourant.fr/data/offres-fourniture-electricite/offres-particuliers.csv,
  replaced every week. Last run on the copy whose last reading is 2026-12-27,
  retrieved on 2026-12-29, SHA-256
  `a804b948d097a04dea302e70d692b3c1b011af325a57c75c5968a059ee74c518`.
- **Licence:** Licence Ouverte 2.0 as stated by the publisher; the right of a
  third party to republish the prices is not established
  ([docs/sources/boncourant.md](../docs/sources/boncourant.md#licence)), so no
  row is stored here.
- **Run:**

  ```sh
  curl -fL -o /tmp/offres-particuliers.csv https://boncourant.fr/data/offres-fourniture-electricite/offres-particuliers.csv
  BONCOURANT_HOUSEHOLD_CSV=/tmp/offres-particuliers.csv mise exec -- bun run test:boncourant-release
  ```

- **What it checks:** every offer gives a schema- and semantically valid plan
  and report, or a `NO_ENERGY_PRICE` refusal, and every row is in exactly one
  version with its own prices. On the copy above it also checks the counts:
  35,719 rows, 5,322 offers, 4,120 `PARTIAL`, 1,202 refused.

### MyElectricalData offers (`bun run test:myelectricaldata-release`)

- **Source:** the answer of
  `https://www.v2.myelectricaldata.fr/api/energy/offers?include_history=true`, saved to a file.
- **Licence:** none stated for the data, so no row is stored here.
- **Run:** `MYELECTRICALDATA_OFFERS_JSON=<file> mise exec -- bun run test:myelectricaldata-release`
- **What it checks:** every offer gives a schema-valid report, every plan is schema- and
  semantically valid, and every refusal is a documented one. The catalogue changes daily, so it
  prints the counts and pins none.

## History of this directory

Earlier commits of this branch, before it was merged, stored a verbatim excerpt
of the three CRE CSVs (`sources/cre/`), a Gladys v1-shape file derived from
those CRE values, and IR golden files computed from it. They were removed and
replaced by the synthetic fixture above. The branch history was not rewritten:
those commits still contain the files. This was the maintainer's decision.

## Calendars

### `calendars/fr-tempo-2026-03-22_2026-04-05.json` (real, Licence Ouverte 2.0)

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
| `fr-tempo-missing-day-2026-03-25.json` | real      | The Jour Tempo sample with 2026-03-25 removed: a missing value     |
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
gaps. Tests assert that none of them is a valid Open Energy Tariff Model 0.1 tariff plan.

| File                                             | Tariff                                                    |
| ------------------------------------------------ | --------------------------------------------------------- |
| `research/fr-ejp-synthetic.json`                 | EJP: 22 mobile peak days, 07:00 to 01:00 the next day     |
| `research/agile-like-dynamic-day-synthetic.json` | Octopus-Agile-like half-hourly dynamic prices for one day |
| `research/business-demand-charge-synthetic.json` | Business contract with a kW demand charge and seasons     |
| `research/solar-feed-in-synthetic.json`          | Solar feed-in (export) tariff                             |

All prices are invented. EDF's EJP price grid states no reuse licence, so its
values are not reproduced.
