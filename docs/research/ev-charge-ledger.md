# Research: EV Charge Ledger (pricing oracle for OCPI tariffs)

- Source: https://github.com/juherr/ev-charge-ledger (default branch `main`)
- Inspected SHA: `6d0b4233e842482411a32f7763a1c6ff4b32d6ef` (2026-11-10, "Merge pull request #161"),
  from a fresh shallow clone. The local clone at `~/Projects/juherr.dev/ev-charge-ledger` was not
  used: it is dirty, sits on `feat/licensing-strategy` (gone upstream), and its HEAD `115ed81`
  differs from `origin/main`.
- Date: 2026-11-30
- Licence: dual, `AGPL-3.0-or-later OR LicenseRef-Commercial` (`LICENSE:1-17`). The GitHub API
  answers `NOASSERTION` because of the dual licence.
- Pricing engine: crate `ocpi-tariffs` pinned `=0.51.0` (`Cargo.toml:21`, `Cargo.lock:1725-1728`).
  Its source was read from `~/.cargo/registry/src/index.crates.io-*/ocpi-tariffs-0.51.0/`.
  Paths below with a `crate:` prefix point there.

All other paths are relative to the Ledger repository root.

## Summary of integration consequences

1. **Restrictions are checked only at the start of each charging period.** Periods are never
   split at restriction boundaries. An estimate built from aggregate metrics (`elapsed_time_hours`
   plus `energy_kwh`) is a single period, so the whole session gets the band that is active at its
   start. HP/HC and Tempo therefore need a `charge_curve` whose intervals are cut at every band
   boundary and at local midnight. Boundaries are computed in the request `timezone`.
2. **Only one tariff is used per session.** The engine picks the first tariff in array order whose
   `start_date_time`/`end_date_time` window contains the session **start**. Later tariffs are never
   used for later periods, so sending one tariff per Tempo colour cannot switch colour
   mid-session. To vary by day, put elements with `start_date`/`end_date` restrictions inside a
   single tariff.
3. **Within the chosen tariff, the first active element wins, per dimension**, so element order
   matters.
4. **A period that no element matches is silently priced at zero.** There is no error and no
   warning. If no period is priced at all, the request still returns 200 with `total: null`.
5. **The timezone comes from the request, never from the tariff.** Currency is required in the
   request and is not checked against the tariff's `currency`.
6. **The response has no per-period breakdown.** It gives totals, plus per-dimension totals inside
   `estimated_cdr` when the version is 2.2.1.

## 1. `POST /api/v1/prices/estimate`

### Wiring

- Route: `crates/adapter-http/src/lib.rs:32`. It is nested under `/api/v1`, wrapped by
  `require_api_bearer` (`lib.rs:113-116`) and is one of the routes demo tokens may call
  (`lib.rs:29-38`).
- Handler: `crates/adapter-http/src/handlers/price.rs:84-103`. The steps are:
  1. parse the body;
  2. `resolve_tariff_source`, which applies demo caps and expands a stored revision into an inline
     override;
  3. convert the DTO;
  4. call `evcl_core::session_price::price_estimate`.
- Core: `crates/core/src/session_price.rs:119-181` builds an *estimated CDR*, then prices it with
  `price_cdr` (`crates/core/src/price.rs:55-119`) using `TariffSource::Override`.

### Request schema

Defined by the DTO `EstimatePriceBody` (`crates/adapter-http/src/dto.rs:210-231`) and checked in
`dto.rs:233-331` and `session_price.rs:119-181`. The OpenAPI schema is at `openapi.yaml:1153-1194`.

