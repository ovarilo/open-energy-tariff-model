# tariff-core

| | |
|---|---|
| Source | https://github.com/cabberley/tariff-core |
| Inspected SHA | `28e9335d6dd9eecdf7fa384ceb9141db8d6a746d` (commit date 2026-10-10) |
| Latest release / tag | `2026.10.1` (2026-10-10); `CHANGELOG.md` calls it `0.1.0` |
| Date inspected | 2026-11-30 |
| Software licence | MIT (`LICENSE`, GitHub SPDX `MIT`) |
| Dataset licence | No dataset. Ships one fixture (`src/tariff_core/data/origin_ergon.json`) and 4 AU CDR fixtures under `tests/fixtures/plans/cdr/`; no licence or attribution is stated for them |

Pure Python library (no I/O) that defines the plan schema, parses and validates plans and bills
interval usage. `docs/schema.md` is declared the contract shared with `tariff-catalogue` and
`ha-energy-tariff` (schema.md:3-9). Units: electricity, gas and water.

## Model overview (evidence)

Core concepts table, schema.md:25-31:

```
| **Plan**              | A product a supplier offers            | Identity only |
| **PlanVersion**       | The plan's full pricing as of one effective date | **Never.** A price change creates a new version |
| **NetworkTariffVersion** | ... one regulatory year            | **Never** |
| **Contract**          | What one household is actually on      | Yes, but only by appending segments |
| **ContractSegment**   | `[from, to)` → a frozen copy of a PlanVersion, plus optional overrides | Never after creation |
```

Version identity, schema.md:47:

```
A version ID is `{plan_id}@{effective_from:YYYY-MM-DD}#{content_hash[:8]}`. `content_hash` is the
SHA-256 of the canonical JSON ... of the version **excluding** metadata fields (`id`, `retrieved_at`,
`source`, `confidence`).
```

Implementation, serialise.py:262-277:

```python
def content_hash(plan):
    content = to_dict(plan)
    for field in ("id", "source", "confidence"):
        content.pop(field, None)
    ...sha256(json.dumps(content, sort_keys=True, separators=(",", ":")))
def version_id(plan):
    return f"{plan.plan_id}@{plan.effective.from_.isoformat()}#{content_hash(plan)[:8]}"
