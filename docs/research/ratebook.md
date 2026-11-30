# ratebook

| | |
|---|---|
| Source | https://github.com/cbetz/ratebook |
| Inspected SHA | `d6acd29dafadcb51d5786ee7b6aa350dd2646780` (commit date 2026-07-01) |
| Latest release / tag | `v0.2.0` (2026-07-01), `v0.1.0` (2026-06-27) |
| Date inspected | 2026-11-30 |
| Software licence | Apache-2.0 (`LICENSE`, GitHub SPDX `Apache-2.0`) |
| Dataset licence | CC0-1.0 (`LICENSE-DATA`, `packages/ratebook-data/LICENSE-DATA`); seed derived from US URDB (CC0) |

US-only uv workspace: `ratebook` (Python engine, schema v0), `ratebook-ts` (TypeScript port held to
the Python engine by shared JSON vectors), `ratebook-data` (URDB loader, LLM PDF extraction, golden
set), `ratebook-mcp` (MCP server: `lookup_tariff`, `estimate_bill`, `compare_plans`,
`best_charge_window`, server.py:20-73), `ratebook-homeassistant`. README status: "pre-release".
Engine cross-validated against NREL PySAM.

## Model (evidence)

`packages/ratebook/src/ratebook/schema.py`, `SCHEMA_VERSION = 0` (line 37). Frozen slotted
dataclasses with hand-written `to_json`/`from_json`; malformed structure raises at construction
(lines 1-19). Shape mirrors URDB / PySAM `ur_ec_tou_mat`:

```python
class Tariff:                       # schema.py:522-534
    energy: EnergyRateStructure     # periods[] -> tiers[]{rate, adj, max, max_unit, sell}
    schedule: Schedule              # weekday/weekend 12x24 matrices of period indices
    identity: TariffIdentity
    effective_range: EffectiveRange # start, end, superseded_at, scheduled_end
    fixed_charges, min_charge, unsupported, metering, source_documents, provenance
```

`EffectiveRange` (schema.py:419-445) is the only versioning construct: one `Tariff` per file, no
version ID, no plan/version split, no content hash of the tariff (only an optional
`provenance.snapshot_sha256` and `source_documents[].sha256`).

## Capability matrix

| Topic | Finding | Evidence |
|---|---|---|
| Supplier & offer identity | `utility_id` (name), `eiaid`, `jurisdiction`, `plan_code`, `plan_name`, `sector`, `is_default_plan`, `tariff_type: bundled|delivery_only|supply_only` | schema.py:382-416 |
| Public offers vs contracts | Public tariffs only; no contract / customer model | — |
| Immutable versions | Value objects are frozen; no version identity or archive | schema.py:522 |
| Effective vs publication date | `effective_range {start, end, superseded_at, scheduled_end}`; `provenance.urdb_latest_update`, `last_verified`; `source_documents[].fetched_at` | schema.py:419-516 |
| Historical contracts | Not supported | — |
| Fixed vs variable | Fixed Decimal rates only (`rate` + `adj`) | schema.py:174-191 |
| Time-of-use | 12 (months) × 24 (hours) matrices, weekday/weekend; hourly resolution, no sub-hour windows | schema.py:280-305 |
| Seasons | Implicit via month rows of the matrices | schema.py:280-287 |
| Tempo/EJP day colours | Not supported. `DayType` is only `weekday|weekend`; holidays are a closed list of 12 named US holidays with `holiday_policy: unknown|as_weekend|as_weekday` | schema.py:68-109 |
| Dynamic market prices | Not supported (`SourceType.DYNAMIC_ENDPOINT` exists only as a source-document type) | schema.py:135-140 |
| Standing charges | `FixedCharge {amount, unit: "$/month"|"$/day"}`, `MinCharge` ($/month, $/day, $/year) | schema.py:43-51, 340-363 |
| kVA subscribed power | Not supported; `kWh/kVA` only as a demand-normalised tier-max unit, which the engine refuses | schema.py:54-65 |
| Consumption tiers | Yes, per period, strictly increasing `max`, units `kWh` or `kWh daily` priceable | schema.py:213-246 |
| Demand / riders / net metering | Carried as `UnsupportedFeature` markers; demand and riders make `estimate_bill` refuse | schema.py:143-168 |
| Taxes | No tax field | — |
| Network charges | Only `tariff_type` (bundled / delivery_only / supply_only); audited files fold "supply + delivery + riders" into one rate | schema.py:128-132; dataset/README.md |
| Import vs export | `EnergyTier.sell` carried "for provenance but not priced in v0"; `metering` enum (net_metering, net_billing, …) | schema.py:120-126, 174-187 |
| Currency | No currency field; units are literally `"$/month"`, `"$/day"` (USD implied) | schema.py:43-51 |
| Decimal precision | Decimal end to end; serialised as strings preserving scale; floats tolerated on input via `Decimal(str(v))` | money.py:3, 20-41 |
| Time zones & DST | No timezone field. `BillingWindow.hours = days * 24`, hourly usage arrays must match that length: 23/25-hour DST days are not modelled | engine.py:70-95, 400-404 |
| Missing / provisional | `provenance.confidence`, manifest `confidence: high|medium|low`, `note`; unpriceable features explicit | schema.py:491-516; dataset/manifest.json |
| Provenance | Rich `SourceDocument {url, role, source_type, sha256, fetched_at, http_status, content_type, fetch_method, revision_token, locator}`; URDB label | schema.py:448-488 |
| Import / export | Import: URDB bulk CSV (`urdb.py`, `ratebook-data urdb` → DuckDB), LLM extraction from utility PDFs. Export: canonical JSON, MCP tools, HA sensor (evcc-compatible price shape). No OCPI | README; ROADMAP.md |
| French tariffs | None (US only, 68 tariffs, ~38 utilities, 26 states + DC) | dataset/README.md |

Dataset example (`tariffs/pge-e-1.json`): `effective_range.start: "2026-03-01"`, two
`source_documents` (rate sheet PDF + index page, `fetched_at: "2026-07-01"`, `sha256: null`),
`provenance.last_verified: "2026-07-01"`, tiers in `kWh daily`.

## Governance

Created 2026-06-25, last commit 2026-07-01 (no activity for 5 months at inspection); 36 commits, single
contributor `cbetz`; 1 star, 1 fork; 0 issues/PRs. Has CONTRIBUTING, CODE_OF_CONDUCT, SECURITY,
CITATION.cff, issue templates, 3 CI workflows. Roadmap M2 ("monthly versioned dataset releases",
freshness crawler) not delivered at this SHA.