| Field | Type | Required | Notes |
|---|---|---|---|
| `start_date_time` | string, RFC 3339 | yes | Any offset is accepted and converted to UTC (`session_price.rs:476-480`). |
| `currency` | string | yes | Exactly 3 ASCII uppercase letters (`session_price.rs:467-474`). It is not compared with the tariff's currency (no such check exists in the crate). |
| `tariff_source` | `"override"` \| `"revision"` | yes | Estimate accepts only `override` once revisions have been expanded (`dto.rs:314-323`). `revision` is rewritten to `override` beforehand (`price.rs:187-227`). |
| `tariffs` | array of objects | yes, non-empty, with `override` | Raw OCPI tariff JSON, passed through as-is (`dto.rs:237-241`, `325-331`). Must be absent with `revision` (`price.rs:210-214`). |
| `tariff_revision_id` | UUID string | with `revision` only | Needs a database and a caller scoped to the owning party, otherwise 404 (`price.rs:216-222`). Refused for demo tokens (`price.rs:202-208`). |
| `ocpi_version` | `"2.1.1"` \| `"2.2.1"` | no, default `"2.2.1"` | `detect` is refused for estimate (`dto.rs:291-312`). |
| `timezone` | IANA name | no | Defaults to the `DEFAULT_TIMEZONE` env var, itself `Europe/Paris` by default (`dto.rs:245-246`, `bin/api/src/config.rs:86-87`). An unknown name returns 400 `invalid_timezone` (`dto.rs:87-91`). |
| `elapsed_time_hours` | number > 0 | yes unless `charge_curve` is given | (`session_price.rs:150-156`) |
| `energy_kwh` | number >= 0 | yes unless `charge_curve` is given | (`session_price.rs:157-158`) |
| `charge_curve` | array, at least one item | no | See below. |

`charge_curve[i]` (`dto.rs:225-231`, `session_price.rs:283-350`):

- `duration_hours` is a number, required, > 0, and must round to at least 1 second
  (`session_price.rs:300-315`).
- `energy_kwh` is a number, required, >= 0. It is the **energy delivered in this interval**, not a
  cumulative value (`session_price.rs:316-318`, `322`, `345`).
- `power_kw` is an optional number >= 0. It is only accepted with `ocpi_version` 2.2.1 and returns
  400 with 2.1.1 (`session_price.rs:325-333`). It is emitted as `MAX_POWER` and `MIN_POWER`
  dimensions (`session_price.rs:352-368`).
- `current_a` is optional and emitted as `MAX_CURRENT` and `MIN_CURRENT`.
- The curve has **no timestamps**. Each period's `start_date_time` is the request
  `start_date_time` plus the sum of the earlier durations, at 1-second resolution
  (`session_price.rs:292-347`).
- Each interval becomes one OCPI charging period, with an `ENERGY` dimension (the interval's
  energy) and a `TIME` dimension (its `duration_hours`) (`session_price.rs:321-323`).
- The session end is the start plus the total duration (`session_price.rs:162`).
- If `elapsed_time_hours` or `energy_kwh` is also sent, it must match the curve total within 0.001
  (`session_price.rs:375-403`).

Without a curve, the CDR gets **one** period covering the whole session
(`session_price.rs:267-275`).

#### Inline tariffs, versions and linting

- Each tariff object is built with `tariff::build(doc, version)` and its schema warnings are
  **discarded** with `.ignore_warnings()` (`crates/core/src/price.rs:74-85`, line 81).
- Hard parse failures of the tariff or CDR are returned as 422 errors:
  - `invalid_tariff` or `invalid_cdr` (`crates/core/src/price.rs:56-59`, `79-80`;
    `crates/adapter-http/src/error.rs:200-207`);
  - `pricing_failed`, when the crate returns an error. The message has the form
    `"<warning> (at <json path>)"` (`crates/core/src/price.rs:91-98`, `error.rs:224-228`).
- Pricing warnings (as opposed to tariff-schema warnings) are returned in `warnings[]` with
  `code: "pricing_warning"` (`crates/core/src/price.rs:105-106`).
- Versions: inline tariffs must be in the version given by `ocpi_version` (2.1.1 or 2.2.1). The
  crate normalises everything to its 2.2.1 model (`crate: src/price.rs:766-806`).
- A separate lint step is available: `POST /api/v1/tariffs/validate` with body
  `{ "tariff": {...}, "ocpi_version": "detect"|"2.1.1"|"2.2.1" }` (`dto.rs:342-365`). It answers
  `{ "ocpi_version", "valid": true, "warnings": [{code, message, path}] }`, where `code` is
  `schema_warning` or `lint_warning`. `valid` is always `true`; problems appear only as warnings
  (`crates/core/src/lint.rs:23-53`). An unparseable tariff returns 422 `invalid_tariff`.
- The fixtures show what a 2.2.1 tariff carries: `country_code`, `party_id`, `id`, `currency`,
  `elements` and `last_updated` (`fixtures/tariff_receiver_v221.json`). Issue #108 (open) records
  that 2.2.1 pricing requires these extra fields.

#### Error envelope

