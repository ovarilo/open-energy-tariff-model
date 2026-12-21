# Gladys energy-contracts

- **Source:** https://github.com/GladysAssistant/energy-contracts (default branch `main`)
- **Inspected SHA:** `207bf965dc12cbd954953d8e083a462d1e9cee43` (commit 2026-11-18). Latest release: `v2026-11-18-207bf96`, published 2026-11-18.
- **Release assets inspected:**
  - `contracts.json`, sha256 `ecf48d38…8297`;
  - `contracts-v2.json`, sha256 `9eea2109…fef4`.
- **Gladys core inspected:** https://github.com/GladysAssistant/Gladys at `6632ec8190088c0b0b2bb052cbd812d1b7a0c865` (2026-11-30). Latest release: `v5.3.6`.
- **Date of inspection:** 2026-11-30
- **Re-inspected 2026-12-08 (#34):** energy-contracts `main` and its latest release are unchanged
  (`207bf96`, same asset hashes); Gladys core `master` is at
  `fe3e6dc3ea96e38cfa5eb9416f08349977553e88`. The v2 importer and its mapping are in
  [docs/sources/gladys.md](../sources/gladys.md), its gaps in
  [gaps/gladys.md](gaps/gladys.md).
- **Software licence:**
  - **energy-contracts has no licence file.** `gh api repos/GladysAssistant/energy-contracts/license` returns 404, and `git ls-files` lists no LICENSE. The only signal is `"license": "ISC"` in the npm metadata (`package.json:11`). The README states no licence.
  - One exception: `lib/gladys/convertPriceRows.js:1-11` carries a header "Copied from Gladys Assistant v5.3.3 … Apache License 2.0".
  - Gladys core is Apache-2.0.
- **Dataset licence:** no licence is declared for the data, and no source is attributed anywhere in the repository. A grep for `data.gouv|licen|etalab|source|https://` finds nothing apart from the two items above. Provenance, as established here:
  - **EDF files.** `contracts/edf/{base,peak-off-peak,tempo}/Option_*.csv` are the CRE open-data files listed on data.gouv.fr under "Historique des tarifs réglementés de vente d'électricité pour les consommateurs résidentiels", publisher Commission de régulation de l'énergie. The resources are `https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/Option_{Base,HPHC,Tempo}.csv`. The data.gouv.fr API reports `license: "notspecified"` (dataset id `5d31900f8b4c41338237ac8f`).
  - **Diff against CRE.** The `Option_Tempo.csv` downloaded from CRE on 2026-11-30 has the same 134 keys (start, end, kVA) as the repository copy. It differs in number formatting (`0,1400` against `0,14`) and in 6 values: 2019-06-01 HP Bleu TTC is `0,1444` at CRE and `0,14436` in the repository. The repository copy is therefore a CRE file, reformatted, and not identical to the current CRE file.
  - **CRE terms.** The legal notice at https://www.cre.fr/mentions-legales-et-politique-de-confidentialite.html, section "Droits de reproduction", says:
    > « Les informations publiées sur le site www.cre.fr sont publiques. La reproduction des pages et des documents publiés sur le site de la CRE est autorisée à la condition de respecter l'intégrité des documents reproduits (pas de modification ni altération d'aucune sorte), de mentionner clairement la source et la date du document […] et de créer un lien lisible sur la ou les pages de référence »

    No Licence Ouverte or Etalab mention was found on that page or on data.gouv.fr.
  - **Other suppliers.** The `alpiq`, `gaz-de-bordeaux`, `mint` and `octopus` data is hand-written JSON with no stated source.
  - **Électricité de Strasbourg.** `electricite-de-strasbourg/*` ships the supplier's PDF price grids (`es-tarifs/*.pdf`) and `.xlsx`/`.csv` transcriptions of them.

## 1. What Gladys actually consumes

Gladys does not read the repository sources. It reads the **assets of the latest GitHub release**:

- `server/lib/energy-contract/template.catalogue.js:7-9` sets `RELEASE_URL = https://api.github.com/repos/GladysAssistant/energy-contracts/releases/latest`, `V2_ASSET = 'contracts-v2.json'` and `V1_ASSET = 'contracts.json'`.
- It prefers v2 and converts v1 when v2 is absent (`template.catalogue.js:121-150`).
- The catalogue is cached for 6 h, with a 10 s timeout.

