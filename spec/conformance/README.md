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
| `kind`     | What the case checks. Only `schema` exists in 0.1.                                                                                                                                        |
| `schema`   | Document schema to validate against: `tariff-plan`, `contract`, `calendar-observation-snapshot`, `resolved-schedule` or `conversion-report` (file `../schemas/0.1/<schema>.schema.json`). |
| `document` | Path of the case document, relative to `0.1/`.                                                                                                                                            |
| `expect`   | `{ "valid": true }`, or `{ "valid": false, "errors": [...] }` with the errors the document must produce.                                                                                  |

Other `kind` values are reserved. Semantic cases (rules that JSON Schema cannot
express, reported with stable codes) and resolution cases (a plan, a contract
and calendar observations in, a resolved schedule out) will be added by
[#59](https://github.com/juherr/energy-tariff-ocpi/issues/59). A runner must
skip, not fail, a case whose kind it does not know.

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

## Adding a case

1. Write the document under `0.1/schema/valid/` or `0.1/schema/invalid/`,
   named for what it shows (`window-starting-at-24-00.json`). Start an invalid
   case from a valid document and break one thing.
2. Add its entry to `0.1/manifest.json`. For an invalid case, list each
   expected `instancePath` and `keyword`; run the reference runner to see the
   errors the validator reports.
3. Run `mise exec -- bun run test tests/spec`.

The cases are written by hand; no generator produces them.

## Licence

The conformance cases under `spec/conformance/` and the examples under
`spec/examples/` are synthetic data invented by this project and released under
[CC0-1.0](../../LICENSES/CC0-1.0.txt). They contain no real tariff and no
text or schema from the OCPI specification.
