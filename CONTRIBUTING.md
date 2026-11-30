# Contributing

Sign off each commit with `git commit --signoff` to certify the
[Developer Certificate of Origin 1.1](https://developercertificate.org/).
Use the same name and email in the sign-off and commit author fields. CI checks
each commit introduced by a pull request.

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

- Never add data whose licence does not allow redistribution. Record the source
  URL, retrieval date, licence and attribution of every third-party value in
  the fixture's `provenance` block and in [fixtures/README.md](fixtures/README.md).
- Mark synthetic data as synthetic.
- Never add private customer contracts or negotiated commercial tariffs.
- Keep prices as decimal strings. Never round a published value.
