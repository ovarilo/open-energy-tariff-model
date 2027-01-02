# EDF Tempo: from the published tariff to the price of each hour

Assessment of 2027-01-02 for
[#287](https://github.com/ovarilo/open-energy-tariff-model/issues/287): the residential Tempo option
of the regulated tariff, 6 to 36 kVA, on the mainland. The
[qualification record](../../conformance/qualifications/cre-trve/qualification.json) has the
mechanisms and their evidence, and [french-tariff-data.md](french-tariff-data.md) the quotes of the
rules. This page quotes no price.

## Result

| Question                                            | Answer                                                                                             |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Can the model express the tariff?                   | partly: prices, hours, days and dates yes; the conditions of some meter surcharges as text only (#138) |
| Does the resolver give the published prices?        | yes: each hour of three periods equals the CRE price, in an opt-in test                              |
| Can a resolution run offline from saved files?      | yes: `bun run tempo:schedule`                                                                       |
| Can it be proposed to a catalogue?                  | `NO_GO`: see [below](#ready-and-not-ready)                                                          |
| Does this repository calculate a consumption cost?  | no: [#298](https://github.com/ovarilo/open-energy-tariff-model/issues/298), once its place is decided |

## Prices

Who states what:

| Document                                                                                                                                 | What it gives                                                                              | Prices of           |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | ------------------- |
| [CRE history](https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/Option_Tempo.csv)                                         | the six energy prices and the yearly subscription, per power, without and with taxes        | the regulated tariff |
| Annex B of CRE deliberations [2026-06](https://www.cre.fr/fileadmin/Documents/Deliberations/2026/260114_2026-06_TRVE_2026_Annexe_B.pdf) and [2026-147](https://www.cre.fr/fileadmin/Documents/Deliberations/2026/260715_2026-147_TRVE_Annexe_B.pdf) | the schedules the CRE proposed for 1 February and 1 August 2026, without taxes, and the rules | the regulated tariff |
| [EDF grid](https://particulier.edf.fr/content/dam/2-Actifs/Documents/Offres/Grille_prix_Tarif_Bleu.pdf)                                     | what EDF charges since 1 August 2026, with taxes, subscription per month                    | the supplier        |

The CRE amounts are the reference of the regulated tariff, and the EDF grid is what the supplier
states to its customers. They were compared by hand on 2027-01-02:

- **Without taxes**, the CRE history and the two annexes have the same energy prices and
  subscriptions for both dates, for each power that the history lists.
- **Energy with taxes**: the price without taxes plus the excise duty, times 1.20 for VAT, gives the
  CRE amounts to their four decimals, and the EDF grid to its two decimals in cents. The excise duty is
  30.85 €/MWh in [deliberation 2026-06](https://www.cre.fr/fileadmin/Documents/Deliberations/2026/260114_2026-06_TRVE_2026.pdf)
  and 30.62 €/MWh in the EDF grid of August.
- **Subscription with taxes**: the formula found for Base
  ([french-tariff-data.md](french-tariff-data.md), section 2) gives the EDF amount to the cent for the
  eight powers. The CRE amount is higher, by a few cents a month at 6 kVA and more at higher powers.
  Use the EDF amount for what EDF charges.

Three traps for a reader of these files ([#300](https://github.com/ovarilo/open-energy-tariff-model/issues/300)):

- `Option_Tempo.csv` has no row for 24 kVA before 1 August 2026. The annex of January has one amount
  for 24 and 30 kVA, so the row is missing, not the tariff.
- EDF replaces its PDF under the same address. The file served on 2027-01-02 was modified on
  2026-12-29, and its hash is not that of 2026-11-30. The Tempo prices noted then are the same.
- The prices change inside a file that keeps its name. A plan needs the date and the hash of the file
  it was read from.

### Basis and scope

One plan has one tax basis: `TAX_EXCLUDED` from the amounts without taxes, or `TAX_INCLUDED`. The
prices cover the supply and the network in both, and the levies only with taxes. The yearly
surcharges, for a customer who injects electricity or has no communicating meter, are apart.

## Contract

- The subscribed power is one of 6, 9, 12, 15, 18, 24, 30 and 36 kVA. The energy prices do not depend
  on it, the subscription does. One plan holds one power, so a change of power is a change of plan, with
  one contract document that ends and one that starts.
- EDF asks for a communicating meter to subscribe to the option.
- A change of the regulated prices applies to contracts in progress. The hour is not stated: 00:00 in
  Paris is an [assumption](french-tariff-data.md#price-changes).
- **A contract that starts at 00:00 needs the colour of the day before**: its first six hours belong
  to that day. Case `contract-starts-after-a-red-day`.

## Colours

- RTE sets them, and the supplier tells the customer the day before. EDF says that it may be later in
  the day, and that the meter shows the colour of the next day at 20:00
  ([EDF, Tempo option](https://particulier.edf.fr/fr/accueil/gestion-contrat/options/tempo/details.html)).
- **The same page says that the information the meter shows prevails, whatever happens.** A price resolved from
  the colours of RTE is therefore not proof of what was billed, if the two ever differ. No document
  read says whether that has happened.
- Until a colour is confirmed, the day is a gap from 06:00 to 06:00. An `UNKNOWN` or `PROVISIONAL` day
  never gives a price, and never the blue one.
- A correction is a later snapshot. The earlier one is kept, and gives the earlier schedule again.

## Resolving from saved files

```sh
mise exec -- bun run tempo:schedule     # the synthetic example, its six prices
mise exec -- bun run tempo:schedule -- --plan plan.json --contract contract.json \
  --observations colours.json --from 2026-02-08 --to 2026-02-11 --json
```

It reads three OETM documents, and neither a clock, a network nor credentials. The same files give the
same schedule. It exits with 2 when a span has no price.

- **Plan.** Import one from a downloaded [CRE table](../sources/cre-trve.md) or from
  [Gladys](../sources/gladys.md), or write it from the grid. Real amounts stay out of this repository.
- **Contract.** The plan's `id` and the subscribed power. Keep it private.
- **Colours.** A snapshot of confirmed days. A [live provider](../tempo-live.md#providers) returns one:
  save `{ specVersion: '0.1', ...snapshot }` as JSON, and the live run can be replayed offline. The
  days of a mirror, such as Jour Tempo, have no price without `--accept-mirror`.

`--json` prints `{ inputs, schedule }`. The schedule names the colour of a day and not who stated it,
so `inputs` keeps the hash of each document, the sources used, whether a mirror was accepted, and the
days left out with the reason. Keep both together: two runs with the same hashes and the same policy
give the same schedule. These prices follow the published colours and the 00:00 assumption. They are
not proof of what EDF billed.

### Towards a consumption cost, without OCPI

The schedule is all that a calculation needs from OETM. For each measured interval `[start, end)`:

1. compare instants, not local times, which repeat in autumn;
2. take the schedule interval that contains it whole. An interval that crosses 06:00, 22:00 or a price
   change has two prices, and its energy cannot be shared between them without an estimate;
3. when it touches a gap, there is no cost for it, and no total for the period;
4. keep the `versionId` and the `calendarValue` of the schedule interval with the result, and the
   `inputs` they come from.

Amounts are not calculated here. The [consumption cost example](../../examples/consumption-cost/README.md#tempo)
does it, from synthetic prices.
[#315](https://github.com/ovarilo/open-energy-tariff-model/issues/315) is about the real CRE tables.

## What was checked

| Point                                                             | Evidence                                                                                                       |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Six prices, 06:00, 22:00 and midnight                             | `six-price-bands`                                                                                              |
| The night after a red day, in EDF's own example of a red Friday and a white Saturday | `night-after-a-red-day`                                                                     |
| Colour not published, published, then corrected; replay           | `before-the-announcement`, `after-the-announcement`, `colour-corrected`                                        |
| Start of a contract                                               | `contract-starts-after-a-red-day`                                                                              |
| Price change at midnight, days of 23 and 25 hours, provisional colour | pivot cases `tempo-day-start-and-version-change`, `tempo-23-hour-tariff-day`, `tempo-25-hour-tariff-day`, `provisional-observation` |
| Real prices, each hour of 13 days with their real colours, of a price change and of an autumn clock change | `bun run test:cre-source`, opt-in                                     |

The first four rows are the
[synthetic cases of the record](../../conformance/qualifications/cre-trve/manifest.json). Their
expected schedules were written from the rules above by a separate script, not by the resolver. The
opt-in test takes each expected hour and price from the CRE file, the clock and the colours, not from
the plan.

## Ready and not ready

These are two decisions, and neither gives the other.

**Local use.** Ready offline: with a grid, a contract and a snapshot of confirmed colours, the prices
are right for the periods checked. The CRE lets its documents be reproduced unaltered, and the
amounts are read on the user's machine, by the [importer](../sources/cre-trve.md). Not ready: RTE as a
live source, never run with real credentials
([#30](https://github.com/ovarilo/open-energy-tariff-model/issues/30)). The mirror works today
([tempo-live.md](../tempo-live.md)).

**Catalogue.** `NO_GO`. What is missing for a `GO`: the surcharges that are text only, the hour of a
price change, the network option behind the CRE subscription with taxes, what happens when the meter
and RTE differ, an import case that can be shared, and the right to adapt the CRE amounts. The opt-in
`test:cre-source` reads the real files, but they stay out of this repository.
