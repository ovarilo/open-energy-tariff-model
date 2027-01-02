# Open Energy Tariff Model conformance cases

Language-independent test cases for the Open Energy Tariff Model (OETM). An
implementation in any language can run them to check that it accepts and
rejects the same documents as the reference implementation.

Cases live in one directory per specification version: `0.1/` holds the cases
of OETM 0.1. The worked examples in [`../examples/0.1/`](../examples/0.1/) are
separate: every example is a valid document, and the reference test suite
validates each one against the schema named by its file name prefix
(`<schema>.<name>.json`).

## Manifest

A manifest is a JSON file listing cases. `0.1/manifest.json` holds the pivot
cases of OETM 0.1; it is self-contained, so an implementation of the pivot
alone (no importer, no exporter) runs it without any source manifest. Cases
that convert a source format into the pivot live in separate manifests whose
`scope` names the source. The format is described by the JSON Schema
[`manifest.schema.json`](manifest.schema.json), which the reference test suite
validates every manifest against.

```json
{
  "manifestVersion": "1.1.0",
  "specVersion": "0.1",
  "scope": { "kind": "pivot" },
  "cases": [
    {
      "id": "schema/invalid/price-as-number",
      "kind": "schema",
      "category": "structural-validation",
      "features": ["decimal-values"],
      "specSections": ["3.2"],
      "schema": "tariff-plan",
      "document": "schema/invalid/price-as-number.json",
      "expect": {
        "valid": false,
        "errors": [
          {
            "instancePath": "/versions/0/componentGroups/0/elements/0/priceComponents/0/price",
            "keyword": "anyOf"
          }
        ]
      }
    }
  ]
}
```

