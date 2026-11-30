# Repository instructions

Use English for code, documentation and commit messages. Follow
[CONTRIBUTING.md](CONTRIBUTING.md) for DCO sign-off and Conventional Commits.

## Commands

```sh
mise install
mise exec -- bun install --frozen-lockfile
mise exec -- bun run check
mise exec -- bun run test
```

## Scope guardrails

Read [docs/architecture.md](docs/architecture.md) before changing code.

- Do not implement rating or billing: amounts are computed by the EV Charge
  Ledger and `ocpi-tariffs`.
- Do not grow a tariff catalogue: fixtures exist for tests and conformance only.
- Every importer and exporter returns a conversion report (`LOSSLESS`,
  `PARTIAL`, `UNSUPPORTED`) and never drops a feature silently.
- Never turn a missing calendar value into a default (for example a blue Tempo
  day) or a zero price.
- Keep domain code free of I/O and frameworks. Use `Temporal` for dates and
  `decimal.js` for prices; never use binary floating point for money.
- Keep tariff definitions separate from calendar observations.
