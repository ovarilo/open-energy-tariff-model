# Security policy

Open Energy Tariff Model is an experimental alpha: no release is supported, and fixes land on
`main` only.

## Reporting a vulnerability

Do not open a public issue for a vulnerability. Report it privately through GitHub's
[private vulnerability reporting](https://github.com/ovarilo/open-energy-tariff-model/security/advisories/new)
("Report a vulnerability" under the repository's Security tab). Include the affected file or
command, the steps to reproduce and the impact you expect.

The maintainer acknowledges a report within seven days and agrees a disclosure date with the
reporter before publishing an advisory.

## Scope

In scope: the library, the command-line scripts, the JSON Schemas and the importers. Credentials
never belong in this repository: the RTE client reads `RTE_CLIENT_ID` and `RTE_CLIENT_SECRET`
from the environment only. A credential found in a commit, a fixture or a CI log is a
vulnerability; report it the same way.