Both assets are generated and gitignored (`.gitignore:2-3`). `npm run build` runs `process.js`, which writes `contracts.json` and calls `process-v2.js`. The release workflow (`.github/workflows/release.yml`) creates the tag `v<YYYY-MM-DD>-<sha7>` on every push to `main`. The repository has 64 tracked files; it was created on 2025-09-29.

## 2. Source layout (repository)

```
contracts/<provider>/<offer>-<base|peak-off-peak|tempo>/
  convert.js            # required; module.exports = () => ({ "<kVA>": [row, …] })
  Option_*.csv          # EDF / ÉS: CRE-style CSV, `;` separator, `,` decimal, DD/MM/YYYY
  contract.json + subscription.json   # alpiq, gaz-de-bordeaux, mint, octopus: v1 rows by hand
  template.json         # optional (ÉS only today): { name: {en,fr,de,es}, description: {…} }
```

- **Contract key.** The directory path is joined with `-` (`process.js:35-42`): `edf-tempo`, `electricite-de-strasbourg-tarif-bleu-tempo`, `octopus-energie-moins-chere-ensemble-2025-peak-off-peak`. The key cannot be split back into supplier and offer, and no supplier or offer field exists.
- **Suffix convention.** README:54 says the folder must end in `base`, `peak-off-peak` or `tempo` "for good translation in Gladys". In practice the type that drives pricing is the row's `contract` field, not the folder name.
- **The 15 keys in the release:**
  - `alpiq-{base,peak-off-peak}`
  - `edf-{base,peak-off-peak,tempo}`
  - `electricite-de-strasbourg-tarif-bleu-{base,peak-off-peak,tempo}`
  - `gaz-de-bordeaux-{base,peak-off-peak}`
  - `mint-online-et-green-peak-off-peak`
  - `octopus-eco-conso-fixe-{base,peak-off-peak}`
  - `octopus-energie-moins-chere-ensemble-2025-{base,peak-off-peak}`
- **Absent from the catalogue:** EJP. `grep -rni ejp` matches nothing in energy-contracts or in Gladys `server/`.

## 3. Format v1: `contracts.json` (price rows)

The format is JSON:

```
{ "<contract key>": { "<subscribed kVA as string>": [ row, … ] } }
```

Every row has exactly these 8 keys; this was checked over all rows of the release.

| Field | Values observed | Notes |
|---|---|---|
| `contract` | `base`, `peak-off-peak`, `edf-tempo` | The pricing type, not the supplier. ÉS Tempo also uses `edf-tempo`. Gladys normalises `edf_tempo` to `edf-tempo` (`convertPriceRows.js:31-33`). |
| `price_type` | `consumption`, `subscription` | |
| `currency` | always `"euro"` | v2 maps it to `EUR` (`process-v2.js:28-48`). |
| `start_date` | `YYYY-MM-DD` | Local date. |
| `end_date` | `YYYY-MM-DD` or `null` | **Inclusive**; `null` means open-ended (see below). |
| `price` | **integer**, EUR × 10 000 | Always a JSON number (int). Example: `2001` is 0.2001 EUR/kWh. |
| `hour_slots` | `null`, `"TO_REPLACE_OFF_PEAK"`, `"TO_REPLACE_PEAK"`, or a comma list of 30-min slot labels | See HP/HC and Tempo below. |
| `day_type` | `null`, `blue`, `white`, `red` | Tempo only. |

The subscribed power is the object key: a string of kVA such as `"3"`, `"6"` … `"36"`. Octopus EMCE goes `"1"`–`"20"`+ and Alpiq goes `"3"`–`"22"`+. There is no unit field; v2 adds `power_unit: "kVA"`.

**Prices are TTC only.** The converters read only the `*_TTC` columns and ignore the HT columns that CRE ships:

- `edf/base/convert.js:34-35`
- `edf/peak-off-peak/convert.js:35-37`
- `edf/tempo/convert.js:41-66`

The CRE notice defines HT and TTC for each column: « PART_FIXE_TTC : prix de l'abonnement annuel, en euros toutes taxes comprises ».

**Price scaling.**

- A consumption price is `Math.round(parseFloat(str.replace(",", ".")) * 10000)` (`edf/tempo/convert.js:121-138`).
- A subscription price from CSV is the annual TTC price ÷ 12 × 10 000, rounded (`edf/tempo/convert.js:139-142`).
- Example: CSV `189,9802924` €/year (`edf/tempo/Option_Tempo.csv:128`) becomes `158317`, i.e. 15.8317 €/month.
- The value is stored as monthly and the annual figure is lost; precision is 1e-4 EUR.
- The hand-written JSON providers store a monthly subscription directly (e.g. alpiq `157400` = 15.74 €/month); where that figure comes from is not documented.
- Gladys divides back with `Math.round(price / 10000 * 1e6) / 1e6` (`convertPriceRows.js:113-115`).

