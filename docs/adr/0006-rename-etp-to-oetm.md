# 0006. Rename Energy Tariff Pivot (ETP) to Open Energy Tariff Model (OETM), identifiers unchanged

## Status

Accepted (experimental phase), 2026-12-21. Issue #163. Amends the naming of
[ADR 0001](0001-rfc-first-energy-tariff-pivot.md), [ADR 0003](0003-etp-draft-revision-policy.md)
and [ADR 0005](0005-etp-revision-changelog-and-tag.md); their decisions are otherwise unchanged.
Rule 2 amended by [ADR 0007](0007-serve-schemas-at-their-id.md) for the schema `$id`s only. Rule 6
settled by #165: the package is named `@ovarilo/oetm` ([package](../package.md)). Rule 5 settled on
2026-12-21 by Julien: the remaining identifiers keep their ETP form for all of 0.1 and are renamed
with 0.2.

## Context

The repository moved from `juherr/energy-tariff-ocpi` to `ovarilo/open-energy-tariff-model`. Its
specification, named Energy Tariff Pivot (ETP), is meant to become a vendor-neutral tariff model
with OCPI as one adapter, so the name "pivot" (an internal role) and the OCPI-centred repository
name no longer describe it.

ETP revision `0.1.0-alpha.1` is published as the tag `v0.1.0-alpha.1`. Its documents, schemas,
reports and conformance cases carry identifiers formed on the old names:

- the schema `$id`s `https://ovarilo.github.io/energy-tariff-ocpi/spec/0.1/<name>.schema.json`
  (and the conformance, OCPI and compatibility-matrix schemas under the same base), which the
  validator resolves `$ref`s against (`src/validation/pivot/validate-document.ts`);
- the semantic rule codes `ETP-SEM-NNN`, the resolution case ids `ETP-RT-*` and `ETP-CONF-*`,
  and the conformance case files named after them (`etp-sem-NNN-*`);
- the extension URI `https://github.com/juherr/energy-tariff-ocpi/extensions/open-energy-tariffs/v1`
  written by the open-energy-tariffs importer;
- the default refresh event source `energy-tariff-ocpi/tempo-refresh`, part of the events'
  content and therefore of their hashed ids;
- the OCPI party id `ETP` of the synthetic OCPI fixtures (data, not branding).

None of these hashes a name directly: content identities (RFC Section 10.1) are computed over the
documents, so they change only if a document's members change. The repository is still private,
so no external producer is known, but the published tag and the documents produced from it must
stay valid.

## Decision

1. **Name.** The specification is the **Open Energy Tariff Model (OETM)**. Prose, titles, schema
   `title`/`description`/`$comment`, report detail texts, code comments and tests use OETM. The
   RFC file is `spec/open-energy-tariff-model-0.1.md`; it states the former name once, in its
   abstract and in Section 10.4.
2. **Identifiers are frozen for version 0.1.** Every identifier listed in Context keeps its exact
   value in every revision of 0.1. Renaming any of them is a normative, incompatible change (ADR
   0003 rule 4) and is not part of this decision.
3. **The rename is editorial.** It changes no requirement, no accepted document and no expected
   outcome of a conformance case, so it needs no new revision label (ADR 0003 rule 4): the tree
   keeps `0.1.0-alpha.1`, tagged.
4. **History is kept.** The tag `v0.1.0-alpha.1`, its GitHub release and the released sections of
   `CHANGELOG.md` keep the ETP name. Accepted ADRs 0001 to 0005 are not rewritten (only links to
   moved issues are updated); this ADR records the new name. Issue links point to
   `ovarilo/open-energy-tariff-model`, to which GitHub redirects the old URLs.
5. **Moving identifiers to OETM is a later decision**, taken with the schema hosting of #109,
   before the first public release (#167). If it happens, it comes with a new revision label, a
   **Breaking:** changelog entry, a mapping from every ETP identifier to its OETM one, and a
   validator that still accepts the ETP form for 0.1 documents.
6. **Package name.** The `package.json` name stays `energy-tariff-ocpi` (private, unpublished)
   until #165 chooses the published name (`@ovarilo/oetm`).

## Alternatives considered

- **Rename every identifier now.** Gives a clean public face, but changes the `$id` of every
  schema, the rule codes of every report and the content of every refresh event, silently for
  anyone holding alpha.1 documents, and moves schema URLs before #109 decides where they are
  served. Rejected for this change; kept open by rule 5.
- **Keep the ETP name.** Avoids churn, but keeps a name that describes an internal role, and
  "ETP" collides with common acronyms (exchange-traded product, energy trading platform).
- **Alias both names everywhere now** (accept `OETM-SEM-NNN` beside `ETP-SEM-NNN`). Doubles every
  code before any consumer asked for it. Deferred to rule 5.

## Name and acronym check (2026-12-21)

- npm: neither `oetm` nor `@ovarilo/oetm` is taken.
- GitHub: four repositories named `oetm`/`Oetm*`, all personal and unrelated to energy.
- Web search for "OETM" and "Open Energy Tariff Model": no energy standard, product or
  organisation uses either name.
- Near names in the same field, to tell apart in public material:
  [open-energy-tariffs](https://github.com/botts7/open-energy-tariffs) (a tariff dataset this
  repository imports, `src/importers/open-energy-tariffs`) and
  [OpenTariff](https://pypi.org/project/OpenTariff/) (a Python tariff schema). Neither is a
  trademark conflict, but "Open Energy Tariff Model" next to "open-energy-tariffs" can confuse;
  README and announcements should name the dataset as a source, not a sibling project.
- No trademark search was done; it is outside what this check can establish.

## Consequences

- Documents, reports and schemas of alpha.1 stay valid unchanged; tests pass without touching
  any expected outcome.
- Public material shows OETM, while documents still show `ETP-SEM-*` codes and
  `energy-tariff-ocpi` `$id`s. The RFC Section 10.4 explains it, and rule 5 must be settled before
  #167.
- New identifiers added to 0.1 follow the existing forms (`ETP-SEM-NNN`, the same `$id` base), so
  one version does not mix two prefixes.
