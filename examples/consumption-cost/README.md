# Consumption cost

What did this consumption cost? This example applies measured energy to the prices that OETM resolves.
It is a consumer of OETM, not a part of the specification or of the package
([ADR 0015](../../docs/adr/0015-reference-consumption-cost-consumer.md)).

**The result is the energy charge only, never a bill.** Subscriptions and other charges are listed next to the
total and never added to it.

```sh
mise exec -- bun run cost:demo
```

This prices two days of the synthetic Base plan around a price change, offline. With other documents:

```sh
mise exec -- bun run cost:demo -- --plan plan.json --contract contract.json --calendar colours.json \
  --from 2026-07-01 --to 2026-08-01 --measurements measurements.json --json
```

`--contract` and `--calendar` are for the plans that need them. `--from` and `--to` are tariff days, the last
one excluded: where a tariff day starts at 06:00, so does the period. `--json` prints the whole result.
The command exits with 1 when there is no total, and with 2 and a message when a document cannot be used.

### Tempo

Six prices: a colour for each tariff day, from 06:00 to 06:00, and peak hours from 06:00 to 22:00. This prices
a blue, a white and a red day, offline, from a saved snapshot of the colours:

```sh
cases=examples/consumption-cost/cases
node -p 'JSON.stringify(require(process.argv[1]).measurements)' "./$cases/tempo-six-prices.json" > measurements.json
mise exec -- bun run cost:demo -- --plan spec/examples/0.1/tariff-plan.gladys-synthetic-tempo-6kva.json \
  --calendar $cases/calendars/calendar-observation-snapshot.synthetic-tempo-year.json \
  --from 2026-02-08 --to 2026-02-11 --measurements measurements.json
```

- A reading must not cross 06:00 or 22:00 when the price changes there. Hourly readings fit.
- The night that follows a red day is red until 06:00, and needs the colour of that day.
- Each line names the observation behind its colour: the day, the source and when it was read.
- To apply a correction, give the later snapshot **instead of** the earlier one. The two together disagree, and
  the day then has no price. The earlier snapshot still gives the earlier total.