**Date ranges.** A range is identified by the pair `(start_date, end_date)`. Three pieces of evidence that `end_date` is inclusive:

1. Consecutive CRE rows: `23/07/2012;31/07/2013` is followed by a range starting `01/08/2013` (`edf/base/Option_Base.csv:2,7`).
2. `process-v2.js:74-80` computes the next uncovered day as `end + 1 day`.
3. The Gladys `dates` condition rejects only `local.date > to` (`server/lib/energy-contract/tariff.conditions.js:62-66`). The spec says « `dates` … absolute range, inclusive » (`docs/specs/energy-contracts.md:84`).

Other date facts:

- The source CSV dates are `DD/MM/YYYY`, converted by `convertToIsoDate` (`edf/tempo/convert.js:14-19`).
- The latest CRE rows have an empty `DATE_FIN`, which becomes `null`.
- Hand-written offers can carry a future end date, e.g. `alpiq/peak-off-peak/contract.json:7` has `"end_date": "2027-11-30"`.
- The release has no version or immutability marker per row, and no publication date. History is the list of past ranges, oldest first, per kVA.

**Missing data.** CSV rows with any empty price are **skipped silently** (`edf/tempo/convert.js:106-118`). For example, Tempo 6 kVA has empty prices from 2016-08-01 to 2023-01-31 (`edf/tempo/Option_Tempo.csv:2` …), so in the release `edf-tempo["6"]` starts at 2023-02-01.

### BASE

The consumption row has `hour_slots: null` and `day_type: null`, and there is one subscription row. Release asset `contracts.json:2650-2669` (`edf-base`, `"6"`, latest range):

```json
      {
        "contract": "base",
        "price_type": "consumption",
        "currency": "euro",
        "start_date": "2026-08-01",
        "end_date": null,
        "price": 2001,
        "hour_slots": null,
        "day_type": null
      },
      {
        "contract": "base",
        "price_type": "subscription",
        "currency": "euro",
        "start_date": "2026-08-01",
        "end_date": null,
        "price": 159008,
        ...
```

Source: `contracts/edf/base/Option_Base.csv:113`: `01/08/2026;;6;143,28;190,81;0,1361;0,2001`.

### HP/HC (peak-off-peak)

**The off-peak hours are never in the catalogue.** In every `peak-off-peak` key of the release (all 7 keys, 684 consumption rows), the two consumption rows are `hour_slots: "TO_REPLACE_OFF_PEAK"` and `"TO_REPLACE_PEAK"`. The slots are meter-specific and entered by the user. Gladys turns them into the input `off_peak_slots` (`type: time_intervals`, required); see `convertPriceRows.js:125-134,207-210`.

`contracts/alpiq/peak-off-peak/contract.json:1-22`:

```json
[
  {
    "contract": "peak-off-peak",
    "price_type": "consumption",
    "currency": "euro",
    "start_date": "2025-11-04",
    "end_date": "2027-11-30",
    "price": 1361,
    "hour_slots": "TO_REPLACE_OFF_PEAK",
    "day_type": null
  },
  {
    "contract": "peak-off-peak",
    "price_type": "consumption",
    "currency": "euro",
    "start_date": "2025-11-04",
    "end_date": "2027-11-30",
    "price": 1710,
    "hour_slots": "TO_REPLACE_PEAK",
    "day_type": null
  }
]
```

### Tempo

A Tempo range has **6 consumption rows**: 3 colours × (HC, HP), plus 1 subscription row. The slots are **hard-coded** in the converter (`edf/tempo/convert.js:4-7`):

- off-peak: `00:00…05:30,22:00…23:30` (16 slots);
- peak: `06:00…21:30` (32 slots).

**Slot format.** Each label is the start of a 30-min slot. `hourSlotsToTimeIntervals` maps a label to `h*2 + (m>=30)` and merges runs, so the off-peak slots become `[["22:00","06:00"]]` (`convertPriceRows.js:43-91`).

**Colour identifiers.** `day_type` holds the English colour names `blue`, `white` and `red`.

**Peak or off-peak.** Gladys does not read the labels to tell the two apart. It treats the row with fewer slots as off-peak (`convertPriceRows.js:153-161`).

Release asset `contracts.json:10050-10059` (`edf-tempo`, `"6"`, first row of the latest range):