Every error has the form `{"error": {"code": "<code>", "message": "<text>", "details": []}}`
(`error.rs:37-40`, `245-253`).

| Status | Code | Raised for |
|---|---|---|
| 400 | `invalid_json` | Malformed JSON (`dto.rs:18-26`). |
| 400 | `invalid_request` | Wrong shape or a failed field check. |
| 400 | `invalid_timezone` | Unknown timezone name. |
| 422 | `invalid_tariff`, `invalid_cdr`, `pricing_failed` | Parse or pricing failures. |
| 401 | | Bad or missing Bearer token, when authentication is enabled. |
| 403 | `forbidden` | Demo caps exceeded (`price.rs:147-154`). |

### Timezone handling

- The OCPI tariff has no timezone field. The engine receives the request `timezone`
  (`crates/core/src/price.rs:91`).
- The crate converts each period start to local time, local date and local weekday in that zone,
  then evaluates `start_time`/`end_time`, `start_date`/`end_date` and `day_of_week` against it
  (`crate: src/price.rs:153-201`, `crate: src/price/tariff.rs:383-403`).

### Response

The response type is `SessionPriceResponse` (`crates/core/src/session_price.rs:61-69`, filled at
`183-207`):

```text
{
  ocpi_version: "2.1.1"|"2.2.1",
  total: { excl_vat: "<4dp string>", incl_vat: "<4dp string>"|null } | null,
  report: { ocpi_version, timezone, total_cost: <same as total> },
  warnings: [ { code, message, path } ],
  estimated_cdr: { ...the generated CDR, with calculated amounts written back... },
  differences: [ { field, cdr, calculated, difference } ]
}
```

- `total` comes from the crate's `report.total_cost.calculated`, rendered as decimal strings with
  4 decimal places (`crates/core/src/price.rs:103`, `crates/core/src/money.rs:10-27`).
- `report` holds only these three keys (`crates/core/src/price.rs:136-147`). **There is no
  per-period cost breakdown.**
- With 2.2.1, `estimated_cdr` carries the totals that were computed, as objects of the form
  `{excl_vat, incl_vat?}` with JSON numbers rather than strings (`crates/core/src/price.rs:166-202`,
  `348-366`):
  - `total_cost`;
  - `total_energy_cost`;
  - `total_fixed_cost`;
  - `total_time_cost`;
  - `total_parking_cost`, which is filled from the crate's idle cost.

  With 2.1.1, only `total_cost` is filled, as a plain number.
- `differences` lists each field whose computed value differs from the placeholder in the
  estimated CDR. The placeholder `total_cost` is 0 (`session_price.rs:240`, `257`), so a priced
  estimate always contains a `total_cost` entry.
- VAT (`crate: src/price.rs:598-614`):

  | Tariff `vat` | `incl_vat` |
  |---|---|
  | provided | `excl_vat` with that VAT applied |
  | absent (2.2.1, `NotProvided`) | equals `excl_vat` |
  | unknown origin, as with 2.1.1 tariffs | `null` |

### Authentication

Bearer authentication applies to `/api/v1/*` (`crates/adapter-http/src/auth.rs:56-96`):

- **Off** when neither `API_TOKEN` nor a token store (which needs a database) is configured. Every
  request then passes and runs as super-admin (`auth.rs:70-75`,
  `crates/adapter-http/src/handlers/auth_ctx.rs`).
- With `API_TOKEN` set, send `Authorization: Bearer <API_TOKEN>`, which runs as super-admin.
- Tenant tokens are issued by `POST /api/v1/admin/tenants/{id}/tokens` and need a database.
- Demo tokens come from `POST /api/v1/demo/token` when `DEMO_ENABLED` is set. They are capped by
  default at 3 tariffs, 24 curve intervals and 10 requests per minute
  (`bin/api/src/config.rs:126-157`).

### Example pair

The request is taken verbatim from the test
`crates/adapter-http/tests/api.rs:186-201` (`price_estimate_defaults_to_v221`), with tariff
`fixtures/tariff_receiver_v221.json` (ENERGY 0.25 EUR/kWh, `vat` 20).

