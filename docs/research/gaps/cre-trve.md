# CRE regulated tariffs: gaps against OETM 0.1

Machine-readable list: [cre-trve.json](cre-trve.json). Copy read: `Option_Base.csv`, SHA-256
`29e972a3…9ee3a`. Importer: [`src/importers/cre-trve/`](../../../src/importers/cre-trve/), mapping in
[docs/sources/cre-trve.md](../../sources/cre-trve.md).

These gaps were found after the [consolidation](consolidated.md) of the first five importers and
are not part of it.

| Id | Title | Category | Severity |
| -- | ----- | -------- | -------- |
| CRE-TRVE-GAP-001 | Surcharges and a price version that the files leave out | missing-source-data-or-licence | major |
| CRE-TRVE-GAP-002 | Hour of a price change | missing-source-data-or-licence | minor |
| CRE-TRVE-GAP-003 | Basis of the amounts including tax | missing-source-data-or-licence | minor |
| CRE-TRVE-GAP-004 | Right to republish converted amounts | missing-source-data-or-licence | major |

## CRE-TRVE-GAP-001: surcharges and a price version that the files leave out

The amounts of the files are complete only for a customer whom none of these rules concerns.

Today: The plan requires COMMUNICATING_METER and excludes GRID_INJECTION. Collective self-consumption has no criterion type, so it is an OTHER criterion, which a program cannot decide. CUSTOMERS_NARROWED_BY_IMPORTER is reported and the import is PARTIAL. applicability holds for the whole plan, so it also leaves these customers out of the versions older than the surcharges.

Impact: A program cannot fully decide who may hold the plan. No price is wrong.

Proposal: A criterion type for collective self-consumption (#138, #257).

## CRE-TRVE-GAP-002: hour of a price change

The price changes at some instant of the first day, or of the Tempo day that starts on it.

Today: The dates are kept, which means 00:00 in Paris (§8.1). PRICE_CHANGE_ASSUMED_AT_MIDNIGHT says that this is an assumption, and the import is PARTIAL.

Impact: None for Base beyond the hours of the change day. It matters most for Tempo between 00:00 and 06:00.

## CRE-TRVE-GAP-003: basis of the amounts including tax

One of the levies depends on the network option of the customer, so one amount including tax cannot be exact for all.

Today: The amount is carried as published. A note of the plan says that it differs slightly from what EDF states. No vatRatePercent is written, since the files give none.

Impact: A yearly difference of about 0.5 EUR with the subscription of EDF. The amounts excluding tax have none.

## CRE-TRVE-GAP-004: right to republish converted amounts

A plan restructures the table: dates, decimal separator and layout.

Today: licence names these terms, and a LICENSING finding ADAPTED_REUSE_NOT_ESTABLISHED says what is open. No real row is committed.

Impact: No catalogue entry and no import case on the real file until the CRE answers (#257). A local calculation does not wait for it.