```json
      {
        "contract": "edf-tempo",
        "price_type": "consumption",
        "currency": "euro",
        "start_date": "2026-08-01",
        "end_date": null,
        "price": 1356,
        "hour_slots": "00:00,00:30,01:00,01:30,02:00,02:30,03:00,03:30,04:00,04:30,05:00,05:30,22:00,22:30,23:00,23:30",
        "day_type": "blue"
      },
```

Source CSV: `contracts/edf/tempo/Option_Tempo.csv:128`:

```
01/08/2026;;6;142,68;189,9802924;0,0824;0,1356;0,1072;0,1654;0,0974;0,1536;0,1295;0,1921;0,104;0,1615;0,5773;0,7295
```

The header is `DATE_DEBUT;DATE_FIN;P_SOUSCRITE;PART_FIXE_HT;PART_FIXE_TTC;PART_VARIABLE_HCBleu_HT;PART_VARIABLE_HCBleu_TTC;…;PART_VARIABLE_HPRouge_TTC`. The ÉS Tempo CSV has a different header, which also includes `PART_FIXE_MOIS_TTC`.

**The catalogue carries no Tempo colours.** `contracts-v2.json` has `"calendars": []` (`process-v2.js:294`).

## 4. Format v2: `contracts-v2.json` (Gladys templates)

The file is `{ "templates": [ … 187 … ], "calendars": [] }`, with **one template per (key, kVA)** (`process-v2.js:256-295`). It is generated from v1 by the Gladys translation, with one fix: the v1 import of Gladys v5.3.3 charged two subscriptions where ranges overlap. README:76-80 describes it; `process-v2.js:153-158` makes the change.

Template fields:

| Field | Value |
|---|---|
| `key`, `variant` | The v1 key, and kVA as a string. |
| `name` | From `template.json` plus ` – N kVA`; otherwise `"<key> <N> kVA"`. |
| `country`, `timezone` | **Hard-coded** to `FR` and `Europe/Paris` (`process-v2.js:280-282`). |
| `currency` | `EUR` |
| `pricing_mode` | `rules` |
| `version` | Start date of the latest range. |
| `contract_type` | `base`, `peak-off-peak` or `edf-tempo` |
| `subscribed_power`, `power_unit` | The kVA number, and `"kVA"`. |
| `calendars` | `["tempo"]` for Tempo. |
| `inputs` | `off_peak_slots` for HP/HC. |
| `tariff` | A Gladys rule-engine tariff (§6). |

Prices in v2 are decimal numbers in EUR: `0.1356`, `15.8317`.

**Synthetic artefacts an importer must not mistake for real data** (`process-v2.js:98-190`):

- The **latest** range becomes the **undated** rules and the `fallback`.
- Every older range becomes rules carrying `when.dates: {from, to}`, **placed first**, plus a dated fallback rule. Order matters: first match wins.
- The subscription of the latest range is dated `{from: <latest start>}`.
- The subscriptions of older ranges are keyed `subscription-<start>`.
- **Back-filled copies** cover the spans no range covers. Example: `subscription-1970-01-01` over `1970-01-01..2023-01-31` for Tempo 6 kVA, at the latest price, which is not historical data.

Excerpt from `edf-tempo` `"6"`, from rules that were checked by script:

```json
{"label": "red peak", "when": {"calendar": {"tempo": "red"}, "time": [["06:00", "22:00"]]}, "price": 0.7295},
{"label": "red off-peak", "when": {"calendar": {"tempo": "red"}}, "price": 0.1615},
...
{"label": "blue off-peak", "when": {"calendar": {"tempo": "blue"}}, "price": 0.1356}
"fallback": {"label": "off-peak", "price": 0.1356}
{"key": "subscription", "kind": "fixed", "amount": 15.8317, "per": "month", "when": {"dates": {"from": "2026-08-01"}}}
```

## 5. Representative input fixtures

| Type | Repository source (at `207bf96`) | Release asset (`v2026-11-18-207bf96`) |
|---|---|---|
| BASE | `contracts/edf/base/Option_Base.csv` (CRE); hand-written: `contracts/octopus/eco-conso-fixe-base/{contract,subscription}.json` | `contracts.json` key `edf-base` (lines 1746 ff., `"6"` latest at 2650-2669) |
| HP/HC | `contracts/edf/peak-off-peak/Option_HPHC.csv` (CRE); hand-written: `contracts/alpiq/peak-off-peak/{contract,subscription}.json` | key `edf-peak-off-peak` (4058 ff.) |
| Tempo | `contracts/edf/tempo/Option_Tempo.csv` (CRE) and `contracts/edf/tempo/convert.js` | key `edf-tempo` (9628 ff.) |

