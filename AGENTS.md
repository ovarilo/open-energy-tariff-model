# Repository instructions

Use English for code, documentation and commit messages. Follow
[CONTRIBUTING.md](CONTRIBUTING.md) for DCO sign-off and Conventional Commits.

## Commands

```sh
mise install
mise exec -- bun install --frozen-lockfile
mise exec -- bun run check
mise exec -- bun run test
mise exec -- bun run fmt    # before committing; `check` fails on unformatted files
mise exec -- bun run cost:demo   # measured consumption x resolved prices, offline (examples/consumption-cost)
mise exec -- bun run demo   # Gladys -> Tempo -> OCPI projection, prints the conversion report
mise exec -- bun run schemas:site  # the GitHub Pages site serving each schema at its $id (ADR 0007)
mise exec -- bun run package:smoke # pack @ovarilo/oetm, check its files, install and import it (docs/package.md)
```

Every `*.schema.json` carries the `$id` `https://ovarilo.github.io/open-energy-tariff-model/`
followed by its path (`spec/schemas/<v>/` is served as `spec/<v>/`). A new public type goes in
`tests/public-api-types.ts`, a new runtime export in `tests/public-api.test.ts`.

Run everything through `mise exec`: the code relies on Node 26's native
`Temporal` (pinned in mise.toml); other runtimes are tracked in #37.

Gated suites, skipped by `bun run test`; run the matching one when touching the
exporter, the pipeline or `refresh`: `test:cre-source` (`CRE_DATA_DIR`) and `test:gladys-release`
(`GLADYS_CONTRACTS_JSON`), see [fixtures/README.md](fixtures/README.md).
Run the matching real-source suite when touching an importer:
`test:boncourant-release` (`BONCOURANT_HOUSEHOLD_CSV`), `test:cre-source` (`CRE_DATA_DIR`),
`test:tariff-core-release` (`TARIFF_CORE_PLAN_JSON`), `test:bo4e-release`
(`BO4E_SCHEMAS_DIR`, `MAKO_DIR`), `test:open-energy-tariffs-release`
(`OPEN_ENERGY_TARIFFS_DIR`, a clone at the revision pinned in
`docs/sources/open-energy-tariffs.md`), `test:myelectricaldata-release`
(`MYELECTRICALDATA_OFFERS_JSON`), see `docs/sources/<source>.md`.
Run `test:selectra-ejp` (`SELECTRA_EJP_CSV`) when touching `integrations/selectra`, see
[docs/sources/selectra-ejp.md](docs/sources/selectra-ejp.md).
Run `test:evcc` (`EVCC_BIN`, built by `scripts/evcc/build.sh`) when touching `scripts/evcc`, see
[docs/research/evcc.md](docs/research/evcc.md).
Run `test:jourtempo` (live Jour Tempo API, sets `JOURTEMPO_LIVE=1`) when touching
`integrations/jourtempo` or `integrations/http`, see
[docs/tempo-live.md](docs/tempo-live.md).
Run `test:rte` (live RTE Tempo API, sets `RTE_LIVE=1`, needs `RTE_CLIENT_ID` and
`RTE_CLIENT_SECRET`; exported credentials alone do not run it)
when touching `integrations/rte` or `integrations/http`; never commit the
credentials or an RTE response. `rte:probe` prints what RTE answers to the open questions #41, #42
and #45, without any colour.

## Scope guardrails

Read [docs/architecture.md](docs/architecture.md) before changing code.
`spec/` holds the normative OETM 0.1 RFC and schemas; the code follows them.
Layout: core `src/domain` (OETM 0.1 types, no I/O), `resolution` and
`validation/pivot` → `importers` → `exporters` and `validation/ocpi` (OCPI
2.2.1, types in `ocpi/v221`) → `pipeline`; module edges are enforced by
`tests/architecture/boundaries.test.ts` (ADR 0002);
`lint` gives advice on a plan, outside the RFC ([docs/lint.md](docs/lint.md)): a new
condition of a tariff element does not compile until `src/lint/condition-space.ts` handles it;
`calendar-sync` caches calendar observations; `refresh` turns calendar changes
into events and new projection revisions; network code lives only in
`integrations` (`http`, `jourtempo`, `rte`).

- Do not implement rating or billing: nothing in `src/` or `spec/` computes an amount.
  Consumers do, such as OCPI rating engines built on `ocpi-tariffs`. The one exception is the
  reference example in `examples/consumption-cost/`, which computes the energy charge only and is
  not shipped in the package (ADR 0015).
- Do not grow a tariff catalogue: fixtures exist for tests and conformance only.
- Qualify a real tariff source with a record (docs/compatibility/qualification.md)
  before proposing it to an external catalogue; a record quotes no price.
- The roadmap lives in the GitHub milestones and in #258, not in a file. A generic model extension
  needs evidence from two jurisdictions or independent formats, or a documented exception
  (docs/compatibility/qualification.md).
- Every importer and exporter returns a conversion report (`LOSSLESS`,
  `PARTIAL`, `UNSUPPORTED`) and never drops a feature silently.
- Importers treat input as hostile: look tables up by own key (`Map` or
  `Object.hasOwn`, never `table[value]`), bound decimal magnitude and digits
  (decimal.js rounds silently past 20 digits), and refuse caller options the
  OETM schema would reject. A non-`UNSUPPORTED` result is always schema-valid.
- Never turn a missing calendar value into a default (for example a blue Tempo
  day) or a zero price.
- Keep domain code free of I/O and frameworks. Use `Temporal` for dates and
  `decimal.js` for prices; never use binary floating point for money.
- Keep tariff definitions separate from calendar observations.

## Parallel importer or exporter PRs

A new importer `src/importers/<source>/` ships in one PR with: its `RULES`
entry in `tests/architecture/boundaries.test.ts`, its exports in
`src/index.ts` pinned in `tests/public-api.test.ts`, fixtures under
`fixtures/sources/<source>/` listed in `fixtures/README.md` and
`fixtures/LICENSE.md`, `docs/sources/<source>.md` (pinned upstream revision,
mapping), `docs/research/gaps/<source>.{json,md}`, a line in
`docs/architecture.md`, a `CHANGELOG.md` entry, and its `test:<source>-release`
script when it has a real-source check.

Every new importer or exporter edits the same shared lists: `src/index.ts`,
`tests/public-api.test.ts`, `fixtures/README.md`, `fixtures/LICENSE.md`, the
`RULES` of `tests/architecture/boundaries.test.ts` and the `package.json`
scripts. Each merge of one such PR makes the others conflict. Merge a batch
of them as one sequence (merge, rebase the next on `main`, verify, merge),
not one PR at a time across review rounds. Before a review round on such a
batch, settle the merge order first.
