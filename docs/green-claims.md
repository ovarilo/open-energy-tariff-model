# Green claims in tariff sources

`greenDeclaration` (RFC §4.8) answers one question: does all the electricity
come from renewable sources, with no CO2 and no nuclear waste? Few sources ask
it. This page says what an importer does with the claims it meets. Formats were
read on 2027-01-01.

| Claim                                                  | Becomes                   | Why                                                                                                                                                                                                          |
| ------------------------------------------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| OCPI `is_green_energy`, `true` or `false`              | `GREEN` or `NOT_GREEN`    | Same question: "True if 100% from regenerative sources. (CO2 and nuclear waste is zero)"                                                                                                                     |
| Share of each source published by the supplier         | `shares`                  | Figures, not a declaration                                                                                                                                                                                   |
| Renewable percentage of the electricity supplied       | `shares`, `GENERAL_GREEN` | Even at 100, it states no impact, so it is not `GREEN`                                                                                                                                                       |
| Percentage or flag whose meaning the source leaves out | Nothing: reported         | It may count certificates, a tariff option or electricity supplied                                                                                                                                           |
| Guarantees of origin                                   | Nothing: reported         | They cover an amount equal to the consumption, can be [bought apart from the electricity](https://www.energie-info.fr/fiche_pratique/quest-ce-quune-offre-delectricite-verte/?pdf=1105), and state no impact |
| Label on an offer, such as VertVolt                    | Nothing: reported         | It rates how the electricity is bought                                                                                                                                                                       |
| "Green" in the name or the description of an offer     | Nothing                   | Marketing: the name is kept as the name of the plan                                                                                                                                                          |
| No claim                                               | Nothing                   | Unknown, never `NOT_GREEN`                                                                                                                                                                                   |

Reported means a `DISPLAY_FIELD` finding, which does not lower the status.

## By source

| Source               | What it states                                                                                                                                      | Import                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| OCPI 2.2.1           | `is_green_energy`, shares, impacts                                                                                                                  | All carried, see [ocpi-2.2.1.md](sources/ocpi-2.2.1.md)               |
| Boncourant           | `offre_verte` and `part_verte_pct`, which its dataset page does not define                                                                          | `GREEN_SHARE_NOT_CARRIED`, see [boncourant.md](sources/boncourant.md) |
| MyElectricalData     | No field; some offers are named "verte"                                                                                                             | Nothing to carry                                                      |
| open-energy-tariffs  | No field in a tariff entry; shares and impacts of a supplier are [proposed](https://github.com/botts7/open-energy-tariffs/pull/128), without a flag | Nothing to carry yet                                                  |
| Australian CDR plans | `greenPercentage`, "green power intrinsically included in the plan"                                                                                 | No importer                                                           |

## Why no member for the other claims

A label or a certificate is only useful with its scheme, the period it covers and
a proof. No source read here gives them in a structured form, so a member would
hold a bare "green" again. To be reconsidered when one does.
