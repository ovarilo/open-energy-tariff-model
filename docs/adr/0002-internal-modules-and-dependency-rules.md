# 0002. Internal modules and dependency rules

## Status

Accepted (experimental phase), 2026-12-07. Issue #58.

## Context

Issue #58 asks for explicit boundaries between the core of the Energy Tariff Pivot
([ADR 0001](0001-rfc-first-energy-tariff-pivot.md)), its importers and its exporters, "workspace
packages or internal modules justified by an ADR", with no source-specific or OCPI dependency in
the core.

Today the repository is one private package (`energy-tariff-ocpi`, version 0.0.0, not published)
with a single consumer: its own scripts and tests. Its folders under `src/` already follow the
intended layers, but nothing enforces them. One edge already crossed them:
`src/exporters/ocpi/export-native.ts` imported the `NativeOcpiTariff221` type from the OCPI
importer.

## Decision

1. **Internal modules, no workspace packages.** The boundaries are folders under `src/`:
   - core: `src/domain`, `src/resolution` and `src/validation/pivot`;
   - formats: `src/ocpi/<version>` (format types), `src/validation/<format>`,
     `src/importers/<format>`, `src/exporters/<format>`;
   - adapters and composition layers: `src/calendar-sync`, `src/pipeline`, `src/refresh`,
     `src/integrations/<service>`, `src/index.ts` and `scripts/`.

   Folder names stay as they are: renaming working components needs a demonstrated reason.

2. **Dependency rules.** A module may import its own files and:
   - `domain`: `decimal.js` only. One exception: `src/domain/identity.ts` may import
     `node:crypto` (rule 3).
   - `resolution`: `domain`, `decimal.js`.
   - `validation/pivot`: `domain`, `spec/schemas`, `ajv`, `ajv-formats`.
   - The core never imports `ocpi`, `importers`, `exporters`, `pipeline`, `refresh`,
     `calendar-sync` or `integrations`.
   - `importers/<format>`: the core and its own format (`ocpi/<version>`,
     `validation/<format>`), never another importer.
   - `exporters/<format>`: the core and its own format, never an importer. A type that both an
     importer and an exporter need lives in the format module (`NativeOcpiTariff221` moved to
     `src/ocpi/v221/native.ts`).
   - `validation/<format>`: its format types and schemas.
   - Composition layers may compose the modules they need: `pipeline` (which may use
     `refresh`), `refresh` (`calendar-sync` and the types of `ocpi/v221`; never `pipeline`, an
     importer or an exporter, #70), `integrations/<service>` (today: `rte` uses
     `jourtempo`), `src/index.ts` and
     `scripts/`. Network code lives only in `integrations`.
3. **`node:crypto` in the core.** Content identity hashes canonical JSON; hashing is pure
   computation, with no I/O. Exactly one `node:*` import is allowed in the core: `node:crypto` in
   `src/domain/identity.ts`, which receives the canonical JSON hashing now in `src/refresh`. Any
   other built-in (file system, network, process) stays out of the
   core.
4. **Enforcement by test.** `tests/architecture/boundaries.test.ts` reads every `src/**/*.ts`,
   resolves each `import … from` and `export … from` specifier to a module or a package, and
   checks it against a table of allowed edges per module. A forbidden edge fails with the file, the
   import and the rule it breaks. A new module fails until the table gives it a rule. The checker
   has its own negative tests, so the suite cannot pass by scanning nothing.

## Alternatives considered

- **Bun workspaces** (`packages/core`, `packages/importer-gladys`…). Rejected for now: there is one
  consumer, the package is private at 0.0.0, and nothing is published, so package manifests would
  add build and versioning work without a user. Revisit when a second language implementation
  appears or when a package is published on its own.
- **A lint plugin for import boundaries.** Rejected: it adds a dependency and its configuration for
  a rule set that a test of about a hundred lines checks with `node:fs`.
- **Renaming the folders** (`src/core/…`). Rejected: churn with no behaviour change, against the
  rule of not rewriting working components without a demonstrated reason.

## Consequences

- A new module, or a new edge between modules, is a reviewed change to the boundary table; a
  change to a rule itself also updates this ADR.
- Moving to workspace packages later is mechanical: the boundaries already match the future
  packages.
- The `node:crypto` exception is scoped to one file; a second exception needs a new ADR.
