# Energy Tariff Pivot specification

This directory holds the Energy Tariff Pivot (ETP): a neutral, JSON-based
representation of electricity supply tariffs, their versions and the external
calendars that select their prices. The current draft is
[ETP 0.1](energy-tariff-pivot-0.1.md), an experimental release that may change
incompatibly.

## Layout

| Path                                                       | Content                                                                    |
| ---------------------------------------------------------- | -------------------------------------------------------------------------- |
| [`energy-tariff-pivot-0.1.md`](energy-tariff-pivot-0.1.md) | The RFC: normative prose of ETP 0.1, with the semantic rules (Section 13). |
| [`schemas/0.1/`](schemas/0.1/)                             | JSON Schemas (draft 2020-12) of the five document types and shared values. |
| [`examples/0.1/`](examples/0.1/)                           | Synthetic worked examples, named `<schema>.<name>.json`.                   |
| [`conformance/0.1/`](conformance/0.1/)                     | Language-independent conformance cases and their manifest.                 |
| [`conformance/README.md`](conformance/README.md)           | Manifest format and how a case is judged.                                  |

Every schema has the `$id`
`https://ovarilo.github.io/energy-tariff-ocpi/spec/<specVersion>/<name>.schema.json`.

The examples show valid documents, not the output of a given importer. In the
Gladys conversion report example, the category of each finding is
illustrative: the Gladys importer's classification of these notes is settled
by #58.

## Sources of truth

- **The RFC prose is normative.** Where it and a schema disagree, the prose
  wins and the disagreement is a defect of the draft (RFC Section 1.3).
- **The JSON Schemas enforce structure**: required and allowed members, types,
  enumerations, string shapes (decimals, dates, times, zones, currencies) and
  the few conditional members a schema can express (`period` only on
  `SUBSCRIPTION` components, `value` absent exactly when a day is `UNKNOWN`).
- **Semantic rules** cover what a schema cannot express: uniqueness of
  identifiers, ordering of dates and windows, references between members, and
  rules that apply when documents are combined. Each has a stable `ETP-SEM-NNN`
  code, listed in RFC Section 13, which is the single list of them. The
  validator in `src/validation/pivot` checks them.
- **The TypeScript code is the reference implementation.** It is not
  normative; tests keep it aligned with the specification: every example and
  conformance document validates, and `tests/domain/pivot-enums.test.ts`
  checks the schema enumerations and the semantic rule codes against the
  code's constant lists. Where the code differs from the prose, the code is
  wrong.

To tell whether a constraint is structural or semantic, look it up in RFC
Section 13: a constraint with an `ETP-SEM` code is semantic, any other
constraint on a document's shape is enforced by its schema.

## Validating

```sh
mise exec -- bun run test tests/spec
```

The suite compiles every schema with [Ajv](https://ajv.js.org/) for JSON
Schema draft 2020-12 in strict mode, with all errors collected and the
`ajv-formats` formats, then:

- runs every case of `conformance/0.1/manifest.json` as described in
  [`conformance/README.md`](conformance/README.md): schema cases against the
  schema they name, semantic cases through the semantic validation, resolution
  cases through the reference resolver;
- validates every example of `examples/0.1/` against the schema named by its
  file name prefix;
- checks that the RFC names every enumerated value and property name of the
  schemas.

Any JSON Schema 2020-12 validator with format checking can run the same cases.
Schema validation alone does not make a conforming document: the semantic
rules of RFC Section 13 apply too.

## Licences

| Content                                                      | Licence                                                                       |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| RFC prose (`energy-tariff-pivot-*.md`)                       | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)                     |
| JSON Schemas (`schemas/`)                                    | [Apache-2.0](../LICENSE), like the code                                       |
| Examples and conformance cases (`examples/`, `conformance/`) | [CC0-1.0](../LICENSES/CC0-1.0.txt): synthetic data, no real offer or customer |

The licence choices are recorded in
[`docs/licensing.md`](../docs/licensing.md). OCPI is a conceptual reference
only; this directory contains no OCPI specification text or schema.

The `licence` in a document's `provenance` or `source` describes the source the
document models, not the file: the synthetic Gladys examples say that their
modelled source states no licence, while the example files themselves are
CC0-1.0.

## Versioning

Each specification version has its own directories (`schemas/0.1/`,
`examples/0.1/`, `conformance/0.1/`) and its own RFC file, and every document
carries its `specVersion`. A new version adds new directories; the files of a
published version are not rewritten to describe another one.

`specVersion` is `MAJOR.MINOR` (RFC Section 10.2). While the major version is
0, any minor version may change incompatibly: ETP 0.x is a draft, not a stable
interchange format. From 1.0 on, a minor version only adds optional members
and values.