```json
{
  "start_date_time": "2026-07-09T10:00:00Z",
  "elapsed_time_hours": 1,
  "energy_kwh": 10,
  "currency": "EUR",
  "tariff_source": "override",
  "tariffs": [{
    "country_code": "FR", "party_id": "ABC", "id": "standard-ac-2026", "currency": "EUR",
    "elements": [{ "price_components": [{ "type": "ENERGY", "price": 0.25, "vat": 20.0, "step_size": 1 }] }],
    "last_updated": "2026-07-08T12:00:00Z"
  }],
  "timezone": "Europe/Paris"
}
```

The test asserts only `200`, `ocpi_version == "2.2.1"` and that `estimated_cdr.end_date_time` is a
string. The response below is **derived from the code, not captured**: neither the repository nor
its docs contain a full estimate response. The amounts are worked out by hand
(10 kWh × 0.25 = 2.5; plus 20 % VAT = 3.0).

```json
{
  "ocpi_version": "2.2.1",
  "total": { "excl_vat": "2.5000", "incl_vat": "3.0000" },
  "report": { "ocpi_version": "2.2.1", "timezone": "Europe/Paris",
              "total_cost": { "excl_vat": "2.5000", "incl_vat": "3.0000" } },
  "warnings": [],
  "estimated_cdr": {
    "country_code": "FR", "party_id": "EVL", "id": "estimated-session", "session_id": "estimated-session",
    "currency": "EUR",
    "start_date_time": "2026-07-09T10:00:00+00:00", "end_date_time": "2026-07-09T11:00:00+00:00",
    "charging_periods": [{ "start_date_time": "2026-07-09T10:00:00+00:00",
      "dimensions": [{ "type": "ENERGY", "volume": 10 }, { "type": "TIME", "volume": 1 }] }],
    "total_cost": { "excl_vat": 2.5, "incl_vat": 3 },
    "total_energy_cost": { "excl_vat": 2.5, "incl_vat": 3 },
    "total_energy": 10, "total_time": 1,
    "...": "placeholder cdr_token / cdr_location / auth_method (session_price.rs:504-550)"
  },
  "differences": [
    { "field": "total_cost", "cdr": { "excl_vat": "0.0000", "incl_vat": null },
      "calculated": { "excl_vat": "2.5000", "incl_vat": "3.0000" }, "difference": { "excl_vat": "2.5000", "incl_vat": null } },
    { "field": "total_energy_cost", "cdr": null, "calculated": { "excl_vat": "2.5000", "incl_vat": "3.0000" }, "difference": null }
  ]
}
```

The CDR timestamps are produced by `to_rfc3339()`, hence the `+00:00` offset
(`session_price.rs:226-227`).

The charge-curve form of the request is in `crates/adapter-http/tests/api.rs:204-229` and
`docs/guides/pricing.md:166-186`.

## 2. How the Ledger uses `ocpi-tariffs` 0.51.0

### Crate functions called

| Ledger location | Crate functions |
|---|---|
| `crates/core/src/price.rs:56-98` | `json::parse_object`, `cdr::build` / `cdr::infer_version` / `cdr::build_versioned`, `tariff::build(...).ignore_warnings()`, `price::TariffSource::{UseCdr, Override}`, `cdr::price(&cdr, source, tz)`. |
| `crates/core/src/lint.rs:24-43` | `tariff::build`, `tariff::infer_version`, `tariff::lint`. |
| `crates/core/src/warnings.rs` | Flattens `warning::Set` into DTOs. |
| `crates/core/src/explain.rs` | Explain feature (not read in detail). |

### Algorithm, as read from the crate source

1. **Tariff selection.** `tariff::find_first_active(tariffs, cdr.start_date_time)` returns the
   first tariff in array order where `start_date_time <= session start < end_date_time`. A missing
   bound counts as open (`crate: src/price/tariff.rs:186-194`, `486-494`; called at
   `crate: src/price.rs:855-859`).
   - Only the session **start** is compared. A session that starts inside the window and ends after
     `end_date_time` is still priced entirely with that tariff.
   - Only one tariff is ever used.
2. **No active tariff.** The crate bails with `Warning::NoValidTariff`
   (`crate: src/price.rs:858`), which the Ledger maps to `CoreError::PricingFailed`
   (`crates/core/src/price.rs:91-98`). The client receives
   **HTTP 422 `pricing_failed`** with the message
   `"No valid tariff has been found in the list of provided tariffs (at $)"`
   (`crate: src/price.rs:412-414`). This covers a session that lies outside the tariff's
   `start_date_time`/`end_date_time` window.
