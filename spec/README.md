# Open Energy Tariff Model specification

This directory holds the Open Energy Tariff Model (OETM): a neutral, JSON-based
representation of electricity supply tariffs, their versions and the external
calendars that select their prices. The current draft is
[OETM 0.1](open-energy-tariff-model-0.1.md), an experimental release that may change
incompatibly.

## Layout

| Path                                                                 | Content                                                                     |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [`open-energy-tariff-model-0.1.md`](open-energy-tariff-model-0.1.md) | The RFC: normative prose of OETM 0.1, with the semantic rules (Section 13). |
| [`schemas/0.1/`](schemas/0.1/)                                       | JSON Schemas (draft 2020-12) of the seven document types and shared values. |
| [`examples/0.1/`](examples/0.1/)                                     | Synthetic worked examples, named `<schema>.<name>.json`.                    |
| [`conformance/0.1/`](conformance/0.1/)                               | Language-independent conformance cases and their manifest.                  |
| [`conformance/README.md`](conformance/README.md)                     | Manifest format and how a case is judged.                                   |

Every schema has the `$id`
`https://ovarilo.github.io/open-energy-tariff-model/spec/<specVersion>/<name>.schema.json`.
The `$id` names the schema of a specification version, not of one revision
([Versioning](#versioning)).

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
  `SUBSCRIPTION` components, `value` absent or `null` exactly when an observation is `UNKNOWN`).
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
| RFC prose (`open-energy-tariff-model-*.md`)                  | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/)                     |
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
carries its `specVersion`. A new version adds new directories; the files of
one version are never rewritten to describe another one.

`specVersion` is `MAJOR.MINOR` (RFC Section 10.2). While the major version is
0, any minor version may change incompatibly: OETM 0.x is a draft, not a stable
interchange format. From 1.0 on, a minor version only adds optional members
and values.

### Revisions of 0.1

The files of 0.1 change in place while it is a draft. Each published state of
them is a **revision**, labelled `0.1.0-alpha.N` (RFC Section 10.3, decided in
[ADR 0003](../docs/adr/0003-etp-draft-revision-policy.md)). The line below is
the only place of this README that names the current label; the RFC status
table and the `$comment` of every schema of `schemas/0.1/` carry the same label,
and `tests/spec/revision-label.test.ts` checks that they agree.

Current revision: `0.1.0-alpha.3`, in preparation, not tagged.

| Artefact                                                 | What it says about the revision                                                                                                          |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Document `specVersion`                                   | Nothing: `"0.1"` in every revision of 0.1. Documents carry no revision.                                                                  |
| RFC status table                                         | The label of the revision this text describes, and whether that revision is tagged or in preparation.                                    |
| Schema `$comment`                                        | The label of the revision the schema belongs to.                                                                                         |
| Schema `$id` and path (`schemas/0.1/`)                   | Nothing: they name version 0.1. The `$id` serves the latest tagged revision ([ADR 0007](../docs/adr/0007-serve-schemas-at-their-id.md)). |
| Git tag `v0.1.0-alpha.N`                                 | Pins the published revision: RFC, schemas, examples and conformance cases at one commit. Never moved or reused.                          |
| `CHANGELOG.md`                                           | What each revision changed, under a heading named after its label, breaking changes marked **Breaking:**.                                |
| Conformance manifests (`specVersion`, `manifestVersion`) | `specVersion` is `"0.1"`; `manifestVersion` versions the manifest format. Cases are pinned by the revision's tag.                        |
| `package.json` version                                   | The label of the latest published revision: the package is released with each revision (ADR 0005).                                       |

**Which changes need a new label.** A change is one of:

- **Editorial**: wording, typos, links, non-normative sections, examples and
  case descriptions, with no change to any requirement, to the set of
  documents a schema accepts, or to the expected outcome of a conformance
  case. It needs no new label.
- **Normative, compatible**: it changes a requirement, a schema or a case
  outcome, but every document that conformed to the previous revision still
  conforms and means the same thing (a new optional member, a new enumerated
  value, a new conformance case for an existing rule). It needs a new label.
- **Normative, incompatible**: some document that conformed to the previous
  revision no longer conforms, or is resolved, identified or reported
  differently (a new required member, a stricter rule, a removed value, a
  changed outcome of an existing case). It needs a new label, and its
  changelog entry starts with **Breaking:** and names the RFC section.

Specifying an outcome that the previous revision left open (a choice between
two reasons, a written form, a refusal it did not require) is classified by the
same test: if some document or output that conformed to the previous revision
no longer conforms, the change is incompatible, whatever the reference
implementation already did (the code is not normative, RFC Section 1.3).

A document that uses a compatible addition is still refused by a consumer of
the previous revision: the schemas are closed, so it is refused, never misread.

**When the label moves.** The tree carries the label of its latest revision:
marked "in preparation" in the RFC status row until that revision is tagged,
then marked tagged. Editorial changes after a tag keep the label and the tagged
mark. The first normative change after a tag raises `N` by one and sets the row
back to "in preparation", in the same pull request as its changelog entry;
later normative changes before the next tag keep that label. Publishing a
revision is one commit that marks the RFC status row as tagged, with its date,
sets the RFC `Date` row to that date, renames the `## Unreleased` section of
[`CHANGELOG.md`](../CHANGELOG.md) to `## [0.1.0-alpha.N] - YYYY-MM-DD` and sets
the `package.json` version to `0.1.0-alpha.N`, then the tag `v0.1.0-alpha.N` on
that commit ([ADR 0005](../docs/adr/0005-etp-revision-changelog-and-tag.md)).

**Reproducing a historical document.** Check out the revision's tag and run
`mise exec -- bun run test tests/spec`: it validates the documents and runs the
cases of that revision. A document or fixture kept outside this repository
keeps the label of the revision it was checked against next to it; the
document itself has no place for it.

**No negotiation.** OETM 0.1 has no mechanism to declare, request or negotiate
a revision. A consumer implements one revision and validates every
`specVersion: "0.1"` document against it.
