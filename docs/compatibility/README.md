# Compatibility matrix

[`matrix.md`](matrix.md) and [`matrix.json`](matrix.json) state, for every
feature of the Open Energy Tariff Model feature catalog, what each component of this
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

## Adding a source importer

A source importer reads one external format and produces OETM 0.1 plans with a
conversion report. These steps add it to the conformance suite and the
matrix; the worked example is the existing Gladys importer.

1. **Register a source manifest.** Write
   `conformance/sources/<source>/manifest.json`, the directory named after
   the source id, with
   `scope: { "kind": "source", "source": "<source>", "direction": "import" }`
   (`"export"` for an exporter). The suites and the matrix discover every
   `conformance/sources/<source>/manifest.json`, and a further component of
   the same source goes in `conformance/sources/<source>/<name>/manifest.json`
   (the OCPI 2.2.1 importer has `export/` and `native/` next to it). Document
   paths in a case are relative to the manifest.
2. **Provide synthetic fixtures.** Put the source documents the cases read
   under [`fixtures/sources/<source>/`](../../fixtures/) or next to the
   manifest. They are synthetic: invent them, reuse only the format, never copy
   third-party data or specification examples. Declare fixtures under
   `fixtures/` with their licence (CC0-1.0 for synthetic data) in
   [`fixtures/README.md`](../../fixtures/README.md) and
   [`fixtures/LICENSE.md`](../../fixtures/LICENSE.md); files under
   `conformance/` fall under the [licence of that directory](../../conformance/README.md#licence).
3. **Declare capabilities.** Write
   `conformance/capabilities/<role>/<source>.json` (`importer/…` or
   `exporter/…`) following
   [`capabilities.schema.json`](../../spec/conformance/capabilities.schema.json):
   the same `scope`, the `manifest` path from the repository root, and one
   claim per feature, with the ids of the cases that prove it as `evidence`.
   A [status](#statuses) other than `UNSUPPORTED` and `NOT_EVALUATED` needs
   passing evidence of the right outcome, unless the catalog flags the
   feature `outcomeIndependent`; leave out the features that are not
   evaluated, and never claim a `NOT_SPECIFIED` one.
4. **Bind and execute the cases.** Write the
   [conversion cases](../../spec/conformance/README.md#conversion-cases) (and
   [round-trip cases](../../spec/conformance/README.md#round-trip-cases) if
   the source keeps its native document), each with the `features` it
   exercises; a feature missing from the catalog goes into
   `spec/conformance/0.1/features.json` first. Bind the reference converter
   to the source id in `referenceConverters` of
   [`scripts/conformance/sources.ts`](../../scripts/conformance/sources.ts)
   (round-trips in `referenceRoundTrips`, schedule exporters in
   `referenceExporters`). `tests/spec/conformance-sources.test.ts` then runs
   every case of the manifest; an unbound converter fails them.
5. **Regenerate the matrix.** Run `mise exec -- bun run conformance:matrix`,
   then `mise exec -- bun run test tests/spec`. The drift test
   (`tests/spec/conformance-matrix.test.ts`) fails while the committed matrix
   is out of date. Commit the manifest, the fixtures, the declaration and both
   matrix files together.
6. **Propose a spec change when the pivot lacks a feature.** A finding that
   reports a loss is the default. When a source needs something OETM 0.1
   cannot express, open an issue that justifies it, then change together the
   RFC ([`spec/open-energy-tariff-model-0.1.md`](../../spec/open-energy-tariff-model-0.1.md)),
   its schemas (`spec/schemas/0.1/`), the semantic rules (`ETP-SEM-NNN`,
   RFC Section 13) and their validation, and positive and negative
   conformance cases; the prose stays normative
   ([sources of truth](../../spec/README.md#sources-of-truth)). The
   `daysOfWeek` condition, added for OCPI 2.2.1, went this way.

Worked example, `gladys-contracts-v1`:

- manifest
  [`conformance/sources/gladys-contracts-v1/manifest.json`](../../conformance/sources/gladys-contracts-v1/manifest.json),
  scope `direction: "import"`, six cases: `conversion/synthetic-base-6kva`,
  `conversion/synthetic-peak-off-peak-6kva`,
  `conversion/synthetic-tempo-6kva` and three `refusal/*` cases;
- fixture `fixtures/sources/gladys/contracts-v1.synthetic-6kva.json`,
  declared CC0-1.0 in `fixtures/README.md`; each conversion case passes the
  options `key` and `kva` and compares the plan with a worked example of
  `spec/examples/0.1/`;
- binding `'gladys-contracts-v1': gladysContracts(GLADYS_V1_FORMAT)` in
  `referenceConverters`, which calls `importGladysContract` and
  `toConversionReport`;
- declaration
  [`conformance/capabilities/importer/gladys-contracts-v1.json`](../../conformance/capabilities/importer/gladys-contracts-v1.json),
  for instance `calendar-references` `SUPPORTED` with evidence
  `conversion/synthetic-tempo-6kva`, and `source-refusal` `SUPPORTED`
  (an `outcomeIndependent` feature) with evidence
  `refusal/missing-contract-key` and `refusal/invalid-subscribed-power`;
- its row in [`matrix.md`](matrix.md) comes from the regeneration.

## Known limitations

The matrix states what passing cases prove, nothing more:

- Two components write OCPI 2.2.1 and are rated apart:
  `exporter/ocpi-2.2.1-native` emits the imported tariff again (RFC §12.4),
  `exporter/ocpi-2.2.1` writes a new tariff from a resolved schedule.
- Byte preservation is stronger than object preservation: from bytes the
  tariff comes back byte for byte, from a parsed object each number that lost
  digits is reported. A tariff handed over already parsed cannot reveal a
  loss that happened before the import.
- An OCPI tariff without `start_date_time` gets a version starting on
  1970-01-01 and an `OPEN_START_DATE` loss (#94); `last_updated` becomes
  `publishedAt` under the `LAST_UPDATED_AS_PUBLISHED_AT` assumption (#95).
- Unknown prices never become zero, and a session restriction the pivot
  cannot evaluate never lets a fallback price be selected in its place: both
  leave a gap that the export refuses.

[OCPI 2.2.1 round-trips and limitations](../sources/ocpi-2.2.1.md#round-trips-and-limitations)
cites the case of each point.
