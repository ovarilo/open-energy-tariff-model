# EDF EJP: a tariff on announced peak days

Assessment of 2027-01-01, completed on 2027-01-02, for
[#196](https://github.com/ovarilo/open-energy-tariff-model/issues/196). The
[qualification record](../../conformance/qualifications/edf-ejp/qualification.json) has the
mechanisms and their evidence, the [generated report](../compatibility/qualifications.md) shows
them. This page explains how an EJP plan is written, and which sources give the days. It quotes no
price.

## Result

| Offer family                                                   | Does the model carry it?                                           | Catalogue decision |
| -------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------ |
| Blue tariff up to 36 kVA, homes and small businesses           | partly: prices, hours and days yes; the conditions of some meter surcharges as text only (#138) | `NO_GO`            |
| Yellow and green tariffs up to 36 kVA, businesses, four prices | no: two subscribed powers (#238), charge for exceeding them (#239) | `NO_GO`            |

No change of the specification, the schemas or the resolver was needed. The option is closed to
new customers. Not assessed: the version for collective self-consumption, which prices a kWh by its
origin, and the local suppliers.

## Rules

From annex B of the CRE deliberation 2026-147, which repeats the annex of 2026-06:

- 22 peak days between 1 November and 31 March, each with 18 peak hours, from 07:00 to 01:00 the
  next day. The blue tariff has one other price, for all the other hours of the year.
- The supplier tells the customer the day before, or later when the network requires it. For the
  yellow and green tariffs the notice is about 30 minutes.
- The yellow and green tariffs also have a winter price outside the peak hours, and summer prices
  with local off-peak hours.

These are the amounts and rules in force, not only a proposal. Article 1 of each decision published in the
Official Journal, for homes, businesses and the yellow and green tariffs, sets the tariffs "conformément à
l'annexe" of the CRE proposal, in January and in July 2026. The annex published for homes and the one for
businesses repeat the EJP rules word for word; their price tables are images, and were not compared.
Légifrance refuses automated reading, so the articles were taken from the
[open archive of the Official Journal](https://echanges.dila.gouv.fr/OPENDATA/JORF/), and the record has their
hashes.

EDF adds that a peak day may fall on a weekend or a public holiday, and that peak days may follow
each other ([questions on the EJP days](https://particulier.edf.fr/fr/accueil/aide-contact/faq/offre-electricite-gaz/jours-ejp.html)).

The energy prices of the CRE, with the excise duty and the VAT that the EDF grid states, give the
prices of the EDF grid for homes, to its two decimals. So do the subscriptions, for the five powers
of the grid, once the CTA is added before the VAT. The CTA is 15 % of the fixed part of the network
tariff ([CRE deliberation 2026-06](https://www.cre.fr/fileadmin/Documents/Deliberations/2026/260114_2026-06_TRVE_2026.pdf)).
That part is taken from the short-use network option of
[decision 2026-105](https://www.cre.fr/fileadmin/Documents/Deliberations/2026/260521_2026-105_Evolution_TURPE_7_HTA-BT.pdf).
The medium-use option gives other amounts. EDF does not name the option: this is inferred from the
match.

### How EJP differs from Tempo

| Point                     | Tempo                     | EJP                                               |
| ------------------------- | ------------------------- | ------------------------------------------------- |
| Values of a day           | blue, white, red          | peak day or not                                   |
| Start of the tariff day   | 06:00                     | 07:00                                             |
| Hours at the higher price | 06:00 to 22:00, every day | 07:00 to 01:00 the next day, on a peak day only   |
| Weekends                  | never red                 | can be peak days                                  |
| Days that need the signal | all year                  | from 1 November 07:00 to 1 April 01:00            |
| Who names the days        | RTE                       | each supplier                                     |

## Writing the plan

The plan of the [conformance cases](../../conformance/qualifications/edf-ejp/manifest.json) has a
calendar `FR_EJP` whose day starts at 07:00, with the values `NORMAL` and `PEAK`, and one
`FIRST_MATCH` group. The elements that need no observation come first:

1. from 2 April to 31 October, the normal price;
2. on 1 April from 01:00, the normal price;
3. on 1 November until 01:00, the normal price;
4. from 01:00 to 07:00 on any day, the normal price;
5. the value `PEAK`, the peak price;
6. the value `NORMAL`, the normal price.

Three points are easy to get wrong:

- **Midnight is not a boundary.** The hour from 00:00 to 01:00 belongs to the day before. After a
  peak day on 31 March it is a peak hour of 1 April, outside the season. A season written as a
  condition on the peak price would lose it. The history below has such a day, 31 March 2022.
- **Only the winter needs observations.** No rule gives a value to a summer day, and a source of
  EJP days has none to give. An `EXCLUSIVE` group that tests the calendar in every element, as the
  plans of the [MyElectricalData importer](../sources/myelectricaldata.md#ejp) do without a rule of the offer, has a gap on each
  day without an observation, summer included, and between 01:00 and 07:00.
- **The normal price is not a default.** In the season, a day without a confirmed value is a gap
  from 07:00 to 01:00.

The plan states the season because the tariff does. It does not state the 22 days: that number
binds who picks the days and does not price any of them. In the season 2019-2020 the
[CRE asked EDF](https://www.cre.fr/fileadmin/Documents/Communiques_de_presse/import/200319_effacement_crise_sanitaire.pdf)
on 19 March to place no more peak days. A consumer that infers the remaining days from the quota
would have been wrong.

### Open: a price change after a peak day

The regulated prices changed on 1 February 2026, inside the season. When 31 January is a peak day,
its last hour falls on 1 February. OETM prices it with the new version, since a version starts at
00:00 (RFC §8.1). The [general terms of EDF](french-tariff-data.md#price-changes) give no hour for a
change, so this stays an assumption.

## Sources of the days

No open data of EDF with the days was found. Two products of Selectra were assessed:

| Source                                                                                                         | Content                                              | Terms                                                                                                   |
| -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [History since 2016](https://www.data.gouv.fr/datasets/historique-des-jours-ejp-dedf-depuis-2016), two CSV files | the peak days; each day of each season with 0 or 1   | Licence Ouverte 2.0                                                                                     |
| [API](https://www.data.gouv.fr/dataservices/api-ejp-selectra), JSON                                            | today, tomorrow, and the count of the current season | Licence Ouverte 2.0 by default; a public website is asked to link to the documentation; 60 calls a minute |

Selectra reads the announcements of EDF, so both are a `MIRROR`. Their licence covers the work of
Selectra; what EDF allows is not established. The two
files were read on 2027-01-01 and the daily one again the next day; the record has their hashes, and no row is
copied here.

What the history shows, seasons 2016-2017 to 2025-2026:

- 22 peak days each season, except 15 in 2019-2020, the last one on 9 March. This agrees with the
  CRE press release.
- Both files name the same peak days.
- Peak days on the last day of a season (31 March 2022) and on a Saturday (14 March 2026).

The daily file has a reader, `readSelectraEjpHistory` ([selectra-ejp.md](../sources/selectra-ejp.md)). It
gives `MIRROR` observations, which a calculation uses only when its caller accepts a mirror. Two rules
come from what was seen in the files:

- **Not trust a 0 for a recent day.** On 2027-01-01 at 18:44 UTC the daily file had 0 for that day,
  while the API gave `null` for it. The file writes an unknown day as a normal one, and how long this
  lasts is not known. The caller says before which day a 0 is a normal day; later ones stay `UNKNOWN`.
- **Not complete the short list.** The file with the peak days only does not say that the other days
  are normal, so the reader refuses it.

A live provider on the API is not written. It would also have to:

- **keep `null` unknown.** The API gives `null` for tomorrow until the announcement. Selectra quotes EDF: the
  days are updated between 13:00 and 15:00, at the latest at 05:00 on the day itself.
- **not use an error as a value.** On 429 and 503 it waits for `Retry-After` and keeps the
  observations it has. Days without one stay gaps.
- **omit `publishedAt`**, as the reader does: no source gives the instant of each announcement.
- **not change dates.** `today` of the API changes at midnight, while the day in force changes at
  07:00.

A correction is a later snapshot of the same source. The earlier one is kept, so a past schedule can
be resolved again: cases `before-the-announcement`, `after-the-announcement` and
`announcement-withdrawn`.

### Which calendar

`FR_EJP` names the days of EDF on the mainland since 1 November 2016. Other sets need another
identifier, or a plan would read days of someone else:

- a local supplier picks its own days: the one of Strasbourg
  [ended its season 2019-2020 on 20 March](https://selectra.info/energie/actualites/acteurs/fin-anticipee-saison-ejp-tempo),
  EDF on 31 March;
- until 1 November 2016, EDF had
  [four zones](https://www.fournisseurs-electricite.com/fournisseurs/edf/tarifs/ejp/zone), each with
  its own days (secondary source).

## Decisions

| Question                                      | Decision                                                                                                                                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Can the calendar model carry EJP?             | Yes, as it is: one calendar, two values, a day that starts at 07:00.                                                                                                                       |
| Propose the tariff to a catalogue?            | `NO_GO`: see the record.                                                                                                                                                                 |
| Offline reader of the history? | Written, as a mirror: [selectra-ejp.md](../sources/selectra-ejp.md). It reads observations, apart from any import of EJP prices. |
| Live provider? | Not written: optional for #196, and its days would also be a mirror's. |
| Selectra's Tempo API                          | Not assessed further. It could only be a second mirror to compare with RTE, never a replacement ([#187](https://github.com/ovarilo/open-energy-tariff-model/issues/187)).                 |

To move the blue tariff to `GO`: carry the two facts of the meter surcharges that are text only (#138), find a
source of EDF for the days, document the hour after a price change, test an import of the schedule, and
confirm that its amounts may be adapted. None of this prevents a local calculation with days that its user
accepts.
