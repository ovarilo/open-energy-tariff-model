# 0003. Revision policy for the ETP 0.1 draft

## Status

Accepted (experimental phase), 2026-12-08. Issue #96. Rules 2 and 6 amended by
[ADR 0005](0005-etp-revision-changelog-and-tag.md): a revision is the tag `v<label>`, a release
`## [<label>] - YYYY-MM-DD` of `CHANGELOG.md`, and the `package.json` version follows it.

## Context

The Energy Tariff Pivot ([ADR 0001](0001-rfc-first-energy-tariff-pivot.md)) is a draft. Its
prose, JSON Schemas and conformance cases keep changing while every document says
`specVersion: "0.1"`: #91 added the `daysOfWeek` condition, #103 made a resolved schedule that
does not cover its period invalid. A document, a fixture or a consumer cannot tell which state of
0.1 it was written against. Before the RFC is first shared outside the project, each published
state has to be identifiable, without a negotiation mechanism (#96).

Facts that constrain the answer:

- `specVersion` is `MAJOR.MINOR` (RFC Section 10.2) and every schema pins it with
  `const: "0.1"`. Every example, conformance case, fixture and importer output carries it.
- The schemas' `$id`s (`https://ovarilo.github.io/energy-tariff-ocpi/spec/0.1/<name>.schema.json`)
  are how the validator (`src/validation/pivot/validate-document.ts`) and the conformance runner
  find them.
- Conformance manifests carry `specVersion` and their own `manifestVersion`, which versions the
  manifest format.
- The package is private at version 0.0.0 and the repository has no tag. `CHANGELOG.md` has only
  an `## Unreleased` section and marks incompatible entries with **Breaking:**.
- The schemas are validated by Ajv in strict mode, which rejects unknown keywords.

## Decision

1. **Label.** Each published revision of a draft version is labelled
   `MAJOR.MINOR.0-alpha.N`: `MAJOR.MINOR` is the `specVersion`, `N` starts at 1. The first label
   of 0.1 is `0.1.0-alpha.1`. The label appears in the RFC status table (row `Revision`) and in
   the `$comment` of every schema of `spec/schemas/0.1/`, and `spec/README.md` names it.
   `tests/spec/revision-label.test.ts` checks that the three agree and that `MAJOR.MINOR` equals
   `SPEC_VERSION`.
2. **Pinning.** A revision is published as the git tag `etp-v<label>` (for example
   `etp-v0.1.0-alpha.1`) on a commit that marks the RFC status row as tagged with its date, sets
   the RFC `Date` row to that date and renames `## Unreleased` in `CHANGELOG.md` to
   `## ETP <label> - YYYY-MM-DD`. The tag fixes the
   RFC, schemas, examples and conformance cases of the revision. It is never moved or reused. No
   tag is created by this decision.
3. **Documents carry no revision.** `specVersion` keeps the value `"0.1"` in every revision of
   0.1, and no document member records the revision. Schema `$id`s and paths stay those of
   version 0.1. A document conforms to a revision when it conforms to the RFC and schemas at that
   revision's tag.
4. **Change classes.** Every change to `spec/` is one of:
   - **editorial**: no requirement, no set of accepted documents and no expected outcome of a
     conformance case changes. No new label.
   - **normative, compatible**: a requirement, a schema or a case outcome changes, but every
     document that conformed to the previous revision still conforms with the same meaning (a new
     optional member or enumerated value, a new case for an existing rule). New label. Example:
     #91 (`daysOfWeek`).
   - **normative, incompatible**: a document that conformed to the previous revision no longer
     conforms, or is resolved, identified or reported differently. New label, and the changelog
     entry starts with **Breaking:** and names the RFC section. Example: #103
     (`ETP-SEM-025 SCHEDULE_COVERAGE`).

   The question is always asked about documents of the previous revision, so the same edit can
   fall in either normative class. For #79 (the `provenance.licence` value when a source states
   no licence): allowing `NOASSERTION` beside the plain-words statement is compatible; requiring
   one of the two and refusing the other is incompatible, because documents written with the
   refused form stop conforming.

   Specifying an outcome that the previous revision left open (a choice between two reasons, a
   written form, a refusal it did not require) is classified by the same test. If some document
   or output that conformed to the previous revision no longer conforms, the change is
   incompatible, whatever the reference implementation already did: the code is not normative
   (RFC Section 1.3). It is compatible only when every outcome the previous revision admitted is
   still admitted.