| Member            | Meaning                                                                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifestVersion` | Version of the manifest format, `MAJOR.MINOR.PATCH`. See [Versioning](#versioning).                                                                                                                                                      |
| `specVersion`     | Version of the specification the cases check (`"0.1"`). It moves with the specification, not with the manifest format.                                                                                                                   |
| `scope`           | `{ "kind": "pivot" }` for cases on pivot documents only, or `{ "kind": "source", "source": "<id>", "direction": "import" \| "export" }` for the cases of one source format. A pivot manifest holds no `conversion` or `round-trip` case. |
| `cases`           | The cases, in any order.                                                                                                                                                                                                                 |

Every case has these members; the others depend on its `kind`:

| Member         | Meaning                                                                                                                                                                                                                                                                          |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | Unique, stable identifier of the case. By convention the document path without its extension.                                                                                                                                                                                    |
| `kind`         | What the case checks: `schema`, `semantic`, `resolution`, `identity`, `price-selection`, `price-resampling`, `conversion` or `round-trip` (sections below).                                                                                                                      |
| `category`     | Optional. The area the case covers: `structural-validation`, `semantic-validation`, `temporal-resolution`, `monetary-semantics`, `component-composition`, `content-identity`, `extension-handling`, `source-import`, `format-conversion`, `native-preservation` or `round-trip`. |
| `features`     | Optional. Identifiers (kebab case) of the features the case exercises.                                                                                                                                                                                                           |
| `specSections` | Optional. Sections of the specification the case checks (`"7.2"`, or a letter for an appendix).                                                                                                                                                                                  |
| `description`  | Optional. Free text for humans; never compared.                                                                                                                                                                                                                                  |

`category`, `features`, `specSections` and `description` classify a case; they
never change how it is judged. Case paths are relative to the directory of the
manifest.

### Feature catalog

`0.1/features.json` lists every feature a case may cite, with its `title`,
`category`, the `specSections` that define it, and a `specStatus`:
`SPECIFIED` when OETM 0.1 defines it, `NOT_SPECIFIED` when it does not define
it yet (dynamic indexes…), with at least one entry
in `issues` that tracks it. Its format is [`features.schema.json`](features.schema.json). The
reference test suite checks that every feature a manifest cites is
catalogued and that every `SPECIFIED` feature is cited by a case.

A feature about refusing or reporting carries `"outcomeIndependent": true`
(`conversion-report`, `finding-categories`, `source-refusal`): a conversion
case demonstrates it whatever status it expects, so a passing refusal backs a
positive claim on it. For any other feature, a capability claim of
`SUPPORTED` or `PASSTHROUGH` needs a conversion case expecting `LOSSLESS`
among its evidence, and `SUPPORTED_WITH_LOSS` one expecting `LOSSLESS` or
`PARTIAL`; a case that passes by expecting `UNSUPPORTED` shows that the
converter refuses honestly, not that it supports the feature. Pivot cases
(schema, semantic, resolution, identity, price selection) demonstrate a feature whatever they
expect: an invalid document shows that the rule is enforced.

### Versioning

`manifestVersion` follows semantic versioning and is independent of
`specVersion`: a new specification version gets its own directory of cases,
while the manifest format may evolve within one specification version.

- **Patch**: corrections that change how no case is judged.
- **Minor**: new optional members, new case kinds or new categories. A runner
  of an earlier minor version of the same major still reads the manifest: it
  ignores members it does not know and skips cases of kinds it does not know.
- **Major**: a change to how an existing kind is judged, or a removed or
  renamed member. A runner refuses a manifest of a major version it does not
  implement.

Forbidding `output` in a case that expects `UNSUPPORTED` was such a patch
clarification: the runner already failed any such case, since an
`UNSUPPORTED` result carries no output, so no existing case is judged
differently and no manifest changed version.

A runner also refuses a manifest whose `specVersion` the implementation under
test does not support: its cases check another specification.

Revisions of a draft version (`0.1.0-alpha.N`, see
[`../README.md`](../README.md#revisions-of-01)) change neither member: a
manifest declares `specVersion` `"0.1"` in every revision of 0.1, and the git
tag of a revision pins its manifests and cases. Adding a case, removing one or
changing what one expects is a normative change of the specification (ADR
0003), which raises the revision label only when it is the first normative
change since the last tag; it changes `manifestVersion` only when the manifest format
changes too.

### Unknown kinds and members

A consumer may skip a case whose kind it does not know, and must ignore
members it does not know; the manifest schema allows both. A skipped case is
neither passed nor failed. A run that executes no case at all is not evidence
of conformance.

The reference runner is stricter on its own manifests: the test suite fails
when a case is skipped for an unknown kind or when no case was executed.

## Comparison rules

These rules make a result portable: they depend on the specification, never
on the reference implementation's error messages, exception text, class names
or validator.

- **Codes, not messages.** Semantic findings and refusals are compared by rule
  code (`ETP-SEM-nnn`), conversion findings by `code` and `category`. Messages,
  gap `detail` and every other human text are ignored.
- **Decimals as exact strings.** A price is compared as the string it is
  written as: its scale is part of the result (sections 3.2 and 9.2), so `0.30`
  does not match `0.3`.
- **Document equality under JCS.** Two documents are equal when their
  canonical forms under the JSON Canonicalization Scheme
  ([RFC 8785](https://www.rfc-editor.org/rfc/rfc8785)) are identical: member
  order does not count, array order does.
- **Ordered arrays and sets.** An array is ordered where the specification
  orders it, and a set otherwise. Every array inside a compared document is
  ordered; the results a case lists are sets, their order and duplicates not
  counted:

  | Array                                                                       | Compared as | Why                                                                                                                                                                                                      |
  | --------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | schedule `intervals`                                                        | ordered     | Sorted by `start` (section 7.5, ETP-SEM-024).                                                                                                                                                            |
  | schedule `gaps`                                                             | ordered     | Sorted by `start` (section 7.5, ETP-SEM-024).                                                                                                                                                            |
  | schedule `versionIds`                                                       | ordered     | Versions that price an interval, in order of first interval (section 7.5).                                                                                                                               |
  | schedule `subscriptions`                                                    | ordered     | Sorted by `start`, then in document order (section 7.5, ETP-SEM-028).                                                                                                                                    |
  | interval `contributions`                                                    | ordered     | Groups, and elements inside a `SUM` group, in document order (section 7.5).                                                                                                                              |
  | arrays of a converted plan (`versions`, `componentGroups`, `elements`, ...) | ordered     | `elements` are in significant order and `FIRST_MATCH` reads document order (sections 4.4 and 7.2); the content hash of section 10.1 keeps the order of every array, so a reordered plan is another plan. |
  | schema error paths, semantic codes, refusal codes, conversion findings      | set         | Results the specification does not order: section 13 reports codes, not a sequence of them.                                                                                                              |

- **Boundaries as instants.** The `period`, interval, subscription and gap
  boundaries (`start`, `end`) of a schedule are zoned date-times (section 3.3): an
  RFC 3339 date-time with its UTC offset and a zone name. They are compared as
  the instants they denote, so `2026-08-01T00:00:00+02:00[Europe/Paris]`
  matches `2026-07-31T22:00:00Z`; the zone name is not compared, the
  schedule's `timeZone` is. That is how two schedules are compared, not what
  makes one valid: a schedule whose offsets or zone names are not those of its
  `timeZone` breaks ETP-SEM-080, which the semantic cases show. A boundary without an offset denotes no instant:
  it fails the case. The local `date`, `startTime` and `endTime` of an
  interval are compared as written.
- **Provenance ignored** in a converted document, unless the case sets
  `compareProvenance`.
- **Schema errors by `instancePath` only.** The JSON Schema keyword that failed
  depends on how a validator walks the schema (`anyOf`, `if`, `false schema`),
  so it is not part of the expectation. A case may still give it as `keyword`:
  a non-normative hint, which other implementations may ignore.

## Schema cases

A schema case validates one document against one schema of `../schemas/0.1/`.

| Member     | Meaning                                                                                                                                                                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`   | Document schema to validate against: `tariff-plan`, `contract`, `calendar-observation-snapshot`, `public-holiday-calendar`, `price-index-snapshot`, `resolved-schedule` or `conversion-report` (file `../schemas/0.1/<schema>.schema.json`). |
| `document` | Path of the case document.                                                                                                                                                                                                                   |
| `expect`   | `{ "valid": true }`, or `{ "valid": false, "errors": [...] }`, each error an `instancePath` (a JSON Pointer into the document) with an optional `keyword` hint.                                                                              |

