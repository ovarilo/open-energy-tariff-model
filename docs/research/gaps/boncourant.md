# Boncourant: gaps against OETM 0.1

Machine-readable list: [boncourant.json](boncourant.json). Copy read: the household file of
2026-12-27, SHA-256 `a804b948…4c518`. Importer:
[`src/importers/boncourant/`](../../../src/importers/boncourant/), mapping in
[docs/sources/boncourant.md](../../sources/boncourant.md).

These gaps were found after the [consolidation](consolidated.md) of the first five importers and
are not part of it.

| Id | Title | Category | Severity |
| -- | ----- | -------- | -------- |
| BONCOURANT-GAP-001 | A price known only on the days it was read | schema-limitation | major |
| BONCOURANT-GAP-002 | Price type without a formula, a term or a reference | missing-source-data-or-licence | major |
| BONCOURANT-GAP-003 | Offers listed without an energy price | missing-source-data-or-licence | major |
| BONCOURANT-GAP-004 | No off-peak hours | missing-source-data-or-licence | minor |
| BONCOURANT-GAP-005 | No offer identifier and no source document | missing-source-data-or-licence | minor |
| BONCOURANT-GAP-006 | Scope of the reuse agreement | missing-source-data-or-licence | major |

## BONCOURANT-GAP-001: a price known only on the days it was read

The offer had each price on the day it was read. It changed on an unknown day in between; it may have started earlier and may still apply later.

Today: A version needs a first day and is either closed or open-ended (§4.3). The importer covers the readings only, spans two equal readings only when they are at most 10 days apart, leaves the other days without a version, and reports EFFECTIVE_DATES_FROM_READINGS, so every import is PARTIAL.

Impact: A comparison or survey source cannot give a LOSSLESS plan. A day after the last reading has no price.

Proposal: Consider a way to state that a version's bounds are observed, not published (§4.3, related to #94 and #95).

## BONCOURANT-GAP-002: price type without a formula, a term or a reference

An indexed price follows another tariff or a market; the label alone does not say how.

Today: The dated prices are carried. PRICE_TYPE_NOT_STATED or PRICE_EVOLUTION_NOT_CARRIED is reported.

Impact: The formula would need #140, but the source does not give one.

## BONCOURANT-GAP-003: offers listed without an energy price

The columns hold one price or a peak and off-peak pair; an offer with other bands has no cell for its prices.

Today: Refused as NO_ENERGY_PRICE when no reading has a price; a single unpriced reading becomes a null price, never zero (§9.4).

Impact: 1,202 of the 5,322 offers of that copy are refused.

## BONCOURANT-GAP-004: no off-peak hours

The hours belong to the delivery point.

Today: contractTimeBand conditions; the contract supplies the windows (§4.6). CONTRACT_TIME_BANDS is reported.

Impact: None on the plan; a schedule needs a contract.

## BONCOURANT-GAP-005: no offer identifier and no source document

An offer keeps one identity when it is renamed or revised.

Today: The plan id is built from the network, supplier, offer, option and power. A renamed offer becomes another plan.

Impact: A history breaks at each renaming; a price cannot be checked from the file alone.

## BONCOURANT-GAP-006: scope of the reuse agreement

The licence covers what the publisher may license; whether the agreement lets third parties republish the prices is not stated.

Today: licence etalab-2.0 with the attribution the publisher asks for, and a LICENSING finding REUSE_AGREEMENT_NOT_SEEN. No real row is committed.

Impact: No catalogue entry and no real fixture until the scope is confirmed.
