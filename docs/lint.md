# Tariff plan linter

`lintTariffPlan(plan)` looks for likely mistakes in a tariff plan alone. It needs no period,
contract, calendar observation or public holiday list.

```ts
import { lintTariffPlan } from '@ovarilo/oetm';

for (const { code, path, detail } of lintTariffPlan(plan)) console.warn(code, path, detail);
```

It is advice from this implementation, not part of the specification. Each finding is a
`WARNING`; a plan with findings stays valid, and some findings are intended. The rules may change
in any release.

## Why it is not validation

A plan can hold two prices for the same moment, or none, and pass both the schema and the
`ETP-SEM` rules: RFC Section 7 gives such a plan a meaning, a gap in the resolved schedule. But
`resolvePlan` shows the gap only when the period meets it. A weekend price that overlaps the
peak price stays unseen from Monday to Friday, and in a Tempo plan a missing colour hides it.

Give the linter a plan that passes `validatePivotDocument` and `validatePivotSemantics`. Its
findings on another plan mean nothing.

## Rules

| Code                   | Warns of                                                                                                                                                                                     | Reported at                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `OVERLAPPING_ELEMENTS` | Elements of an `EXCLUSIVE` group with a price per kWh that can apply together, even at the same price                                                                                        | Each element that meets an earlier one |
| `UNPRICED_TIME`        | A moment no element of an `EXCLUSIVE` or `FIRST_MATCH` group prices; or, in a version whose energy is only in `SUM` groups or nowhere, a moment none of them prices                          | The group, or the version's groups     |
| `UNREACHABLE_ELEMENT`  | An element that earlier ones of a `FIRST_MATCH` group always mask, or whose conditions never hold together, such as a season outside the version's dates                                     | The element, or one of its prices      |
| `NEAR_ZERO_PRICE`      | A price per kWh that is not zero but closer to it than 0.0001 per kWh. The sign does not count: `-0.05` is not reported, `-0.00000001` is. Zero and unknown (`null`) prices are not reported | The price                              |
| `CHARGED_FEED_IN`      | A version whose feed-in prices charge the customer and never pay them. A price is what the customer pays (RFC Section 9.4), so a remuneration is negative                                    | The first positive price               |
| `VERSION_GAP`          | Dates between two versions that neither covers. ETP-SEM-006 allows them                                                                                                                      | `effective.from` of the later version  |
| `UNUSED_DECLARATION`   | A calendar or an option of the contract, one of their values, a contract time band or a public holiday calendar no element reads                                                             | The declaration                        |

`ENERGY` and `FEED_IN_ENERGY` prices are checked apart: a consumption price and a feed-in price for the
same moment do not overlap, and each dimension that a version prices has to cover every moment. A
version without feed-in prices is not reported. `CHARGED_FEED_IN` looks for a remuneration written
with the wrong sign; a two-way tariff, which charges some hours and pays others, is not reported.

The composition of a group says which overlaps are intended: `FIRST_MATCH` ranks its elements,
`SUM` adds them, and groups add up. Only `EXCLUSIVE` forbids them.

As in the resolver (RFC Section 7.2), an `EXCLUSIVE` or `FIRST_MATCH` group with an energy price
promises one for every moment, whatever the other groups give. A surcharge that applies only at times,
such as a weekend supplement on a base price, therefore belongs in a `SUM` group. Written as an
`EXCLUSIVE` group it is reported as `UNPRICED_TIME`, and `resolvePlan` leaves a gap where it does
not apply.

The resolver selects each dimension on its own. When an element holds an energy price and a
subscription, and earlier elements mask only one of them, `UNREACHABLE_ELEMENT` is reported at that
price rather than at the element.

The conditions of a `DEMAND` price choose the measurements that count (RFC Section 4.7.1), so they are
not checked: such an element is never reported as unreachable.

When every gap lasts one minute, the detail gives a hint: the source probably writes inclusive ends
(`06:30` to `09:29`, then `09:30`), while an OETM window excludes its end.

## Reading a finding

`detail` gives the hours concerned and the first example; `example` holds that moment as data.
The hours are those of all the cases together, so one of them may concern another day than the
example.

`example.date` is the civil date. A calendar value belongs to a tariff day, which may be the day
before: a Tempo day starts at 06:00, so an example at 00:00 on 1 January names the colour of 31
December. `example.calendarValues` gives both, by calendar: `{ tariffDay, value }`. To replay an
example with `resolvePlan`, give an observation for that `tariffDay`, not for `date`.

An example may never happen. Dates are real dates of the version, so a season and a day of the
week do meet. The plan does not say how the other inputs come together, and the linter takes them as
independent:

- a calendar value may occur on any day: a plan that leaves red Tempo Sundays unpriced is reported,
  although there are none;
- a public holiday may fall on any date, weekends included. RFC Section 4.6 shows how to write a
  holiday price that does not overlap the weekend price;
- the contract's off-peak windows, and those of each named band, may be anywhere in the day;
- a contract may have any age on any date of the version. A price stated for a term and not after it
  is reported as `UNPRICED_TIME`, which is right when the supplier has not published what follows.

## What it was measured on

On the 11,372 plans imported from open-energy-tariffs at `3d2dafd`
(`bun run test:open-energy-tariffs-release`), two rules reported something: 76 plans had a placeholder
price (`0.000001` or `0.00000001`), and three had one-minute holes. Both are corrected upstream:
no rule reports anything on the 18,827 plans at `3651175`. The first version leaves
out rules that report normal plans there: a zero price, no subscription, or two elements with the
same price.

On the 2,386 plans imported from the MyElectricalData catalogue on 2026-12-30
(`bun run test:myelectricaldata-release`), only `VERSION_GAP` reports something: 107 plans, from
four series of offers whose rows leave out one day to three months.
