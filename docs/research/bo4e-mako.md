# BO4E tariff model, mako and billing

| | |
|---|---|
| Sources | https://github.com/BO4E/BO4E-Schemas · https://github.com/hupe1980/mako · https://github.com/hupe1980/billing (generator of the schemas: https://github.com/BO4E/BO4E-python, redirects to Hochfrequenz/BO4E-python) |
| BO4E-Schemas | tag `v202607.1.0` = `fb4a8ab4b54807e3eba50cac37bd2aaa3e261502` (2026-07-13; HEAD of default branch; release published 2026-07-13) |
| mako | `4f7e7fc4636d4ec5d00b46bbf81af464d3df7808` (2026-11-29) = release `v0.48.0` (2026-11-29), workspace version 0.48.0 |
| billing | `e55fb2e125febf66a11a95eef101c2c521b1ca35` (2026-11-29) = release `v0.17.0` (2026-11-29), crate `billing` 0.17.0 |
| Date inspected | 2026-11-30 |
| BO4E-Schemas licence | **no LICENSE file**; GitHub licence = null; `pyproject.toml` declares `license = { text = "MIT" }`, authors "Hochfrequenz Unternehmensberatung GmbH". BO4E-python: MIT (GitHub SPDX `MIT`, README badge links `LICENSE.rst`). |
| mako licence | `MIT OR Apache-2.0` (`Cargo.toml:122`, `LICENSE-MIT`, `LICENSE-APACHE`) |
| billing licence | `MIT OR Apache-2.0` (`Cargo.toml:14`, `LICENSE-MIT`, `LICENSE-APACHE`) |

## 1. BO4E-Schemas

### What it is

JSON Schema files generated from BO4E-python ("They are created automatically from the BO4E-python repository", `README.md`). 189 JSON files: 35 `bo/`, 60 `com/`, 93 `enum/`, plus `ZusatzAttribut.json`. Field names and descriptions are German. Every object carries `_id` ("Eine generische ID, die für eigene Zwecke genutzt werden kann"), `_version` (default `"202607.1.0"`, "Version der BO-Struktur aka "fachliche Versionierung""), `_typ` (const, e.g. `"TARIF"`) and `zusatzAttribute` (extension list). `$ref`s point to `raw.githubusercontent.com/BO4E/BO4E-Schemas/v202607.1.0/...`.

### Tariff-related objects (`src/bo4e_schemas/`)

| Object | Role (from its description) | Key fields |
|---|---|---|
| `bo/Tarifinfo` | "liefert die Merkmale, die einen Endkundentarif identifizierbar machen" | `anbieter`, `anbietername`, `bezeichnung`, `sparte`, `kundentypen`, `registeranzahl`, `tariftyp`, `tarifmerkmale`, `zeitlicheGueltigkeit`, `anwendungVon`, `energiemix`, `vertragskonditionen`, `website` |
| `bo/Tarifpreisblatt` | "Tarifinformation mit Preisen, Aufschlägen und Berechnungssystematik" | Tarifinfo fields + `tarifpreise: [Tarifpreisposition]`, `tarifAufAbschlaege: [AufAbschlag]`, `berechnungsparameter`, `tarifeinschraenkung`, `preisgarantie`, `preisstand` ("wann der Preis zuletzt angepasst wurde") |
| `bo/Tarif` | "Der Tarifpreis kann regionsaufgelöst und unter Angabe von Zeitscheiben angegeben werden" | Tarifinfo fields + `regionspreise: [Regionspreis]`, `dynamischePreispositionQuelle`, `zeitraumVermarktung`, `zeitraumBelieferbarkeit`, `berechnungsparameter`, `tarifeinschraenkung`, `preisgarantie`, `beschreibung`, `bemerkung`. `required`: `sparte, kundentypen, registeranzahl, tariftyp, tarifmerkmale, website, energiemix, vertragskonditionen, preisgarantie, berechnungsparameter` |
| `bo/Tarifkosten` | costs from applying a tariff | Tarifinfo fields + `kosten: Kosten` |
| `bo/Preisblatt` (+ `PreisblattNetznutzung`, `PreisblattKonzessionsabgabe`, `PreisblattMessung`, `PreisblattHardware`, `PreisblattDienstleistung`) | grid/levy/metering price sheets published by the `herausgeber` (Netzbetreiber) | `gueltigkeit: Zeitraum`, `preispositionen: [Preisposition]`, `preisstatus` (`VORLAEUFIG`/`ENDGUELTIG`); Netznutzung adds `netzebene`, `bilanzierungsmethode`, `kundengruppe` |
| `bo/Zaehlzeitdefinition` | "Beschreibt, zu welchen Zeiten welche Register aktiv sind" | `saisons: [Zaehlzeitsaison]`, `saisonprofil: string`, `feiertagskalender: string`, `urheber` |
| `bo/Angebot`, `bo/Vertrag`, `bo/Buendelvertrag` | offer / contract objects | Angebot: `angebotsdatum`, `bindefrist`, `varianten`; Vertrag: `vertragsbeginn`, `vertragsende`, `vertragsstatus`, `vertragsteile` |
| `bo/Fremdkosten` | third-party cost blocks ("Netzkosten, Umlagen, Steuern etc") | `gueltigkeit`, `kostenbloecke`, `summeKosten` |

