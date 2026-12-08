# BO4E and hupe1980/mako tariffs → ETP 0.1 mapping

Status: describes `src/importers/bo4e/` (issue #65). The research note
[docs/research/bo4e-mako.md](../research/bo4e-mako.md) surveyed the sources on
2026-11-30; this document re-inspected them on 2026-12-08 at the revisions
below, which supersede the note's mako v0.48.0 and billing v0.17.0. Gaps are
listed in [docs/research/gaps/bo4e.md](../research/gaps/bo4e.md) and
[bo4e.json](../research/gaps/bo4e.json).

## Pinned revisions and licences

| Source                                                                    | Revision                                                                                  | Licence                                                       |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| [BO4E/BO4E-Schemas](https://github.com/BO4E/BO4E-Schemas)                 | tag `v202607.1.0` = `fb4a8ab4b54807e3eba50cac37bd2aaa3e261502` (still HEAD on 2026-12-08) | no LICENSE file; `pyproject.toml` declares MIT. Not vendored. |
| [hupe1980/mako](https://github.com/hupe1980/mako)                         | tag `v0.53.0` = `8ddaf4f1c703b2074b300f0a9815a9dacbe08e04`                                | `MIT OR Apache-2.0`                                           |
| [hupe1980/billing](https://github.com/hupe1980/billing)                   | tag `v0.20.0` = `3ffc60421754ab4b66f603f74b4a49c68627c7f5`                                | `MIT OR Apache-2.0`                                           |
| [hupe1980/rubo4e](https://github.com/hupe1980/rubo4e) (mako's BO4E types) | tag `v0.15.0` = `d835cd100d7e3885a761d547c096ceaecae229ab`                                | `MIT OR Apache-2.0`                                           |

Every fixture under `fixtures/sources/bo4e/` is synthetic (CC0-1.0, see
[fixtures/LICENSE.md](../../fixtures/LICENSE.md)). The mako fixtures mirror
`tools/mako-seed/world/productd-product-strom.json`; the BO4E fixtures are
checked against the pinned schemas by the gated `test:bo4e-release`, which
also imports mako's real seed products.

## Input formats found

The sources do not share one format. Five representations exist; three are
imported.

| Representation                                                                       | Where it is defined                                                                                           | Imported by                        | Why                                                                                                     |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Standard BO4E `Tarifpreisblatt` JSON                                                 | `bo/Tarifpreisblatt.json`                                                                                     | `importBo4eTarifpreisblatt`        | Explicit units on every position.                                                                       |
| Standard BO4E `Tarif` JSON                                                           | `bo/Tarif.json`                                                                                               | `importBo4eTarif`                  | Time slices and register switching (`Zaehlzeitdefinition`).                                             |
| mako productd product (envelope + BO4E `Tarifpreisblatt` in mako's dialect)          | `site/content/docs/services/productd.md:127-153`, `services/productd/src/handlers.rs:196-305`                 | `importMakoProduct`                | The only serialised tariff format hupe1980 publishes, with seed data.                                   |
| energy-billing `Product` JSON (`{"category":"STROM", "arbeitspreis_ct_per_kwh": …}`) | `crates/energy-billing/src/tariff.rs:755-800`; billingd `calculate.rs:29` (`tariff` override)                 | refused (`ENERGY_BILLING_PRODUCT`) | A billing input: no validity dates, no identity. Import the productd product it is built from.          |
| hupe1980/billing `Tariff`                                                            | `src/tariff.rs:349` (`PerUnit`, `Graduated`, `Volume`, `Package`), optional `serde` feature (`Cargo.toml:43`) | none                               | A Rust API: no documented wire format, no calendar, no validity, no tariff identity. Nothing to import. |

mako's dialect is **not** standard BO4E, although it carries
`"_typ": "TARIFPREISBLATT"`, so it has its own reader:

- prices are decimal **strings** (`"preis": "20"`); the BO4E schema types
  `Preisstaffel.preis` as `number` (`com/Preisstaffel.json:63`), so mako's own
  seed data fails the schema (checked by `test:bo4e-release`);
- prices carry **no unit**: billingd reads `GRUNDPREIS` in ct/day and
  `ARBEITSPREIS_*` in ct/kWh for a STROM product
  (`services/billingd/src/clients.rs:214-224`; « A `preis` is in cents »,
  `productd.md:152`), and the unit depends on the envelope `category`
  (WAERME Grundpreis is EUR/month), so `data` alone cannot be read;
- mako-only price types travel in a `mako:preistyp` `ZusatzAttribut` with
  `preistyp` absent (`handlers.rs:260-283`).

Grid price sheets (`PreisblattNetznutzung` etc.), `Tarifinfo`, `Tarifkosten`,
`Angebot`, `Vertrag` and `Buendelvertrag` are recognised by `importBo4e` and
refused with `BO4E_OBJECT_NOT_IMPORTED`: they are not a supplier's public
offer, or hold costs or customer terms that 0.1 has no field for. A bare
`{ "data": { "_typ": … } }` envelope, as mako's marktd serves BO4E objects, is
unwrapped first.

## Entry points

```ts
importBo4e(document, options); // detects the format below
importMakoProduct(product, options); // mako-productd-product/v0.53
importBo4eTarifpreisblatt(document, options); // bo4e-tarifpreisblatt/v202607
importBo4eTarif(document, options); // bo4e-tarif/v202607
```

Options: `planId` (default `_id`, or productd's `product_code`), `timeZone`
and `priceBasis` (required for standard BO4E), `licence` (default: no licence
stated), `uri`, `retrievedAt`. Each returns a `ConversionResult<TariffPlan>`
whose every warning is classified, ready for `toConversionReport`.

## Common readings

| Source                                                                               | ETP 0.1                                                                              | Notes                                                                                                                                           |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `_version`                                                                           | refused unless series `202607` (`UNSUPPORTED_BO4E_VERSION`)                          | mako matches the series the same way (`handlers.rs:226-244`).                                                                                   |
| `_id` / productd `product_code` / `options.planId`                                   | `id`                                                                                 | BO4E mandates no tariff id; none at all is `MISSING_PLAN_ID`.                                                                                   |
| `bezeichnung` (mako: else envelope `name`)                                           | `name`                                                                               |                                                                                                                                                 |
| `anbietername`, `anbieter.rollencodenummer`                                          | `provider.name`, `provider.id`                                                       |                                                                                                                                                 |
| `sparte` / mako `category`                                                           | must be `STROM`                                                                      | `ENERGY` is withdrawn electricity.                                                                                                              |
| `Zeitraum.startdatum` / `enddatum` (both inclusive, `com/Zeitraum.json:50`)          | `effective.from` / `effective.to` = `enddatum` + 1 day                               | `startuhrzeit`, `enduhrzeit`, `dauer` are refused (`VALIDITY_NOT_DATE_BOUNDED`).                                                                |
| productd `valid_from` / `valid_to` (inclusive, `migrations/0001_schema.sql:100-101`) | `effective.from` / `to` + 1 day                                                      | It wins over `data.zeitlicheGueltigkeit` (`ENVELOPE_VALIDITY_WINS`).                                                                            |
| `Waehrungseinheit` `EUR` / `CT`                                                      | `currency: EUR`, ct ÷ 100                                                            | Exact: `"32.10"` ct → `"0.3210"`; never rounded.                                                                                                |
| `Mengeneinheit` `KWH` / `MWH` / `WH`                                                 | price per kWh (÷ 1, ÷ 1000, × 1000)                                                  |                                                                                                                                                 |
| `Mengeneinheit` `TAG` / `MONAT` / `JAHR`                                             | `SUBSCRIPTION` `period` `DAY` / `MONTH` / `YEAR`                                     | `QUARTAL`, `HALBJAHR` are not carried (`FIXED_SUBSCRIPTION_CHARGE`).                                                                            |
| JSON number decimals (standard BO4E)                                                 | shortest round-trip decimal string                                                   | `ASSUMPTION DECIMAL_FROM_JSON_NUMBER`: trailing zeros written by the producer are lost by JSON parsing. mako's strings are kept as written.     |
| time zone                                                                            | standard: `options.timeZone` (else `TIME_ZONE_NOT_STATED`); mako: `Europe/Berlin`    | BO4E has fixed offsets only; productd dates business days in Europe/Berlin (`0001_schema.sql:26`).                                              |
| tax basis                                                                            | standard: `options.priceBasis` (else `PRICE_BASIS_NOT_STATED`); mako: `TAX_EXCLUDED` | BO4E states no basis on a price; `Preisgarantietyp` scopes a guarantee. mako settles VAT on the invoice (`crates/energy-billing/README.md:12`). |
| any other set field                                                                  | not carried, `UNMAPPED_FIELD`                                                        | `kundentypen`, `tarifeinschraenkung`, `preisgarantie`: code `PRICING_RESTRICTION`.                                                              |

## Tarifpreisblatt positions (standard and mako)

| `preistyp`                                                                      | ETP 0.1                                                                  | Status                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ARBEITSPREIS_EINTARIF`                                                         | element `energy` in `energy-group`                                       | LOSSLESS                                                                                                                                                                                                                                                                                                            |
| `ARBEITSPREIS_HT` + `ARBEITSPREIS_NT`                                           | `energy-peak` (`contractTimeBand: PEAK`), `energy-off-peak` (`OFF_PEAK`) | LOSSLESS with `ASSUMPTION REGISTER_BANDS_AS_CONTRACT_TIME_BANDS`: the windows come from the contract (`offPeakWindows`). One band alone, or with `EINTARIF`, is refused (`INCONSISTENT_REGISTER_PRICES`), as mako refuses it (« one band priced alone is refused », `crates/energy-billing/src/tariff.rs:218-219`). |
| `GRUNDPREIS`                                                                    | `SUBSCRIPTION` in `grundpreis-group`                                     | LOSSLESS                                                                                                                                                                                                                                                                                                            |
| `MESSPREIS`, `ENTGELT_ABLESUNG`, `ENTGELT_ABRECHNUNG`, `ENTGELT_MSB` per period | one `SUBSCRIPTION` group each, adding up                                 | LOSSLESS with `ASSUMPTION PERIODIC_FEE_AS_SUBSCRIPTION` (standard). mako gives them no unit and billingd drops them, so for mako they are `UNSUPPORTED_FEATURE`.                                                                                                                                                    |
| `LEISTUNGSPREIS`                                                                | not carried                                                              | PARTIAL, `POWER_BASED_CHARGE`                                                                                                                                                                                                                                                                                       |
| `PROVISION`, mako `mako:preistyp` extensions                                    | not carried                                                              | PARTIAL, `OTHER`                                                                                                                                                                                                                                                                                                    |
| several `preisstaffeln`, or bounded / sigmoid staffel                           | price `null`                                                             | PARTIAL, `CONSUMPTION_TIERS`; resolution yields `UNKNOWN_PRICE`, never tier 1 (billingd selects the tier by the contract's `jahresverbrauch_kwh`, `clients.rs:310-343`).                                                                                                                                            |
| `registeranzahl` / mako `register_count`                                        | checked against the prices                                               | `MEHRTARIF` refused (`MULTI_REGISTER_TARIFF`).                                                                                                                                                                                                                                                                      |
| `tarifAufAbschlaege`, `berechnungsparameter`                                    | not carried                                                              | PARTIAL, `UNMAPPED_FIELD`.                                                                                                                                                                                                                                                                                          |

mako envelope specifics:

| Envelope field                                               | Reading                                                                                                                                                                                            |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `category` ≠ `STROM`                                         | refused: the unit of a preistyp depends on it.                                                                                                                                                     |
| `dyn_source`                                                 | refused (`DYNAMIC_TARIFF`): § 41a EnWG exchange price.                                                                                                                                             |
| `product_status` `VERTRAG`                                   | refused (`CONTRACT_PRICE`): one customer's price. `DRAFT`: `ASSUMPTION`.                                                                                                                           |
| `einheit` / `bezugseinheit` on a position                    | ignored by billingd; if they contradict the implied unit, refused (`CONFLICTING_PRICE_UNIT`).                                                                                                      |
| `abrechnung.block_tiers`, `seasonal_prices`, `indexed_price` | replace the Arbeitspreis (`energy-billing/src/tariff.rs:215`): energy price `null`, PARTIAL.                                                                                                       |
| other `abrechnung` keys, `kundentyp`                         | `UNMAPPED_FIELD` (`stromsteuer_tarif`: `TAXES`).                                                                                                                                                   |
| always                                                       | `MISSING_DATA`: billingd adds grid charges and electricity tax from other inputs (`providers.rs:484-505`), so the product holds the supplier's share only. Every mako import is therefore PARTIAL. |

## Tarif (standard BO4E)

| Source                                                   | ETP 0.1                                                                                              | Status                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| one `Regionspreis`                                       | the plan                                                                                             | several: refused (`MULTIPLE_REGIONS`, one plan per region).                                                                                                                                                                                                                                                                  |
| `Regionspreis.regionszeitscheiben`                       | not carried                                                                                          | PARTIAL, `PRICING_RESTRICTION`: 0.1 cannot say where a plan applies.                                                                                                                                                                                                                                                         |
| each `Tarifpreiszeitscheibe`                             | one version, `effective` from `zeitscheibengueltigkeit`                                              | Without it, a single slice falls back on `zeitlicheGueltigkeit`. Every version is restricted to the Tarif's `zeitlicheGueltigkeit`, or dropped outside it (`ASSUMPTION TARIFF_VALIDITY_CLIPS_SLICE`). Overlaps refused. `registeranzahl` `EINTARIF` with time-of-use prices, or `ZWEITARIF`/`MEHRTARIF` without, is refused. |
| `EinheitsPreisposition` `ENERGIEMENGE`                   | `energy-unit-<i>` group                                                                              | Several add up: `ASSUMPTION UNIT_PRICES_ADD_UP`, PARTIAL (BO4E does not say).                                                                                                                                                                                                                                                |
| `EinheitsPreisposition` `ZEITRAUM`                       | `subscription-<i>` group                                                                             |                                                                                                                                                                                                                                                                                                                              |
| `EinheitsPreisposition` `LEISTUNG`, `ANZAHL`, `PAUSCHAL` | not carried                                                                                          | PARTIAL                                                                                                                                                                                                                                                                                                                      |
| `ZeitvariablePreisposition` + `Zaehlzeitdefinition`      | `energy-time-of-use` group, one element per (register, day type) with `daysOfWeek` and `timeWindows` | `umschaltzeiten` are sorted lower bounds filling the day (`com/Zaehlzeittagtyp.json`). `TAEGLICH` omits `daysOfWeek`, `WOCHENENDE` is Saturday and Sunday.                                                                                                                                                                   |
| switch time with UTC offset (`06:00:00+01:00`)           | read as wall-clock `06:00` in the plan zone                                                          | `ASSUMPTION SWITCH_TIME_OFFSET_AS_WALL_CLOCK`, PARTIAL. JSON Schema `format: time` requires the offset (`com/Umschaltzeit.json:53`), so every schema-valid switching scheme hits this.                                                                                                                                       |
| `WERKTAGS`                                               | refused (`AMBIGUOUS_WORKING_DAYS`)                                                                   | BO4E does not say whether Saturday is a Werktag.                                                                                                                                                                                                                                                                             |
| `FEIERTAGS`                                              | refused (`PUBLIC_HOLIDAY_DAY_TYPE`)                                                                  | No holiday condition in 0.1; `feiertagskalender` is free text.                                                                                                                                                                                                                                                               |
| several `saisons`                                        | refused (`SEASONAL_SWITCHING`)                                                                       | Season dates are named by the free-text `saisonprofil`.                                                                                                                                                                                                                                                                      |
| overlapping day types                                    | refused (`OVERLAPPING_DAY_TYPES`)                                                                    | No precedence is stated.                                                                                                                                                                                                                                                                                                     |
| days with no day type                                    | `MISSING_DATA`; resolution yields `NO_APPLICABLE_COMPONENT`                                          |                                                                                                                                                                                                                                                                                                                              |
| `LastvariablePreisposition`                              | `energy-tiered-<i>` with price `null`                                                                | PARTIAL, `CONSUMPTION_TIERS`                                                                                                                                                                                                                                                                                                 |
| `RelativePreisposition`                                  | not carried                                                                                          | PARTIAL: the other prices are carried before the factor.                                                                                                                                                                                                                                                                     |
| `dynamischePreispositionQuelle`                          | refused (`DYNAMIC_TARIFF`)                                                                           | The `DynamischePreisposition` COM the schema mentions does not exist in v202607.1.0.                                                                                                                                                                                                                                         |
| `Preis.status` `VORLAEUFIG`                              | carried as final                                                                                     | PARTIAL, `UNMAPPED_FIELD`                                                                                                                                                                                                                                                                                                    |

## Feature compatibility

| Feature                                                       | Representation                                                             | Status                                                                   |
| ------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Single-rate energy price + standing charge                    | all three                                                                  | LOSSLESS (standard); PARTIAL for mako (grid charges outside the product) |
| HT/NT by meter register                                       | Tarifpreisblatt, mako                                                      | LOSSLESS via contract time bands                                         |
| Clock-based time of use (weekday × time window)               | Tarif                                                                      | PARTIAL (offset switch times); `WERKTAGS`, `FEIERTAGS`, seasons refused  |
| Metering and billing fees per period                          | Tarifpreisblatt                                                            | LOSSLESS as extra SUBSCRIPTION groups                                    |
| Capacity / demand (Leistungspreis)                            | all                                                                        | PARTIAL, not carried (`POWER_BASED_CHARGE`)                              |
| Consumption tiers (Staffeln, block tiers)                     | all                                                                        | PARTIAL, price `null`                                                    |
| Seasonal month bands (mako `seasonal_prices`)                 | mako                                                                       | PARTIAL, price `null`                                                    |
| Indexed and dynamic prices                                    | mako `indexed_price` / `dyn_source`, Tarif `dynamischePreispositionQuelle` | PARTIAL (`indexed_price`), UNSUPPORTED (dynamic)                         |
| Regional prices                                               | Tarif                                                                      | PARTIAL (one region), UNSUPPORTED (several)                              |
| Relative surcharges and discounts                             | Tarif `RelativePreisposition`, Tarifpreisblatt `tarifAufAbschlaege`        | PARTIAL, not carried                                                     |
| Professional customer types, contract terms, price guarantees | all                                                                        | PARTIAL, `UNMAPPED_FIELD`                                                |
| Billing periods (Abschlagszyklus)                             | `Vertragskonditionen`                                                      | PARTIAL, `UNMAPPED_FIELD`                                                |
| Contracts (`Vertrag`, productd `VERTRAG` prices)              | BO4E, mako                                                                 | UNSUPPORTED                                                              |
| Gas, heat, feed-in                                            | all                                                                        | UNSUPPORTED                                                              |
| Grid price sheets                                             | BO4E `Preisblatt*`                                                         | UNSUPPORTED                                                              |

## Limitations

- The importer reads the shapes of BO4E-Schemas v202607.1.0 only, and mako's
  dialect as productd and billingd v0.53.0 read it. mako is pre-1.0
  (« APIs can change »).
- Standard BO4E time zone and tax basis come from the caller; the import says
  so in an `ASSUMPTION` finding.
- No upstream BO4E example with prices exists; the BO4E fixtures are synthetic,
  validated against the schemas by the gated test.
- The opt-in check `bun run test:bo4e-release` needs `BO4E_SCHEMAS_DIR`
  (`src/bo4e_schemas` of the pinned BO4E-Schemas) and `MAKO_DIR` (a mako
  v0.53.0 checkout).
