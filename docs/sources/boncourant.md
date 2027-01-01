# Boncourant household survey → OETM 0.1 mapping

Status: implemented by `src/importers/boncourant/`. Gaps are in
[docs/research/gaps/boncourant.md](../research/gaps/boncourant.md); the
qualification record, still `NO_GO`, is
[conformance/qualifications/boncourant/](../../conformance/qualifications/boncourant/qualification.json).

|                    |                                                                                                                             |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Publisher          | Boncourant, https://boncourant.fr/data/offres-fourniture-electricite                                                        |
| Format read        | `offres-particuliers.csv`: one row per reading date, network, power, option, supplier and offer                             |
| Origin of the data | Weekly readings of the comparator of the Médiateur national de l'énergie                                                    |
| Data licence       | `etalab-2.0`, as the publisher states it; see [Licence](#licence)                                                           |
| Not read           | The professional file (`offres-professionnels.csv`), which has other columns and annual amounts; the JSON and Parquet forms |

The importer exists to test the model on a real multi-supplier source. OETM is
not a tariff catalogue: no row of the file is in this repository.

## API

- `listBoncourantOffers(csv)`: every offer the file names, as selections.
- `importBoncourantOffer(csv, selection, { retrievedAt?, uri? })`: one offer at
  one subscribed power to one `TariffPlan`. `selection` holds `network`,
  `subscribedPowerKva`, `option`, `supplier` and `offer`, spelled as in the
  file, which has no offer identifier.
- `boncourantReportSource(selection)`: the `source` of `toConversionReport`.

`csv` is the text of the file, not a parsed document: a price keeps its digits.
The path of a finding is `/<row>/<column>`, the rows counted from 0 after the
header.

## Mapping

| Boncourant                                                  | OETM 0.1                                                                              | Finding                                                                                          |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `fournisseur`, `offre`                                      | `provider.name`, `name`                                                               |                                                                                                  |
| `reseau`, `fournisseur`, `offre`, `option`, `puissance_kva` | `id`, each part percent-encoded                                                       |                                                                                                  |
| (the file surveys household offers)                         | `applicability.customerTypes`: `RESIDENTIAL`                                          |                                                                                                  |
| `reseau`                                                    | a provenance note                                                                     |                                                                                                  |
| `puissance_kva`                                             | `parameters.subscribedPowerKva`                                                       |                                                                                                  |
| `abonnement_mensuel_ttc_eur`                                | `SUBSCRIPTION`, period `MONTH`, proration unset                                       |                                                                                                  |
| `prix_kwh_base_ttc_eur` (`base`)                            | one `ENERGY` element                                                                  |                                                                                                  |
| `prix_kwh_hp_ttc_eur`, `prix_kwh_hc_ttc_eur` (`hp_hc`)      | `ENERGY` elements under `contractTimeBand` `PEAK` and `OFF_PEAK`                      | `CONTRACT_TIME_BANDS` (assumption): the file has no hours                                        |
| `_ttc_eur` in the column names                              | `EUR`, `TAX_INCLUDED`                                                                 |                                                                                                  |
| "heure de Paris" in the table schema                        | `Europe/Paris`                                                                        | `TIME_ZONE_FROM_FORMAT` (assumption)                                                             |
| `date_releve`                                               | versions, see below                                                                   | `EFFECTIVE_DATES_FROM_READINGS` (loss)                                                           |
| an empty price                                              | `null`, never zero                                                                    | `PRICE_NOT_STATED` (loss)                                                                        |
| `type_prix`                                                 | not carried; a change starts a version                                                | empty: `PRICE_TYPE_NOT_STATED`; anything but `Prix fixe`: `PRICE_EVOLUTION_NOT_CARRIED` (losses) |
| `offre_verte`, `part_verte_pct`                             | not carried: a claim the file does not define, see [green claims](../green-claims.md) | `GREEN_SHARE_NOT_CARRIED` (display field)                                                        |
| `trv_*`, `ecart_*`                                          | not carried: the regulated tariff and the publisher's comparison with it              | `REGULATED_COMPARISON_NOT_CARRIED` (display field)                                               |

### Versions

A reading date is not an effective date. Consecutive readings of a network that
show the same terms make one version, from the first reading to the last one
included, as long as they are at most 10 days apart: the weekly cadence the
publisher documents, plus three days for a late reading. Between two such
readings the price is assumed to have held; the provenance notes of the plan say
so, since a plan may be used without its conversion report.

When two consecutive readings differ, lie further apart, or one lacks the offer,
the days in between belong to no version and resolve as `NO_EFFECTIVE_VERSION`
gaps. A week without any reading of the network is such a gap, as between
2026-11-20 and 2026-12-04 in the copy read. The days after the last reading have no version either: use a newer file.

For this reason a usable import is always `PARTIAL`.

### Refusals

| Code                                                       | When                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `NOT_A_BONCOURANT_FILE`, `NOT_A_BONCOURANT_HOUSEHOLD_FILE` | not a text, or not exactly the 22 known columns (in any order)                          |
| `MALFORMED_CSV`, `MALFORMED_ROW`, `MALFORMED_FIELD`        | text that is not CSV, a row of another length, or a value outside its grammar           |
| `OFFER_NOT_FOUND`                                          | no row matches the selection                                                            |
| `UNKNOWN_OPTION`, `UNEXPECTED_PRICE`                       | an option other than `base` and `hp_hc`, or a price in a column the option does not use |
| `NO_ENERGY_PRICE`                                          | no reading gives an energy price, as for weekend, seasonal and Tempo offers             |
| `AMBIGUOUS_OFFER`                                          | two rows give the offer different terms on one date                                     |
| `INVALID_URI_OPTION`, `INVALID_RETRIEVED_AT_OPTION`        | an option the provenance schema rejects                                                 |

## Licence

The publisher states the Licence Ouverte 2.0 and says the data is reused with
the agreement of the Médiateur. That agreement was not seen, so whether a third
party may republish the prices is not established: each import says so with a
`LICENSING` finding, `REUSE_AGREEMENT_NOT_SEEN`. The plan carries the
attribution the publisher asks for, with the date of the last reading used.

## Check on the real file

`bun run test:boncourant-release` reads a downloaded copy
([how to run it](../../fixtures/README.md#boncourant-household-file-bun-run-testboncourant-release)).
On the copy of 2026-12-27, with 9 readings from 2026-11-06:

- 35,719 rows name 5,322 offers (a power and an option each count apart);
- 4,120 import as valid `PARTIAL` plans, with 10,555 versions, and every row is
  found again in one version with its prices;
- 1,202 are refused with `NO_ENERGY_PRICE`;
- `type_prix` is empty in every row, so no plan says whether its price is fixed.

This checks the conversion, not the prices: none was compared with a supplier
document.
