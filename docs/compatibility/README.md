# Compatibility matrix

[`matrix.md`](matrix.md) and [`matrix.json`](matrix.json) state, for every
feature of the Energy Tariff Pivot feature catalog, what each component of this
repository supports. Both files are generated; never edit them by hand.

## How it is built

`mise exec -- bun run conformance:matrix` reads:

- the feature catalog
  [`spec/conformance/0.1/features.json`](../../spec/conformance/0.1/features.json);
- the capability declarations under
  [`conformance/capabilities/`](../../conformance/capabilities/), one per
  component;
- the pivot manifest
  [`spec/conformance/0.1/manifest.json`](../../spec/conformance/0.1/manifest.json),
  every source manifest under [`conformance/sources/`](../../conformance/sources/)
  and any other manifest a declaration names.

It runs every manifest against the reference implementation with the runner
library ([`scripts/conformance/`](../../scripts/conformance/)) and writes the
two files. It writes nothing and exits 1 when:

- a case fails, or is skipped because its kind is unknown;
- a manifest executes no case;
- a case cites a feature that is not in the catalog;
- a declaration claims `SUPPORTED`, `SUPPORTED_WITH_LOSS` or `PASSTHROUGH`
  without a passing case of its manifest that cites the feature, or with
  conversion evidence that does not demonstrate the claim (no case expecting
  `LOSSLESS`, or `PARTIAL` for `SUPPORTED_WITH_LOSS`, unless the catalog
  flags the feature `outcomeIndependent`, see the
  [feature catalog](../../spec/conformance/README.md#feature-catalog));
- a declaration claims any status but `NOT_EVALUATED` for a `NOT_SPECIFIED`
  feature;
- a declaration names a manifest that does not exist.

The output depends only on those inputs: no timestamp, no revision, no
absolute path. Components and features are sorted by id. A test of the default
suite (`tests/spec/conformance-matrix.test.ts`) generates the files in memory
and fails when the committed ones differ; run the command and commit the
result.

## Statuses

| Status                | Meaning                                                                                    |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `SUPPORTED`           | The component handles the feature without loss; passing cases prove it.                    |
| `SUPPORTED_WITH_LOSS` | The component maps the feature with a `PARTIAL` conversion report; passing cases prove it. |
| `PASSTHROUGH`         | The component only preserves the feature in native form; passing cases prove it.           |
| `UNSUPPORTED`         | The component declares it does not handle the feature.                                     |
| `NOT_EVALUATED`       | The declaration makes no claim on the feature.                                             |

A `NOT_SPECIFIED` feature is one the specification does not define yet. It is
`NOT_EVALUATED` for every component: there is nothing to support or to refuse
until the specification defines it, so a declaration leaves it out (or states
`NOT_EVALUATED`), and neither a positive status nor `UNSUPPORTED` is accepted.
The issues that track it are listed in its catalog entry and in its row.

## JSON format

[`matrix.schema.json`](matrix.schema.json) describes `matrix.json`:

- `specVersion`: the pivot version of the catalog;
- `statuses`: every capability status;
- `components`: `component`, `scope`, and, when the component has a manifest,
  its repository-relative `manifest` path and `cases` (`total`, `passed`);
- `features`: the catalog entry (`id`, `title`, `category`, `specSections`,
  `specStatus`, `issues`) and `support`, which maps every component to its
  `status` and the sorted ids of its `evidence` cases.

Consumers such as the tariff directory site read this file as is.

## Registering a new source

1. **Fixtures.** Add the source documents the cases convert under
   [`fixtures/sources/<source>/`](../../fixtures/). They are synthetic: invent
   them, reuse only the format, never copy third-party data or specification
   examples. Declare each file with its licence (CC0-1.0 for synthetic data)
   in [`fixtures/README.md`](../../fixtures/README.md) and
   [`fixtures/LICENSE.md`](../../fixtures/LICENSE.md).
2. **Manifest.** Write `conformance/sources/<source>/manifest.json` with
   `scope: { "kind": "source", "source": "<source>", "direction": "import" }`
   (or `"export"`) and its
   [conversion cases](../../spec/conformance/README.md#conversion-cases). Give
   every case the `features` it exercises; a feature missing from the catalog
   goes into `spec/conformance/0.1/features.json` first. Bind the reference
   converter to the source id in
   [`scripts/conformance/sources.ts`](../../scripts/conformance/sources.ts).
3. **Capabilities.** Write `conformance/capabilities/<role>/<source>.json`
   (`importer/…` or `exporter/…`) following
   [`capabilities.schema.json`](../../spec/conformance/capabilities.schema.json):
   the same `scope`, the `manifest` path from the repository root, and one
   claim per feature the component supports, with the ids of the cases that
   prove it as `evidence`. Leave out the features that are not evaluated.
4. **Regenerate.** Run `mise exec -- bun run conformance:matrix`, then
   `mise exec -- bun run test tests/spec`, and commit the manifest, the
   fixtures, the declaration and both matrix files together.
