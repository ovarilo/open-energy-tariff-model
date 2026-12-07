# Energy Tariff Pivot conformance cases

Language-independent test cases for the Energy Tariff Pivot (ETP). An
implementation in any language can run them to check that it accepts and
rejects the same documents as the reference implementation.

Cases live in one directory per specification version: `0.1/` holds the cases
of ETP 0.1. The worked examples in [`../examples/0.1/`](../examples/0.1/) are
separate: every example is a valid document, and the reference test suite
validates each one against the schema named by its file name prefix
(`<schema>.<name>.json`).

## Manifest

`0.1/manifest.json` lists every case:

```json
{
  "specVersion": "0.1",
  "cases": [
    {
      "id": "schema/invalid/price-as-number",
      "kind": "schema",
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

| Field      | Meaning                                                                                                                                                                                   |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`       | Unique, stable identifier of the case. By convention the document path without its extension.                                                                                             |
| `kind`     | What the case checks: `schema` (fields of this table), `semantic` (see [Semantic cases](#semantic-cases)) or `resolution` (see [Resolution cases](#resolution-cases)).                    |
| `schema`   | Document schema to validate against: `tariff-plan`, `contract`, `calendar-observation-snapshot`, `resolved-schedule` or `conversion-report` (file `../schemas/0.1/<schema>.schema.json`). |
| `document` | Path of the case document, relative to `0.1/`.                                                                                                                                            |
| `expect`   | `{ "valid": true }`, or `{ "valid": false, "errors": [...] }` with the errors the document must produce.                                                                                  |

Other `kind` values are reserved. A runner must skip, not fail, a case whose
kind it does not know.

## How a schema case is judged

The runner registers every schema of `../schemas/0.1/` with a JSON Schema
2020-12 validator, collects all errors (not only the first), and validates the
document against the schema named by `schema`.

- A case expecting `valid: true` passes when the validator reports no error.
- A case expecting `valid: false` passes when the document is rejected, every
  expected error is reported with the same `instancePath` (a JSON Pointer into
  the document) and the same `keyword` (the JSON Schema keyword that failed,
  such as `required`, `pattern` or `enum`), and no error is reported at any
  other `instancePath`. Additional errors at an expected path are allowed,
  since validators differ in how many keywords they report for one bad value.

The last rule keeps each invalid document minimal: it is valid except at the
locations its case names, so it fails for the reason it states and no other.

The reference runner is
[`tests/spec/conformance-schema.test.ts`](../../tests/spec/conformance-schema.test.ts)
(ajv in strict mode). It also checks that case ids are unique, that every case
file is referenced by the manifest and exists, and that every document schema
has at least one valid case.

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

| Field       | Meaning                                                                                                                                                                             |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | Unique, stable identifier: `semantic/etp-sem-<nnn>-<rule name>` for a case showing a rule, `semantic/valid-<what>` for a case expecting no code.                                    |
| `documents` | At most one document per document schema, keyed by the schema name (`tariff-plan`, `contract`, ...), each a path relative to `0.1/`. A case may reuse any case document.            |
| `consumer`  | Optional. What the consumer under test implements: `implementedExtensions`, the extension namespace URIs (default: none). The consumer always implements specification version 0.1. |
| `expect`    | `{ "codes": [...] }`: the rule codes the documents must produce together; `[]` for a valid control.                                                                                 |

### How a semantic case is judged

The runner first validates every document against its schema; a document that
is not schema-valid fails the case. It then checks the documents alone and
together, as a consumer implementing 0.1 and the extensions of `consumer`, and
collects the codes of every violation reported. The case passes when the set of
codes reported equals the set of `expect.codes`: each expected code is
reported, and no other code is. Paths and counts of findings are not compared.

Each case document is the smallest schema-valid document that shows its rule,
so a case fails for the reason it states and no other.

Two rules have no case:

- **ETP-SEM-001 UNSUPPORTED_SPEC_VERSION.** The schemas fix `specVersion` to
  `"0.1"`, so a schema-valid document never carries a version a 0.1 consumer
  refuses.
- **ETP-SEM-021 NON_CONFIRMED_OBSERVATION_USED.** It constrains a resolver, not
  a document, so it is shown by the reference resolver's tests and by the
  resolution cases, not by a semantic case.

The reference runner is
[`tests/spec/conformance-semantic.test.ts`](../../tests/spec/conformance-semantic.test.ts).
It also checks that every file of `0.1/semantic/` is referenced by a case, that
every referenced document exists, and that the cases together show every rule
of section 13 but the two above.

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

| Field                | Meaning                                                                                                                                                                                                                                                                       |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                 | Unique, stable identifier: `resolution/<what the case shows>`.                                                                                                                                                                                                                |
| `input.tariffPlan`   | Path of the plan to resolve, relative to `0.1/`.                                                                                                                                                                                                                              |
| `input.contract`     | Optional. Path of the contract to resolve the plan with.                                                                                                                                                                                                                      |
| `input.observations` | Paths of the calendar observation snapshots, combined as section 6.3 describes; `[]` when the plan references no calendar or none is given.                                                                                                                                   |
| `input.period`       | The half-open range of tariff days `[fromTariffDay, toTariffDay)` to resolve (section 7.1): from `fromTariffDay` at the day start of the plan's calendar reference, or at 00:00 without one, to `toTariffDay` at that time.                                                   |
| `consumer`           | Optional. What the resolver under test implements: `implementedExtensions`, the extension namespace URIs (default: none), as for a semantic case.                                                                                                                             |
| `expect`             | `{ "schedule": "<path>" }`, the resolved schedule the resolver must produce, gaps included; or `{ "refused": true, "rule": "<code>" }` when the resolver must refuse the request and produce no schedule, `rule` naming the section 13 rule (`ETP-SEM-...`) the inputs break. |

Paths may point anywhere under `spec/`: a case reuses the worked examples
(`../../examples/0.1/...`) and the documents of other cases.

### How a resolution case is judged

The runner first validates every input document against its schema, and the
expected schedule against `resolved-schedule`; a document that is not
schema-valid fails the case. It then resolves the inputs.

- A case expecting `refused` passes when the resolver refuses the request
  for the expected reason: it produces no schedule, gapped or not, and reports
  the code given by `rule`. How the code is reported is up to the
  implementation; the reference resolver starts one of its warnings with it.
- A case expecting a schedule passes when the resolver produces a schedule
  equal to the expected one after both are normalised:

  1. every gap's `detail` is removed: it is free text for humans;
  2. adjacent gaps with the same `reason`, the `end` of one equal to the
     `start` of the next, are merged into one;
  3. adjacent intervals of the same `date`, the `endTime` of one equal to the
     `startTime` of the next, with equal `pricePerKwh`, `versionId`,
     `contributions` and `calendarValue`, are merged into one;
  4. decimal strings (`pricePerKwh`, contribution `price`) are compared as
     strings, not by numeric value: their number of fractional digits is
     part of the expected result (sections 3.2 and 9.2), so `0.30` does not
     match `0.3`.

  Equality is JSON value equality: the order of array items counts, the order
  of object members does not.

Steps 2 and 3 follow from section 7.5, under which a resolver MAY merge such
spans or not. The reference runner,
[`tests/spec/conformance-resolution.test.ts`](../../tests/spec/conformance-resolution.test.ts),
is stricter: it compares the reference resolver's output to the expected
schedule without normalising, `detail` included, so the expected documents
are exactly what the reference implementation produces. It also checks that
every file of `0.1/resolution/` is referenced by a case and that every
referenced document exists.

## Adding a case

1. Write the document under `0.1/schema/valid/` or `0.1/schema/invalid/`,
   named for what it shows (`window-starting-at-24-00.json`). Start an invalid
   case from a valid document and break one thing. A semantic case document
   goes under `0.1/semantic/`, named for what it holds
   (`contract-other-plan.json`), and a resolution case document under
   `0.1/resolution/` (`tariff-plan-first-match.json`).
2. Add its entry to `0.1/manifest.json`. For an invalid case, list each
   expected `instancePath` and `keyword`; run the reference runner to see the
   errors the validator reports. For a semantic case, list the expected codes.
   For a resolution case, derive the expected schedule by hand from the plan
   and section 7, then run the reference runner: a difference is a defect of
   the case, of the resolver or of the specification, never a reason to copy
   the resolver's output.
3. Run `mise exec -- bun run test tests/spec`.

The cases are maintained by hand; no generator in the repository produces them.

## Licence

The conformance cases under `spec/conformance/` and the examples under
`spec/examples/` are synthetic data invented by this project and released under
[CC0-1.0](../../LICENSES/CC0-1.0.txt). They contain no real tariff and no
text or schema from the OCPI specification.
