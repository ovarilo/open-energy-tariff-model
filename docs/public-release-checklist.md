# Public release checklist

Go/no-go list for switching `ovarilo/open-energy-tariff-model` from private to public (issue
#164). Every line is either checked with its evidence or open with its owner. The maintainer
changes the visibility, and only after every blocking line is checked.

Audit date: 2026-12-21, on `main` at `23a0c10` (50 commits, root `3bc3ac6`).

## History, tags and CI

| Check                                        | Result                                                                                                                                                                                                                                       | Blocking |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Secrets in every commit and the working tree | gitleaks 8.30.0 over all 50 commits: 4 findings, all `canary-secret-…` test values (RTE and Tempo tests). A regex scan for keys, tokens and private keys over every revision found nothing else                                              | No       |
| Files deleted from history                   | The only paths in history absent from `HEAD` are two renames (`spec/energy-tariff-pivot-0.1.md`, `conformance/sources/ocpi-2.2.1/export/schedules/empty.json`): no removed data hides in history                                             | No       |
| Local paths                                  | Two, removed from `HEAD` by the audit PR: a temporary probe directory in `docs/research/ocpi-tariffs.md` and a local clone path in a research note since removed. Both stay in history: the maintainer chose on 2026-12-21 not to rewrite it | No       |
| Commit metadata                              | Author `Julien Herr <me@juherr.dev>` and DCO sign-offs in every commit; 12 `Claude-Session` URLs and Claude co-author or sign-off trailers, kept with the history (same decision)                                                            | No       |
| Tags and releases                            | One tag, `v0.1.0-alpha.1`, one pre-release without assets                                                                                                                                                                                    | No       |
| CI artifacts                                 | None (`actions/artifacts`: 0). The workflow uploads none                                                                                                                                                                                     | No       |
| CI logs                                      | 187 runs, which become readable once public. The workflow reads no secret and runs with `contents: read`; a sampled log shows only masked `GITHUB_TOKEN` lines and test names                                                                | No       |
| Actions secrets and variables                | None: the maintainer checked Settings on 2026-12-21 (no secret, variable or environment)                                                                                                                                                     | No       |
| Issues, pull requests and comments           | 164 issues and pull requests, 141 comments: no local path; 10 pull request bodies link to a private claude.ai project thread, unreadable to anyone else                                                                                      | No       |

## Content and licences

| Check                                    | Result                                                                                                                                                                                                                                        | Blocking |
| ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Licences of code, prose and data         | Apache-2.0 (`LICENSE`), CC-BY-4.0 (`spec/`), CC0-1.0 (fixtures); exceptions listed in `fixtures/LICENSE.md` (Etalab 2.0 Tempo sample, MIT EnergieID examples with their notice, two CC0 entries)                                              | No       |
| OCPI (CC BY-ND 4.0)                      | No OCPI prose, table or schema copied into `spec/`; schema and types reviewed in #80 (closed). No OCPI sentence quoted in `docs/`. Quoting policy still open in #112                                                                          | No       |
| Real tariff data (CRE, Gladys)           | Not redistributed: gated tests read downloaded files ([fixtures/README.md](../fixtures/README.md))                                                                                                                                            | No       |
| RTE attribution for exported projections | Open in #44; the live RTE work is deferred                                                                                                                                                                                                    | No       |
| Strategic documents                      | `docs/roadmap.md` (potential commercial offers) removed, its open points tracked in issues and milestones; [collaboration-proposal.md](collaboration-proposal.md) and `docs/research/` assess other projects and draft upstream contributions | Decision |
| References to private repositories       | None left in `HEAD`: the pricing-service client, its research note and every mention of that service were removed (#164)                                                                                                                      | No       |
| `NOTICE`                                 | Not needed: Apache-2.0 asks for one only when the work ships one, and no dependency's notice is redistributed                                                                                                                                 | No       |

## Repository settings

| Check                            | Result                                                                                                                                                                                                                                    | Blocking |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Workflow permissions             | `permissions: contents: read`, actions pinned by SHA, `persist-credentials: false`                                                                                                                                                        | No       |
| Contribution guidance            | [CONTRIBUTING.md](../CONTRIBUTING.md): DCO, Conventional Commits, data rules                                                                                                                                                              | No       |
| Security reporting               | [SECURITY.md](../SECURITY.md) added; private vulnerability reporting must be turned on after the switch (Settings, Code security)                                                                                                         | After    |
| Branch protection on `main`      | Unavailable on a private repository of this plan (HTTP 403); set it right after the switch: pull request required, `check` job required                                                                                                   | After    |
| Schema hosting at the `$id` URLs | #109 (PR #171). GitHub Pages needs a public repository on this plan: merge #171 before the switch, then set Settings, Pages, Source to GitHub Actions, and allow tags `v*` in the `github-pages` environment (the workflow deploys a tag) | After    |

## After the switch

1. Open the repository, a file and the release in a private browser window, signed out.
2. Turn on private vulnerability reporting and the branch protection above, and set the Pages
   source to GitHub Actions so the schemas are served at their `$id` URLs (#109). In Settings,
   Environments, `github-pages`, add the tag rule `v*` under "Deployment branches and tags":
   by default the environment accepts only the default branch, and the workflow deploys a
   release tag.
3. Check that the README's links resolve for an anonymous reader.
