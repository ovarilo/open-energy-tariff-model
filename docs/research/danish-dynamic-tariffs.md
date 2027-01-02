# Danish dynamic tariffs

| | |
|---|---|
| Subject | Market price per quarter of an hour, network tariffs by hour and season, electricity duty and VAT |
| Publisher | Energinet, [Energi Data Service](https://www.energidataservice.dk/) |
| Pages read | 2027-01-01, through a page reader: the API itself was not called and no row was downloaded |
| Status | Conformance cases on synthetic data. **No adapter**: see [what is missing](#before-an-adapter) |

A Danish household pays four parties for the same kWh: its supplier, the company that runs the local
grid, Energinet for the transmission grid, and the state. Each changes its price on its own dates, and
the market price changes every quarter of an hour. This note answers
[#189](https://github.com/ovarilo/open-energy-tariff-model/issues/189): does OETM carry such a tariff?

**Yes, without a change of the specification.** Each party has its plan, the contract names them
(RFC §7.6), and the supplier's plan follows the market price with a formula (RFC §4.7.3). The resolved
price is the exact sum before VAT.

## The cases

All plans and prices are invented, released under CC0-1.0. None is a published price.

| Case | Shows |
|---|---|
| `resolution/dk-dynamic-four-parties` | Season, margin and duty change on three successive dates; the market price is zero, then negative; each contribution keeps its plan, version and VAT rate |
| `resolution/dk-dynamic-clock-goes-back` | Eight market prices in the repeated hour, one network price |
| `resolution/dk-dynamic-missing-charges` | A market price that is unknown, only forecast or not stated, then a network price list that has ended: gaps, never a partial sum |
| `resolution/dk-dynamic-missing-charges-planning` | The same request for planning: the total says that it is a forecast |
| `resolution/refused-overlapping-price-scope` | A price that already includes the network or the duty is not added to them (ETP-SEM-035) |
| `export/dk-dynamic` | One day as an OCPI 2.2.1 tariff in DKK, with the VAT rate; the index and the subscriptions are reported |

[`danish-dynamic-tariff.test.ts`](../../tests/resolution/danish-dynamic-tariff.test.ts) also computes
the total of every quarter of six dates, those of 23 and 25 hours included, with integers and without
the resolver, and compares it with the schedule.

## Official data

### Market price: `DayAheadPrices`

[Description](https://api.energidataservice.dk/meta/dataset/DayAheadPrices) of the dataset:

| Column | Meaning | In OETM |
|---|---|---|
| `TimeUTC`, `TimeDK` | Start of a quarter of an hour; written without an offset | `start`, from `TimeUTC`; `end` 15 minutes later |
| `PriceArea` | `DK1` west of the Great Belt, `DK2` east, and neighbouring areas | `index.zone`, one index per area |
| `DayAheadPriceDKK` | DKK per MWh, converted by Energinet from the price in euros at the rate of Danmarks Nationalbank | `value` of an index in `DKK` per `MWH` |
| `DayAheadPriceEUR` | EUR per MWh | Another index: OETM converts no currency |

It starts on 2025-10-01. `Elspotprices`, per hour, covers the time before. Because the price in DKK
depends on an exchange rate, two publishers may state different ones for the same quarter.

### Network, transmission and duty: `DatahubPricelist`

[Description](https://api.energidataservice.dk/meta/dataset/DatahubPricelist) of the dataset:

| Column | Meaning | In OETM |
|---|---|---|
| `GLN_Number`, `ChargeOwner` | The company that sets the charge | One plan per company and price list |
| `ChargeType` | `D01` subscription, `D02` fee, `D03` tariff | `SUBSCRIPTION` or `ENERGY`; a fee for an event has no place |
| `ChargeTypeCode` | Code of the charge, chosen by the company | One component group |
| `ValidFrom`, `ValidTo` | First and last date of the prices, Danish time | One version; its `to` is excluded, so the day after the last date (to confirm on real rows, see below) |
| `Price1` to `Price24` | DKK per kWh for each hour; an empty one takes `Price1` | Time windows, equal hours put together |
| `ResolutionDuration` | Length of a step, such as `PT1H` | Anything but an hour needs a decision |
| `VATClass` | Whether VAT applies; the publisher calls it indicative | Not enough to write `vatRatePercent`, which needs a stated rate |
| `TaxIndicator` | Whether the charge is a tax | Helps to tell `LEVIES` from the rest |

The list does not say that the price of a code is for households, nor which company serves an address.
The contract names the plan; OETM does not guess it. Nor does it name the part of the bill: whoever
writes the plan states its `priceScope`, and lists a part only when the plan covers it in full.

### Terms

The [terms of the site](https://www.energidataservice.dk/terms-and-conditions) put its data under
CC BY 4.0, **except** five datasets, `DayAheadPrices` and `Elspotprices` among them. The network charges
and the duty of `DatahubPricelist` may therefore be read from there with attribution. The market price
may not be taken from there without other terms:
[market-price-sources.md](market-price-sources.md) studies the possible sources and finds none ready.

An older document of the same site,
[Conditions for use of Danish public-sector data](https://www.energidataservice.dk/Conditions_for_use_of_Danish_public_sector_data-License_for_use_of_data_in_ED.pdf),
grants a free licence and names no exception. It is not a reason to ignore the exclusion above.

## Limits

- **VAT.** The schedule is before VAT. Each contribution carries its rate, and no amount due is
  computed (RFC §9.3).
- **Hourly prices on the date the clock goes back.** How a change of price at 02:00 is read on that
  date, where it occurs twice, is the general rule of RFC §8.7
  ([#71](https://github.com/ovarilo/open-energy-tariff-model/issues/71)), not a Danish one. An adapter
  compares it with what the price list says of the affected hour. The cases change price at 00:00,
  06:00, 17:00 and 21:00 only, and do not depend on it.
- **Reduced duty.** A lower duty for homes heated by electricity, above a yearly consumption, depends on
  the customer and on metered energy. Resolution leaves such a price a gap (RFC §4.7.2).
- **System tariff.** Energinet charges a tariff for running the system next to the one for its grid. The
  parts of `priceScope` have no value for it; the plan of the cases is a single transmission price.

## Before an adapter

1. Read real rows: whether `ValidTo` is the last date or the day after, how an open end is written, how
   a price is corrected, and which steps `ResolutionDuration` holds.
2. Find a source of market prices whose terms allow the use.
3. Choose, with a source for each choice, the codes that make up the household tariff of a grid company.
4. Write a [qualification record](../compatibility/qualification.md). These cases qualify no source and no
   offer: they show what the model can carry.

The code of other integrations was not copied; the links of the issue are its only trace here.