3. **Period normalisation.** Each period ends where the next one starts; the last ends at the CDR
   end. Local time is derived from the request timezone (`crate: src/price.rs:931-995`). Periods
   are **not** split at restriction boundaries.
4. **Element matching per period** (`crate: src/price/tariff.rs:139-185`, `249-260`,
   `383-403`):
   - Every restriction is evaluated against the period's **start snapshot**, using local
     time/date/weekday plus the cumulative kWh and duration at that point.
   - `start_time` is inclusive and `end_time` exclusive. When `end_time < start_time`, the range
     wraps over midnight (`WrappingTime`, `tariff.rs:275-292`).
   - `start_date` is inclusive and `end_date` exclusive.
   - `day_of_week` is matched against the local weekday (`tariff.rs:336-340`).
   - Power and current restrictions are matched against the period's MAX/MIN dimensions.
   - For each dimension (ENERGY, FLAT, TIME, PARKING_TIME), the **first** active element that has
     a component for that dimension provides the price.
5. **No element matches a period, or a dimension.** The component stays `None`
   (`tariff.rs:139-185`). `Dimension::cost()` then returns `None` (`crate: src/price.rs:598-602`).
   The fold over periods treats `None` as 0 (`crate: src/price.rs:1303-1363`), and so does
   `TotalCosts::total()` (`1275-1299`).
   - **The unmatched period contributes nothing, silently.** `calculate_billed` and
     `generate_report` emit no warning for volume without a price; the only billing warnings come
     from step sizes (`crate: src/price.rs:1144-1160`).
   - If no period anywhere has a price, `total` is `null` and the status is still **200**.
     `estimated_cdr.total_cost` keeps its placeholder 0, because `sync_required_price` returns early
     on `None` (`crates/core/src/price.rs:208-219`).
   - `min_price` and `max_price` clamping only applies when a total exists
     (`crate: src/price.rs:891-910`).
6. **Reservation elements** are skipped, with a warning (`crate: src/price.rs:872-877`).

## 3. Running the Ledger locally

- **Stack:** Rust (edition 2021, MSRV 1.96, stable toolchain: `Cargo.toml:12-13`,
  `rust-toolchain.toml`) with Axum. PostgreSQL is optional.
- **No compose file** exists in the repository, and no Docker image or binary is published:
  GitHub releases v0.1.0 and v0.2.0 carry no image, and the workflows push nothing.
- **Services:** none are needed for the stateless pricing, lint and explain routes
  (`docs/getting-started/installation.md:11-12`). PostgreSQL is needed only for
  `tariff_source=revision`, tariff storage and tenants. Migrations are embedded and run at startup
  when `DATABASE_URL` is set (`bin/api/src/main.rs:203-215`).

### Fastest path to a running instance

From a clone of the repository, with no database and no token, so authentication is passthrough:

```bash
cargo run -p ev-charge-ledger     # listens on 0.0.0.0:8080 (PORT, default 8080: config.rs:78-81)
curl -sS http://localhost:8080/health
curl -sS -X POST http://localhost:8080/api/v1/prices/estimate \
  -H 'Content-Type: application/json' -d @estimate.json
```

### Docker alternative

`docs/getting-started/installation.md:43-51`:

```bash
docker build -t ev-charge-ledger:dev .
docker run -e PORT=8080 -p 8080:8080 ev-charge-ledger:dev
```

- The build pulls two images: `rust:1-slim-bookworm` (build stage) and `debian:bookworm-slim`
  (runtime). See `Dockerfile`.
- The build compiles about 374 locked crates (`Cargo.lock`) in release mode. Build time was not
  measured. Expect a full cold Rust release build, cached afterwards by the `cargo fetch` layer.

### Environment variables that matter

They are read in `bin/api/src/config.rs:77-157`.

| Variable | Default | Effect |
|---|---|---|
| `PORT` | 8080 (the image sets 10000) | Listening port. |
| `DEFAULT_TIMEZONE` | `Europe/Paris` | Timezone when the request has none. |
| `API_TOKEN` | unset | When set, requires `Authorization: Bearer <API_TOKEN>`. |
| `DATABASE_URL` | unset | Enables persistence and runs migrations. |
| `MAX_PAYLOAD_BYTES` | 1 MiB | Request size cap. |
| `RATE_LIMIT_IP_PER_MINUTE` | 120 | Pre-authentication limiter (see below). |
| `RATE_LIMIT_API_PER_MINUTE` | 60 | Applies per tenant. |
| `DEMO_ENABLED` | off | Demo token minting. |

