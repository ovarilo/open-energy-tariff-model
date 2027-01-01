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
  2026-12-27, and since 2026-12-29 the household rows, pinned by a hash and read
  by an [importer](../sources/boncourant.md). No price was compared with a
  supplier document, and the professional rows were not downloaded.
- **MyElectricalData** (derived): documentation and scraper code at commit
  `b911dbf`. Its public offers answer was read later, on 2026-12-29, for the
  [importer](../sources/myelectricaldata.md); no price was compared.
- **CRE** (primary): the regulated tariffs of the
  [first record](../../conformance/qualifications/cre-trve/qualification.json),
  not read again.

This is not a verified survey of the market. It establishes which mechanisms the
suppliers describe, not that a grid was captured faithfully: no supplier file is
pinned, no price was compared between two sources, and only the MyElectricalData and
Boncourant datasets have an importer; no importer reads a supplier document.

## Semantic coverage

The table is about OETM alone: "yes" means a plan carries the mechanism and the
resolver applies it, shown by a synthetic conformance case. It does not say that
the real offer was read completely or imported. "Dated only" means each published
grid can be written as a version, without the rule that gives the next one.

| Mechanism                               | Seen at                            | OETM       | Case or gap                                                                                                       |
| --------------------------------------- | ---------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------- |
| Single energy price                     | all                                | yes        | `resolution/base`                                                                                                 |
| Peak and off-peak prices | all | yes | `resolution/peak-off-peak` |
| Off-peak hours of the delivery point | all | partly | one list of hours per contract; since 2026 they may differ between summer and winter, #20 |
| Fixed charge per month or year          | all                                | yes        | `resolution/subscriptions-across-version-change`                                                                  |
| Prices that depend on subscribed power  | all                                | yes        | `resolution/subscription-at-another-power`, one plan per power                                                    |
| Weekend price, with off-peak hours      | EDF                                | yes        | `resolution/weekend-and-off-peak-prices`                                                                          |
| Day types announced the day before      | EDF                                | yes        | `resolution/two-day-types-two-peak-windows`; no public source of the days found, #26                              |
| Super off-peak window and contract hours | TotalEnergies                     | yes        | `resolution/fixed-window-before-contract-bands`                                                                   |
| Supply, network and levies added | ENGIE | yes | `resolution/supply-network-and-levy-groups` in one plan, `resolution/composed-fr-supply-network-levies` with the plan of each party |
| Price indexed on the regulated tariff   | TotalEnergies, Mint, ENGIE         | yes | `resolution/indexed-regulated-tariff`; a price that changes after the first year of the contract is not carried, #21                                                                                           |
| Winter and summer prices every year     | Octopus, ENGIE network options     | yes | `resolution/yearly-periods-next-year`                                                      |
| Weekday chosen by the customer          | EDF                                | partly     | one plan per choice; no choice in the contract, #21                                                               |
| Public holidays priced as weekends      | EDF                                | yes        | `resolution/public-holidays-weekday-holiday`                                                                                                              |
| Term counted from the start of contract | EDF, TotalEnergies, Octopus, Mint, ENGIE | no   | versions have calendar dates only, #21                                                                            |
| Tax changes during a guaranteed price | EDF, TotalEnergies, Octopus, Mint, ENGIE | partly | `resolution/composed-fr-supply-network-levies`: VAT rates and a levy plan change without the price; the promise itself is not stated, #21 |
| Conditional bill credits                | Mint                               | yes        | `resolution/conditional-credits`; listed, never granted nor deducted                                                                                                      |
| Rewards that depend on past consumption | EDF                                | no         | out of scope by decision (RFC §4.9), #209                                                                                                      |
| Surcharge for some customers or meters  | EDF                                | partly     | `resolution/applicability-customer-surcharge`, one plan per case; some conditions are text only (#138)                                                                                                              |

## Result

No family is `GO`. Four questions are answered apart:

| Question                          | Answer today                                                                                                                              |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Can OETM carry the offer?         | Yes for the regulated Base and Tempo options. The peak and off-peak option and the three-band offer lack only off-peak hours that change with the season. Every other family has at least one other material mechanism that OETM does not carry.   |
| Was the source read completely?   | No. The regulated tariffs come closest. Supplier grids were read as text without a file hash; derived prices were not compared.            |
| Is there a tested import?         | Only for the two derived sources. The Boncourant import always has losses: the file gives no validity, price type or conditions.          |
| May a catalogue republish it?     | Not established. The CRE allows reproduction of its data unmodified only; no supplier document gives a right; the Boncourant agreement was not seen. |

Before a family can move to `GO`, its documents must be kept with their hash, the
price tables checked against their layout, a conversion case must map the source
to a plan, and the right to republish adapted data must be confirmed. A derived
source also needs its prices compared with a supplier document.

The two derived sources help to find offers and to check prices. Neither can
replace the supplier documents:

| Missing from the source         | Boncourant                                  | MyElectricalData                                      |
| ------------------------------- | ------------------------------------------- | ----------------------------------------------------- |
| Off-peak hours                  | no column                                   | a field that no scraper fills                         |
| Validity                        | reading date only                           | first day, no last day                                |
| Index formula, term, conditions | a price-type label, empty in every row      | not read                                              |
| Address of the source document  | no column                                   | present                                               |
| Offers with other time bands    | listed without a price                      | third price of the three-band offer left out          |
| Suppliers                       | those that list offers with the Médiateur   | five                                                  |
| Licence                         | Licence Ouverte 2.0, upstream scope unknown | none for prices; code licence in one metadata file    |

## Other open issues seen in these documents

- #61: no importer reads the CRE files or a supplier document.
- #94: no French document needed an open start. Each grid has a first day.
- #95: some documents carry an edition date and others an application date; one
  provenance instant cannot hold both.
- #111: "no licence stated" is the usual case, and only text says so.
