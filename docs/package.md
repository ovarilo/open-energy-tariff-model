# The `@ovarilo/oetm` package

Status: prepared, **not published** (#165). The package stays `"private": true` until the
first public alpha (#167) removes that flag in its release pull request; `npm publish` refuses
it until then.

The package is the experimental TypeScript reference implementation of the Open Energy Tariff
Model. It is not normative: the specification is [`spec/`](../spec/README.md).

## Installation (once published)

```sh
npm install @ovarilo/oetm@alpha
```

Prereleases are published under the `alpha` dist-tag only, so `npm install @ovarilo/oetm`
without a tag never picks one up by surprise. Pin an exact version: any `0.x` or `alpha`
release may break the API.

## Compatibility

| Requirement   | Policy                                                                                                                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime       | Node.js 26 or later (`engines`), for its native `Temporal`. No polyfill is shipped or loaded; other runtimes are #37.                                                                                                 |
| Module format | ESM only (`"type": "module"`); no CommonJS build.                                                                                                                                                                     |
| TypeScript    | Declarations are shipped. Use `module`/`moduleResolution` `NodeNext` (or `Bundler`), `lib` with `ESNext.Temporal`, and `@types/node`: the HTTP integrations' declarations name `fetch`, `Response` and `RequestInit`. |
| Dependencies  | `ajv`, `ajv-formats` and `decimal.js`, pinned to exact versions.                                                                                                                                                      |

## Exports

| Specifier                                      | Content                                                                                                        |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `@ovarilo/oetm`                                | The public API, the explicit list of [`src/index.ts`](../src/index.ts)                                         |
| `@ovarilo/oetm/schemas/0.1/<name>.schema.json` | The OETM 0.1 JSON Schemas, byte for byte, with the `$id`s of [ADR 0007](adr/0007-serve-schemas-at-their-id.md) |
| `@ovarilo/oetm/package.json`                   | The package manifest                                                                                           |

Deep imports into `dist/` are not part of the API and are blocked by `exports`.

## Experimental API contract

- The runtime exports are pinned in [`tests/public-api.test.ts`](../tests/public-api.test.ts)
  and the type-only exports in [`tests/public-api-types.ts`](../tests/public-api-types.ts)
  (#81): a change to either list is a deliberate change of the public API and gets a
  `CHANGELOG.md` entry, marked **Breaking:** when it removes or changes something.
- Nothing is stable before 1.0. Breaking changes are listed first in each release of the
  changelog.
- The package version is the OETM revision label (ADR 0005): `0.1.0-alpha.N` implements the
  revision of the same label.

## Contents

The tarball holds the compiled JavaScript and its declarations (`dist/package/src`), the JSON
Schemas the validators read (`dist/package/spec/schemas/0.1`, `dist/package/schemas/ocpi`),
`package.json`, `README.md` and `LICENSE` (Apache-2.0). It holds no TypeScript sources, tests,
fixtures, examples, conformance cases or third-party data, so no data licence other than
Apache-2.0 applies to it.

## Checks

```sh
mise exec -- bun run build           # dist/package from tsconfig.build.json
mise exec -- bun run package:smoke   # npm pack, check the file list, install and import in a clean project
```

`package:smoke` runs in CI. It fails on any file outside the list above, then installs the
tarball with `@types/node` into a temporary project outside the repository, imports it and a
schema from JavaScript, validates a specification example, and type-checks a TypeScript consumer.

## Publishing

Done by the manual workflow [`npm-publish.yml`](../.github/workflows/npm-publish.yml) from a
release tag, never from a workstation:

1. The release pull request (#167) removes `"private": true` and sets `version` to the label.
2. After the tag and release exist, a maintainer runs the workflow with the tag. It checks that
   the tag is `v<version>`, runs `check`, `test` and `package:smoke`, then
   `npm publish --tag alpha --provenance --access public`.

One-time setup by a maintainer, outside the repository:

- Own the `ovarilo` organization on npm (the name `@ovarilo/oetm` was free on 2026-12-21; the
  organization's ownership could not be checked from the registry).
- On npmjs.com, add `ovarilo/open-energy-tariff-model`, workflow `npm-publish.yml`, environment
  `npm` as the package's trusted publisher. No npm token is stored in the repository.
- In the repository settings, create the `npm` environment with required reviewers.
- Provenance needs a public repository: publish only after it is public (#164).