### How a schema case is judged

The runner validates the document with a JSON Schema 2020-12 validator that
collects all errors, not only the first, and asserts the formats `date`,
`date-time`, `uri` and `json-pointer` (specification section 1.3): a validator
that only collects `format` as an annotation fails the cases
`schema/invalid/local-date-february-30`, `schema/invalid/instant-without-offset`,
`schema/invalid/provenance-uri-relative` and `schema/invalid/finding-path-not-json-pointer`.

- A case expecting `valid: true` passes when the validator reports no error.
- A case expecting `valid: false` passes when the document is rejected, an
  error is reported at every expected `instancePath`, and no error is reported
  at any other `instancePath`. Several errors at an expected path are allowed,
  since validators differ in how many they report for one bad value.

The last rule keeps each invalid document minimal: it is valid except at the
locations its case names, so it fails for the reason it states and no other.

The reference suite
[`tests/spec/conformance-schema.test.ts`](../../tests/spec/conformance-schema.test.ts)
(ajv in strict mode) also checks the `keyword` hints against ajv's errors,
that case ids are unique, that every case file is referenced by the manifest
and exists, and that every document schema has at least one valid case.

## Semantic cases

A semantic case checks the rules of section 13 of the specification, which
JSON Schema cannot express. It names one or more schema-valid documents, read
together as the specification's "use" rules combine them (a contract with its
plan, a snapshot with a plan), and the rule codes their validation reports:

```json
{
  "id": "semantic/etp-sem-015-contract-plan-mismatch",
  "kind": "semantic",
  "documents": {
    "tariff-plan": "schema/valid/tariff-plan-minimal.json",
    "contract": "semantic/contract-other-plan.json"
  },
  "consumer": { "implementedExtensions": [] },
  "expect": { "codes": ["ETP-SEM-015"] }
}
```

| Field         | Meaning                                                                                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | Unique, stable identifier: `semantic/etp-sem-<nnn>-<rule name>` for a case showing a rule, `semantic/valid-<what>` for a case expecting no code.                                    |
| `documents`   | At most one document per document schema, keyed by the schema name (`tariff-plan`, `contract`, ...), each a path relative to `0.1/`. A case may reuse any case document.            |
| `consumer`    | Optional. What the consumer under test implements: `implementedExtensions`, the extension namespace URIs (default: none). The consumer always implements specification version 0.1. |
| `usagePeriod` | Optional, added by manifest 1.1.0. The half-open range of tariff days `{ fromTariffDay, toTariffDay }` the documents are used for (section 7.4). Absent: no bound.                  |
| `expect`      | `{ "codes": [...] }`: the rule codes the documents must produce together; `[]` for a valid control.                                                                                 |

### How a semantic case is judged

The runner first validates every document against its schema; a document that
is not schema-valid fails the case. It then checks the documents alone and
together, as a consumer implementing 0.1 and the extensions of `consumer`, and
collects the codes of every violation reported. The case passes when the set of
codes reported equals the set of `expect.codes`: each expected code is
reported, and no other code is. Paths and counts of findings are not compared.

Each case document is the smallest schema-valid document that shows its rule,
so a case fails for the reason it states and no other.

Nineteen rules have no case:

- **ETP-SEM-001 UNSUPPORTED_SPEC_VERSION.** The schemas fix `specVersion` to
  `"0.1"`, so a schema-valid document never carries a version a 0.1 consumer
  refuses.
- **ETP-SEM-021 NON_CONFIRMED_OBSERVATION_USED.** It constrains a resolver, not
  a document, so it is shown by the reference resolver's tests and by the
  resolution cases, not by a semantic case.