5. **When the label moves.** The tree carries the label of its latest revision, marked "in
   preparation" in the RFC status row until that revision is tagged, then marked tagged. Editorial
   changes after a tag keep the label and the tagged mark. The first normative change after a tag
   raises `N` by one and sets the row back to "in preparation", in the same pull request as its
   changelog entry; further normative changes before the next tag keep that label.
6. **Other version numbers stay independent.** `manifestVersion` versions the manifest format,
   `package.json` versions the package, and neither moves with a revision. A manifest of 0.1 keeps
   `specVersion: "0.1"`; the revision's tag pins its cases.
7. **No negotiation.** No member, header, parameter or rule declares, requests or negotiates a
   revision. A consumer implements one revision, validates every `specVersion: "0.1"` document
   against it, and states that revision in its own documentation.

## Alternatives considered

- **A `specRevision` member in every document.** Rejected: it changes all five schemas and the
  RFC, every existing document and importer output would have to be rewritten or the member made
  optional (then absent in most documents), and a consumer that reads it is one step from
  negotiating. Archives that need the revision keep it next to the document.
- **Changing `specVersion` to `0.1.0-alpha.N` or adding a patch level.** Rejected: a breaking
  change of the version field's shape that invalidates every existing document, against ETP-SEM-001
  and RFC Section 10.2, for information the tag already provides.
- **Revision-specific `$id`s or directories** (`spec/0.1.0-alpha.1/…`, `schemas/0.1-alpha.1/`).
  Rejected: every revision would copy the whole tree, and the validator, the manifests and the
  conformance runner would have to move with each one. The tag already pins the bytes.
- **Bumping `specVersion` to 0.2, 0.3… for each incompatible change.** Rejected: the minor version
  marks a published specification version with its own directories; using it for every draft
  step would spread directories and make `0.1` mean nothing.
- **Date-stamped labels** (`0.1-2026-12-08`). Rejected: two revisions on one day collide and dates
  do not sort as SemVer pre-releases do; `0.1.0-alpha.N` sorts before a final `0.1.0` with any
  SemVer tool.
- **`0.1-rev.N` or `0.1.N`.** Rejected: neither is SemVer, and `0.1.N` reads as a released patch
  of a stable version.
- **A machine-readable marker as a schema keyword** (`x-revision`) or a `$defs` constant.
  Rejected: Ajv strict mode refuses unknown keywords, and a string `const` would have to be named
  in the RFC as a code token (`tests/spec/prose-schema-consistency.test.ts`) and could be mistaken
  for a document member. `$comment` is part of JSON Schema 2020-12 and ignored by validation.
- **A label in each conformance manifest.** Rejected: it is a new manifest member (a
  `manifestVersion` minor bump on every manifest) for information the tag already provides.

## Consequences

- Each published revision is reproducible: check out `etp-v<label>`, install with the lockfile and
  run `mise exec -- bun run test tests/spec`.
- Every document written so far still validates unchanged: no schema accepts or refuses a
  different document, and no `$id` moved.
- Authors of a normative change classify it, raise the label if it is the first since the last
  tag, and mark incompatible ones **Breaking:** in the changelog. A reviewer checks the class
  against this ADR.
- A document kept outside the repository does not say which revision it was checked against;
  whoever archives it records the label beside it.
- A final `0.1.0` (end of the draft) and any later patch policy are left to a future ADR.
