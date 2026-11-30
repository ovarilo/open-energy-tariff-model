# tariff-catalogue

| | |
|---|---|
| Source | https://github.com/cabberley/tariff-catalogue |
| Inspected SHA | `c006d7ddfa7ff86cf946732e71ffeb09d0a7b050` (commit date 2026-10-11) |
| Latest release / tag | None |
| Date inspected | 2026-11-30 |
| Software licence | MIT (`LICENSE`, GitHub SPDX `MIT`) |
| Dataset licence | Not stated. No data licence file, no licence/attribution field in the plan model. Harvested AU CDR data is stored in Cloudflare R2, not in git; git holds only one curated network tariff seed (`network/au/ergon/2026-27/east/RTOUE.yaml`) |

Data pipeline (GitHub Actions, no server) that harvests, archives, validates and publishes a static
catalogue for a Home Assistant integration. It does not define a schema: `docs/schema.md` is a copy
of tariff-core's ("Copied from tariff-core. Do not edit here", docs/schema.md:1). Depends on
tariff-core pinned to a git SHA (`pyproject.toml:11-12`). No root README; the design brief is
`.github/copilot-instructions.md`.

## Pipeline and versioning (evidence)

- Sources: AU CDR harvester (brands → plan list → details), curated network tariffs (YAML in git,
  human-reviewed), community plans (issue form → PR), formula templates (open PR #29, issue #12).
  copilot-instructions.md:24-73.
- Append-only archive: non-state/index paths are opened with `"xb"`; rewriting different bytes raises
  `ArchiveConflictError`. Only `state/*.json` and `index/**.json` are overwritable
  (archive.py:55-60, 114-132).
- Version storage key: `versions/{plan_id}/{content_hash}.json`; existing hash = "unchanged"
  (run.py:296-306). Hash/ID functions come from tariff-core.
- Index entries track `first_seen`, `last_seen`, `status: current|withdrawn`, `withdrawn_at`
  (run.py:118-122, 160-162, 324-333). A plan missing from the source listing is marked withdrawn,
  never deleted.
- Published layout: `dist/v1/plans/{plan_id}/index.json` (all versions with effective ranges) +
  `{version_hash}.json` (immutable full PlanVersion); `schema_version: "v1"` in every index
  (copilot-instructions.md:84-98; build.py:389-435). Per published version: `version_hash`,
  `effective_from`, `effective_to`, `first_seen` (= `source.retrieved_at`) (build.py:162-169).
- Community plans: only `source.type == community` with `confidence == unverified`, and `plan.id`
  must equal `version_id(plan)`; exactly one version per community `plan_id` ("Community plan IDs
  must be unique") (build.py:120-170).
- Dedup of broker-relabelled products by pricing hash → `equivalence_group`, `equivalent_count`
  (build.py:150-157; copilot-instructions.md:58).
- Synthetic bill checks against fixed load profiles flag anomalies and lower confidence
  (`check_version`, `lower_confidence`; run.py:294-295; copilot-instructions.md:75-82).

## Capability matrix

Model capabilities are those of tariff-core (see `tariff-core.md`); this table records what the
catalogue adds or how it uses them.

| Topic | Finding | Evidence |
|---|---|---|
| Supplier & offer identity | tariff-core `supplier` + namespaced `plan_id`; CDR brand id used as supplier id | run.py:324-333 |
| Public offers vs contracts | Public offers only; "No personal data", contracts live in HA | copilot-instructions.md:18, 116 |
| Immutable versions | Enforced at storage (append-only, conflict error) | archive.py:114-132 |
| Effective vs publication date | `effective_from/to` from the plan; `first_seen`/`last_seen` observation timestamps; no publisher announcement date | build.py:162-169; run.py:118-122 |
| Historical contracts | Not in scope (HA side) | — |
| History of offers | Built only from day-one archiving ("Only current plans are exposed by the AER") | copilot-instructions.md:57 |
| Fixed vs variable / dynamic | Formula templates (spot + adders + tax) planned, PR #29 open | formula/README.md; PR #29 |
| TOU / seasons / tiers / standing charges / export | As tariff-core | RTOUE.yaml:15-43 |
| Tempo/EJP-like calendars | Not supported (inherits tariff-core) | — |
| kVA subscribed power | Not supported | — |
| Taxes | tariff-core `tax`; CDR "GST convention stated in free text per field" noted as a quirk | copilot-instructions.md:58; RTOUE.yaml:9 |
| Network charges | Curated `kind: network` YAML per DNSP/year/zone/code, document watcher opens issues, human approval mandatory | network/README.md; network/sources.yaml; copilot-instructions.md:62-67 |
| Currency / precision / TZ | As tariff-core (Decimal strings, IANA tz) | RTOUE.yaml:8-11 |
| Missing / provisional | `confidence`, `partial` (published but excluded from comparisons), `finding_codes` | copilot-instructions.md:56; build.py:150-157 |
| Provenance | `source.url`, `retrieved_at`, `raw_sha256`; network YAML adds `table_reference`; raw responses archived (gzip, keyed by planId + lastUpdated + sha256) | RTOUE.yaml:44-48; copilot-instructions.md:53 |
| Import / export | Import: AU CDR (via tariff-core adapter), community YAML, network YAML. Export: static JSON catalogue. US URDB / UK Octopus harvesters listed as "later". No OCPI | copilot-instructions.md:24-29 |
| French tariffs | None | — |

Observed data quality: the only network seed has `pricing_model: bundled` on a `kind: network`
plan, `confidence: low` and the note "Seed example rates require verification" (RTOUE.yaml:2, 14, 49-51).

## Governance

Repository created 2026-10-09, last push 2026-10-11; 73 commits; contributors `Copilot` (48),
`cabberley` (25); 0 stars/forks. Open: PRs #29, #30, #32, issue #12 (formula templates), issue #25
"Harvest failure: au-cdr" (opened 2026-10-10, report shows 0 requests). Seven workflows incl. a
daily cron harvest (`23 17 * * *`) writing to R2 (harvest-au-cdr.yml:4-5, 35-39).
