# 0005. A changelog of its own for ETP revisions

## Status

Accepted (experimental phase), 2026-12-20. Issue #119. Amends rule 2 of
[ADR 0003](0003-etp-draft-revision-policy.md).

## Context

ADR 0003 publishes a revision of the ETP 0.1 draft as the git tag `etp-v<label>` and renames
`## Unreleased` in `CHANGELOG.md` to `## ETP <label> - YYYY-MM-DD`. Two problems surfaced before
the first tag (#119):

- Common Changelog §2.2 requires a release heading `## VERSION - DATE`, where `VERSION` is a
  semver version without prefix. `## ETP 0.1.0-alpha.1 - …` is not one.
- `CHANGELOG.md` records the package (private, version `0.0.0`) and the specification in one
  `## Unreleased` section. Renaming it would label every package change as an ETP revision,
  against ADR 0003 rule 6, which keeps the two versions independent.

## Decision

1. **Spec changelog.** ETP revisions are recorded in `spec/CHANGELOG.md`, in the Common Changelog
   format: a heading `## [<label>] - YYYY-MM-DD` per revision, its version linked to the tag, and
   the groups Changed, Added, Removed, Fixed. An entry names the RFC section it changes, and an
   incompatible one starts with **Breaking:** (ADR 0003 rule 4).
2. **Repository changelog.** `CHANGELOG.md` records the reference implementation (the package,
   its scripts and tooling) and stays under `## Unreleased` until the package has a release.
   A change that touches both records each side in its own changelog.
3. **Tag.** A revision is the git tag `etp-v<label>`, as ADR 0003 decided: the `v` tags stay free
   for the package. This prefix is the one departure from Common Changelog, whose heading
   version matches a tag "with optional v prefix".
4. **Publishing a revision** is one commit, then its tag: it adds the revision's section to
   `spec/CHANGELOG.md`, marks the RFC status row as tagged with its date and sets the RFC `Date`
   row to that date.
5. **The first revision**, `0.1.0-alpha.1`, has no change list: everything in it is new. Its
   section says so.

## Alternatives considered

- **`## 0.1.0-alpha.1 - DATE` in `CHANGELOG.md` with the tag `v0.1.0-alpha.1`.** Rejected: the
  `v` tags and the root changelog would then version the specification, and a later package
  release would need another scheme.
- **One version for the package and the specification.** Rejected: it reverses ADR 0003 rule 6;
  a fix in an importer would need a new specification revision.
- **Keeping `## ETP <label>`.** Rejected: not a Common Changelog heading, and still mixed with
  package entries.

## Consequences

- A reader of the specification finds its revisions without the package's history, and the
  reverse.
- An author of a normative change writes its entry in `spec/CHANGELOG.md`, under a new
  revision heading at the next tag; until then entries of the coming revision go under
  `## Unreleased` there.
- Tools that expect a Common Changelog tag without a prefix do not match `etp-v` tags.