```

All model types are `@dataclass(frozen=True, slots=True)` (models.py:133-325; contract.py:15-39).
`PlanVersion` fields: models.py:298-325. Contract: contract.py:25-52, schema.md:275-303.

## Capability matrix

| Topic | Finding | Evidence |
|---|---|---|
| Supplier & offer identity | `supplier {id,name}`, `plan_id` namespaced by source (`au:cdr:…`, `{country}:community:{slug}`, `user:{uuid4}`) | schema.md:39-45, 80; models.py:144-147 |
| Public offer vs subscribed contract | Yes: `PlanVersion` (offer) vs `Contract` with `segments[]` each embedding a full frozen plan + `catalogue_ref` | schema.md:25-33, 290-301; contract.py:25-39 |
| Immutable versions | By convention + frozen dataclasses + content-hash IDs. Not enforced by the library (no store); append-only storage is enforced in `tariff-catalogue` | schema.md:28; serialise.py:262-277 |
| Effective vs publication date | `effective {from,to}` half-open dates. No publication date; only `source.retrieved_at` (harvest time) | schema.md:95, 113; models.py:169-172, 195-202 |
| Historical contracts | `Contract.segments` `[from,to)`, `active_segment(when)`; bill engine splits long intervals at segment boundaries (test_bill.py:281) | contract.py:41-52; bill.py:461-468 |
| Fixed vs variable prices | Fixed `Decimal` rate, or `RateSource {entity, multiplier, adder, unit_scale}` resolved by the host | schema.md:185-195; models.py:224-229; bill.py:325-342 |
| Time-of-use | Named `schedules`: list of windows `{days, time:[HH:MM,HH:MM]}`, half-open, may wrap midnight; minute resolution | schema.md:103-107, 121-132 |
| Seasons | `seasons: {name: {from:"MM-DD", to:"MM-DD"}}`, may wrap year; `season` on any component | schema.md:99-102, 126-127; schedule.py:20-31 |
| External categorical calendars (Tempo/EJP) | Not supported. Day selectors are only `mon…sun / weekdays / weekends / all` + public holidays (`holidays.calendar`, `treatment`). Only workaround is a `RateSource` whose numeric price is resolved outside the plan by `resolver(entity, when)` | schema.md:94, 132; parse.py:220-241; bill.py:325-342 |
| Holidays | `treatment: none | as_weekend | own_schedule`; only `as_weekend` is implemented (python `holidays` lib, optional extra). `own_schedule` has no code path | models.py:122-125; schedule.py:34-63 |
| Dynamic market prices | Via `RateSource` (host resolves an entity, e.g. HA sensor) | schema.md:185-195 |
| Standing charges | `fixed` component, `unit: per_day|per_month|per_quarter|per_year`, `label: supply|metering|subscription|…` | schema.md:138-146; models.py:55-68 |
| Power-dependent (kVA subscribed) | Not supported as a dimension. `kVA` exists only as a demand-charge measure (`demand` component, per_kva_per_month) | schema.md:57, 197-212; models.py:78-86 |
| Consumption tiers | `blocks {period: day|billing_period|month|quarter|year, prorate, tiers[{up_to, rate}]}` | schema.md:163-168; models.py:205-215 |
| Taxes | `tax {inclusive: bool, rate}` at plan level ("informational") | schema.md:89-91; models.py:157-160 |
| Network charges | `kind: retail|network`, `pricing_model: pass_through|bundled`, `network_tariff_ref`; `stack: true` to add a usage component on top | schema.md:27-29, 96-97, 162; validate.py:46-54 |
| Import vs export | `direction: import|export`; export credits are negative rates | schema.md:153-154, 183 |
| Currency | `currency` ISO 4217 (validated as 3 ASCII letters only) | schema.md:88; validate.py:37-40 |
| Decimal precision | Decimal strings everywhere; parser rejects floats (`floating-point values are not allowed`); JSON parsed with `parse_float=Decimal`; bill total rounded `ROUND_HALF_UP` to 0.01 | schema.md:136; parse.py:113-114, 671; bill.py:710 |
| Time zones & DST | `timezone` IANA; all instants must be aware; evaluation converts to plan zone (`to_local`). `time_basis: market_standard` is parsed but never read by the engine | schema.md:92-93; schedule.py:11-17 |
| Missing / provisional data | `confidence: high|medium|low|unverified`, `partial`, `unmapped_features[]`, `notes[]`; `incentive` components informational only | schema.md:115-118, 225-227 |
| Provenance | `source {type, feed, url, retrieved_at, raw_sha256}`; no licence / attribution field | schema.md:109-114; models.py:195-202 |
| Import / export | Import: `adapters/cdr.py` (`from_cdr`, AU CDR electricity + gas). Export: canonical JSON (`dump_plan`), JSON Schema `jsonschema/plan.v1.json`. No OCPI | cdr.py:237-300; serialise.py:255-258 |
| French tariffs | None | — |

## Hypothesis "tariff-core provides a strong contract and versioning model"

Evidence for:
- Clear separation Plan / PlanVersion / Contract / ContractSegment, with "history is never rewritten" (schema.md:25-33).
- Content-addressed version ID with pinned hash tests: `test_canonical_hash_is_pinned_for_gas_fixture`, `test_hash_ignores_source_and_confidence_but_includes_plan_content`, `test_hash_changes_for_window_block_threshold_and_unit`, `test_hash_is_independent_of_input_mapping_order`, `test_version_id_uses_plan_date_and_hash_prefix` (test_serialise.py:55-139).
- Contract segments embed the full frozen plan, so they survive catalogue withdrawal (schema.md:301).
- Immutable dataclasses throughout; Decimal-only money.
- Schema change policy: additive = minor, breaking = `v2` + migration + parallel publishing (schema.md:319-323).

Evidence against:
- The published JSON Schema requires only `commodity` on `PlanVersion`; `id`, `plan_id`, `effective` are optional, and `Effective` has no required field (plan.v1.json `$defs`; models.py:298-325). Decimal fields are typed `string | integer` with no pattern.
- `validate_plan` implements only part of the 7 documented rules (schema.md:307-315): currency, timezone, pass_through/network_ref, finite decimals, export/demand only on electricity (validate.py:32-96). Not implemented: 168h coverage, window overlap, season coverage, version-ID-hash match, derived-quantity cycles, holiday calendar validity.
- `content_hash` covers `effective` (incl. `effective.to`), `notes`, `display_name`, `partial` (serialise.py:196-230, 262-268). Closing a version (setting `effective.to`) or editing a note yields a new hash and a new version ID, so a "version" is not stable across closing.
- Contract: `overrides` are parsed and stored but never applied anywhere outside parse.py/contract.py. `active_segment` returns the first match; no check for overlapping or gapped segments (contract.py:41-52). When no segment matches, the bill engine silently falls back to the top-level plan (bill.py:461-468). Only the plan has a JSON Schema; no contract schema.
- No publication / announcement date, no supersession link between versions; ordering relies on `effective.from`.
- Maturity: repository created 2026-10-08, last push 2026-10-10; 30 commits, contributors `Copilot` (29) and `cabberley` (18); 0 stars/forks; all 17 issues/PRs closed (sequenced "Issue N" PRs). `tests/golden/` holds only `.gitkeep`. schema.md:11: "Project and package names are working names and may change before first release." Tag `2026.10.1` vs CHANGELOG `0.1.0`; the sibling catalogue pins a git SHA rather than a release.

## Governance

Single maintainer, AI-assisted (Copilot-authored PRs), 3 days of activity, no external issues. CI workflows in `.github/workflows/` (4 files), PyPI trusted publishing mentioned in CHANGELOG.
