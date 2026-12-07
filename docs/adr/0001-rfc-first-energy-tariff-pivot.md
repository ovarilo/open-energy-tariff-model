# 0001. RFC-first Energy Tariff Pivot

## Status

Accepted (experimental phase), 2026-12-07. Issues #23 and #58.

## Context

The repository converts energy supply tariffs (Gladys contracts, OCPI 2.2.1 tariffs) through an
internal representation (`src/domain`) that has no written specification. Its shape is whatever
the TypeScript types say, its JSON Schemas under `schemas/` are unversioned, and no second
implementation could be checked against it.

Issue #23 was re-scoped on 2026-12-07: the project writes an original, language-independent
specification of that representation first, with a versioned JSON Schema, and the TypeScript code
becomes its reference implementation (#58). OCPI Tariffs is a conceptual inspiration, not a
normative dependency and not a document to adapt.

The OCPI specification is published under the Creative Commons Attribution-NoDerivatives 4.0
International licence (CC BY-ND 4.0). This was read at `ocpi/ocpi`, file `copyright.asciidoc`,
commit `3979887793d934cdc64e2ca2c78b89cbbf79d56f` (the same text holds at tag `v2.2.1-d2`). The
repository has no `LICENSE` file; its OpenAPI companion repository states no licence at all.
NoDerivatives allows sharing the text unmodified with attribution, not distributing adapted
material.

Another general tariff standard is a known trap ([XKCD 927](https://xkcd.com/927/)): the
specification is only worth writing if it stays small, is driven by real source fixtures, and
maps to the formats that already exist instead of competing with them.

## Decision

1. **RFC first.** The specification is the normative artefact. Code, schemas and fixtures follow
   it; a change to the model starts as a change to the specification in the same pull request.
2. **Name and layout.** The specification is called the **Energy Tariff Pivot (ETP)**. It lives in
   this repository:
   - `spec/energy-tariff-pivot-0.1.md`: the RFC prose;
   - `spec/README.md`: entry point, versioning and licences;
   - `spec/schemas/0.1/*.schema.json`: JSON Schemas, `$id`
     `https://ovarilo.github.io/energy-tariff-ocpi/spec/0.1/<name>.schema.json`;
   - `spec/examples/0.1/`: example documents;
   - `spec/conformance/0.1/`: conformance cases (minimal in 0.1, extended by #59).
3. **Licences.**
   - RFC prose: **CC-BY-4.0** ([LICENSES/CC-BY-4.0.txt](../../LICENSES/CC-BY-4.0.txt)). Other
     projects may adapt and translate it with attribution, which a specification meant for
     independent implementations needs.
   - JSON Schemas: **Apache-2.0**, like the code: they are machine-readable artefacts that
     implementations embed and modify.
   - `spec/examples/` and `spec/conformance/`: synthetic data under **CC0-1.0**, like the existing
     fixtures, so that any implementation can vendor them without conditions.
   - No existing licence changes. The repository has no REUSE tooling, so no SPDX headers are
     required; the licences are recorded in `spec/README.md` and
     [docs/licensing.md](../licensing.md).
4. **OCPI is a conceptual reference only.** No OCPI prose, table or schema is copied or adapted
   into `spec/`. Field names are chosen independently where the concept differs. OCPI 2.2.1 types
   stay in `src/ocpi/v221` as the format the exporter targets.
5. **Sources of truth, in order.**
   1. The RFC prose is normative.
   2. The JSON Schema enforces structure.
   3. Semantic rules that a schema cannot express are listed in the RFC with stable codes and
      enforced by `src/validation/pivot`.
   4. The TypeScript types are the reference implementation, kept aligned by tests: every example
      and conformance document validates, and every schema enum equals the matching TypeScript
      constant array.
6. **In-place migration.** `src/domain` evolves into the 0.1 model; there is one source of truth,
   not a second model beside the current one. Old and new types may coexist only while the
   migration is in progress, and the unversioned `schemas/tariff-definition`,
   `calendar-observations` and `contract-parameters` schemas are removed when it completes.
7. **Composition.** The price components of a tariff version are organised in groups. Every group
   applicable to a version adds up. Within a group, the composition is one of:
   - `EXCLUSIVE`: exactly one element must match; none or several is an explicit gap (the current
     resolver's semantics);
   - `FIRST_MATCH`: the first matching element in document order applies;
   - `SUM`: every matching element applies and their prices add.

   There is no `BEST_MATCH` and no expression language.

## Alternatives considered

- **Code first, specification later** (document the existing IR once it settles). Rejected: the
  IR would keep encoding TypeScript conveniences, and a second implementation would have nothing
  to conform to.
- **Adapt the OCPI Tariffs module.** Rejected: CC BY-ND 4.0 forbids distributing adapted material,
  and OCPI's tariff model carries charging-session features (parking time, session duration) that
  energy supply contracts do not have, while it lacks contracts and external calendars.
- **A separate repository or a workspace package for the specification.** Rejected for now: one
  repository keeps the RFC, the schemas and the reference implementation changing in the same
  pull request. To revisit when the specification gets an independent governance.
- **A parallel model plus an adapter from the current IR.** Rejected: two models drift, and the
  adapter would become the real specification. The in-place migration costs a few pull requests
  during which old and new types coexist.
- **`FIRST_MATCH` and `SUM` only.** Rejected: `EXCLUSIVE` is what the resolver does today, and its
  explicit gap on overlap or absence is what keeps a missing price from becoming a silent zero.
- **A `BEST_MATCH` composition or an expression language.** Rejected: neither is required by a
  source fixture today, and both make resolution harder to reproduce across implementations.

## Consequences

- Every model change touches `spec/` first, then schemas, examples, conformance cases and code in
  the same pull request.
- The RFC needs its own licence file and a section in [docs/licensing.md](../licensing.md).
- Contributors must not paste OCPI text or schemas into `spec/`; a quotation, where one is needed
  in documentation, follows the existing recommendation in [docs/licensing.md](../licensing.md).
- The model stays experimental (0.x): breaking changes are allowed until independent
  implementations and a community governance exist (#23).

## Notes

- 2026-12-07: the migration of decision 6 is complete. The unversioned
  `schemas/tariff-definition`, `calendar-observations` and `contract-parameters` schemas and the
  `fixtures/ir/` golden files were removed in the fifth pull request of #58;
  [`spec/schemas/0.1/`](../../spec/schemas/0.1/) is the only schema set of the model.
