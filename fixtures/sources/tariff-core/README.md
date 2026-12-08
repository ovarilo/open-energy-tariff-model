# tariff-core fixtures (synthetic, CC0-1.0)

Every file here is synthetic, written by this project and covered by the
default CC0-1.0 dedication of [fixtures/LICENSE.md](../../LICENSE.md). They
follow the tariff-core schema v1 (`docs/schema.md` of
https://github.com/cabberley/tariff-core at
`28e9335d6dd9eecdf7fa384ceb9141db8d6a746d`); no upstream data file is copied,
since tariff-core states no licence for its plan data.

| File                                         | Mirrors                                                                                                                                                                                                                                                                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plan-version.synthetic-cdr-tou.json`        | The `dump_plan` shape of a `from_cdr` result, as for `tests/fixtures/plans/cdr/ORI1161031MRE3@EME.json`. Plan id, names and URL are invented; the four rates and the daily supply are those of the upstream golden bill (`tests/test_bill.py` L72-76) so the test can compare against it. |
| `plan-history.synthetic-weekday-tou.json`    | Two versions of one community plan (a closed one, an open one with a named schedule and a stacked levy).                                                                                                                                                                                  |
| `network-pass-through.synthetic-retail.json` | A `pass_through` retail version naming a network tariff.                                                                                                                                                                                                                                  |
| `network-tariff.synthetic-tou1.json`         | Network tariff versions (`kind: network`) for one regulatory year.                                                                                                                                                                                                                        |
| `contract.synthetic-two-segments.json`       | A `parse_contract` contract: a catalogue segment and a `user:` plan segment. Invented household; private data in real use.                                                                                                                                                                |
