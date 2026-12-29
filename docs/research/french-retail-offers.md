# French retail offers: which mechanisms OETM carries

Pilot of [source qualification](../compatibility/qualification.md) on several
French suppliers
([#198](https://github.com/ovarilo/open-energy-tariff-model/issues/198)). The
records are in `conformance/qualifications/`, and the
[generated report](../compatibility/qualifications.md) has every mechanism with
its evidence and cases. This page compares the offers and lists the gaps. It
quotes no price: the documents carry no reuse licence.

## What was read

- **Supplier documents** (primary): offers of EDF, TotalEnergies, Octopus
  Energy France, Mint Énergie and ENGIE, households only. They were read as
  extracted text, some from a copy up to one month old, so table layouts were
  not checked and no file hash is recorded.
- **Boncourant** (derived): dataset page, data package and household schema of
  2026-12-27. The rows were not downloaded, so no price was compared with a
  supplier document.
- **MyElectricalData** (derived): documentation and scraper code at commit
  `b911dbf`. No running server was queried.
- **CRE** (primary): the regulated tariffs of the
  [first record](../../conformance/qualifications/cre-trve/qualification.json),
  not read again.

## Semantic coverage

"Yes" means a plan carries the mechanism and the resolver applies it, shown by
a synthetic conformance case. "Dated only" means each published grid can be
written as a version, without the rule that gives the next one.

| Mechanism                               | Seen at                            | OETM       | Case or gap                                                                                                       |
| --------------------------------------- | ---------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------- |
| Single energy price                     | all                                | yes        | `resolution/base`                                                                                                 |
| Peak and off-peak prices                | all                                | yes        | `resolution/peak-off-peak`; the hours come from the contract, #20                                                 |
| Fixed charge per month or year          | all                                | yes        | `resolution/subscriptions-across-version-change`                                                                  |
| Prices that depend on subscribed power  | all                                | yes        | `resolution/subscription-at-another-power`, one plan per power                                                    |
| Weekend price, with off-peak hours      | EDF                                | yes        | `resolution/weekend-and-off-peak-prices`                                                                          |
| Day types announced the day before      | EDF                                | yes        | `resolution/two-day-types-two-peak-windows`; no public source of the days found, #26                              |
| Super off-peak window and contract hours | TotalEnergies                     | yes        | `resolution/fixed-window-before-contract-bands`                                                                   |
| Supply, network and levies added        | ENGIE                              | yes        | `resolution/supply-network-and-levy-groups`; plans of two parties do not compose, #133                            |
| Price indexed on the regulated tariff   | TotalEnergies, Mint, ENGIE         | dated only | no relative price, #140                                                                                           |
| Winter and summer prices every year     | Octopus, ENGIE network options     | dated only | `resolution/seasons-as-dated-versions`; no yearly rule, #131                                                      |
| Weekday chosen by the customer          | EDF                                | partly     | one plan per choice; no choice in the contract, #21                                                               |
| Public holidays priced as weekends      | EDF                                | no         | #135                                                                                                              |
| Term counted from the start of contract | EDF, TotalEnergies, Octopus, Mint, ENGIE | no   | versions have calendar dates only, #21                                                                            |
| Tax changes during a guaranteed price   | EDF, TotalEnergies, Octopus, Mint, ENGIE | no   | no tax rates, #84                                                                                                 |
| Conditional bill credits                | Mint                               | no         | no issue yet                                                                                                      |
| Rewards that depend on past consumption | EDF                                | no         | no issue yet                                                                                                      |
| Surcharge for some customers or meters  | EDF                                | no         | #138                                                                                                              |

## Result

No family is `GO`. The regulated tariffs and the three-band offer resolve
without loss, and wait for evidence: a subscription difference between the CRE
and EDF, and the off-peak hours. Every other family has at least one material
mechanism that OETM does not carry. No supplier document read allows a
catalogue to republish its prices, and the scope of the agreement behind the
Boncourant licence is not established.

The two derived sources help to find offers and to check prices. Neither can
replace the supplier documents:

| Missing from the source         | Boncourant                                  | MyElectricalData                                      |
| ------------------------------- | ------------------------------------------- | ----------------------------------------------------- |
| Off-peak hours                  | no column                                   | a field that no scraper fills                         |
| Validity                        | reading date only                           | first day, no last day                                |
| Index formula, term, conditions | a price-type label only                     | not read                                              |
| Address of the source document  | no column                                   | present                                               |
| Offers with other time bands    | excluded                                    | third price of the three-band offer left out          |
| Suppliers                       | those that list offers with the Médiateur   | five                                                  |
| Licence                         | Licence Ouverte 2.0, upstream scope unknown | none for prices; code licence in one metadata file    |

## Other open issues seen in these documents

- #61: no importer reads the CRE files or a supplier document.
- #94: no French document needed an open start. Each grid has a first day.
- #95: some documents carry an edition date and others an application date; one
  provenance instant cannot hold both.
- #111: "no licence stated" is the usual case, and only text says so.