Rate limiting does not get in the way of a local run:

- The pre-authentication IP limiter **fails open** when the client IP cannot be resolved. With the
  default `CLIENT_IP_SOURCE=CfConnectingIp`, the header is absent on local calls
  (`crates/adapter-http/src/rate_limit.rs:155-189`).
- The per-tenant API limiter exempts super-admin calls and calls with authentication disabled
  (`rate_limit.rs:208-214`).
- Setting any `RATE_LIMIT_*` variable to `0` disables that limiter (`rate_limit.rs:115-135`).

### Hosted instance

`https://tariff.ocpi.tech` is named in `.claude/skills/price-meter/price_meter.py:13`.
`render.yaml:38-39` sets `DEMO_ENABLED=1`, so a demo token from `POST /api/v1/demo/token` could
price inline tariffs without a build, within the demo caps (3 tariffs, 24 curve intervals,
10 requests per minute). Do not use it for CI.

### Without a server

- `evcl_core::session_price::price_estimate(EstimatePriceRequest)` is a pure, synchronous function
  (`crates/core/src/session_price.rs:119`). A Rust test in the Ledger workspace can call it
  directly, as the crate's own unit tests do (`session_price.rs:556+`).
- The HTTP tests run the router in process, with no socket:
  `cargo test -p evcl-http --test api` (`crates/adapter-http/tests/api.rs:43-61`).
- There is no CLI binary for pricing a file. The only external harness is the Python
  `.claude/skills/price-meter/price_meter.py`, which calls a running instance over HTTP.

## 4. Existing fixtures and tests with OCPI tariffs

| Path | Content |
|---|---|
| `fixtures/tariff_v211.json`, `fixtures/cdr_embedded_v211.json` | 2.1.1 tariff and CDR, which contain `start_time`/`end_time` restrictions (found by grep, not analysed). The CDR test totals 34.4334 (`crates/adapter-http/tests/api.rs:116-138`). |
| `fixtures/tariff_receiver_v221.json` | 2.2.1, a single ENERGY component at 0.25 with `vat` 20. |
| `fixtures/tariff_v221_power_tier.json` | 2.2.1, two elements with `min_power` / `max_power` 22 kW. Used with a charge curve at `crates/adapter-http/tests/api.rs:204-229`. |
| `fixtures/invalid_tariff.json`, `fixtures/invalid_cdr.json` | Negative cases. |
| `.claude/skills/price-meter/fixtures/tariff_hphc.json` | HP/HC, winter and summer. **This is a proprietary input format, not OCPI**: `ENERGY_MWH` components and recurring `--MM-DD` dates. `price_meter.py` converts it to OCPI 2.1.1 (`price_meter.py:147-232`). It is a useful model of how to expand HP/HC into dated restrictions. |

Coverage gaps:

- There is no `day_of_week` fixture in the Ledger.
- No Ledger test prices with **more than one** tariff in `tariffs`.
- For more restriction cases, the crate's own tests can be read:
  `crate: src/price/test_real_world.rs`, `test_periods.rs`,
  `test_current_and_power_restrictions.rs`.

Related open Ledger issues:

- #106: `charge_curve` cannot express PARKING_TIME.
- #108: estimate in 2.2.1 so that VAT works natively.
- #109: warn on non-monotonic meter values.

## Appendix: OCPI Server

Inspected `origin/main` `8c9e716`. The local clone is 135 commits behind and dirty.

`juherr/ocpi-server` is a Spring Boot and MongoDB OCPI gateway. It stores tariffs, in the 2.2.1
model, and exchanges them with partners. It serves **only 2.1.1** endpoints for now:

- tariff controllers: `TariffCpoV211Controller` and `TariffEmspV211Controller`;
- 2.2.1 endpoints tracked in ocpi-server #285 (`README.md:30-35` on `origin/main`).

Its code and docs contain no reference to the Ledger and no pricing call. The two projects share
only a project-board convention (`docs/project-board.md:5`). The Ledger has its own OCPI 2.2.1
tariff receiver and sender endpoints, backed by its database (`crates/adapter-http/src/lib.rs`,
the `/ocpi/...` routes). It is not fed by ocpi-server.
