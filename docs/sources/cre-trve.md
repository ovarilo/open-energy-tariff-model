# CRE tables of the French regulated tariffs → OETM 0.1 mapping

Status: implemented by `src/importers/cre-trve/`, for the **Base** option. Gaps are in
[docs/research/gaps/cre-trve.md](../research/gaps/cre-trve.md); the qualification record, still
`NO_GO`, is [conformance/qualifications/cre-trve/](../../conformance/qualifications/cre-trve/qualification.json).

|                   |                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Publisher         | Commission de régulation de l'énergie (CRE), the French energy regulator                                                                |
| Reference page    | https://www.cre.fr/documents/open-data/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels.html |
| Format read       | `Option_Base.csv`: one row per price period and subscribed power, from 2012, for 3 to 15 kVA                                            |
| Revision          | Page updated on 2026-08-26; SHA-256 in [french-tariff-data.md](../research/french-tariff-data.md#sources)                               |
| Scope of the data | Homes in mainland France, on the Enedis network                                                                                         |
| Licence           | None named; the legal notice allows unaltered reproduction. See [Licence](#licence)                                                     |
| Not read          | `Option_Tempo.csv` (#300) and `Option_HPHC.csv` (#301). The EJP option has no table                                                     |

These are **reference prices of the regulator**. They are not what a supplier states or bills: the
plan names no provider, and its name and provenance notes say so. The importer exists to
test the model on a primary source. No row of the files is in this repository.

## API

- `importCreTrveTariff(csv, selection, { retrievedAt?, uri? })`: one subscribed power on one tax
  basis to one `TariffPlan`. `selection` holds:
  - `option`: `BASE`;
  - `subscribedPowerKva`: as in the file, for example `"6"`;
  - `priceBasis`: `TAX_EXCLUDED` or `TAX_INCLUDED`. There is no default.
- `creTrveReportSource(selection)`: the `source` of `toConversionReport`.

`csv` is the text of the file. The path of a finding is `/<row>/<column>`, the rows counted from 0
after the header. Nothing is downloaded, and the clock is not read: prices that start in the future are
versions like the others.

## Mapping

| CRE                                       | OETM 0.1                                                                                 | Finding                                          |
| ----------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------ |
| the file, `P_SOUSCRITE`, the chosen basis | `id`, `name`, `parameters.subscribedPowerKva`                                            |                                                  |
| `DATE_DEBUT`                              | `effective.from`                                                                         |                                                  |
| `DATE_FIN`, the last day of the price     | `effective.to`, the day after; absent when empty                                         |                                                  |
| `PART_FIXE_HT` or `_TTC`                  | `SUBSCRIPTION`, period `YEAR`: never divided by 12. Proration unset                      |                                                  |
| `PART_VARIABLE_HT` or `_TTC`              | one `ENERGY` element, per kWh                                                            |                                                  |
| `_HT`, `_TTC` in the column names         | `priceBasis`                                                                             |                                                  |
| what the regulated schedules include      | `priceScope`: supply, transmission, distribution and metering; `LEVIES` with `_TTC` only | `PRICE_SCOPE_FROM_FORMAT` (assumption)           |
| euros, in the notice of the files         | `EUR`                                                                                    | `CURRENCY_FROM_FORMAT` (assumption)              |
| mainland France, in the notice            | `Europe/Paris`; a date means 00:00                                                       | `TIME_ZONE_FROM_FORMAT` (assumption)             |
| homes on the Enedis network, in the page  | `applicability.customerTypes` and `areas`                                                |                                                  |
| surcharges that the files leave out       | `applicability.requires` and `excludes`, see below                                       | `CUSTOMER_RULES_FROM_FORMAT` (assumption)        |
| an empty price                            | `null`, never zero                                                                       | `PRICE_NOT_STATED` (loss): the plan is `PARTIAL` |

A price keeps the digits of the file, with a decimal point instead of a comma: `0,1940` gives
`0.1940`. Other plans hold the amounts on the other basis and at the other powers. The file has no publication
date, and none is inferred.

### Rows

The importer relies on neither the order of the rows nor the order of the columns. A row listed twice
counts once. Rows that overlap, or that give different terms from the same date, are refused: the
importer never keeps the last one. A price without an end, followed by a later one, overlaps it.

### Customers

[Annex B1 of CRE proposal 2026-147](https://www.cre.fr/fileadmin/Documents/Deliberations/2026/260715_2026-147_TRVE_Annexe_B.pdf)
has rules that the files leave out. The plan is narrowed to the customers whom its prices fit: it
requires a communicating meter, and excludes grid injection and collective self-consumption, the
latter as text since OETM has no criterion for it (#138). This narrowing holds for every version, so
it is stricter than needed for the years before the surcharges existed.

Two rules are only stated here, because they change no price of the plan:

- Base is closed to new customers from 9 kVA up;
- since October 2026 an experiment applies other prices to some customers drawn at random at 3 and 6 kVA.

### Which basis to use

The amounts excluding tax are those of the official schedules. The yearly amount including tax differs
by about 0.5 EUR from the one of EDF, probably because one levy depends on the network option
([the evidence](../research/french-tariff-data.md#cross-check-with-edfs-grid-s4-applicable-au-1er-aout-2026-ttc-monthly-subscription-ckwh)).
The energy prices including tax match.

### Refusals

| Code                                                | When                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------- |
| `NOT_A_CRE_TABLE`                                   | the input is not a text                                                |
| `NOT_THE_TABLE_OF_THE_OPTION`                       | the header does not hold exactly the columns of the option             |
| `MALFORMED_ROW`, `MALFORMED_FIELD`                  | a row of another length, or a date, power or price outside its grammar |
| `START_DATE_NOT_STATED`, `INVERTED_DATES`           | a row without a start, or one that ends before it starts               |
| `CONFLICTING_ROWS`                                  | two rows of the power overlap with different terms                     |
| `POWER_NOT_FOUND`, `NO_ENERGY_PRICE`                | no row for the power, or none with an energy price                     |
| `UNKNOWN_OPTION`, `INVALID_PRICE_BASIS_OPTION`      | a selection that the importer does not know                            |
| `INVALID_URI_OPTION`, `INVALID_RETRIEVED_AT_OPTION` | an option that the provenance schema rejects                           |

## Licence

The [legal notice of the CRE](https://www.cre.fr/mentions-legales-et-politique-de-confidentialite.html)
allows the reproduction of its documents when they are not altered, with their source, their date and
a link. Whether converted amounts may be republished is not established (#257): each import says so with
`ADAPTED_REUSE_NOT_ESTABLISHED`. The attribution of the plan has the source and the link; add the date
of the page, which the file does not hold.

## Check on the real file

`bun run test:cre-source` reads downloaded copies
([how to run it](../../fixtures/README.md#cre-regulated-tariff-history-bun-run-testcre-source)). On the
pinned file, read on 2027-01-02, the five powers on both bases import as valid `LOSSLESS` plans of 23
versions without a hole, and every row resolves on its first day to the digits of the file.