The importer contract is the release asset (`contracts.json` and/or `contracts-v2.json`), not the source CSVs.

**Vendoring into an Apache-2.0 repository.** No file of energy-contracts grants a licence, except `lib/gladys/convertPriceRows.js`, which is Apache-2.0.

- **Release assets and hand-written JSON** (alpiq, octopus, mint, gaz-de-bordeaux, the ÉS transcriptions). No written licence was found, so vendoring them is **not covered by any licence**. Clearing it would need the maintainers' permission or a LICENSE added upstream.
- **EDF CSV rows** originate from CRE. CRE's written terms allow reproduction with source, date and link, but only « à la condition de respecter l'intégrité des documents reproduits (pas de modification ni altération) ». Whether a truncated or excerpted fixture meets "integrity" is not settled by that text.
- An alternative that avoids the energy-contracts copy altogether is to take rows directly from the CRE file, cited with its URL and download date.
- **Hand-crafted fixtures** that only reproduce the *format* (field names, structure) with invented values raise no data-licence question. Whether the format itself is protected was not examined.

## 6. Gladys core consumption

**Engine status.** The contract and rule-engine model was merged in PR #3130 on 2026-10-08; `tariff.schema.json` is present at tag `v5.3.3`. The spec is `docs/specs/energy-contracts.md` (397 lines, "Living specification — source of truth"). The code is in `server/lib/energy-contract/`.

**Import path.**

- `template.catalogue.js` turns v1 into templates with `buildVariantTariff` (same algorithm as `process-v2.js`, minus the subscription fix).
- `legacy/convertPriceRows.js` is the type translation (spec §9.2).
- Before validation, `tariff.prune.js` drops history outside the contract validity. This is needed because the 16-component limit is exceeded by about 20 EDF dated subscriptions (spec line 181).

**Tempo colours.** Colours come from Gladys Plus, not from the catalogue nor from a public source:

- The internal service `edf-tempo` declares the calendar `tempo` with `{granularity: 'day', timezone: 'Europe/Paris', day_starts_at: '06:00', values: ['blue','white','red']}` (`server/lib/energy-contract/templates/internal.js:6-12`).
- It fills that calendar from `gladys.gateway.getEdfTempoHistorical(...)` (`server/services/edf-tempo/index.js:38-60`). The call goes to `gladysGatewayClient.getEdfTempoHistoricalData` (`server/lib/gateway/gateway.getEdfTempoHistorical.js:9-11`), the Gladys Plus gateway.
- Publication runs at start-up and on cron `0 15 11,17 * * *`, with the comment "tomorrow's colour is known at 11:00 Paris time" (`edf-tempo/index.js:20,76-77`).
- The first run fetches 3 years of history.

**The 06:00 day boundary.**

- **New engine.** `calendar.lookup.js:94-96` uses `context.minutes < calendar.dayStartsAtMinutes ? addDays(context.date, -1) : context.date`. The context is computed in the calendar timezone (`Europe/Paris`). Example from the docstring, line 36: 03:00 Paris on 13 Jan reads the colour of 12 Jan.
- **Legacy code**, kept for migration verification. `legacy/calculateCost.js:72-75` checks `if (dateForColor.hour() < 6) dateForColor = dateForColor.subtract(1,'day')` in the **system** timezone.
- **Peak window.** It is a separate `time` condition, `[["06:00","22:00"]]`, in the contract timezone. The off-peak Tempo rule has only the colour condition; it is reached after the peak rule fails.

**Timezone and DST** (spec §7.3, lines 270-274):

- All `time`, `weekdays` and `season` conditions are evaluated in `contract.timezone` (IANA). A Tempo contract is `Europe/Paris`.
- `time` intervals are start-inclusive and end-exclusive, and may cross midnight.
- On DST days the local day has 46 or 50 half-hours. `fixed` charges are spread by real duration (`amount × duration / period duration`, spec §7.2).
- Intervals are 30 min, and are priced as two 15-min quarters when the tariff reads a 15-min calendar.

**Missing colour.** A `calendar` condition with no value is a silent miss, and the `fallback` applies. For Tempo the fallback is the blue off-peak price, even at peak hours, with no warning. Re-checked at Gladys `0e71c7e0` (2026-12-21): `docs/specs/energy-contracts.md:66` says a calendar miss is « an ordinary condition miss: the next rules and the `fallback` apply, **no warning** ». A *price* read from a calendar (`price_from_calendar`) with no value does warn (`tariff.priceIntervals.js:90-132`, spec §7.6), but the Tempo rules use calendar *conditions*, so they are not covered.

