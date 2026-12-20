# 0005. One changelog and one version for the package and ETP revisions

## Status

Accepted (experimental phase), 2026-12-20. Issue #119. Amends rules 2 and 6 of
[ADR 0003](0003-etp-draft-revision-policy.md).

## Context

ADR 0003 publishes a revision of the ETP 0.1 draft as the git tag `etp-v<label>` and renames
`## Unreleased` in `CHANGELOG.md` to `## ETP <label> - YYYY-MM-DD`, while the package keeps a
version of its own (rule 6). Two problems surfaced before the first tag (#119):

- Common Changelog §2.2 requires a release heading `## VERSION - DATE`, where `VERSION` is a
  semver version matching a git tag, with at most a `v` prefix. `## ETP 0.1.0-alpha.1 - …` and
  the tag `etp-v0.1.0-alpha.1` are neither.
- `CHANGELOG.md` records the package (private, version `0.0.0`) and the specification in one
  `## Unreleased` section. Renaming it to an ETP revision labels every package change as part of
  that revision, which rule 6 says it is not.

## Decision

1. **One changelog.** `CHANGELOG.md` at the root records the specification and the reference
   implementation together, in the Common Changelog format. A release is a heading
   `## [<version>] - YYYY-MM-DD`, its version linked to the GitHub release of its tag, with the
   groups Changed, Added, Removed, Fixed. An entry that changes the specification names its RFC
   section, and an incompatible one starts with **Breaking:** (ADR 0003 rule 4).
2. **One version.** While the major version of ETP is 0, a release of this repository is a
   revision of the draft: its version is the revision label (`0.1.0-alpha.N`), and the
   `version` of `package.json` is set to that label in the publishing commit. Changes to the
   package between two revisions wait under `## Unreleased` and ship with the next revision.
3. **Tag.** A revision is the git tag `v<label>`, for example `v0.1.0-alpha.1`, replacing the
   `etp-v<label>` of ADR 0003 rule 2. It is never moved or reused.
4. **Publishing a revision** is one commit, then its tag. The commit marks the RFC status row as
   tagged with its date, sets the RFC `Date` row to that date, renames `## Unreleased` to
   `## [<label>] - YYYY-MM-DD` and adds its link definition, and sets the `package.json`
   version. The tag `v<label>` goes on that commit once it is merged.

## Alternatives considered

- **A separate `spec/CHANGELOG.md` and the tag `etp-v<label>`.** Keeps the package and the
  specification apart, as rule 6 wanted, but leaves the tag prefix outside Common Changelog and
  two changelogs to keep in step. Not chosen.
- **A separate `spec/CHANGELOG.md` and the tag `v<label>`.** Fully Common Changelog, but the `v`
  tags would then belong to the specification and a package release would need another scheme.
  Not chosen.
- **Keeping `## ETP <label>`.** Not a Common Changelog heading, and still mixed with package
  entries. Rejected.

## Consequences

- One changelog and one version to read: the release `0.1.0-alpha.1` lists every change of the
  specification and of the reference implementation up to it.
- `manifestVersion` stays independent (ADR 0003 rule 6); only the `package.json` version now
  follows the revision.
- A fix in an importer is not released on its own: it waits for the next revision, whose label
  rises only with a normative change of the specification (ADR 0003 rule 4). Releasing the
  package faster would need a new decision.
- The planned `etp-v` tags are not created; any link or text that named them now names `v`
  tags.
