# open-energy-tariffs

| | |
|---|---|
| Source | https://github.com/botts7/open-energy-tariffs |
| Inspected SHA | `0fcb9f16a30ea615f375c310240c412683f3d084` (commit date 2026-11-25) |
| Latest release / tag | None |
| Date inspected | 2026-11-30 |
| Software licence | MIT text in `LICENSE`, but GitHub reports `NOASSERTION` because a data note is appended to it (LICENSE:23-28) |
| Dataset licence | Per entry, in `meta.license` (`CC0-1.0` / `CC-BY-4.0` / `other`). Community data CC0-1.0; imported data keeps the source's terms (LICENSING.md §1-2). French entries: `license: "other"` + note "Licence Ouverte / Etalab 2.0" |

Community, geography-organised JSON database of electricity tariff *structures* (README: "5,281 plans
across 52 countries"; 10,886 JSON files under `tariffs/` at this SHA, 9,868 of them AU), plus importers
(Node .mjs), a JS SDK and a static Leaflet coverage/comparison map. Built first for a Wallbox HA add-on.

Licence inconsistency: LICENSE:25-26 says "AER generic-plan data is CC BY 4.0", while LICENSING.md §7
and the schema (`if source == cdr then license == other`, tariff.schema.json:67-73) say it is *not*
CC BY 4.0.

## Model (evidence)

`schema/v1/tariff.schema.json` (draft-07). Top level is `{meta, tariff}` with
`additionalProperties: false` (lines 7-8). `tariff` (lines 76-153):

```json
"kind": { "enum": ["flat", "tou"] },
"validFrom": { "type": "string", "format": "date", "description": "... Omit = always." },
"supply": { "required": ["daily"], "properties": { "daily": { "type": "number", "minimum": 0 } } },
"import": { "$ref": "#/$defs/rateStructure" }, "export": { "$ref": "#/$defs/rateStructure" },
```

`rateStructure` = `flatRate` or `bands[{id, name, role, rate, seasonRates, tiers}]` + `schedule[]`
of intervals `{days: all|weekday|weekend|[mon..sun], from: "HH:MM", to: "HH:MM", band}`
(lines 157-228). `role` enum: `peak|shoulder|offpeak|night|controlled` (line 175).

Versioning: ARCHITECTURE.md:80-83 decides "current tariff at top level plus an optional `history[]`
of prior `{ validFrom, validTo, tariff }` snapshots", and the SDK implements
`resolveEffective(entry, at)` (packages/sdk-js/index.mjs:31-38). But `history` is not a property of
the v1 schema, whose top level is closed (tariff.schema.json:7-8, 9-153), and `scripts/validate.mjs`
validates every file against that schema with Ajv (validate.mjs:24-27). No file under `tariffs/`
contains `"history"`. So history is documented, but the shipped schema rejects it and no data uses it.

## Capability matrix

| Topic | Finding | Evidence |
|---|---|---|
| Supplier & offer identity | `meta.id` slug `country-region-distributor-provider-planslug`; `provider`, `distributor`, `plan`; `sourceId` (e.g. CDR planId) | schema:16-31, 48 |
| Public offers vs contracts | Public offers only; user plans stay local in the consuming app | README "Two-tier model" |
| Immutable versions | No. One mutable file per plan, overwritten on refresh; `updated` = last verified date | schema:50; ARCHITECTURE.md:89-92 |
| Effective vs publication date | `tariff.validFrom` only (no `validTo` in schema); `meta.updated` (verification), `meta.sourceUpdated` (source last-modified) | schema:49-50, 83 |
| Historical contracts | Not supported | — |
| Fixed vs variable | Fixed numbers only; dynamic providers "not stored — consumed live from the user's HA price entity" | LICENSING.md §2 |
| Time-of-use | Interval schedule, minute resolution, wrap midnight, `24:00` allowed | schema:208-227 |
| Seasons | `seasons[{id,name,from,to}]` by 0-indexed month (month granularity only) + `band.seasonRates` | schema:111-125, 180-184 |
| Tempo/EJP day colours | Not supported. ARCHITECTURE.md:126: "Day-type / colour days (e.g. FR EDF Tempo: blue/white/red) — future — needs a day-type dimension …; the colour is announced daily (a live signal)". CRE importer: "Tempo … is skipped" | ARCHITECTURE.md:126; importers/cre-fr/README.md |
| Dynamic market prices | Not stored | LICENSING.md §2 |
| Standing charges | `supply.daily` only (per-day number) | schema:84-90 |
| kVA subscribed power | Not a field; encoded as separate plans, kVA only in `id`/`plan` name (`tarif-bleu-hp-hc-6-kva`) | tariffs/FR/national/edf/*.json |
| Consumption tiers | `band.tiers[{upTo, rate}]` marked "RESERVED (v1.1)" | schema:185-197 |
| Demand charges | `tariff.demand[]` "RESERVED (v1.1)" | schema:126-139 |
| Taxes | No tax field; inclusion depends on source (FR uses TTC) | cre-fr/README.md |
| Network charges | `distributor` as identity only; no separate network component | schema:29 |
| Import vs export | `import` / `export` rate structures; `controlledLoad[]` | schema:91-110 |
| Currency | `meta.currency` ISO 4217 | schema:32 |
| Decimal precision | JSON numbers (floats), `minimum: 0` (no negative prices); importers use `Number()` and `round(n, 5)` | schema:89, 106, 162, 178; importers/_lib/canonical.mjs:55-77 |
| Time zones & DST | `meta.timezone` IANA, times are local wall-clock; no DST rule stated | schema:5, 34 |
| Missing / provisional | `verified` (default false), `verifiedAgainst`, `notes`; README warns rates "may be out of date or wrong" | schema:51-53 |
| Provenance & licensing | `source` enum `manual|cdr|urdb|provider|other`, `sourceUrl`, `license`, `contributor`; CI enforces licence rules (no `octopus`, cdr ⇒ other) | schema:35-47, 67-73; LICENSING.md checklist |
| Import / export | Importers: AU CDR, US URDB, UK Octopus (on-device only), FR CRE, CH ElCom, DK Energinet, TW Taipower, CSV, plus statistical sources (Eurostat, CBS-NL, SSB-NO, StatFi, Statice). Export: compiled `dist/canonical/tariffs.<CC>.json`, `index.json`, Wallbox adapter (24h band arrays). No OCPI | `importers/`; README "Layout" |
| French tariffs | Yes: 14 EDF Tarif Bleu files (Base 3/6/9/12/15 kVA; HP/HC 3/6/9/12/15/18/24/30/36 kVA). Importer README says "13 plans" | tariffs/FR/national/edf/ |

## French import details (importers/cre-fr)

- Source: CRE "historique des tarifs réglementés de vente" CSV on data.gouv.fr (cre-fr/README.md).
- Only current rows (empty `DATE_FIN`) are kept, latest per subscribed power: CRE history is discarded.
- Annual fixed part converted to `supply.daily = round(fixe / 365)` (5 dp) (map.mjs:65); `validFrom` = `DATE_DEBUT` (map.mjs:77).
- Rates are TTC (tax included); there is no tax field to say so.
- HC windows default to national `22:00–06:00` (not in CRE file; Enedis sets them per connection).
- Example (`tarif-bleu-hp-hc-6-kva.json`): `bands: [{id:"hp", rate:0.2142, role:"peak"}, {id:"hc", rate:0.1589, role:"offpeak"}]`, `supply.daily: 0.52278`, `validFrom: "2026-08-01"`, `updated: "2026-11-20"`, `verified: false`.

## Governance

Created 2026-06-21, last push 2026-11-25; 303 commits by `botts7` + 2 by `github-actions[bot]`;
0 stars/forks; 82 issues/PRs total. Nine workflows (validate, build, Pages). Maturity doc in
`docs/MATURITY.md`; schema SemVer by path (`schema/v1/`, `meta.schemaVersion: "1"`, ARCHITECTURE.md:107-108).
