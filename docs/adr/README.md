# Architecture decision records

This directory records the decisions that shape the project: what was decided, why, and what
was set aside. An ADR is written when a choice constrains later work (a layout, a dependency
rule, a licence, a normative source) and is not obvious from the code.

## Format

- File name: `NNNN-<slug>.md`, numbered in order of creation (`0001`, `0002`…), slug in
  lower-case kebab case. A number is never reused.
- Sections, in this order:
  - **Status**: `Proposed`, `Accepted`, `Accepted (experimental phase)`, `Superseded by NNNN` or
    `Deprecated`, with the date.
  - **Context**: the forces and facts that call for a decision.
  - **Decision**: what is decided, stated so that a reviewer can check a change against it.
  - **Alternatives considered**: each option set aside and why.
  - **Consequences**: what becomes easier, harder or required.
- An accepted ADR is not rewritten. A changed decision gets a new ADR that supersedes the old one,
  and the old one's status is updated to point at it.
- While the project is experimental, decisions are `Accepted (experimental phase)`: binding for
  the code, but open to revision without a deprecation period.

## Index

| ADR                                                       | Title                                                              | Status                        |
| --------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------- |
| [0001](0001-rfc-first-energy-tariff-pivot.md)             | RFC-first Energy Tariff Pivot                                      | Accepted (experimental phase) |
| [0002](0002-internal-modules-and-dependency-rules.md)     | Internal modules and dependency rules                              | Accepted (experimental phase) |
| [0003](0003-etp-draft-revision-policy.md)                 | Revision policy for the ETP 0.1 draft                              | Accepted (experimental phase) |
| [0004](0004-importer-policy-for-unstated-context.md)      | Importer policy for an unstated time zone, currency or price basis | Proposed                      |
| [0005](0005-etp-revision-changelog-and-tag.md)            | One changelog and one version for the package and ETP revisions    | Accepted (experimental phase) |
| [0006](0006-rename-etp-to-oetm.md)                        | Rename ETP to OETM, identifiers unchanged                          | Accepted (experimental phase) |
| [0007](0007-serve-schemas-at-their-id.md)                 | Serve the JSON Schemas at their `$id` from GitHub Pages            | Accepted (experimental phase) |
| [0008](0008-price-scope-and-plan-composition.md)          | Price scope, composed plans and stated VAT rates                   | Accepted (experimental phase) |
| [0009](0009-price-index-observations.md)                  | Price index observations as immutable snapshots                    | Accepted (experimental phase) |
| [0010](0010-price-formula-on-an-index.md)                 | A fixed price formula on an observed index                         | Accepted (experimental phase) |
| [0011](0011-several-price-sources.md)                     | Combining the sources of a price index                             | Accepted (experimental phase) |
| [0012](0012-contract-lifecycle-and-effective-instants.md) | Contract lifecycle and effective instants                          | Accepted (experimental phase) |
| [0014](0014-refresh-from-several-price-sources.md)        | Refreshing a published tariff from several price sources           | Proposed                      |
| [0015](0015-reference-consumption-cost-consumer.md)       | A reference consumption-cost consumer outside the core             | Accepted (experimental phase) |
