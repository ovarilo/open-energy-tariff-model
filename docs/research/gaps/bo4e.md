# BO4E and hupe1980/mako: OETM 0.1 gaps

Found while writing `src/importers/bo4e/` (issue #65) against BO4E-Schemas
`v202607.1.0` (`fb4a8ab`), mako `v0.53.0` (`8ddaf4f`) and billing `v0.20.0`
(`3ffc604`). The machine-readable list, with full evidence URLs, is
[bo4e.json](bo4e.json); the mapping is in
[docs/sources/bo4e.md](../../sources/bo4e.md). Gap fixtures live in
`fixtures/sources/bo4e/gaps/`: they are source documents the importer refuses,
imports with losses or reads under an assumption, not OETM documents and not
conformance cases.

## Major

**BO4E-GAP-001 — Switch times carry a fixed UTC offset** (upstream ambiguity).
`Umschaltzeit.umschaltzeit` is `format: time`, which JSON Schema reads as
RFC 3339 full-time with a required offset (`com/Umschaltzeit.json:53`; the gated
test shows `06:00:00` fails the schema). German switching times are legal local
time, so `06:00:00+01:00` read literally is 07:00 in summer. OETM windows are wall
clock (§3.3); the importer reads the offset time as wall clock and reports a
price-affecting `ASSUMPTION`, so every BO4E time-of-use tariff imports PARTIAL.
No OETM change proposed; BO4E should say which reading it means.

**BO4E-GAP-002 — No public-holiday condition** (missing pivot concept).
`Wiederholungstyp.FEIERTAGS` plus a free-text `feiertagskalender`. OETM has no
holiday condition and no precedence inside an EXCLUSIVE group; a holiday
calendar reference would work but needs snapshots of a computed calendar, the
design §4.6 rejected for weekdays. Proposed: a `holidays` condition naming a
published calendar (ISO 3166-2 subdivision), resolved from the date. Fixture:
`gaps/tarif-feiertage.json` (refused, `PUBLIC_HOLIDAY_DAY_TYPE`).

**BO4E-GAP-003 — `WERKTAGS` is ambiguous** (upstream ambiguity). BO4E groups
"several weekdays" without listing them; a German Werktag legally includes
Saturday. `daysOfWeek` can express either reading, so the importer refuses
(`AMBIGUOUS_WORKING_DAYS`) rather than guess. Fixture: `gaps/tarif-werktags.json`.

**BO4E-GAP-004 — No recurring seasonal condition** (missing pivot concept).
BO4E seasons are named by a free-text `saisonprofil`; mako's `seasonal_prices`
are month bands chosen by the month of the billing period's first day. OETM
versions are one-off date ranges. Proposed: a `monthsOfYear` condition (or
recurring local date ranges). The importer refuses multi-season schemes
(`SEASONAL_SWITCHING`) and carries mako seasonal prices as null.

**BO4E-GAP-005 — Tiers selected by annual consumption** (missing pivot
concept). billingd selects one Preisstaffel by the contract's
`jahresverbrauch_kwh`; BO4E's own `staffelgrenzeBis` text says both
"exclusive" and "(inclusive)". OETM has neither tiers nor that contract
quantity. The importer carries the price as null (`CONSUMPTION_TIERS`), so
resolution reports `UNKNOWN_PRICE` instead of tier 1 (the overcharge billingd's
own comment warns about). Proposed: a contract annual-consumption parameter and
a tier condition with a stated boundary rule. Fixture:
`gaps/mako-product-block-tiers.json`.

**BO4E-GAP-006 — Demand charges** (missing pivot concept). `LEISTUNGSPREIS` and
mako's `leistungspreis_strom_ct_per_kw_month` (RLM). Annex C reserves `DEMAND`
and `CAPACITY`; 0.1 rejects them. Dropped with `POWER_BASED_CHARGE`. Proposed:
promote `DEMAND`/`CAPACITY` with the measurement interval and billing period.
Without it professional RLM tariffs cannot be carried.

**BO4E-GAP-007 — Supplier-only prices** (missing pivot concept). A mako product
holds the supplier's share; billingd adds grid charges, concession levy and
electricity tax from other inputs. `priceBasis` speaks of taxes only, so
`TAX_EXCLUDED` 0.32 EUR/kWh reads as the full net price. Every mako import
reports `MISSING_DATA`. Proposed: a plan-level price scope (`SUPPLY_ONLY` /
`ALL_IN`) next to `priceBasis` (§9.3).

**BO4E-GAP-008 — No zone and no tax basis in standard BO4E** (missing source
data). Neither appears on any price or tariff object. The importer refuses
without `options.timeZone` and `options.priceBasis` and records the supplied
values as `ASSUMPTION`.

**BO4E-GAP-013 — Dynamic tariffs** (missing pivot concept).
`Tarif.dynamischePreispositionQuelle` refers to a `DynamischePreisposition` COM
that v202607.1.0 does not define; mako prices § 41a EnWG tariffs from EPEX
day-ahead (`dyn_source`) or an index (`indexed_price`). Annex D reserves
`PriceIndex`. Refused (`DYNAMIC_TARIFF`), or carried as a null price for
`indexed_price`. Proposed: specify `PriceIndex`.

## Minor

**BO4E-GAP-009 — mako's dialect** (upstream ambiguity): string decimals off the
BO4E schema, unit-less cent prices whose unit depends on the envelope
`category`, mako-only types in a `ZusatzAttribut`. Representable with a
dedicated reader (`mako-productd-product/v0.53`); a generic BO4E reader would be
off by a factor of 100.

**BO4E-GAP-010 — JSON-number decimals** (schema limitation): the producer's
scale is lost on parsing (`31.870` → `31.87`); reported once per import as
`DECIMAL_FROM_JSON_NUMBER`. Affects content identity, not price values.
Fixture: `gaps/preis-trailing-zero.json` (imports `LOSSLESS` with that
assumption; the price reads `0.3187`).

**BO4E-GAP-011 — Regions** (missing pivot concept): a plan cannot record where
it applies. One `Regionspreis` imports PARTIAL, several are refused. Proposed:
an informative applicability block. Fixture: `gaps/tarif-two-regions.json`
(refused, `MULTIPLE_REGIONS`).

**BO4E-GAP-012 — Relative modifiers** (missing pivot concept):
`RelativePreisposition` multiplies another position (0.8 = −20 %); also
`tarifAufAbschlaege`. Carried before the factor, reported PARTIAL; the importer
does not flatten them.

**BO4E-GAP-014 — Provisional prices** (missing pivot concept):
`Preisstatus.VORLAEUFIG` has no OETM marker; carried as final, `UNMAPPED_FIELD`.
Proposed: a price or version status mirroring §6 observation statuses.

**BO4E-GAP-015 — Register-billed HT/NT** (insufficient normative spec): mako
bills HT/NT from meter register quantities; OETM's `contractTimeBand` needs
windows in the contract, without which resolution yields
`MISSING_CONTRACT_PARAMETER`. Same pattern as gladys' HP/HC. Proposed: say in
§4.6 that a band may be priced from register quantities.

**BO4E-GAP-016 — Quarterly fees and several standing charges** (schema
limitation), closed in `0.1.0-alpha.3` (#136): `QUARTAL` and `HALBJAHR` are
`QUARTER` and `HALF_YEAR`; metering and billing fees per period become extra
SUBSCRIPTION groups with an `ASSUMPTION`. Fixture:
`tarifpreisblatt-messpreis-quartal.synthetic.json`.

**BO4E-GAP-017 — No licence file** in BO4E-Schemas (`pyproject.toml` says
MIT): the schemas are not vendored, and the schema check is opt-in.

**BO4E-GAP-018 — Grid price sheets** (missing pivot concept): a plan has no
role per component, so it cannot say which charges are the supplier's and which
the grid operator's. `Preisblatt*` objects are refused
(`BO4E_OBJECT_NOT_IMPORTED`); a mako product is PARTIAL because billingd adds
grid charges from other inputs.

**BO4E-GAP-019 — Contracts** (missing pivot concept): `Vertrag` and mako
`VERTRAG` prices are one customer's terms and price; a 0.1 Contract carries
only resolution parameters. Refused (`BO4E_OBJECT_NOT_IMPORTED`,
`CONTRACT_PRICE`).

**BO4E-GAP-020 — Gas, heat, feed-in** (missing pivot concept): the 0.1 ENERGY
dimension is withdrawn electricity. `FEED_IN_ENERGY` exists since
`0.1.0-alpha.3` (#137), but the importer does not read `EINSP` or mako
`EINSPEISUNG` products yet. Every non-`STROM` tariff is refused
(`NOT_AN_ELECTRICITY_TARIFF`).
