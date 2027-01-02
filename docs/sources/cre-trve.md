# CRE tables of the French regulated tariffs → OETM 0.1 mapping

Status: implemented by `src/importers/cre-trve/`, for the **Base** and **Tempo** options. Gaps are in
[docs/research/gaps/cre-trve.md](../research/gaps/cre-trve.md); the qualification record, still
`NO_GO`, is [conformance/qualifications/cre-trve/](../../conformance/qualifications/cre-trve/qualification.json).

|                   |                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Publisher         | Commission de régulation de l'énergie (CRE), the French energy regulator                                                                         |
| Reference page    | https://www.cre.fr/documents/open-data/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels.html          |
| Format read       | `Option_Base.csv`, from 2012, for 3 to 15 kVA, and `Option_Tempo.csv`, from 2016, for 6 to 36 kVA: one row per price period and subscribed power |
| Revision          | Page updated on 2026-08-26; SHA-256 in [french-tariff-data.md](../research/french-tariff-data.md#sources)                                        |
| Scope of the data | Homes in mainland France, on the Enedis network                                                                                                  |
| Licence           | None named; the legal notice allows unaltered reproduction. See [Licence](#licence)                                                              |
| Not read          | `Option_HPHC.csv` (#301). The EJP option has no table                                                                                            |

These are **reference prices of the regulator**. They are not what a supplier states or bills: the
plan names no provider, and its name and provenance notes say so. The importer exists to
test the model on a primary source. No row of the files is in this repository.

## API

- `importCreTrveTariff(csv, selection, { retrievedAt?, uri? })`: one subscribed power on one tax
  basis to one `TariffPlan`. `selection` holds:
  - `option`: `BASE` or `TEMPO`; the file must have its columns;
  - `subscribedPowerKva`: as in the file, for example `"6"`;
  - `priceBasis`: `TAX_EXCLUDED` or `TAX_INCLUDED`. There is no default.
- `creTrveReportSource(csv, selection)`: the `source` of `toConversionReport`, with the revision of the text.

`csv` is the text of the file. The path of a finding is `/<row>/<column>`, the rows counted from 0
after the header. Nothing is downloaded, and the clock is not read: prices that start in the future are
versions like the others.

## Mapping

| CRE                                                           | OETM 0.1                                                                                 | Finding                                                       |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| the file, `P_SOUSCRITE`, the chosen basis                     | `id`, `name`, `parameters.subscribedPowerKva`                                            |                                                               |
| `DATE_DEBUT`                                                  | `effective.from`                                                                         |                                                               |
| `DATE_FIN`, the last day of the price                         | `effective.to`, the day after; absent when empty                                         |                                                               |
| `PART_FIXE_HT` or `_TTC`                                      | `SUBSCRIPTION`, period `YEAR`: never divided by 12. Proration unset                      |                                                               |
| `PART_VARIABLE_HT` or `_TTC`                                  | one `ENERGY` element, per kWh                                                            |                                                               |
| the six Tempo prices, `PART_VARIABLE_HC…` and `HP…` by colour | six `ENERGY` elements, by `calendarValue` and `timeWindows`                              | `TEMPO_HOURS_FROM_FORMAT` (assumption)                        |
| `_HT`, `_TTC` in the column names                             | `priceBasis`                                                                             |                                                               |
| what the regulated schedules include                          | `priceScope`: supply, transmission, distribution and metering; `LEVIES` with `_TTC` only | `PRICE_SCOPE_FROM_FORMAT` (assumption)                        |
| euros, in the notice of the files                             | `EUR`                                                                                    | `CURRENCY_FROM_FORMAT` (assumption)                           |
| mainland France, in the notice                                | `Europe/Paris`                                                                           | `TIME_ZONE_FROM_FORMAT` (assumption)                          |
| no hour for a price change                                    | 00:00 on the first day                                                                   | `PRICE_CHANGE_ASSUMED_AT_MIDNIGHT` (assumption on the price)  |
| Tempo: the first day of a price, 00:00 to 06:00               | the colour of the day before with the new price                                          | `TEMPO_NEW_PRICE_BEFORE_NEW_COLOUR` (assumption on the price) |
| homes on the Enedis network, in the page                      | `applicability.customerTypes` and `areas`                                                |                                                               |
| surcharges that the files leave out                           | `applicability.requires` and `excludes`, chosen by the importer, see below               | `CUSTOMERS_NARROWED_BY_IMPORTER` (assumption on the price)    |
| an empty price                                                | `null`, never zero                                                                       | `PRICE_NOT_STATED` (loss)                                     |

A price keeps the digits of the file, with a decimal point instead of a comma: `0,1940` gives
`0.1940`. Other plans hold the amounts on the other basis and at the other powers. The file has no publication
date, and none is inferred.

### Status, and accepting the convention

An import is never `LOSSLESS`. Some assumptions decide which price applies to whom, so the result is
`PARTIAL` (RFC §12.3) even when every cell is filled: the hour of a price change, the customers left
out and, for Tempo, the six hours before the first tariff day of a price. The time zone, the currency and the price scope come from the
notice of the files and the official schedules; they do not lower the status.

A consumer that calculates a cost can accept this reference convention, as its own decision, which
[`examples/consumption-cost/`](../../examples/consumption-cost/README.md#with-the-prices-of-the-cre) does:

1. read the findings of the import, in `classifiedWarnings` or in the conversion report;
2. refuse the plan if one of them marks a loss, such as `PRICE_NOT_STATED`, unless the period has no gap;
3. accept the codes by name, `PRICE_CHANGE_ASSUMED_AT_MIDNIGHT`, `CUSTOMERS_NARROWED_BY_IMPORTER` and, for
   Tempo, `TEMPO_NEW_PRICE_BEFORE_NEW_COLOUR`. Check first that the customer is not one of those left
   out, and refuse an assumption on the price that it does not know;
4. keep the accepted codes with the result. A cost whose period holds no price change depends only on the
   customers.

### Which file was read

The CRE replaces its files under the same address, and the ids of the plan and of its versions do not
depend on the prices. So:

- `source.revision` of the conversion report is `sha256:` and the SHA-256 of the text given to the importer, in
  UTF-8, and `source.sourceId` holds the selection. Together they are the receipt of the import;
- the notes of the plan hold the same revision, for a reader who has only the plan;
- the content hashes of the plan and of its versions ([RFC §10.1](../../spec/open-energy-tariff-model-0.1.md#101-content-identity))
  identify the prices. A corrected price at the same date gives another hash under the same version id.

The three files are ASCII, so this revision is the SHA-256 of the file. Keep a byte order mark, if one
appears, for the two to stay equal. Keep the file too: the revision proves which one was read, and does not
give it back.

### Rows

The importer relies on neither the order of the rows nor the order of the columns. A row listed twice
counts once. Rows that overlap, or that give different terms from the same date, are refused: the
importer never keeps the last one. A price without an end, followed by a later one, overlaps it.

### Tempo

The plan names the calendar `FR_TEMPO`, with the values `BLUE`, `WHITE` and `RED` and days that start
at 06:00. It holds no colour: the colours come from [observations](../tempo-live.md), and a day without
one is a gap. The file states no hours. Annex B1 (below) puts the off-peak hours from 22:00 to 06:00, and
[EDF](https://particulier.edf.fr/fr/accueil/gestion-contrat/options/tempo/details.html) says that the
hours from midnight to 06:00 keep the colour of the day before.

On the first day of a price, the two rules meet: from 00:00 to 06:00, the colour is that of the day before
and the price is already the new one. `TEMPO_NEW_PRICE_BEFORE_NEW_COLOUR` says so in each import, since no document
that was read settles it ([price changes](../research/french-tariff-data.md#price-changes)). If the
prices changed with the Tempo day, these six hours would keep the old price of that colour.

### Customers

[Annex B1 of CRE proposal 2026-147](https://www.cre.fr/fileadmin/Documents/Deliberations/2026/260715_2026-147_TRVE_Annexe_B.pdf)
has rules that the files leave out. The plan is narrowed to the customers whom its prices fit: it
requires a communicating meter, and excludes grid injection and collective self-consumption, the
latter as text since OETM has no criterion for it (#138). The source does not state this narrowing:
the importer chooses it, from rules published in 2026, and it holds for every version, so it is stricter than needed for the years before the surcharges existed. The notes of the plan
say so.

Two rules of the Base option are only stated here, because they change no price of the plan:

- it is closed to new customers from 9 kVA up;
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
pinned files, read on 2027-01-02, every plan is valid and every row resolves on its first day to the digits
of the file, on both bases:

- Base: 23 versions without a hole or an unknown price, for each of the five powers;
- Tempo: 19 versions for 9, 12, 15, 18, 30 and 36 kVA, and one for 24 kVA, which has one row. At 6 kVA,
  the 12 rows before February 2023 have no price (`PRICE_NOT_STATED`), so those years are gaps.