- **ETP-SEM-026 SEVERAL_CALENDAR_REFERENCES.** It constrains a resolver: a
  plan with several calendar references is a valid document, so a validator
  never reports the code. The resolution case
  `resolution/refused-several-calendar-references` shows it.
- **ETP-SEM-033 COMPLEMENTARY_PLANS_MISMATCH, ETP-SEM-034
  INCOMPATIBLE_COMPLEMENTARY_PLAN and ETP-SEM-035 OVERLAPPING_PRICE_SCOPE.** They
  compare several plans, and a semantic case holds one. The resolution cases
  `resolution/refused-complementary-…`, `resolution/refused-overlapping-price-scope`
  and `resolution/refused-composition-without-price-scope` show them.
- **ETP-SEM-045 SCHEDULE_DIMENSION_MISMATCH.** It constrains the consumer of a
  schedule: a feed-in schedule is a valid document. The OCPI export case
  `export/feed-in-schedule` shows the refusal.
- **ETP-SEM-062 ESTIMATED_PRICE.** It constrains the consumer of a schedule: a
  schedule made for planning is a valid document. The OCPI export case
  `export/forecast-schedule` shows the refusal.
- **ETP-SEM-065 DISPUTED_PRICE.** It constrains the consumer of a schedule too. The
  OCPI export cases `export/disputed-price-…` show it.
- **ETP-SEM-066 UNFOLLOWED_RANKED_INDEX.** It constrains a resolver. The case
  `resolution/refused-ranking-of-unfollowed-index` shows it.
- **ETP-SEM-060 PRICE_INDEX_MISMATCH, ETP-SEM-061
  SIMULTANEOUS_PRICE_STATEMENTS, ETP-SEM-063 UNRANKED_PRICE_SOURCE and ETP-SEM-064
  PRICE_SOURCE_AUTHORITY_CHANGED.** They compare several price index snapshots, and
  a semantic case holds one. The cases `price-selection/refused-…` show them.
- **ETP-SEM-072 INCOMPLETE_PRICE_MEAN, ETP-SEM-073 INCOMPATIBLE_PRICES and
  ETP-SEM-074 UNSTATED_ROUNDING.** They constrain a consumer that averages prices.
  The price resampling cases show them.
- **ETP-SEM-077 INDEX_MISMATCH.** It compares a price index snapshot with a plan
  that follows the index. The case `resolution/refused-index-of-another-basis`
  shows it.
- **ETP-SEM-079 UNSTATED_PRICE_USE_INSTANT.** It constrains a resolver. The case
  `resolution/refused-expiring-price-without-instant` shows it.

The reference runner is
[`tests/spec/conformance-semantic.test.ts`](../../tests/spec/conformance-semantic.test.ts).
It also checks that every file of `0.1/semantic/` is referenced by a case, that
every referenced document exists, and that the cases together show every rule
of section 13 but the nineteen above.

## Resolution cases

A resolution case checks section 7 of the specification: it resolves a plan,
with an optional contract and calendar observation snapshots, over a period,
and gives the resolved schedule a resolver must produce, or states that the
resolver must refuse the request.

```json
{
  "id": "resolution/first-match-order",
  "kind": "resolution",
  "input": {
    "tariffPlan": "resolution/tariff-plan-first-match.json",
    "observations": [],
    "period": { "fromTariffDay": "2026-08-01", "toTariffDay": "2026-08-02" }
  },
  "expect": { "schedule": "resolution/resolved-schedule-first-match.json" }
}
```