- The colours of a [live provider](../../docs/tempo-live.md#providers), saved to a file, work the same way.
- A price change applies at 00:00, as the plan says. Whether a supplier bills it so is an assumption.

The prices here are synthetic. This does not check the bill of a supplier.

### EJP

The `ejp-*` cases price the residential EJP option of EDF, from the synthetic plan and days of its
[qualification record](../../docs/research/edf-ejp.md). A tariff day starts at 07:00. On a peak day, the peak
hours run from 07:00 to 01:00 on the next day. This prices a normal day and a peak day, offline, from
a saved snapshot of a mirror:

```sh
cases=examples/consumption-cost/cases
node -p 'JSON.stringify(require(process.argv[1]).measurements)' "./$cases/ejp-mirror-accepted.json" > measurements.json
mise exec -- bun run cost:demo -- --plan conformance/qualifications/edf-ejp/documents/tariff-plan-ejp.json \
  --calendar $cases/calendars/calendar-observation-snapshot.synthetic-ejp-mirror.json --accept-mirror \
  --from 2026-01-20 --to 2026-01-22 --measurements measurements.json
```

- **Where the days come from.** The public history of the days is a mirror: `readSelectraEjpHistory` makes a
  snapshot of it ([selectra-ejp.md](../../docs/sources/selectra-ejp.md)). Save
  `{ specVersion: SPEC_VERSION, ...snapshot }` as JSON and pass it with `--calendar`. Without `--accept-mirror`,
  the hours that may be peak hours have no price. With it, the total rests on the mirror, not on a document of EDF.
- **Which normal days to trust.** The history writes the same 0 for a normal day and for a day not announced yet.
  `normalDaysBefore` is the caller's choice, and the safest one is the end of a past season. From that day on, a 0
  gives no price, even with the mirror accepted.
- **What to keep for a replay.** The downloaded file, with its hash in `sourceRevision`, the options of the reader,
  and the snapshot. The evidence of the result holds the hash of the snapshot and the choice made, not
  `normalDaysBefore`.
- **A withdrawn announcement.** Each snapshot gives its own total: the earlier one replays the earlier total, the
  later one gives the corrected total. Given both, the disputed day has no price.
- **An assumption on the last peak hour.** When prices change at midnight after a peak day, such as on 1 February,
  the hour from 00:00 to 01:00 has the new price, as plan versions start at 00:00. No document read so far says what
  EDF bills for that hour.
- **What stays open.** The plan is synthetic, and the real offer stays `NO_GO` in the qualification record. No
  document of EDF with past days was found, the conditions of some meter surcharges are text only
  ([#138](https://github.com/ovarilo/open-energy-tariff-model/issues/138)), and the right to restructure the prices
  of the CRE is not established. A total of this example is not evidence of what EDF bills.

## Measurements

```json
[
  {
    "start": "2026-07-01T00:00:00+02:00",
    "end": "2026-07-02T00:00:00+02:00",
    "quantityKwh": "12.5"
  }
]
```

Each bound has an offset, so that the hour repeated in autumn is not ambiguous. Quantities are decimal strings.
The measurements cover the whole period, without a hole or an overlap, in any order.

## With the prices of the CRE

The French energy regulator publishes the history of the regulated tariffs. `--cre-table` imports one power
from a downloaded table ([how to get the files](../../fixtures/README.md#cre-regulated-tariff-history-bun-run-testcre-source),
[how they are read](../../docs/sources/cre-trve.md)), instead of `--plan`:

```sh
mise exec -- bun run cost:demo -- --cre-table Option_Base.csv --option BASE --power 6 --price-basis TAX_INCLUDED \
  --accept PRICE_CHANGE_ASSUMED_AT_MIDNIGHT --accept CUSTOMERS_NARROWED_BY_IMPORTER \
  --from 2026-07-31 --to 2026-08-02 --measurements measurements.json
```

**This is the energy charge at the reference prices of the regulator, not the invoice of a supplier.**

- **Each assumption that decides a price is accepted by name.** Without `--accept`, the command refuses, and says
  what each one means. Accepting `CUSTOMERS_NARROWED_BY_IMPORTER` says that the customer has a communicating
  meter, injects nothing into the grid and takes no part in collective self-consumption.
- **Tempo** takes `--option TEMPO`, the colours with `--calendar`, and a third assumption,
  `TEMPO_NEW_PRICE_BEFORE_NEW_COLOUR`.
- **The result keeps the receipt.** `evidence.import` holds the selection, every finding of the import, the SHA-256 of the
  file, and the codes accepted. Keep the file too: the CRE replaces it under the same address.

## What the result can be trusted for

The total is exact **for the chosen plan, its assumptions and the accepted observations**. It is not
necessarily what the supplier bills.

- **Mirrors are refused by default.** A calendar day confirmed only by a mirror, that is a source that copies the
  announcements of another one, gives no price. `--accept-mirror` accepts such days. The result keeps this choice.
- **The result names what it was computed from.** `evidence`, in the output of `--json`, holds the hash of the
  plan, the contract, each calendar snapshot, the measurements and the resolved schedule, with the authority of
  each snapshot and the days left out. A version id alone would not show that a source corrected a price.
- **A replay needs the documents.** The hashes tell whether they are the same, they do not replace them: keep the
  documents with the result.

## No total rather than a guess

| Finding                                                                    | Reason                                                                                 |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `PRICE_MISSING`                                                            | The schedule has no price there, for example because a calendar value is not confirmed |
| `PRICE_NOT_CONFIRMED`                                                      | The price rests on a provisional or forecast index value                               |
| `MEASUREMENT_MISSING`, `MEASUREMENT_OVERLAP`, `MEASUREMENT_OUTSIDE_PERIOD` | The measurements do not match the period                                               |
| `MEASUREMENT_INVALID`                                                      | The list, a bound or a quantity cannot be read, or the quantity is negative            |
| `PRICE_CHANGES_INSIDE_MEASUREMENT`                                         | The price changes during one measurement, which does not say how its energy splits     |
| `ASSUMPTION_NOT_ACCEPTED`                                                  | The price rests on an assumption of the import that nobody accepted                    |
| `SCHEDULE_UNSUPPORTED`                                                     | The plan cannot be resolved, or its schedule prices injected energy                    |

Amounts are exact: rounding is a rule of a bill.

## Cases

Each file of [`cases/`](cases/) holds the input and a total computed by hand, whose calculation is in its
description. They do not depend on a language. `versionIds` are the plan versions behind each line,
`calendarValues` the observations behind its price, and the
bounds of a finding are compared as instants. Every document is synthetic, under CC0-1.0.