Components:

- `com/Regionspreis`: "Zu jedem Zeitpunkt darf es nur eine gültige Region und einen gültigen Preis geben."; `regionszeitscheiben`, `tarifpreiszeitscheiben` ("Die Zeitscheiben sollten sich nicht überschneiden.").
- `com/Tarifpreiszeitscheibe`: `zeitscheibengueltigkeit: Zeitraum` plus four lists: `einheitsPreispositionen`, `zeitvariablePreispositionen`, `lastvariablePreispositionen`, `relativePreispositionen`.
- `com/ZeitvariablePreisposition`: `preis: Preis`, `preisreferenz`, `zaehlzeitdefinition: Zaehlzeitdefinition`, `zaehlzeitregister: string` ("Der freie Register-Code (z.B. "HT", "NT", "ST", "SuperHT")").
- `com/LastvariablePreisposition`: `preisstaffeln`, `staffelgrenzeneinheit`, `tarifkalkulationsmethode` (`KEINE, STAFFELN, ZONEN, BESTABRECHNUNG_STAFFEL, PAKETPREIS`).
- `com/RelativePreisposition`: `idReferenz`, `wert`: "Der Wert wird multiplikativ angewendet. D.h. wenn bspw. ein Rabatt von 20% angewendet werden soll, muss der Wert `0,8` betragen."
- `com/Tarifpreisposition`: `preistyp`, `einheit: Waehrungseinheit`, `bezugseinheit: Mengeneinheit`, `mengeneinheitstaffel`, `preisstaffeln`.
- `com/Preisstaffel`: `staffelgrenzeVon`, `staffelgrenzeBis`, `preis`, `sigmoidparameter`. `staffelgrenzeBis` description, verbatim: "Exklusiver oberer Wert, bis zu dem die Staffel gilt (inklusiv). Grenzen werden bspw. wie folgt angegeben: `0 - 1000, 1001 - 2000, etc.` Werte zwischen den Grenzen (z.B. `1000,6`) rutschen in die obere Zone / Staffel." The text says both "Exklusiver" and "(inklusiv)".
- `com/Preis`: `wert` (number, `format: decimal`), `einheit: Waehrungseinheit` (`EUR` | `CT`), `bezugswert: Mengeneinheit`, `status: Preisstatus`.
- `com/Preisposition` (in Preisblatt): `berechnungsmethode: Kalkulationsmethode` (16 values incl. `STUFEN`, `ZONEN`, `SIGMOID`), `leistungstyp`, `bdewArtikelnummer`, `tarifzeit` (`TZ_STANDARD, TZ_HT, TZ_NT`), `zeitbasis`, `preisstaffeln`.
- `com/Tarifberechnungsparameter`: `berechnungsmethode`, `mindestpreis`, `hoechstpreisHT`, `hoechstpreisNT`, `kwInklusive`, `kwWeitereMengen`, `messpreistyp`, `zusatzpreise: [Tarifpreis]` ("beispielsweise Messpreise und/oder Leistungspreise").
- `com/Zaehlzeitsaison`: `bezeichnung`, `tagtypen`; "Welche Tage zu welcher Saison gehören, wird nicht in diesem COM, sondern über das `saisonprofil` der übergeordneten `Zaehlzeitdefinition` festgelegt".
- `com/Zaehlzeittagtyp`: `tagtyp: Wiederholungstyp` (`TAEGLICH, WERKTAGS, WOCHENENDE, FEIERTAGS, MONTAGS … SONNTAGS`), `umschaltzeiten: [Umschaltzeit{registercode, umschaltzeit: time}]`; "Die `umschaltzeiten` füllen einen ganzen Tag vollständig und überlappungsfrei aus. Die jeweilige Umschaltzeit definiert (wenn der Größe nach sortiert) die untere Grenze (inklusiv)".
- `com/Zeitraum`: `startdatum` "ist **inklusiv**", `enddatum` "ist **inklusiv**", `startuhrzeit` "mit Zeitzone ... **inklusiv**" (example `'18:00:00+01:00'`), `enduhrzeit` "mit Zeitzone ... **exklusiv**" (example `'19:00:00+01:00'`), `dauer` (ISO 8601). Note: `enddatum` inclusive is the opposite of OCPI `end_date` (exclusive).
- `com/AufAbschlag`, `com/Steuerbetrag` (`steuerart` `RCV|UST|VST`, `steuersatz`, `basiswert`, `steuerwert`), `com/Konzessionsabgabe` (`satz: AbgabeArt`, `kosten` "in E/kWh"), `com/Betrag` (`waehrung: Waehrungscode`, `wert`).