**Subscription.** The cost states store energy only; `fixed` components are added at display time (spec §7.2, §10 open question resolved 2026-09-24).

## 7. Evaluation

| Criterion | Gladys energy-contracts (+ core) |
|---|---|
| Supplier and offer identities | None as fields. Only a dash-joined folder key. v2 adds a display `name` (ÉS only). |
| Public offers vs subscribed contracts | The catalogue holds public offers, as templates per kVA. Subscribed contracts exist only in a Gladys instance (`t_energy_contract`, with `valid_from`/`valid_to`). |
| Immutable versions | No. A release snapshots the whole catalogue (tag per push), rows have no version id, and the v2 `version` is the latest start date. Repository values do get corrected (see the CRE diff above). |
| Effective vs publication dates | Effective dates only (`start_date`/`end_date`). There is no publication date apart from the release timestamp. |
| Historical contracts | Yes: all CRE ranges since 2012, as dated rows. |
| Fixed vs variable | Fixed per range. No indexation. |
| Time-of-use | HP/HC with user-supplied slots (placeholders). Tempo has fixed 06:00–22:00 peak. |
| Seasonal | Not used in the catalogue. The engine supports `months` and `season`. |
| External categorical calendars | Tempo only, referenced by key `tempo`. Colours come from Gladys Plus. EJP is absent. |
| Dynamic market prices | Not in the catalogue. The engine supports `price_from_calendar`. |
| Subscription charges | Yes: one monthly amount per range and kVA (annual ÷ 12 for CSV sources). |
| Power-dependent | Yes, by kVA key. All prices are repeated per kVA. |
| Consumption tiers | Not in the catalogue. The engine supports `tier`. |
| Taxes and network charges | TTC totals only. HT is dropped, and there is no tax or network breakdown. |
| Import/export (injection) | Consumption only. `direction: production` is reserved and refused (spec line 105). |
| Currency and decimal precision | `"euro"`; integer × 10 000 (4 decimals) in v1; decimal numbers in v2; ISO `EUR` in v2. |
| Time zones and DST | Not in v1. v2 hard-codes `Europe/Paris`. The engine is IANA and DST-aware (§6). |
| Missing or provisional data | Empty CSV prices are silently skipped. A missing Tempo colour falls to the fallback silently. Nothing is flagged provisional. |
| Provenance and licensing | No licence and no attribution (see header). |
| Import/export capabilities | Export: GitHub release JSON (v1 and v2). No importer of other formats. Source converters are per-folder JS. |
| Governance and activity | Last commit 2026-11-18 (unchanged at the 2026-12-21 re-check); 5 releases since 2026-02; open PRs #21, #22, #23 (SIL provider). The maintainers are Gladys core developers. |

## 8. Hypothesis: "Gladys provides expressive calendar-based tariff rules"

**For: the engine grammar is expressive.** The spec table at `docs/specs/energy-contracts.md:79-90` lists these conditions:

- `time`;
- `weekdays`;
- `months` / `season`, including a season crossing 1 January;
- `dates`;
- `calendar` / `not_calendar` on day, 30-min or 15-min calendars, with `day_starts_at`;
- `tier`, including per-day allowances and `counts_when`;
- `power_threshold`.

It also lists these components: `consumption` (including `price_from_calendar` with `multiplier`/`offset`), `fixed`, `tax` and `demand`. Calendars are first-class tables (`t_tariff_calendar`, `t_tariff_calendar_entry`), fed by internal services or external integrations. The engine is validated against families from many countries (spec §6, lines 195-218).

**Against: the catalogue uses little of that grammar.** What is actually published is:

- a BASE fallback;
- an HP/HC off-peak placeholder (`{{input:off_peak_slots}}`);
- Tempo as `calendar` + `time`.

The catalogue has no weekend, holiday, season, tier or EJP rules, and ships no calendar data (`calendars: []`). The rules are first-match-wins, ordered by the generator. Historical ranges are encoded as `dates` conditions inside one tariff rather than as separate versions. The grammar is recent (merged 2026-10-08), and the 16-component, 64-rule and 8-calendar limits force pruning of history (spec lines 179-181). The Tempo calendar data is sourced from the proprietary Gladys Plus gateway. A missing calendar value silently selects the fallback.
