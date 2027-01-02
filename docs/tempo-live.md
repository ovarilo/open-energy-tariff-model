# Live Tempo observations

Status: M0.1, experimental. This page describes how live Tempo colours reach the OCPI projection:
the observation model, the providers, the cache, the `tempo:live` command, and the refresh that
turns calendar changes into events and new tariff revisions (`tempo:refresh`).

## Setup

No account or key is needed: the default provider reads the public
[Jour Tempo](https://jourtempo.fr) API.

```sh
mise exec -- bun run tempo:live -- --accept-mirror   # project the last 7 confirmed days
JOURTEMPO_LIVE=1 mise exec -- bun run test:jourtempo  # gated live suite
```

`bun run demo` and `bun run test` stay offline. So does `bun run tempo:schedule`, which resolves saved
documents without OCPI ([edf-tempo.md](research/edf-tempo.md#resolving-from-saved-files)).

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
mise exec -- bun run tempo:refresh -- --provider rte
mise exec -- bun run test:rte   # gated live suite, sets RTE_LIVE=1
```

When either variable is unset or empty, `tempo:live --provider rte` and
`tempo:refresh --provider rte` name it and exit 64 before any request. The credentials are never printed: failure messages are redacted, and the
`Authorization` header is never logged. Never commit them, nor an RTE response (RTE CGU
art. 7.1).

Both commands share the provider wiring (`scripts/tempo-cli-common.ts`): the same
`--provider` names, comma lists and cache policy. `--provider rte,jourtempo` feeds both
sources into one cache: on a day both answer, RTE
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

Only `confirmedCalendarObservations` turns a snapshot into the confirmed snapshot the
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
- A fallback day is never billed, whatever its colour (#43).
- Open questions: #41 (answer before publication), #42 (quota) and #45 (midnight bounds).
  `bun run rte:probe` asks RTE about them in four requests and prints only dates, counts, statuses,
  error codes and the numeric quota headers of each response, token and data apart, so its output can
  go into an issue. Run it before 10:40 Paris time and again once
  tomorrow's colour is out: #41 is about the difference. It exits 1 when RTE refuses access or does
  not answer, and 64 without credentials.

#### A response already downloaded

`readRteTempoCalendars` reads the JSON body of a `tempo_like_calendars` response without any request
or credentials, by the rules of the live provider, and gives the same snapshot:

```ts
const result = readRteTempoCalendars(JSON.parse(text), {
  range: { fromTariffDay: '2026-11-01', toTariffDay: '2026-12-01' }, // the days it was requested for
  retrievedAt: '2026-12-02T09:00:00Z', // when it was downloaded
  fallbackStatusRequested: true, // whether the request had fallback_status=true
});
// → { ok: true, snapshot } or { ok: false, message }
```

Without `fallback_status=true`, RTE does not say which days are degraded mode, so every day is
`PROVISIONAL` and none can be billed. Keep the file out of the repository (RTE CGU art. 7.1).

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
mise exec -- bun run tempo:live -- [--provider NAME[,NAME…]] [--from YYYY-MM-DD --to YYYY-MM-DD]
  [--accept-mirror] [--state state.json]
  [--interval SECONDS [--window HH:MM-HH:MM|rte [--outside-interval SECONDS]]]
```

One refresh, then the projection of the synthetic Tempo 6 kVA Gladys contract (the demo's
fixture) onto an OCPI 2.2.1 tariff. It prints the excluded days, the conversion report,
`start_date_time`/`end_date_time`, the OCPI validation and the tariff.

| Option               | Effect                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `--provider`         | `jourtempo` (default), `rte` or `static` (the Tempo calendar fixture)                                            |
| `--from`, `--to`     | Tariff days, `--to` exclusive; both or neither                                                                   |
| (no range)           | 7 tariff days ending before the first day from today that is not `CONFIRMED`, at most after tomorrow             |
| `--accept-mirror`    | Use mirror days; without it, Jour Tempo days are excluded and the run stops                                      |
| `--state`            | Keep observations in a JSON file between runs; otherwise in memory                                               |
| `--provider rte`     | RTE (see [RTE setup](#rte-setup)); a comma list such as `rte,jourtempo` feeds one cache                          |
| `--interval`         | Refresh and project again every that many seconds (integer from 1 to 86400), until Ctrl+C                        |
| `--window`           | With `--interval`, run only inside this daily window (Europe/Paris); see [Collection window](#collection-window) |
| `--outside-interval` | With `--window`, also run this often outside it (1 to 86400 s)                                                   |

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
| 0         | Tariff projected                                                                                        |
| 2         | Refused: no observation, mirror days not accepted, no `publishedAt`, or the projection is `UNSUPPORTED` |
| 1         | An unexpected error (see below)                                                                         |
| 64        | Invalid arguments                                                                                       |
| 64        | `--provider rte` without `RTE_CLIENT_ID` or `RTE_CLIENT_SECRET` (nothing is requested)                  |

An unexpected error is not caught: the run stops with its stack trace and exit code 1. This
covers a `--state` file that cannot be read, is not JSON or carries another version, an
unreadable fixture, and a static fixture without `provenance.retrievedAt`. A fixture
`retrievedAt` that is a plain date counts as the start of that day in Europe/Paris.

## Refresh and events

`refreshTempoProjections` keeps bounded OCPI projections current as the Tempo
calendar changes. There is no broker, server, webhook or database: the caller runs it and reads
the events it returns.

```ts
refreshTempoProjections({ cache, range, subscriptions, acceptMirror, revisionPolicy?, state })
  // → { events, commit, projections, report }
```

Each `ProjectionSubscription` names a `projectionId`, a `tariffIdBase`, a caller-supplied
`definitionVersion`, a half-open `period` of tariff days, the Gladys projection input and the OCPI
`countryCode`, `partyId` and `vatRatePercent`. For a plan of another source, see
[Refresh any tariff plan](#refresh-any-tariff-plan). One refresh:

1. refreshes the observations of `range` through the cache;
2. diffs them against the calendar state of the previous refresh and emits a `calendar.updated`
   per changed day;
3. regenerates only the projections whose period holds a changed day, that were never published,
   whose last regeneration failed, whose `definitionVersion` changed, or whose subscription
   changed (its `period`, `input`, `ocpi` or `tariffIdBase`), or whose trust policy changed
   (`acceptMirror` or the freshness policy; a record saved without one counts as changed),
   or whose period holds a day excluded as `STALE`; every other projection is `UNCHANGED`.
   A published projection whose days go `STALE` (the source fails, the stored snapshot ages)
   is withheld like any unresolved one: `UNSUPPORTED` with reason `STALE`, nothing
   published, its recorded revision stays current; once the source recovers with the same
   days it is `UNCHANGED` again, with no new revision. A projection published with `--accept-mirror` and
   refreshed without it is re-evaluated: its mirror days are excluded, nothing is published
   and its recorded revision stays current. Like `tempo:live`, `tempo:refresh` passes
   `freshness`, so the current tariff day and later ones of a `STALE` snapshot are excluded;
4. returns the events with a `commit()` that saves the refresh state; nothing is saved before
   the caller calls it, and a refresh where no source ever answered has nothing to commit.

Every subscription period must lie within `range`: a period outside it, like a duplicate
projection id or an invalid period, is refused with a `RangeError` before any source call.
`tempo:refresh` derives the range from all the periods, so it always holds them.

### Refresh any tariff plan

`refreshPlanProjections` does the same for a `TariffPlan`, whatever it was imported from. Its
subscriptions replace `input` and `ocpi` with the plan, what its resolution reads besides the
calendar, and the exporter:

```ts
const result = await refreshPlanProjections({
  calendar: { cache, range, freshness },
  acceptMirror: false,
  state,
  eventSource: { id: 'example/refresh' },
  subscriptions: [
    {
      projectionId: 'home',
      tariffIdBase: 'home',
      definitionVersion: '2026-08',
      period: { fromTariffDay: '2026-04-01', toTariffDay: '2026-05-01' },
      plan, // and contract, complementaryPlans, publicHolidayCalendars when it needs them
      exporter: { format: 'OCPI_2_2_1', countryCode: 'FR', partyId: 'EXA', vatRatePercent: '20' },
    },
  ],
});
```

The plan is part of the subscription: when it changes, the projection is generated again. The
findings of its import are not in the refresh report, so keep them from the import. Only the calendar
of the cache is observed; a plan that reads another one is `UNSUPPORTED` with reason `CONVERSION`.

Refresh is driven by a calendar, by [price indexes](#refresh-on-price-indexes), or by both. A plan that
reads neither, such as a flat price, would still need every day of its period confirmed and a publication
date, so export it with `projectPlanToOcpi221` instead.

Both functions call `refreshProjections`, which takes the function that generates a tariff
(`project`) and depends on no importer or exporter. Use it directly for another output format. The
function receives the days of the subscription's period only, since a correction of any other day
does not generate the projection again. `reads` tells what a subscription reads: the calendar and no
price index unless you say otherwise.

### Refresh on price indexes

A plan whose prices follow an index (`priceFormula`, RFC §4.7.3) is refreshed from the snapshots of that
index (RFC §6.5). `refreshPlanProjections` finds the indexes in the plan; the caller gives their sources:

```ts
priceIndexes: {
  sources: [{ index, provider }], // one PriceIndexProvider per index
  period: { start: '2026-05-31T22:00:00Z', end: '2026-06-30T22:00:00Z' }, // what to ask them for
  archive: new JsonDirectoryPriceIndexSnapshotStore('./price-snapshots'),
  now: () => Temporal.Now.instant().toString(),
},
```

No provider ships with the package yet: `PriceIndexProvider` is the port to implement.

- **Archive.** Each new snapshot is kept in the `PriceIndexSnapshotStore`, one file per content hash, and
  never rewritten or deleted, apart from the refresh state and even when `commit()` is not called. Every
  retrieval counts, even one that repeats the same prices, since the latest one prevails. An answer that is
  invalid, is not of the index asked for, does not describe its source (authority included) as the
  provider does, or contradicts a snapshot retrieved at the same instant stays out of it and is in
  `report.priceIndexFailures`, as is a source that failed; the refresh goes on with the prices already
  known. An answer may arrive late: it takes its place by `retrievedAt`. The archive takes no lock, so
  refreshes that share one must not overlap.
- **Events.** One `price-index.updated` per index whose retained prices changed, with the intervals:

  | `change`           | When                                                                                     |
  | ------------------ | ---------------------------------------------------------------------------------------- |
  | `PUBLISHED`        | a price becomes `CONFIRMED`                                                              |
  | `CORRECTED`        | a `CONFIRMED` price becomes another one, or `PROVISIONAL`                                |
  | `WITHDRAWN`        | a `CONFIRMED` or `PROVISIONAL` price becomes `UNKNOWN`, or only a forecast is left       |
  | `ESTIMATE_CHANGED` | no `CONFIRMED` price before nor after, such as a forecast that replaces another forecast |

- **Tariffs.** Only confirmed prices that have not expired at `now` are published: the view is always
  `CONFIRMED_ONLY` (RFC §6.5.5). Otherwise the projection
  is `UNSUPPORTED` with reason `CONVERSION` and its recorded revision stays current. `last_updated` is the
  latest date of the prices really used and of the calendar days. The date of a price is the `publishedAt`,
  else the `retrievedAt`, of the first of the consecutive retrievals that gave it: a price only stated
  again keeps its date, and makes no new revision. `acceptMirror` applies to these sources too.
- **Replay.** A revision records `priceIndexSnapshotIds` and `pricesUsedAt`. Resolve the same plan over the
  same period with these snapshots of the archive and that instant, and with the revision's `lastUpdated`
  the exported tariff has the recorded content hash. The caller must keep the rest: the subscription (the
  state only has its hash) and, for a plan that also reads a calendar, the observations the tariff was
  generated from, since the refresh state replaces a corrected day. To replay a whole refresh, pass
  `sources: []`, `now` at the past instant, a state of its own, the same `acceptMirror`, and the calendar
  as it was.
- **Lost commit.** The archive keeps the first retrieval, so a refresh done again with the same prices gives
  the same events, dates and tariff ids, even when the source gives no `publishedAt`. One exception: if an
  older retrieval of the same price reaches the archive in between, the price is dated earlier and the
  tariff has another id. Once committed, a revision keeps its date.

Each refresh reads every snapshot of the indexes it follows, and a revision lists them all: use one
archive per use rather than one for everything. An index has one source: `resolvePlan` can rank several
(RFC §6.5.6), but a refresh refuses a subscription that does.

### Events

Every event carries an `id`, a `type`, a `subject`, a `previousEventId` (the id of the previous
event of the same type and subject; absent on the first one), optional `previous` and required
`current` revision metadata, a `source` and an `occurredAt`. `occurredAt` is metadata, not part
of the id: for a calendar day it is the day's `publishedAt` when the source gives one, otherwise
its `retrievedAt`, the time the refresh retrieved it. Jour Tempo history days (its CSV) carry no
`publishedAt`, so their events carry the retrieval time.

| Type                       | Subject                  | Revision metadata                                                                      | `occurredAt`                                    |
| -------------------------- | ------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------- |
| `calendar.updated`         | `<calendar>/<tariffDay>` | day revision, `sourceId`, `authority`, `status`, `value?`, `publishedAt?`, `conflict?` | the day's `publishedAt`, else its `retrievedAt` |
| `price-index.updated`      | index id                 | `revision` (hash of all the retained prices)                                           | the latest date of the prices that changed      |
| `projection.updated`       | projection id            | `revision` (content hash of the tariff), `tariffId`                                    | the new tariff's `last_updated`                 |
| `tariff.version.published` | projection id            | `revision` (the caller's `definitionVersion`), `tariffId`                              | the new tariff's `last_updated`                 |

`calendar.updated` also carries `calendar`, `tariffDay` and `change`:

| `change`         | When                                                                               |
| ---------------- | ---------------------------------------------------------------------------------- |
| `PUBLISHED`      | a first `CONFIRMED` value: the day was absent or `UNKNOWN`                         |
| `CORRECTED`      | a value or source change at the same status                                        |
| `STATUS_CHANGED` | any other status change, for example `PROVISIONAL` to `CONFIRMED`                  |
| `WITHDRAWN`      | a `CONFIRMED` day that no longer is: unknown, provisional, or in a source conflict |

A day that stays or becomes `UNKNOWN` without ever having been `CONFIRMED` emits nothing, and so
does a day the refresh did not observe. Its `source` is the source of the current observation;
the projection events' `source` is `{ "id": "energy-tariff-ocpi/tempo-refresh" }` unless the
caller passes another `eventSource`.

### Identifiers and idempotency

Ids and revisions derive from content: the sha256 of a canonical JSON (keys sorted at every
depth), through `node:crypto`.

- A day revision hashes the day's source id, status and value only. A `publishedAt`,
  `retrievedAt` or `sourceRevision` that moves on every collection (Jour Tempo's `collecte_le`)
  is not a new revision.
- An event id is `evt_` followed by the hash of its type, subject, previous revision, current
  revision and `previousEventId` (hashed only when present, so the first event of a subject keeps
  the id of an unchained one). Ids are chained per type and subject: a repeat transition (`A` to
  `B`, back to `A`, then `B` again) gets a new id each time.
- A projection revision is the hash of the OCPI tariff without its `id`, `last_updated` included.

Ids never depend on the clock or on `occurredAt`. Polling unchanged data therefore emits
nothing, and the same change from the same state always yields the same event id, which a
consumer can use to deduplicate. The refresh state records the diffed calendar, every published
revision and the last event id per type and subject. `state.calendar` keeps every day ever
observed, about 365 entries a year; M0.1 does not prune it.

### Delivery

Delivery is at least once, through an outbox commit (#53). `refreshTempoProjections` returns
the events without saving the refresh state; the caller handles them (prints, forwards or
persists them), then calls `commit()`, which saves it. A crash anywhere before the commit leaves
the previous state in place, so the next run diffs against it and, if the sources still state the same
values, emits the same events again, with the same ids: deduplicate by id. If a value changed in
between, the events go from the last committed state to the new one and never name the revision whose
commit was lost: a caller that must account for it keeps what it delivered. A run after the commit emits nothing for those changes.
`tempo:refresh` commits after it prints each document.

`commit()` is idempotent. It refuses (rejects with an `Error`) to save over a state that
another refresh committed after this one loaded it: refresh again instead, so a slow caller
never rolls back newer revisions.

### Revision policy

A regenerated tariff whose content hash differs from the recorded one is a new revision, with
the OCPI tariff id that the revision policy gives it. The default policy is
`<tariffIdBase>-<first 12 hex of the content hash>`. OCPI 2.2.1 tariff ids are `CiString(36)`,
so a `tariffIdBase` longer than 23 characters, like a duplicate projection id or an invalid
period, is refused with a `RangeError` before any source call. A caller-supplied policy is
checked too: an id that is not 1 to 36 printable ASCII characters publishes nothing
(`INVALID_TARIFF_ID`).

`last_updated` is the latest `publishedAt` of the days the projection uses; when none carries
one, nothing is published (`NO_PUBLISHED_AT`). A revision replaced by a new one moves to the
projection's `history`, which is append-only.

The refresh state is not a financial archive. A revision records its tariff id, content hash,
`definitionVersion` and `last_updated`, not the OCPI tariff itself, so a restart cannot rebuild a
previous tariff from it. Archive the applied tariff where it is billed: in the billing system,
or on the caller's side when it delivers the `projection.updated` tariff. The recorded id and
content hash (`tariffContentHash`) tell whether an archived tariff is that revision.

### What is never published

- A projection whose period holds an unknown, provisional, conflicting, missing or not-accepted
  mirror day. It is reported `UNSUPPORTED` with its `reason` and `firstUnresolvedDay`, the
  previously published revision stays current (`tariffId`), and the projection is retried on
  every later refresh.
- A tariff id already published with other content (`TARIFF_ID_CONFLICT`): historical financial
  evidence is never rewritten. A correction publishes a new tariff id and leaves the previous
  tariff as it was.
- A projection whose conversion is `UNSUPPORTED` (`CONVERSION`, with its conversion report), or
  any projection when no source ever answered (`NO_OBSERVATION`).

`tariff.version.published` is emitted only when the caller's `definitionVersion` differs from the
recorded one, never on a first publication: nothing in the Tempo calendar triggers a new
definition version. Which change should trigger it is an open question
([#46](https://github.com/ovarilo/open-energy-tariff-model/issues/46)).

### Collection window

RTE publishes tomorrow's colour once a day and advises one call around 10:40 Paris time
(« Il est conseillé de faire un appel par jour à ce service vers 10h40 »,
[user guide](https://data.rte-france.com/catalog/-/api/doc/user-guide/Tempo+Like+Supply+Contract/1.1)).
A fixed `--interval` calls the source all day. `--window HH:MM-HH:MM` (`--window rte` is
`10:40-12:00`) keeps the loop's calls inside a daily window in Europe/Paris: before it opens the
loop waits for the opening, inside it waits `--interval`, and once the next call would fall
after the end it waits for the next day's opening. `--outside-interval` adds a slower cadence
outside the window, never later than the opening. The bounds are wall-clock times, so the
wait across a DST night is one hour shorter in spring and longer in autumn. The window does not
cross midnight (start before end). The cache policy still applies inside the window.

```sh
mise exec -- bun run tempo:refresh -- --provider rte --watch --interval 600 --window rte
```

### `tempo:refresh`

```sh
mise exec -- bun run tempo:refresh -- [--provider NAME[,NAME…]] [--accept-mirror]
  [--subscriptions <file>] [--state <file>]
  [--watch [--interval <seconds>] [--window HH:MM-HH:MM|rte [--outside-interval <seconds>]]]
```

It refreshes the range from the earliest period start to the latest period end of the
subscriptions and prints one JSON document `{ events, projections, report }`; projections
omit their schedule.

| Option               | Effect                                                                                                                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--provider`         | Sources among `jourtempo` (default), `rte` and `static`, comma-separated and fed into one cache, as for `tempo:live`; `rte` needs `RTE_CLIENT_ID` and `RTE_CLIENT_SECRET`; `static` is the calendar fixture, a mirror: publishes only with `--accept-mirror` |
| `--accept-mirror`    | Use `CONFIRMED` days of a mirror source such as Jour Tempo                                                                                                                                                                                                   |
| `--subscriptions`    | Subscriptions file `{ "subscriptions": [...] }`, default `fixtures/refresh/tempo-subscriptions.synthetic.json`; each `input.gladysFile` is a path relative to it                                                                                             |
| `--state`            | Keep the observations in `<file>` and the refresh state (diffed calendar, published revisions) in `<file>.refresh.json`; otherwise both live in memory                                                                                                       |
| `--watch`            | Refresh again every `--interval` seconds until stopped, one JSON line per refresh; an unexpected error ends the watch                                                                                                                                        |
| `--interval`         | With `--watch`, a whole number of seconds from 300 (the cache's minimum refresh interval, and the default) to 86400 (one day)                                                                                                                                |
| `--window`           | With `--watch`, refresh every `--interval` seconds inside this daily window only; see [Collection window](#collection-window)                                                                                                                                |
| `--outside-interval` | With `--window`, also refresh this often outside it (300 to 86400 s)                                                                                                                                                                                         |

| Exit code | Meaning                                                                                                                                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0         | Every projection is published or unchanged                                                                                                                                                                       |
| 1         | An unexpected error (stack trace on stderr), such as a `--state` or refresh state file that cannot be read, is not JSON, holds another version or a malformed `calendar` or `lastEventIds`, or cannot be written |
| 2         | A projection could not be published (see its `reason`)                                                                                                                                                           |
| 64        | Invalid arguments or subscriptions, or `--provider rte` without `RTE_CLIENT_ID` or `RTE_CLIENT_SECRET` (nothing is requested)                                                                                    |

In watch mode the exit code is that of the last refresh; an unexpected error ends the watch at
once with exit code 1.

Illustrative example (synthetic source; the projection `example-w14` is not one of the shipped
fixture subscriptions): tariff day 2026-03-31, first published `RED` by an earlier refresh, is
corrected to `BLUE`. Both events chain to the events of that earlier refresh. The tariff and the
conversion report are elided.

```json
{
  "events": [
    {
      "id": "evt_a7053265144ee0cfc0bc6e079fac89d12f6e01fd3a0468d5a0fdf50fed4d4e32",
      "type": "calendar.updated",
      "subject": "FR_TEMPO/2026-03-31",
      "previousEventId": "evt_b57dee1f70d5aba5d93ddf10639e0b2655f3e70bda262b1d85134edd341acdfc",
      "calendar": "FR_TEMPO",
      "tariffDay": "2026-03-31",
      "change": "CORRECTED",
      "previous": {
        "revision": "68bf583dafbd5e31b6877ec3e64167447df48ee42a8022f8411de504ca7493c5",
        "sourceId": "example-authoritative",
        "authority": "AUTHORITATIVE",
        "status": "CONFIRMED",
        "value": "RED",
        "publishedAt": "2026-03-30T09:40:00Z"
      },
      "current": {
        "revision": "999507a6cb8efe336b8f0c8d4b325b1ee334686cd8e030e02fc15758932fa22a",
        "sourceId": "example-authoritative",
        "authority": "AUTHORITATIVE",
        "status": "CONFIRMED",
        "value": "BLUE",
        "publishedAt": "2026-03-31T12:00:00Z"
      },
      "source": {
        "id": "example-authoritative",
        "authority": "AUTHORITATIVE",
        "licence": "CC0-1.0",
        "attribution": "synthetic"
      },
      "occurredAt": "2026-03-31T12:00:00Z"
    },
    {
      "id": "evt_b861ee20b2add22054fa660cf2e7831bccbce3db96d0b263611642040da720b8",
      "type": "projection.updated",
      "subject": "example-w14",
      "previousEventId": "evt_075447da00628bb5e648bee8b2389cafac46fb0679ea826aebc5b7683e608de4",
      "previous": {
        "revision": "32b207e3d75e40d26eb60fced15277cd89f5ef6ebf8ed155c8675ead1e923454",
        "tariffId": "syn-tempo-6kva-w14-32b207e3d75e"
      },
      "current": {
        "revision": "8ad9113c3823be868d29c07edf4bb578953ce1a9afd7c33c9a7db0073b982604",
        "tariffId": "syn-tempo-6kva-w14-8ad9113c3823"
      },
      "source": { "id": "energy-tariff-ocpi/tempo-refresh" },
      "occurredAt": "2026-03-31T12:00:00Z"
    }
  ],
  "projections": [
    {
      "projectionId": "example-w14",
      "status": "PUBLISHED",
      "tariffId": "syn-tempo-6kva-w14-8ad9113c3823",
      "previousTariffId": "syn-tempo-6kva-w14-32b207e3d75e",
      "conversion": { "status": "PARTIAL", "warnings": ["…"], "unmappedFeatures": ["…"] },
      "tariff": { "id": "syn-tempo-6kva-w14-8ad9113c3823", "last_updated": "2026-03-31T12:00:00Z" }
    }
  ],
  "report": { "sourceFailures": [], "skippedSources": [], "excluded": [] }
}
```

Running the same refresh again an hour later prints no event and reports the projection
`UNCHANGED`.

## Licensing

Jour Tempo colours are RTE's data: RTE CGU art. 9 allows reuse with the source named, and Jour
Tempo's files are under the Licence Ouverte 2.0. Credit them as « Couleurs Tempo : RTE, via Jour
Tempo (https://jourtempo.fr) » with the update date. No live response is committed: tests use
synthetic fake responses, and the live suite asserts invariants only. See
[licensing](licensing.md).

RTE API colours are under the RTE API terms (CGU), not the Licence Ouverte: credit them as
« Source : RTE (data.rte-france.com) », the attribution the `rte` source carries (wording
tracked in #44).