Relevant enums: `Preistyp` (`GRUNDPREIS, ARBEITSPREIS_EINTARIF, ARBEITSPREIS_HT, ARBEITSPREIS_NT, LEISTUNGSPREIS, MESSPREIS, ENTGELT_ABLESUNG, ENTGELT_ABRECHNUNG, ENTGELT_MSB, PROVISION`), `Preisreferenz` (`ENERGIEMENGE, LEISTUNG, ZEITRAUM, ANZAHL, PAUSCHAL`), `Registeranzahl` (`EINTARIF, ZWEITARIF, MEHRTARIF`), `Tariftyp` (4 German supply types), `Tarifmerkmal` (`STANDARD, VORKASSE, PAKET, KOMBI, FESTPREIS, BAUSTROM, HAUSLICHT, HEIZSTROM, ONLINE`), `Energierichtung` (`AUSSP, EINSP`), `Waehrungscode` (182 ISO codes), `Mengeneinheit` (26 incl. `KWH, KW, TAG, MONAT, JAHR, VIERTEL_STUNDE`), `Preisgarantietyp` (4).

Observations from the schema text:
- `bo/Tarif.regionspreise` description refers to "`COM DynamischePreisposition` ... unter einem anderen Feld namens `dynamischePreisposition`". No `DynamischePreisposition.json` and no `dynamischePreisposition` property exist in v202607.1.0 (`grep -rli DynamischePreisposition` matches only `bo/Tarif.json`). Only `dynamischePreispositionQuelle: string` exists: "Dieses Feld muss genau dann gesetzt werden, wenn es sich bei diesem Tarif um einen dynamischen Tarif handelt."
- Decimals: 31 properties use `{"type":"number","format":"decimal"}`. No scale, precision or rounding is stated.
- Timezone: `date-time` fields (29) and `time` fields with an offset (`+01:00`). No IANA zone field exists (`grep -rli 'zeitzone|timezone'` matches only `Zeitraum.json`, the offset wording).
- No categorical calendar concept (Tempo/EJP day colour): `grep -iE 'tempo|ejp|couleur'` over the schemas: no match. Day types are limited to `Wiederholungstyp`; holidays are a free-text `feiertagskalender` name "deren Bedeutung zwischen den Marktpartnern abgestimmt sein muss".

## 2. mako (hupe1980/mako)

