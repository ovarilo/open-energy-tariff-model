# 0015. A reference consumption-cost consumer outside the core

## Status

Accepted (experimental phase), 2027-01-02. Issue #296.

## Context

The first outcome of the roadmap is a reproducible answer to "what did this consumption cost?", for a Base, a
Tempo and then an EJP contract ([#288](https://github.com/ovarilo/open-energy-tariff-model/issues/288)). Nobody
can tell today whether a resolved schedule is enough to compute it: no consumer of the schedule multiplies its
prices by measured quantities, except through an OCPI export that not every schedule allows.

OETM computes no amount (RFC §1.2), and the architecture leaves rating to other systems. That separation is what
lets a schedule serve several of them. A calculation added to the resolver or to the package would blur it, and
would soon be asked for taxes, proration and invoices.

## Decision

1. **The calculation is an example, in `examples/consumption-cost/`.** It is a consumer of OETM that happens to live
   in this repository. It is not part of the specification, and the `@ovarilo/oetm` package does not ship it. The
   core, `src/` and the RFC still compute no amount.
2. **The dependency goes one way.** The example imports the public API (`src/index.ts`) and nothing else of `src/`;
   nothing in `src/` imports the example. A test checks both. If the example needs something that the public API
   or the schedule does not give, that is a finding about OETM, to be settled in its own issue.
3. **Its input is a resolved schedule and measured energy.** The schedule is the OETM document (RFC §7.5). The
   measurements are quantities in kWh, as decimal strings, each over a span between two instants. How they were
   read from a meter, corrected or completed is outside the example.
4. **Its output is a cost breakdown.** One line per measurement gives the quantity, the price, the amount, the
   plan versions and the calendar or index observations behind the price. The total comes with the currency, the
   tax basis and the price scope of the schedule. Amounts are exact and not rounded: rounding is a rule of a bill.
5. **It gives a total only when everything is known.** Any of these gives no total, and a finding for each span
   concerned:
   - a part of the period without a measurement, or measurements that overlap or leave the period;
   - a gap in the schedule, such as a missing Tempo colour;
   - a price that is provisional or forecast;
   - a negative or unreadable quantity;
   - a schedule of injected energy.

   A caller who wants the other days asks for a period without the refused one.

6. **A measurement is never split by guesswork.** One that spans several intervals of the schedule is accepted when
   they all have the same price, whatever the load was inside it. When the price changes inside it, it is refused.
   Sharing it in proportion to time would be an estimate: it can be added later as an explicit choice, with a
   result labelled as estimated.
7. **Quantities per tariff band are not accepted yet.** The reading of a register does not say which version of a
   price, or which days, its energy belongs to. This needs its own design, with #132.
8. **Fixed charges are listed, not computed.** The subscriptions and power charges of the schedule are copied next to
   the total, with their period, and never added to it.
9. **The result is not a bill.** Invoicing, payments, tax calculation, settlement and meter integration stay outside
   this repository. The result says that it covers the energy charge only.
10. **Its cases are independent of the language.** Each one is a set of JSON documents with a total computed by hand.
    They live with the example and are not conformance cases of OETM: an implementation of OETM does not
    have to compute a cost.

## Who does what

| Responsibility         | Where                                                                       |
| ---------------------- | --------------------------------------------------------------------------- |
| Tariff representation  | `spec/`, `src/domain`                                                       |
| Price resolution       | `src/resolution`                                                            |
| Consumption rating     | Consumers. `examples/consumption-cost/` is a reference one, for energy only |
| Measurement            | The meter and the systems that read it                                      |
| Billing and settlement | The billing system                                                          |

## Alternatives considered

- **A module of `src/`.** It would ship with the package and be read as a feature of OETM. Every later request for a
  bill would have a place to go.
- **A separate package in this repository.** The boundary would be as clear, but it asks for a name, a version and a
  release process before anyone has used it. The one-way dependency keeps this open.
- **A separate repository.** It would prove the independence best. It would also split each change of the schedule in
  two pull requests, at the time when the calculation is meant to show what the schedule lacks.
- **Relying on an OCPI rating engine only.** An export needs a VAT rate and refuses several valid schedules. The
  first users want the cost of a household, not of a charging session.
- **A total for the known days.** It is easily read as the cost of the whole period.

## Consequences

- The guardrail in `AGENTS.md` becomes more precise: no amount in `src/`, and no billing anywhere.
- The example can move to a package or a repository of its own without a change to the core.
- A daily reading is enough for a contract with a single price, but not for one whose price changes within the day.
- The real cost of a contract with fixed charges needs another decision, once the energy part has been checked
  against known cases.