| Field                          | Meaning                                                                                                                                                                                                                                                                       |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                           | Unique, stable identifier: `resolution/<what the case shows>`.                                                                                                                                                                                                                |
| `input.tariffPlan`             | Path of the plan to resolve, relative to `0.1/`.                                                                                                                                                                                                                              |
| `input.contract`               | Optional. Path of the contract to resolve the plan with.                                                                                                                                                                                                                      |
| `input.complementaryPlans`     | Optional. Paths of the plans resolved together with the plan (section 7.6), in any order; absent when there is none.                                                                                                                                                          |
| `input.observations`           | Paths of the calendar observation snapshots, combined as section 6.3 describes; `[]` when the plan references no calendar or none is given.                                                                                                                                   |
| `input.publicHolidayCalendars` | Optional. Paths of the public holiday calendars given to the resolver (section 6.4); absent when none is given.                                                                                                                                                               |
| `input.priceIndexSnapshots`    | Optional, added by manifest 1.1.0. Paths of the price index snapshots given to the resolver (sections 4.7.3 and 6.5), in any order; absent when none is given.                                                                                                                |
| `input.pricesUsedAt`           | Optional. The instant the index values are used at (section 4.7.3).                                                                                                                                                                                                           |
| `input.priceIndexView`         | Optional. The view they are taken through (section 6.5.5): `{ "name": "CONFIRMED_ONLY" }`, or `"PLANNING"`, which takes an optional `maxForecastAgeSeconds`. Absent: confirmed only.                                                                                          |
| `input.priceIndexSources`      | Optional. How several sources of an index combine (section 6.5.6): `{ "ranking": ["<source.id>", …], "onConflict": "EXCLUDE" }`, or `"PREFER_RANK"`; an optional `byIndex` gives those of some indexes, by `index.id`. Absent when each index has one source.                 |
| `input.dimension`              | Optional. `FEED_IN_ENERGY` to resolve the prices of injected energy; absent for consumed energy (section 7.5).                                                                                                                                                                |
| `input.period`                 | The half-open range of tariff days `[fromTariffDay, toTariffDay)` to resolve (section 7.1): from `fromTariffDay` at the day start of the plan's calendar reference, or at 00:00 without one, to `toTariffDay` at that time.                                                   |
| `consumer`                     | Optional. What the resolver under test implements: `implementedExtensions`, the extension namespace URIs (default: none), as for a semantic case.                                                                                                                             |
| `expect`                       | `{ "schedule": "<path>" }`, the resolved schedule the resolver must produce, gaps included; or `{ "refused": true, "rule": "<code>" }` when the resolver must refuse the request and produce no schedule, `rule` naming the section 13 rule (`ETP-SEM-...`) the inputs break. |

Paths may point anywhere under `spec/`: a case reuses the worked examples
(`../../examples/0.1/...`) and the documents of other cases.

### How a resolution case is judged

The runner first validates every input document against its schema, and the
expected schedule against `resolved-schedule`; a document that is not
schema-valid fails the case. It then resolves the inputs. A schedule the
resolver produces is validated against `resolved-schedule` too, before any
comparison: a schedule that is not schema-valid fails the case.

- A case expecting `refused` passes when the resolver refuses the request
  for the expected reason: it produces no schedule, gapped or not, and reports
  the code given by `rule`. How the code is reported is up to the
  implementation; the reference resolver starts one of its warnings with it.
