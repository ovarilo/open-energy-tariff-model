# 0004. Importer policy for an unstated time zone, currency or price basis

## Status

Proposed, 2026-12-20. Issue #141.

## Context

Every ETP 0.1 plan needs a `timeZone`, a `currency` and a `priceBasis` (RFC Sections 3.4, 9.1
and 9.3). Several sources do not state them, and the Phase B importers each handled that their own
way (cluster ETP-NEXT-027 of `docs/research/gaps/consolidated.md`, design questions 3 and 4):

- EnergieID's contract importer followed upstream's `Contract.timezone` default of UTC, with an
  `ASSUMPTION`; its tariff importer requires a caller zone (`TIME_ZONE_REQUIRED`).
- BO4E and open-energy-tariffs refuse without a caller option, then report `CALLER_TIME_ZONE` and
  `CALLER_PRICE_BASIS` (BO4E, `LOSSLESS` possible) or `PRICE_BASIS_FROM_CALLER` (open-energy-
  tariffs, never better than `PARTIAL`).
- EnergieID reads `TAX_EXCLUDED` from upstream's separate Tax model (`PRICE_BASIS_FROM_MODEL`) and
  Gladys v2 reads `TAX_INCLUDED` from Gladys' documented TTC-only rule (`PRICE_BASIS_ASSUMED`).
- tariff-core refuses with codes derived from field names (`MISSING_TIMEZONE`, `MISSING_CURRENCY`,
  `MISSING_TAX_BASIS`).

RFC Section 3.4 says a consumer MUST refuse a document whose zone it does not know rather than fall
back to UTC. Section 9.3 forbids relabelling a basis but says nothing about one inferred from the
source format. Section 12.3 says an assumption that changes a price SHOULD make the result
`PARTIAL`, without saying which assumptions do.

## Decision

For each of `timeZone`, `currency` and `priceBasis`, an importer takes the value from the first of
these that applies, and reports it with the shared code:

1. **Stated by the input document**: no finding.
2. **Fixed by the format's own documentation** (Gladys keeps TTC prices only; EnergieID prices
   exclude the taxes its separate Tax model adds; a format that only knows EUR): `ASSUMPTION`
   `TIME_ZONE_FROM_FORMAT`, `CURRENCY_FROM_FORMAT` or `PRICE_BASIS_FROM_FORMAT`, whose detail cites
   the rule. A default value of an upstream library (EnergieID's UTC) is not such a rule: it says
   what the library does when the data is missing, not what the data is.
3. **Supplied by the caller**, through an import option: `ASSUMPTION` `TIME_ZONE_FROM_CALLER`,
   `CURRENCY_FROM_CALLER` or `PRICE_BASIS_FROM_CALLER`.
4. Otherwise the import is refused: `UNSUPPORTED`, `MISSING_DATA` `TIME_ZONE_NOT_STATED`,
   `CURRENCY_NOT_STATED` or `PRICE_BASIS_NOT_STATED`.

When the document states a value and the caller supplies another, the import is refused with the
`*_CONFLICT` code (`MISSING_DATA`): neither silently wins.

None of these assumptions changes a price in the sense of Section 12.3: the value is the caller's
or the format's statement, not a guess by the importer, so they never lower a status on their own.
A validity sentinel read as an open bound (BO4E `9999-12-31`, a missing open-energy-tariffs
`validFrom`) does not either. The codes live in `src/domain/stated-context.ts`.

## Alternatives considered

- **Treat a caller value as price-setting (`PARTIAL`).** Rejected: the caller who states the basis
  knows it better than the importer; a `PARTIAL` that every such import gets tells a consumer
  nothing.
- **Accept an upstream library default as "known".** Rejected: it contradicts Section 3.4, and UTC
  is wrong for every EnergieID tariff, which are Belgian.
- **Never infer from the format.** Rejected: Gladys and EnergieID document their basis precisely;
  refusing would force every caller to restate a fact the format fixes.

## Consequences

- Breaking for reports: EnergieID's contract importer refuses a contract without a `timezone`
  unless the caller passes one; the BO4E, EnergieID, Gladys and tariff-core codes are renamed;
  open-energy-tariffs can report `LOSSLESS` with a caller basis.
- A new importer applies the same order and codes; reviews check against this list.
- No RFC change: the policy stays within Sections 3.4, 9.3 and 12.3. If a later revision makes the
  Section 12.3 SHOULD a MUST, this ADR is revisited.