Rust workspace (`rust-version` badge 1.95+), self-described "**Experimental.** These are pre-1.0 releases. APIs can change." Scope: German electricity/gas market communication (EDIFACT, AS4), settlement and retail billing; 25 crates, 14 services, a TypeScript "Desk" UI, MCP servers. Created 2026-06-01; 69 commits between 2026-10-31 and 2026-11-29 (GitHub API, first page capped at 100); 2 contributors; 10 stars; releases v0.47.0 (2026-11-26) and v0.48.0 (2026-11-29). Uses BO4E through the Rust crate `rubo4e = 0.15.0` (`Cargo.toml:135`; repo https://github.com/hupe1980/rubo4e, `MIT OR Apache-2.0`).

Tariff-relevant parts:

- `crates/energy-billing` ("The Lieferant's retail billing engine for German energy supply", README). `Product` has 13 `category` variants (`STROM`, `GAS`, `WAERME`, `WASSER`, `SOLAR`, `EEG`, `EINSPEISUNG`, `WAERMEPUMPE`, `WALLBOX`, `HEMS`, `EMOBILITY`, `ENERGIEDIENSTLEISTUNG`, `SHARING`). "a missing input is a refusal, never a zero". Money is fixed-point `Amount`, "never `f64`". Optional feature `bo4e` adds `Invoice::to_rechnung()`.
- `ElectricityProduct` (`crates/energy-billing/src/tariff.rs:208-330`):
  - `grundpreis_ct_per_day`;
  - `arbeitspreis_ct_per_kwh` (Eintarif);
  - `arbeitspreis_ht_ct_per_kwh` / `_nt_`. Doc: "Billed only together with `arbeitspreis_nt_ct_per_kwh` and both meter registers; one band priced alone is refused". HT/NT is billed from meter register quantities, not clock windows (`providers.rs:189-211`, code `ZWEITARIF_OHNE_HT_NT_AUFTEILUNG`);
  - `leistungspreis_strom_ct_per_kw_month`;
  - `block_tiers: [BlockTierInput{bis_kwh, preis_ct_per_kwh}]`;
  - `indexed_price` (base + spread + index × factor; `index_value: None` "until it has arrived", then "no price can be formed");
  - `seasonal_prices: [SeasonalPriceOverride{from_month, to_month, ...}]`. Doc (`:102-122`): "Months wrap" and "The providers look the band up by the month of the billing period's first day.";
  - `dynamic_epex` (§ 41a EnWG, EPEX day-ahead per interval, iMSys required) with floor, cap and Aufschlag;
  - `auf_abschlag_*`, `sofortbonus_eur`, `treuebonus_eur_per_year`, `msb_gebuehr_ct_per_day`;
  - `stromsteuer_tarif`, `mwst_rate_override`, `stromsteuer_ct_per_kwh_override`;
  - `preisgarantie_bis`, `minimum_invoice_eur_brutto`, `energiequellen`.
- Prices are in ct (ct/kWh, ct/day). Statutory rates (Stromsteuer, Energiesteuer, BEHG, USt) are dated inputs in `rates`/`steuer`.
- `services/productd`: "the LF's product and tariff catalogue and the source of the market price series" (README). Table `products` (`migrations/0001_schema.sql:32-79`):
  - `valid_from`/`valid_to DATE`;
  - `data JSONB` "Full BO4E payload; validated against rubo4e::current on PUT", `bo4e_version DEFAULT '202607.1.0'`;
  - `product_status` `DRAFT|PUBLISHED|VERTRAG`;
  - `dyn_source` only `'epex-spot-day-ahead'`.

  API: "one row per price version". Overlap exclusion constraint `products_no_overlap` (`:95-112`): "`valid_to` is inclusive here — a product is sellable up to and including that day — so the range is built as `[valid_from, valid_to + 1)`". `product_history`: "Immutable audit log of every product PUT. INSERT-only." (`:166-178`). `endkunden_angebote` is append-only ("the frozen, all-in priced B2C offer"). Business date is Europe/Berlin, hard-coded: `heute()` = `(now() AT TIME ZONE 'Europe/Berlin')::date` (`:15-26`). Exposes `GET /api/v1/comparison-feed/bo4e`.
- `crates/mako-emob`: NZR-EMob Modell 2 allocation. OCPI/OCPP live in a sister project "emob" (README), not inspected.
- No Tempo/EJP or French calendar concepts. `grep -iE 'tempo|ejp|couleur'` hits only German words in `eeg-billing` and `energy-api`, none tariff-calendar related.

## 3. billing (hupe1980/billing)

Rust library, crate `billing` 0.17.0, MSRV 1.85. "does the arithmetic of an EN 16931 invoice exactly ... It is arithmetic only: no invoice header, no code lists, no XML." (README). Money is a fixed-point `i64` `Amount`; prices are exact decimals (`rust_decimal`); four rounding modes (`Rounding::HalfAwayFromZero` "EN 16931's choice", `HalfEven`, `AwayFromZero`, `TowardZero`; `src/amount.rs:24-35`). Created 2026-07-12; 1 contributor; 2 commits since 2026-10-31; releases v0.15.0 (2026-09-03), v0.16.0 (2026-10-10), v0.17.0 (2026-11-29); 4,764 crates.io downloads.

Tariff features (`src/tariff.rs`):
- `enum Tariff { PerUnit(Price), Graduated(Tiers), Volume(Tiers), Package{size, price, rounding} }` (`:349-371`).
- `rate_series` (`:654`): exact sum of (quantity, price) intervals, e.g. a dynamic price series.
- `rate_by_key` (`:692-728`): "Price usage per key — a time-of-use band (HT/NT), a region, a model, a storage class — with a full `Tariff` per key". It does not decide which key applies to which time.
- Also `TransactionFee`, VAT groups per (category, rate), `per_unit_levy`, `split_gross`, `Bound` minimums and caps (README features list).

It has no notion of calendars, timezones, validity periods or tariff versions, and no I/O or serialisation format beyond optional `serde`.

## 4. Criteria

`-` = not modelled (from the schema or code inspected).

| Criterion | BO4E v202607.1.0 | mako 0.48.0 (energy-billing + productd) | billing 0.17.0 |
|---|---|---|---|
| Identities | `_id` (free), `bezeichnung`, `anbieter` (Marktteilnehmer); no mandated tariff id | `(tenant, lf_mp_id, product_code, valid_from)` | - |
| Offers vs contracts | `Angebot` vs `Vertrag`/`Buendelvertrag`; `Tarif.zeitraumVermarktung` vs `zeitraumBelieferbarkeit` | productd `angebote`, `endkunden_angebote` (frozen) vs vertragd contracts; status `VERTRAG` | - |
| Immutable versions | `_version` is schema version, not data version | `product_history` INSERT-only; one row per price version; non-overlap constraint | - |
| Effective vs publication dates | `anwendungVon` (inclusive, application start), `zeitlicheGueltigkeit`, `preisstand` (last price change) | `valid_from`/`valid_to` (inclusive), `updated_at` | - |
| Historical | `Tarifpreiszeitscheibe.zeitscheibengueltigkeit` slices | version rows + history | - |
| Fixed/variable | `Preistyp` (GRUNDPREIS, ARBEITSPREIS_*), `Tarifmerkmal.FESTPREIS`, `Preismodell` | Grundpreis + Arbeitspreis | `PerUnit` + fees |
| TOU | `Zaehlzeitdefinition` (season → day type → switch times → register code) + `ZeitvariablePreisposition.zaehlzeitregister` | HT/NT from meter registers only | `rate_by_key` (caller assigns key) |
| Seasonal | `Zaehlzeitsaison` linked by name to a free-text `saisonprofil` | month bands chosen by billing period's first day | - |
| External categorical calendars (Tempo/EJP) | - (only `FEIERTAGS` + free-text `feiertagskalender`) | - | - |
| Dynamic prices | `dynamischePreispositionQuelle` (string); referenced `DynamischePreisposition` COM absent | § 41a EPEX day-ahead series in productd, floor/cap/Aufschlag; indexed B2B price | `rate_series` |
| Subscription | `GRUNDPREIS` + `bezugswert`/`zeitbasis` | `grundpreis_ct_per_day`, monthly Aufschlag | `TransactionFee`, fixed lines |
| Power-dependent | `LEISTUNGSPREIS`, `Preisreferenz.LEISTUNG`, `kwInklusive`, `Tarifeinschraenkung.einschraenkungleistung` | `leistungspreis_strom_ct_per_kw_month` (RLM) | - |
| Tiers | `Preisstaffel` (contradictory bound wording), `Tarifkalkulationsmethode` | `block_tiers` | `Graduated`, `Volume`, `Package` |
| Taxes / network | `Steuerbetrag`, `Konzessionsabgabe`, `PreisblattNetznutzung`, `Fremdkosten`, `Preisgarantietyp` netto/brutto | dated Stromsteuer/USt/BEHG rates, grid input | VAT categories/rates, levies |
| Import/export (energy direction) | `Energierichtung` AUSSP/EINSP | `EINSPEISUNG`, `EEG`, `SOLAR` products | - |
| Currency / decimals | `Waehrungscode` (182), `Waehrungseinheit` EUR/CT; `number` `format: decimal`, no scale | ct prices, `rust_decimal`, fixed-point `Amount` | `Currency`, `AmountScale` (EN16931), exact decimals |
| TZ / DST | offsets only (`+01:00`), no IANA zone | Europe/Berlin hard-coded (`heute()`) | - |
| Missing / provisional data | `Preisstatus` `VORLAEUFIG`/`ENDGUELTIG` | "a missing input is a refusal, never a zero"; `index_value: None` → no price | errors, not zero |
| Provenance / licensing | `anbieter`, `herausgeber`, `urheber`, `website`; schema licence only in `pyproject.toml` | `dyn_source`, `vertriebsreferenz` | - |
| Import/export capabilities | JSON Schema files (no `$schema` keyword in `bo/Tarif.json`; cross-file `$ref` URLs); Python/.NET libraries listed in BO4E-python README | REST + CloudEvents + MCP; BO4E comparison feed; EDIFACT | Rust API only, optional serde |
| Governance | BO4E-python issue template "BO4E Enhancement Proposal"; authors Hochfrequenz; versioned `vYYYYMM.x.y` | single maintainer, experimental pre-1.0 | single maintainer, pre-1.0 |