- A case expecting a schedule passes when the resolver produces a schedule
  equal to the expected one after both are normalised:

  1. every gap's `detail` is removed: it is free text for humans, and every
     `period`, interval, subscription and gap boundary is rewritten as the instant it
     denotes, in UTC;
  2. adjacent gaps with the same `reason`, the `end` of one equal to the
     `start` of the next, are merged into one;
  3. adjacent intervals of the same `date`, the `endTime` of one equal to the
     `startTime` of the next and the `end` of one equal to the `start` of the
     next as instants, with equal `pricePerKwh`, `versionId`, `contributions`
     and `calendarValue`, are merged into one. Both conditions are needed: on
     a fall-back day a local time occurs twice, and two intervals meeting at
     the same local time but at different instants leave the repeated span
     uncovered;
     The two normalised schedules are then compared under JCS, as the
     [comparison rules](#comparison-rules) state: decimal strings
     (`pricePerKwh`, contribution `price`) as written, boundaries as instants,
     arrays in order.

Steps 2 and 3 follow from section 7.5, under which a resolver MAY merge such
spans or not. The reference suite,
[`tests/spec/conformance-resolution.test.ts`](../../tests/spec/conformance-resolution.test.ts),
is stricter: it also compares the reference resolver's output to the expected
schedule without normalising, `detail` included, so the expected documents
are exactly what the reference implementation produces. It also checks that
every file of `0.1/resolution/` is referenced by a case and that every
referenced document exists.

## Identity cases

An identity case checks the content hashes of section 10.1 on a tariff plan.

| Member     | Meaning                                                                                                                                                                                      |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `document` | Path of the tariff plan.                                                                                                                                                                     |
| `expect`   | At least one of `planContentHash` (the hash of the plan revision) and `versionContentHashes` (an object mapping every version id to its hash); each hash is a lowercase hexadecimal SHA-256. |

The runner validates the plan against its schema, then compares each expected
hash with the one the implementation computes, as exact strings. When
`versionContentHashes` is given, the implementation must report a hash for
exactly the version ids it lists.

Identity case documents live under `0.1/identity/`. The reference suite is
[`tests/spec/conformance-identity.test.ts`](../../tests/spec/conformance-identity.test.ts);
it also checks that every file of `0.1/identity/` is referenced by a case.

## Price selection cases

A price selection case checks sections 6.5.4 to 6.5.6 of the specification: which
prices a consumer retains from several snapshots of one price index, from one
source or several, and which of them a view uses. Manifest 1.1.0 adds the kind.

| Member            | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `input.snapshots` | Paths of the price index snapshots, in any order.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `input.asOf`      | Optional, and never with `input.view`. The instant to replay: snapshots retrieved after it are not read.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `input.sources`   | Optional. How several sources combine: `{ "ranking": ["<source.id>", …], "onConflict": "EXCLUDE" }`, or `"PREFER_RANK"` to follow the ranking. Absent when all snapshots come from one source.                                                                                                                                                                                                                                                                                                                                                                                                   |
| `input.view`      | Optional. The view to take: `{ "name": "CONFIRMED_ONLY", "at": "<instant>" }`, or `"PLANNING"`, which takes an optional `maxForecastAgeSeconds`. `at` both selects the prices, as `asOf` does, and judges their freshness. Absent: every retained price is expected.                                                                                                                                                                                                                                                                                                                             |
| `expect`          | `{ "prices": "<path>" }`, a JSON array of the intervals retained, or used by the view, in time order, with the members of section 6.5.4, and for a view `"excluded": "<path>"`, the array of the intervals it excludes, as `{ start, end, reason, sourceId, snapshotId }`; with `input.sources`, `"conflicts": "<path>"`, the array of the intervals the sources disagree on, as `{ start, end, retainedSourceId?, settledBy?, statements }`, where `statements` lists `{ sourceId, snapshotId, value }` in ranking order; or `{ "refused": true, "rule": "<code>" }`, as for a resolution case. |

The runner validates every snapshot against its schema, then compares the
intervals in order: `start`, `end`, `publishedAt`, `retrievedAt` and `expiresAt` as instants, every other
member as written. `snapshotId` is the content hash of section 10.1, so these
cases check it too.

Price selection documents live under `0.1/price-selection/`. The reference suite
is
[`tests/spec/conformance-price-selection.test.ts`](../../tests/spec/conformance-price-selection.test.ts);
it also runs each case with its snapshots in reverse order.

## Price resampling cases

A price resampling case checks sections 6.6 and 6.7 of the specification: it
gives price index snapshots and slots, and states the price of each slot, or the
spans that leave it without one. A case whose slots are those of its snapshot
checks coverage alone.

| Member                 | Meaning                                                                                                                                                                                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input.snapshots`      | Paths of the price index snapshots, read together. Two that overlap are refused (ETP-SEM-071): choosing between them is not part of the case.                                                                                                               |
| `input.slots`          | The spans `{ start, end }` to price, in order and disjoint.                                                                                                                                                                                                 |
| `input.fractionDigits` | Optional. The digits the caller states for a mean that no finite decimal writes.                                                                                                                                                                            |
| `expect`               | `{ "prices": [...], "gaps": [...] }`; or `{ "refused": true, "rule": "<code>" }`. A price is `{ start, end, value, status, rounded? }`, one per priced slot. A gap is `{ start, end, reason }`, a maximal span inside a slot that is `ABSENT` or `UNKNOWN`. |

The runner validates every snapshot against its schema, without the rules of
section 13: a case may show that a faulty snapshot is refused. Prices and gaps are
compared in order, bounds as instants, `value` as written. Cases live under
`0.1/prices/`, and the reference suite is
[`tests/spec/conformance-price-resampling.test.ts`](../../tests/spec/conformance-price-resampling.test.ts).

## Conversion cases

A conversion case belongs to a source manifest (`scope.kind` is `source`): it
converts one document of the source format and checks the conversion report
and, optionally, the pivot document produced.

| Member   | Meaning                                                                                                                                                                                                                                                     |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input`  | `{ "document": "<path>", "options": { ... } }`: the source document and the converter options, which the source defines (default `{}`).                                                                                                                     |
| `expect` | `status` (`LOSSLESS`, `PARTIAL` or `UNSUPPORTED`); `findings`, each `{ "code", "category", "path"? }`; optional `output`, the path of the expected tariff plan, forbidden when the status is `UNSUPPORTED`; optional `compareProvenance` (default `false`). |

The case passes when:

1. the status is the expected one;
2. the findings match as a set: every expected finding matches a reported one
   with the same `code` and `category`, and the same `path` when the expected
   finding gives one, and every reported finding matches an expected one the
   same way. A finding's human text is not compared;
3. when the status is `UNSUPPORTED`, the converter returns no output (RFC
   section 12.1: no usable output). The manifest schema refuses a case that
   expects `UNSUPPORTED` and names an `output`, and the runner fails any
   result that carries one. With `LOSSLESS` or `PARTIAL`, an absent `output`
   means the produced document is not compared;
4. when `output` is given, the produced plan is schema-valid, produces no
   section 13 code for a consumer implementing no extension, and equals the
   expected plan under JCS, its top-level `provenance` left out unless
   `compareProvenance` is `true`.

A runner without a converter for the manifest's `source` fails every
conversion case of it.

The document is read as it is stored: the converter receives its exact bytes
as well as its JSON value, so that a source whose meaning depends on lexemes
(the digits of a number, say) can be converted from the text, and a document
that is not JSON at all can be a case. A document that does not parse as JSON
has no JSON value; the converter decides what to report. Which of the two
inputs a converter reads is an option of its source.

### Export conversion cases

In a manifest whose `scope.direction` is `export`, a conversion case goes the
other way: `input.document` is a resolved schedule (section 7.5) and
`input.options` are the exporter's options, which the source defines; the
optional `output` is the path of the expected document in the source format.
The case passes when:

1. the input is a valid `resolved-schedule` that produces no section 13 code;
2. the status and findings match, and an `UNSUPPORTED` result carries no
   output, as for an import;
3. when `output` is given, the emitted document and the expected one are both
   valid documents of the source format for that schedule, by the source's
   own validator (for OCPI 2.2.1, the reference validator, in the schedule's
   time zone), and they are equal under JCS.

A runner without an exporter for the manifest's `source` fails every export
conversion case of it. A schedule with a gap has a span without a price, which
an exporter must not fill with a default: it expects `UNSUPPORTED`. A schedule
whose intervals and gaps leave a span of its period uncovered, or whose period
is empty, is not a valid input (ETP-SEM-025), so no export case shows it; the
semantic cases of ETP-SEM-025 do.

## Round-trip cases

A round-trip case belongs to a source manifest: it reads one document of the
source format and emits it again in that same format, by the path `via`
names, then checks the conversion report and the emitted document. The
native paths exercise native preservation (section 12.4). The kind came with
manifest format 1.1.0; the `semantic` path with 1.2.0.

| Member   | Meaning                                                                                                                                                                                                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `input`  | As for a conversion case. The option `input` is the source's: `"raw"` (the default) reads the document's bytes, `"object"` its parsed JSON value.                                                                                                                                                                  |
| `via`    | `native-bytes`: emit the original bytes kept at import. `native-object`: emit the parsed document again. `semantic`: go through the pivot, see [Semantic round-trips](#semantic-round-trips).                                                                                                                      |
| `expect` | `status` and `findings` as for a conversion case; `output`, forbidden when the status is `UNSUPPORTED` and otherwise required unless `via` is `semantic`: either `{ "sameBytesAsInput": true }`, allowed only with `via: native-bytes` and a raw input, or the path of the expected document in the source format. |

The case passes when:

1. the status is the expected one;
2. the findings match as a set, as for a conversion case. A precision loss is
   expected with its `path`, the JSON Pointer of the number. An `UNSUPPORTED`
   result carries no emitted document, as for a conversion case;
3. with `sameBytesAsInput`, the emitted document is bytes equal to the input
   file, byte order mark included;
4. with a path, the emitted document (its JSON value, or its bytes read as
   UTF-8 JSON) equals the expected document under JCS. It is a document of
   the source format, not a pivot document: it is neither schema-validated nor
   checked against section 13.

Under JCS, two numbers are equal when they denote the same binary64 value:
the expected document cannot show which digits were lost. The findings do.

The three paths prove different things. `native-bytes` is the strongest: the
document comes back byte for byte. `native-object` proves only that the parsed
document comes back, with a `PRECISION_LOSS` finding for each number its
parsed value no longer states exactly; a document handed over already parsed
has no source text, so a loss that happened before the import cannot show (a
`LOSSLESS` object round-trip says nothing about the digits the caller lost).
`semantic` proves that the prices and their validity survive the pivot, not
the document.

A runner without a round-trip for the manifest's `source` and `via` skips the
case and says so; the reference suite treats a skipped case as a failure.

### Semantic round-trips

With `via: semantic`, the document is imported into a tariff plan, the plan is
resolved over a period without calendar observations, and the resolved
schedule is exported back to the source format. The case checks the meaning
that survives, not the bytes.

| Member                | Meaning                                                                                                                                              |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `input.options`       | The import options, as for an import conversion case.                                                                                                |
| `input.period`        | Required: `{ fromTariffDay, toTariffDay }`, the tariff days to resolve, as in a resolution case.                                                     |
| `input.exportOptions` | Required: the export options, as for an export conversion case.                                                                                      |
| `expect.schedule`     | Path of the expected resolved schedule. Required when the status is `LOSSLESS` or `PARTIAL`; allowed with `UNSUPPORTED`, to show where the gaps are. |
| `expect.output`       | Optional path of the expected document in the source format; never `sameBytesAsInput`, and forbidden when the status is `UNSUPPORTED`.               |

The status is the worst of the import, the resolution and the export, in the
order `LOSSLESS`, `PARTIAL`, `UNSUPPORTED`; the findings are those of the three
reports, in that order. A gap is reported once: the export refuses a schedule
with gaps with one `SCHEDULE_GAP` finding per gap, so the resolution reports
the features it could not carry (a subscription, say) but not its gaps again.
An import that refuses ends the round-trip with its own report. The case
passes when:

1. the status and the findings match, and an `UNSUPPORTED` result carries no
   emitted document, as for a conversion case;
2. when `expect.schedule` is given, the schedule the round-trip went through is
   a valid `resolved-schedule` and equals the expected one after the
   normalisation of a resolution case, also when the export refused it;
3. when `expect.output` is given, the emitted document equals it under JCS.

The tax rate an exporter writes is the one the plan states, or
`exportOptions.vatRatePercent` for a price that states none; the two never
contradict each other (RFC section 9.3). A semantic round-trip therefore
compares prices excluding VAT. A schedule with a gap keeps a span without a
price: the export refuses it, and the expected schedule shows that no default
or fallback price was put in its place.

## Runner library

[`scripts/conformance/runner.ts`](../../scripts/conformance/runner.ts) applies
these rules to one manifest and knows no implementation. A TypeScript
implementation provides a `ConformanceImplementation`: the specification
versions it supports (`specVersions`), schema validation
returning instance paths, the semantic codes of a set of documents, a
resolution returning a schedule or refusal codes, the content hashes of a
plan, optional converters keyed by source id, and optional round-trips keyed
by source id, then by `via`. A converter is called as
`convert(document, options, source)`: the parsed document (`undefined` when
the file is not JSON), the case options and the file's bytes. A round-trip is
called the same way and returns the emitted document as `output`: a
`Uint8Array` or a JSON value. A `semantic` round-trip also receives
`{ period, exportOptions }` as a fourth argument and returns the resolved
schedule it went through as `schedule`. Optional schedule exporters, keyed by source
id, serve export conversion cases: `export(schedule, options)` returns the
outcome with the emitted document as `output`, and `validate(document,
schedule)` returns why a document of the format is invalid for that schedule
(empty when it is valid). Then:

- `loadManifest(path)` reads a manifest and throws on a major format version
  other than 1;
- `runManifest(manifest, { baseDir, implementation })` throws on the same
  format versions, and on a `specVersion` the implementation does not list
  in `specVersions` (the reference implementation supports `"0.1"`); it runs
  every case and
  returns one `{ caseId, kind, passed, reason }` per case, with
  `skipped: true` for an unknown kind or an unbound round-trip, and `actual` holding what the
  implementation produced;
- `runProblems(results)` lists what makes a run unfit as evidence: no case
  executed, or a skipped case.

[`scripts/conformance/reference.ts`](../../scripts/conformance/reference.ts)
binds the reference implementation
(`referenceImplementation(converters, roundTrips, exporters)`);
the suites under `tests/spec/` run the manifests through it. An implementation
in another language applies the same rules with its own runner.

## Adding a case

1. Write the document under `0.1/schema/valid/` or `0.1/schema/invalid/`,
   named for what it shows (`window-starting-at-24-00.json`). Start an invalid
   case from a valid document and break one thing. A semantic case document
   goes under `0.1/semantic/`, named for what it holds
   (`contract-other-plan.json`), and a resolution case document under
   `0.1/resolution/` (`tariff-plan-first-match.json`).
2. Add its entry to `0.1/manifest.json`, with its `category`, `features` and
   `specSections`; a new feature id goes into `0.1/features.json` first. For an invalid case, list each expected `instancePath`,
   with the `keyword` hint ajv reports; run the reference runner to see the
   errors the validator reports. For a semantic case, list the expected codes.
   For a resolution case, derive the expected schedule by hand from the plan
   and section 7, then run the reference runner: a difference is a defect of
   the case, of the resolver or of the specification, never a reason to copy
   the resolver's output.
3. Run `mise exec -- bun run test tests/spec`.
4. Run `mise exec -- bun run conformance:matrix` and commit the regenerated
   [compatibility matrix](../../docs/compatibility/README.md), which counts
   the cases of every manifest; a test fails while it is out of date.

The cases are maintained by hand; no generator in the repository produces them.
To add the cases of a new source format, follow
[adding a source importer](../../docs/compatibility/README.md#adding-a-source-importer).

## Licence

The conformance cases under `spec/conformance/` and the examples under
`spec/examples/` are synthetic data invented by this project and released under
[CC0-1.0](../../LICENSES/CC0-1.0.txt). They contain no real tariff and no
text or schema from the OCPI specification.
