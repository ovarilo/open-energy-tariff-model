# 0007. Serve the JSON Schemas at their `$id` from this repository's GitHub Pages

## Status

Accepted (experimental phase), 2026-12-21. Issue #109. Amends rule 2 of
[ADR 0006](0006-rename-etp-to-oetm.md) for the schema `$id`s only, as its rule 5 foresaw.

## Context

Every schema `$id` pointed to `https://ovarilo.github.io/energy-tariff-ocpi/…`, which returns 404.
A consumer that resolves a `$id`, or a `$ref` built from one, over the network cannot fetch the
schema, and the OETM RFC must not be shared outside the project in that state (#109).

- GitHub Pages serves a project site at `https://<owner>.github.io/<repository>/`. The
  repository was renamed from `energy-tariff-ocpi` to `open-energy-tariff-model`; Pages does not
  redirect a project site after a rename, so the old `$id` path could only be served by another
  repository holding a copy.
- A free organization cannot serve Pages from a private repository. The site goes live when the
  repository becomes public (#164).
- No document member holds a schema `$id`: documents carry `specVersion`, not `$schema`. A
  changed `$id` changes how a consumer registers or looks up the schemas, not which documents
  conform. The former URLs were never served, so nobody can have fetched a schema from them.
- The repository is private and revision `0.1.0-alpha.1` was not shared outside the project.
- `$id`s name a specification version, not a revision (ADR 0003 rule 3): the URL of 0.1 serves
  one revision at a time.

Julien chose this option on 2026-12-21 over keeping the URLs with a separate public
`ovarilo.github.io` repository, and over declaring the `$id`s names only.

## Decision

1. **New base.** Every JSON Schema of this repository has the `$id`
   `https://ovarilo.github.io/open-energy-tariff-model/<site path>`. The site path is the
   schema's path in the repository, except that `spec/schemas/<version>/` is served as
   `spec/<version>/`: the specification schemas keep the form
   `…/spec/0.1/<name>.schema.json`. This covers the five 0.1 document schemas and
   `common.schema.json`, the conformance manifest, capability and feature schemas, the OCPI 2.2.1
   tariff schema and the compatibility matrix schema.
2. **Mapping.** `https://ovarilo.github.io/energy-tariff-ocpi/<path>` becomes
   `https://ovarilo.github.io/open-energy-tariff-model/<path>`, path unchanged. RFC Section 10.4
   states it for the specification schemas.
3. **Classification.** A normative, incompatible change (ADR 0003 rule 4): a consumer that looks
   schemas up by their alpha.1 `$id` must change. It raises the revision label to
   `0.1.0-alpha.2` in preparation and has a **Breaking:** changelog entry. Documents need no
   change, so no validator has to accept a former form: the reference validator never sees a
   `$id` in a document.
4. **Serving.** `bun run schemas:site [revision]` writes the site to `dist/schema-site`: every
   `*.schema.json` under `spec/`, `schemas/` and `docs/` byte for byte at its site path, an index
   page and `.nojekyll`. It refuses a schema whose `$id` is not the base plus its site path, and
   `tests/scripts/schema-site.test.ts` checks every schema of the tree the same way. The workflow
   `.github/workflows/schemas-pages.yml` deploys it to GitHub Pages from the tag of a published
   release, or from a tag given by hand; never from `main`.
5. **Other identifiers stay.** The `ETP-SEM-NNN` rule codes, the `ETP-` case ids, the extension
   URI `https://github.com/juherr/energy-tariff-ocpi/extensions/open-energy-tariffs/v1` and the
   refresh event source `energy-tariff-ocpi/tempo-refresh` keep their form; ADR 0006 rule 5
   still governs them.

## Alternatives considered

- **Keep the `$id`s and serve them from a public `ovarilo/ovarilo.github.io` repository** under
  `/energy-tariff-ocpi/`. Changes no identifier, but keeps the former name in every public URL
  and needs a second repository kept in step at each release.
- **Declare the `$id`s identifiers only.** Nothing to host, but a consumer resolving `$ref`s over
  the network keeps failing.
- **Serve from `main`.** Always current, but would serve unreleased schema changes at the URL of
  a tagged version.
- **Per-revision URLs** (`…/spec/0.1.0-alpha.2/…`). Rejected by ADR 0003 for the `$id`s; immutable
  copies of a revision remain available from its tag and can be attached to its release (#167).

## Consequences

- Once the repository is public and Pages is enabled with the "GitHub Actions" source, each
  published release serves its schemas at their `$id`. Until then the URLs return 404.
- Publishing a prerelease moves what the 0.1 URLs serve; the release notes say so.
- A schema added under `spec/`, `schemas/` or `docs/` must carry the `$id` of its site path, or
  the tests fail.
