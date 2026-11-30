# Live Tempo observations

Status: M0.1, experimental. This page describes how live Tempo colours reach the OCPI projection:
the observation model, the providers, the cache and the `tempo:live` command.

## Setup

No account or key is needed: the default provider reads the public
[Jour Tempo](https://jourtempo.fr) API.

```sh
mise exec -- bun run tempo:live -- --accept-mirror   # project the last 7 confirmed days
JOURTEMPO_LIVE=1 mise exec -- bun run test:jourtempo  # gated live suite
```

`bun run demo` and `bun run test` stay offline.

## RTE setup

`--provider rte` reads RTE's own Tempo API, which needs credentials:

1. Create an account on [RTE Data](https://data.rte-france.com).
2. Create an application (« Créer une application »): it gets a client id and a client secret.
3. Subscribe the application to the « Tempo Like Supply Contract » API (« Abonnez-vous à
   l'API »). Without the subscription, every call answers 403.
4. Export the credentials in your shell, never in a file of the repository:

```sh
export RTE_CLIENT_ID=… RTE_CLIENT_SECRET=…
mise exec -- bun run tempo:live -- --provider rte
mise exec -- bun run tempo:live -- --provider rte,jourtempo --accept-mirror --interval 900
mise exec -- bun run test:rte   # gated live suite, sets RTE_LIVE=1
```

When either variable is unset or empty, `tempo:live --provider rte` names it and exits 64
before any request. The credentials are never printed: failure messages are redacted, and the
`Authorization` header is never logged. Never commit them, nor an RTE response (RTE CGU
art. 7.1).

`--provider rte,jourtempo` feeds both sources into one cache: on a day both answer, RTE
(`AUTHORITATIVE`) wins, and a disagreement excludes the day. Jour Tempo days still need
`--accept-mirror` to be used alone.

## Observations

A provider returns a `CalendarObservationSnapshot` (`src/domain/calendar-observation.ts`): one
`CalendarDayObservation` per tariff day of the requested half-open range, plus the source, the
retrieval time, an optional `expiresAt` and findings.

| Status        | Meaning                                                     | Value                    |
| ------------- | ----------------------------------------------------------- | ------------------------ |
| `CONFIRMED`   | The source states the day's colour                          | `BLUE`, `WHITE` or `RED` |
| `PROVISIONAL` | The source flags the colour as a fallback (no provider yet) | carried, never billed    |
| `UNKNOWN`     | Not published yet, or not covered by the source             | none: never invented     |

`assessFreshness` returns `STALE` after `expiresAt` or after `maxAgeSeconds` since
`retrievedAt`. Staleness asks for a refresh; it never changes a dated `CONFIRMED` value and never
fills a gap. A snapshot merged across sources reports the oldest `retrievedAt` and the earliest
`expiresAt`, but each day keeps its own `retrievedAt` and its own source's `expiresAt`: a
projection judges every day on these (see below). A day's `expiresAt` is transient, set by the
provider or the cache when a snapshot is read; it is never stored and never makes a revision.

Only `confirmedCalendarObservations` turns a snapshot into the `CalendarObservations` the
resolver reads. It keeps `CONFIRMED` days and lists every other day in `excluded` with a reason
(`PROVISIONAL`, `UNKNOWN`, `MIRROR_NOT_ACCEPTED`, `SOURCE_CONFLICT`, `STALE`). An excluded day
is absent, so the resolver reports `MISSING_CALENDAR_VALUE`: a missing colour is never defaulted
to blue.

### Freshness of a projection

The caller states what the observations are for; the domain never reads the clock. The
`freshness` option is required: no mode is ever implied by a missing option.

| Use                                                          | Option                                                        | Rule                                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Historical replay of archived observations                   | `freshness: { mode: 'historical-replay' }`                    | Kept whatever the freshness                                            |
| New projection, past tariff days                             | `freshness: { mode: 'projection', now, policy, dayStartsAt }` | Kept; the result reports `freshness`                                   |
| New projection, operational days (the current one and later) | same                                                          | Kept only when the day's own observation is `FRESH`, otherwise `STALE` |

The current tariff day is the one holding `now` in the snapshot's time zone, with days starting
at `dayStartsAt` (06:00 for Tempo, from the tariff's calendar dependency): at 05:59 Europe/Paris
it is still the previous date. An operational day is judged from the observation retained for
it: its own `retrievedAt` within `maxAgeSeconds`, and its own source's `expiresAt`, if any, not
passed. A failing mirror or an old stored day that the source no longer returns never makes
another day stale. The result's `freshness` is the snapshot's (`assessFreshness`) and is only
reported: the per-day `STALE` exclusions are the gate. A `STALE` exclusion only leaves the day
missing; the stored observation is neither changed nor deleted, and a successful refresh makes it
usable again.

## Source authority

Every source is `AUTHORITATIVE` (it publishes the calendar) or `MIRROR` (it republishes it).
Mirror days are excluded unless the caller passes `acceptMirror: true` (`--accept-mirror`).
`mergeObservationSnapshots` combines sources day by day: an authoritative value wins over a mirror
one, and two sources that disagree make the day `UNKNOWN` with a `SOURCE_CONFLICT` finding.

## Providers

Providers implement the `CalendarObservationProvider` port
(`src/domain/calendar-observation-provider.ts`) and return failures as values (`timeout`,
`rate_limited`, `server_error`, `invalid_response`, `rejected_request`…), never as exceptions.

### Jour Tempo (`createJourTempoProvider`)

- Source `jourtempo`, authority `MIRROR`: Jour Tempo collects RTE's colours several times a day
  and may fall back on another source without marking the affected days.
- Reads `https://jourtempo.fr/api/v1/tempo.json` for the current season (from 1 September). A day
  it lists is `CONFIRMED`, `inconnu` and days it does not cover are `UNKNOWN`. `publishedAt` is
  the document's `collecte_le`; `perime_apres` becomes the snapshot's `expiresAt`.
- Reads `tempo-historique.csv` only when the range starts before the season. Those days take the
  file's `Last-Modified` header (an IMF-fixdate, read strictly) as `publishedAt` and its ETag as
  `sourceRevision`; without a valid `Last-Modified` they carry no `publishedAt`.
- Any inconsistent response (unknown code, invalid date, `aujourdhui`/`demain` disagreeing with
  `calendrier`, a CSV day listed with two colours) is rejected whole as `invalid_response`. A CSV
  failure fails the whole result: no partial data.
- Conditional requests: the provider remembers each file's last valid body and ETag, sends
  `If-None-Match` and replays the body on a 304. That memory lives in the process only.
- HTTP goes through `fetchWithRetry` (`src/integrations/http/`): 10 s timeout per attempt and
  bounded backoff on 429 (`Retry-After`), 5xx and timeouts, never on other 4xx.

Jour Tempo asks for at most one call every 30 minutes.

### Static (`createStaticTempoProvider`)

Offline provider over known observations, such as a calendar fixture: a day in the fixture is
`CONFIRMED`, any other day `UNKNOWN`. Its optional `publishedAt` option, the instant the fixture
or archive was published, is stamped on every day; without it the days carry no `publishedAt`.

### RTE (`createRteTempoProvider`)

- Source `rte`, authority `AUTHORITATIVE`: RTE publishes the Tempo colours.
- OAuth 2 `client_credentials` on `https://digital.iservices.rte-france.com/token/oauth/`; the
  token is reused until 60 s before its `expires_in` (two hours) ends.
- Reads `tempo_like_calendars` from Paris midnight to Paris midnight, in windows of at most 365
  days (one under the 366-day cap, so a window across two DST changes stays under 366 × 24 h,
  see #45), never past today + 2. A listed day is `CONFIRMED`, or `PROVISIONAL` when RTE flags it
  as a fallback (`fallback_status=true`); a day RTE does not list is `UNKNOWN`.
- Open questions: #41 (answer before publication), #42 (quota), #43 (fallback colour), #45
  (midnight bounds).

## Cache and refresh

`createObservationCache` (`src/calendar-sync/observation-cache.ts`) is driven by its caller;
there is no server, scheduler or database.

- `refresh(range, { force })` calls each provider unless its stored data covers every day of the
  range, is fresh and was attempted less than `minRefreshIntervalSeconds` ago. A provider whose
  last attempt failed is not called again, fresh or stale, until `minRefreshIntervalSeconds`
  (or the failure's `retryAfterSeconds`, when longer) has elapsed; it is listed in `skipped`
  and its last failure in `failures`. `force` bypasses both checks. `retryAfterSeconds` is
  capped at the policy's `maxRetryAfterSeconds` (default 21600, 6 h) and ignored unless it is a
  finite non-negative number; a stored `lastAttemptAt` that is not a valid instant puts no
  constraint on the next call. `fetchWithRetry` only reads a `Retry-After` made of digits that
  fit a safe integer.
- A provider failure is returned in `failures` with the source id; the last good data stays in
  the snapshot and in the store. A snapshot whose source id, calendar or time zone differs from
  the stored data, or that holds a day outside the range, is not stored: it is an
  `invalid_response` failure.
- Findings of days that a new answer does not cover are kept; findings without a day follow
  the latest answer.
- `refresh` takes no lock: calls must not overlap on one store.
- A day whose status or value changes for the same source becomes a new revision; the previous
  one is appended to the day's `history`, which is never rewritten. A day whose status and value
  are unchanged keeps its stored revision, with its first `publishedAt` and `sourceRevision`;
  only its `retrievedAt` follows the latest answer. Jour Tempo's `publishedAt` is the collection
  time, so a new collection of the same colours adds no revision and leaves `last_updated` as it was.
- `current(range)` reads the stored observations without any call.

Stores implement `ObservationStore`. `MemoryObservationStore` lasts as long as the process.
`JsonFileObservationStore(path)` writes atomically (temporary file, then rename):

```text
{ "version": 1,
  "sources": { "<source id>": {
    "lastAttemptAt": "<instant>",
    "lastFailure": { ... },              // absent when the last attempt succeeded
    "lastGood": { "calendar", "timeZone", "source", "retrievedAt", "expiresAt"?,
                  "findings", "days": { "<YYYY-MM-DD>": { "current": {...}, "history": [...] } } } } } }
```

A file that is not JSON, or carries another version, is an error; it is never reset.

## `tempo:live`

```sh
mise exec -- bun run tempo:live -- [--provider jourtempo|static] [--from YYYY-MM-DD --to YYYY-MM-DD]
  [--accept-mirror] [--state state.json] [--ledger-url http://localhost:18080]
  [--provider rte|rte,jourtempo] [--interval SECONDS]
```

One refresh, then the projection of the synthetic Tempo 6 kVA Gladys contract (the demo's
fixture) onto an OCPI 2.2.1 tariff. It prints the excluded days, the conversion report,
`start_date_time`/`end_date_time`, the OCPI validation and the tariff. With `--ledger-url`, it
prices a sample session (up to two hours at 7 kW from the first schedule interval) through
`estimateProjected` and prints the Ledger total.

| Option            | Effect                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `--provider`      | `jourtempo` (default) or `static` (the Tempo calendar fixture)                                       |
| `--from`, `--to`  | Tariff days, `--to` exclusive; both or neither                                                       |
| (no range)        | 7 tariff days ending before the first day from today that is not `CONFIRMED`, at most after tomorrow |
| `--accept-mirror` | Use mirror days; without it, Jour Tempo days are excluded and the run stops                          |
| `--state`         | Keep observations in a JSON file between runs; otherwise in memory                                   |
| `--ledger-url`    | Price a sample session on a running EV Charge Ledger                                                 |
| `--provider rte`  | RTE (see [RTE setup](#rte-setup)); a comma list such as `rte,jourtempo` feeds one cache              |
| `--interval`      | Refresh and project again every that many seconds (positive integer), until Ctrl+C                   |

`--interval` runs in one process over the same store, so the cache policy still decides which
source is called: an interval under 300 s reuses fresh data, and a failing source is not called
again before its backoff ends. Each iteration starts with `# tempo:live iteration <n> at
<instant>`. The first Ctrl+C (SIGINT) ends the loop once the current iteration is done, prints
`tempo:live: stopped after <n> iteration(s), exit code <code>` and exits with that last
iteration's code; a second Ctrl+C kills the process. Without `--interval`, the command runs once.

The cache policy is fixed: no new call within 300 s of the last one, data stale after 6 h or
after `expiresAt`. The run projects with that policy and prints the snapshot freshness, which is
only reported: once a day's stored observation is stale (for example after repeated refresh
failures), that day is excluded as `STALE` if it is today or later, and the projection stops
`UNSUPPORTED`; earlier days stay usable.

The tariff id is `syn-tempo-6kva-<from>-<to>` with compact dates (32 characters, within the
OCPI 36-character limit), and `last_updated` is the latest `publishedAt` of the days used. The
clock is never used for it: when no used day carries a `publishedAt` the run is refused. With
`--provider static`, every day carries the fixture's `provenance.retrievedAt` as `publishedAt`,
so an offline run with `--accept-mirror` exports the fixture period. Days before the current
season alone produce a tariff only when Jour Tempo's CSV answered with a valid `Last-Modified`.

| Exit code | Meaning                                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------- |
| 0         | Tariff projected (and priced, with `--ledger-url`)                                                      |
| 2         | Refused: no observation, mirror days not accepted, no `publishedAt`, or the projection is `UNSUPPORTED` |
| 1         | Ledger failure, no priced period, or an unexpected error (see below)                                    |
| 64        | Invalid arguments                                                                                       |
| 64        | `--provider rte` without `RTE_CLIENT_ID` or `RTE_CLIENT_SECRET` (nothing is requested)                  |

An unexpected error is not caught: the run stops with its stack trace and exit code 1. This
covers a `--state` file that cannot be read, is not JSON or carries another version, an
unreadable fixture, and a static fixture without `provenance.retrievedAt`. A fixture
`retrievedAt` that is a plain date counts as the start of that day in Europe/Paris.

## Licensing

Jour Tempo colours are RTE's data: RTE CGU art. 9 allows reuse with the source named, and Jour
Tempo's files are under the Licence Ouverte 2.0. Credit them as « Couleurs Tempo : RTE, via Jour
Tempo (https://jourtempo.fr) » with the update date. No live response is committed: tests use
synthetic fake responses, and the live suite asserts invariants only. See
[licensing](licensing.md).

RTE API colours are under the RTE API terms (CGU), not the Licence Ouverte: credit them as
« Source : RTE (data.rte-france.com) », the attribution the `rte` source carries (wording
tracked in #44).
