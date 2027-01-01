# Market price sources: rights and access

Read on 2027-01-01, to choose a first real provider of day-ahead prices for a `PriceIndexProvider`
(RFC §6.5, [#26](https://github.com/ovarilo/open-energy-tariff-model/issues/26)). This records what the
sources state and how this project reads it. It is not legal advice.

## Decision

**No live market-price provider is implemented.** No source read here has both its terms and its
technical contract verified.

- **Energy-Charts is the first candidate**, for the zone `DE-LU` only. Its API documents the prices of
  that zone as CC BY 4.0, without a key. Two things are missing: the licence is under review at the
  origin of the data, and no price answer could be read (see
  [what is missing](#what-is-missing-before-a-provider)).
- **The ENTSO-E Transparency Platform is not a candidate.** Day-ahead prices are not in its list of data
  open for re-use, so the agreement of their owner may be needed.
- Market prices are described by synthetic data until then
  (see [synthetic cases](#synthetic-cases)).

## Why reading a price is not enough

A provider only reads prices for the person who runs it. What follows from it goes further: a resolved
schedule names each index value, and an exported OCPI tariff carries prices computed from them, for
partners and customers. A source limited to private or internal use therefore does not fit, even if this
repository never stores one of its prices.

## Sources

| Source | Day-ahead prices | Terms stated for these prices | Access | Verdict |
|---|---|---|---|---|
| Energy-Charts API (Fraunhofer ISE) | About 50 zones | CC BY 4.0 from « Bundesnetzagentur \| SMARD.de » for 16 zones; « private and internal use only » for the others | No key; `/price` 2 requests per minute and per IP address | Candidate for `DE-LU`, not verified |
| SMARD (Bundesnetzagentur) | `DE-LU` and neighbours | CC BY 4.0 for its market data; wholesale prices under review | Website download; no documented API found | Origin of the Energy-Charts licence |
| ENTSO-E Transparency Platform | Europe | Not in the list of data open for re-use | Account, then a token requested by email; 400 requests per minute | Not without the owner's agreement |
| Energi Data Service (Energinet) | Denmark and neighbours | Expressly excluded from its CC BY 4.0 licence; no other terms found | No key | Not without other terms; its other datasets are CC BY 4.0 |
| RTE services portal | France | Property of EPEX SPOT and Nord Pool: internal or personal use, anything else needs their written consent | Account, OAuth 2.0 | No |
| EPEX SPOT | Its own markets | Licence by contract; use outside the licence needs written consent | Commercial | Only for a user who holds a licence |

### Energy-Charts

Evidence: the OpenAPI document of the API, version 2.0, https://api.energy-charts.info/openapi.json
(SHA-256 `523d3ec0fd82a7f148a94c02ffc08e8251c231d74e74b6019978af1e64b610d4`).

- General rule: « Unless stated otherwise, the data provided by the Energy-Charts API is licensed under
  the CC BY 4.0 license. Proper attribution to Energy-Charts.info as the source is required. »
- `/price` states otherwise. These zones are « licensed as CC BY 4.0 from Bundesnetzagentur | SMARD.de and
  […] published without changes »: AT, BE, CH, CZ, DE-LU, DE-AT-LU, DK1, DK2, **FR**, HU, IT-North, NL, NO2,
  PL, SE4, SI.
- The others are « for private and internal use only. The utilization of any data whether in its raw or
  derived form, for external or commercial purposes is expressly prohibited. »
- Every answer carries its licence: `license_info` in `/price`, `license` in `/v2/price`.

Two statements weaken this:

- The website says of its charts that « spot market price and futures data is licensed from EPEX SPOT / EEX
  […]; it may not be redistributed » (https://www.energy-charts.info/llms.txt). It is about the chart files
  and not the API, but it concerns the same prices.
- The licence is the one SMARD gives, and SMARD reviews it (next section).

### SMARD and the HEDWIG decision

https://www.smard.de/en/datennutzung licenses the market data under CC BY 4.0, credited
« Bundesnetzagentur | SMARD.de », and adds: « We are currently conducting a thorough examination of legal
licensing issues relating to wholesale prices as part of the ongoing HEDWIG determination proceedings. »

These proceedings led on 2026-11-27 to a
[decision](https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/Hedwig_111g/_DL/HEDWIG_Festlegung.pdf?__blob=publicationFile&v=4)
(SHA-256 `0af84dbc83752db2b73ad953a7e5c0aa349835fddb13ef514241e5e93a95b1a6`) and its
[annex](https://www.bundesnetzagentur.de/DE/Fachthemen/ElektrizitaetundGas/Hedwig_111g/_DL/HEDWIG_Anhang_Datenerhebungen.pdf?__blob=publicationFile&v=4)
(SHA-256 `b3758db192dce2ca7e9e33cfdd21c82d78aab7672b2aed68a1e4230787fd98d3`). The page above had not changed on 2027-01-01.

- The data will be published « unter einer offenen Lizenz […], die auch eine uneingeschränkte
  Weiternutzung der Daten ermöglichen wird » (paragraph 415). Excluding commercial use was considered and
  rejected; suppliers of dynamic tariffs are named as a use that serves the law (paragraph 528).
- The licence itself is not named. Its terms « werden auf der nationalen Transparenzplattform hinterlegt
  werden » (paragraph 417).
- EPEX SPOT reports the day-ahead auction to the agency from **2027-04-01**: quarter hours, EUR/MWh, two
  decimals, by 13:30 the day before (annex, 5.4).
- This covers « die in Deutschland maßgebliche Gebotszone » only. Nothing in it concerns **France** or the
  other 14 zones, whose CC BY 4.0 statement rests on the present SMARD page alone.

So the outlook is good for `DE-LU` and open for the other zones.

### ENTSO-E Transparency Platform

Evidence, from the
[legal page](https://transparencyplatform.zendesk.com/hc/en-us/articles/40921911218961-Legal-Terms-and-Conditions):
the [terms of use](https://transparencyplatform.zendesk.com/hc/en-us/article_attachments/40921869376401) of
2023-03-29 (SHA-256 `665d08621f711e3c0971581b15b2572e69054d4a017f693e32c20924d476352b`) and the
[list of data available for free re-use](https://transparencyplatform.zendesk.com/hc/en-us/article_attachments/40921869379729)
of 2023-10-18 (SHA-256 `b21717e8a5a41b9b8544db730d11c2a717abc9b07f89704437a89332b708ff9a`).

- Only « a subset » of the data is under CC BY 4.0 (terms, 2.5), and the list names it, item by item.
- Day-ahead prices are published under article 12.1.d of Regulation (EU) 543/2013. The list has 12.1.a,
  12.1.b, 12.1.c and 12.1.g. **It does not have 12.1.d**, nor an item for day-ahead prices.
- For data outside the list, the user « shall seek the prior agreement of the holder of the copyright or
  related right » where there is a risk of prejudice to it (terms, 3.1). The user must check the list before
  each re-use.
- Transparency is not a licence: the regulation makes the prices public, and the terms still reserve the
  rights of their owners.

### Energinet, RTE and EPEX SPOT

- [Energi Data Service](https://www.energidataservice.dk/terms-and-conditions) gives its data under
  CC BY 4.0, except five datasets, among them `DayAheadPrices` and `Elspotprices`. This matters for the
  Danish case ([#189](https://github.com/ovarilo/open-energy-tariff-model/issues/189)): its network charges
  may be read from there under CC BY 4.0, its market price may not. DK1 and DK2 are among the 16 zones
  of Energy-Charts, with the reservation above.
- [RTE](https://www.services-rte.com/en/general-terms-and-conditions-of-use.html) lets its public data be
  re-used with the source, but article 9 sets power exchange data apart.
- [EPEX SPOT](https://www.epexspot.com/sites/default/files/download_center_files/EPEX%20SPOT%20GENERAL%20CONDITIONS_Market%20Data%20as%20of%201st%20January%202027_0.pdf)
  licenses its data by contract. Derived data from which the prices can be found again still counts as its
  data. A schedule that names its index values is such a case.

## What was not verified

- **No price answer was read.** On 2027-01-01 `/price`, `/v2/price` and `/v2/price_current` of Energy-Charts
  ended in HTTP 504 from this project's environment, while its OpenAPI document was served. What follows on
  its answers comes from that document.
- The pages of Energinet, RTE and EPEX SPOT and the access rules of ENTSO-E (token, 400 requests per
  minute) were read through a tool that summarises pages, not word for word. Read them again before relying
  on them. The Energy-Charts, SMARD, Bundesnetzagentur and ENTSO-E texts quoted above were read directly.
- The SMARD data itself and its download format were not examined.
- Nobody was contacted.

## What is missing before a provider

Terms, for `DE-LU`:

1. SMARD publishes the licence of wholesale prices that results from HEDWIG, or confirms the present one.
   To be read again after 2027-04-01
   ([#273](https://github.com/ovarilo/open-energy-tariff-model/issues/273)).
2. Energy-Charts still gives `DE-LU` under that licence, in its documentation and in the licence member of
   its answers.
3. Any other zone, France first, needs its own confirmation: HEDWIG does not cover it.

Technical contract, from real answers:

4. **Exact values.** Prices are JSON numbers. They must be read from the text of the answer: a binary number
   loses the digits of the source (RFC §9.2).
5. **Bounds.** A timestamp marks the start of an interval. `/v2/price` states `interval_minutes`, which may
   be `null`; `/price` states no duration. An end must never be guessed from the next timestamp, and days of
   23 and 25 hours must be checked.
6. **Missing prices.** `null` means « not (yet) available »: it is `UNKNOWN`, never zero. A day not
   published yet is a 404, not a failure.
7. **Status.** No answer says whether a price is final. Whether a day-ahead result may be taken as
   `CONFIRMED`, and what the fallback auctions or a corrected result look like, has to be established. Until
   then it is at most `PROVISIONAL`, which a confirmed projection does not use.
8. **Publication time.** `generated_at` dates the answer, not the price: it must not become `publishedAt`.
9. **Limits.** 2 requests per minute on `/price`, lower under load, with `Retry-After`.

In this project:

10. Energy-Charts is a `MIRROR`: its prices need the explicit acceptance of a mirror, and the rules for
    several sources (RFC §6.5.6) apply to it like to any other.
11. The provider refuses an answer whose licence member is not the one expected for the zone, and writes
    that licence and both credits (Energy-Charts.info and Bundesnetzagentur | SMARD.de) in `source`.
12. No answer is committed. Unit tests use synthetic answers, and a gated suite reads the real API.

A user who holds an EPEX SPOT licence, or the agreement of the owner of the prices, can already write a
`PriceIndexProvider` of their own: the interface is public, and `source.licence` states their terms.

## Synthetic cases

All are invented prices under CC0-1.0, in [`spec/conformance/0.1/`](../../spec/conformance/0.1/). They hold
what a provider must produce, and no price of a real market.

| What a real source does | Case |
|---|---|
| Republishes quarter hours, the last ones not available yet, then all | `price-selection/republished-quarters-completed` |
| The same, replayed before the full answer | `price-selection/replay-before-republished-quarters-completed` |
| Negative, zero and unknown prices | `price-selection/as-published` |
| Corrects or withdraws a price | `price-selection/corrected-publication`, `price-selection/withdrawn-price` |
| Days of 23, 24 and 25 hours in quarters | `prices/paris-23-hour-day`, `prices/paris-24-hour-day`, `prices/paris-25-hour-day` |
| Leaves a quarter out | `prices/hour-with-missing-quarter` |
| Mixes durations | `prices/mixed-durations` |
| Has a provisional price, kept out of a confirmed view | `price-selection/confirmed-only-provisional-correction` |
