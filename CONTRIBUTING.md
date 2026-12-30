# Contributing

Sign off each commit with `git commit --signoff` to certify the
[Developer Certificate of Origin 1.1](https://developercertificate.org/).
Use the same name and email in the sign-off and commit author fields. CI checks
each commit introduced by a pull request. Dependabot commits are accepted with
Dependabot's own sign-off address.

## Commit messages

Use [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).
Use `feat` for features, `fix` for bug fixes, and a descriptive type such as
`docs`, `test` or `chore` for other changes. Indicate a breaking change with `!`
before the colon or a `BREAKING CHANGE: <description>` footer.

## Checks

```sh
mise exec -- bun run fmt
mise exec -- bun run check
mise exec -- bun run test
```

Write a failing test before a behaviour change. Test semantic results (prices,
intervals, conversion status), not only JSON shape.

## Data and fixtures

- Fixtures are synthetic by default: invented values, marked as synthetic, and
  released under CC0-1.0 ([fixtures/LICENSE.md](fixtures/LICENSE.md)).
- Use real data only through gated tests that read files downloaded outside the
  repository and transform them locally, in memory. Never commit those files
  or anything derived from them. Record the source URL, version, retrieval
  date, licence, SHA-256 and download command in
  [fixtures/README.md](fixtures/README.md), and have the test check the SHA-256.
- A real-data fixture is an exception that needs an explicit decision in
  [docs/licensing.md](docs/licensing.md) and a licence that allows
  redistribution; record its source, retrieval date, licence and attribution in
  its `provenance` block and in [fixtures/LICENSE.md](fixtures/LICENSE.md).
- Never add private customer contracts or negotiated commercial tariffs.
- Keep prices as decimal strings. Never round a published value.
