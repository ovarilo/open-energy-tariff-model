# EV Charge Ledger integration

Status: M0 proof of concept. The tariffs exported by this library are priced by the
[EV Charge Ledger](https://github.com/juherr/ev-charge-ledger) through
`POST /api/v1/prices/estimate` with `tariff_source: override`. This library never rates a
session itself; the end-to-end tests compare the Ledger's totals with amounts worked out by hand
from the exported prices.

The client lives in `src/integrations/ledger/` (`createLedgerClient`,
`splitConstantPowerSession`); the tests in `tests/integration/ledger.test.ts`.

## Reproduction

```sh
gh repo clone juherr/ev-charge-ledger
git -C ev-charge-ledger checkout 6d0b4233e842482411a32f7763a1c6ff4b32d6ef
cd ev-charge-ledger
cargo build -p ev-charge-ledger
PORT=18080 ./target/debug/ev-charge-ledger
```

- The first build compiles about 374 crates; an incremental dev build took about 20 s.
- Leave `DATABASE_URL` and `API_TOKEN` unset: no authentication and no database are needed for
  `tariff_source: override`.

Then, from this repository:

```sh
mise exec -- bun run test:ledger
```

`LEDGER_URL` defaults to `http://localhost:18080`.

## Executed results

| Date       | Ledger revision                      | Command               | Result                         |
| ---------- | ------------------------------------ | --------------------- | ------------------------------ |
| 2026-11-30 | `6d0b423` (`ocpi-tariffs` `=0.51.0`) | `bun run test:ledger` | 22 passed, 0 failed, 0 skipped |

**Not executed in CI.** In the default `bun run test`, `LEDGER_URL` is unset and these 22 tests
are skipped. CI has no Ledger, so the results above come only from the local run recorded here.

## Scenarios

Sessions run at 1 kW over whole hours, so each `charge_curve` interval carries an integer number
of kWh. Prices come from the synthetic Gladys fixture
(`fixtures/sources/gladys/contracts-v1.synthetic-6kva.json`) and are excl. VAT (TTC / 1.2,
4 decimals). Tempo colours come from the real calendar fixture unless a synthetic one is named.

| Scenario                                                        | Expected excl. VAT total |
| --------------------------------------------------------------- | ------------------------ |
| Tempo RED peak, 1 kWh                                           | 0.5000                   |
| Tempo RED off-peak, 1 kWh                                       | 0.1300                   |
| Tempo BLUE peak, 1 kWh                                          | 0.1250                   |
| Tempo BLUE off-peak, 1 kWh                                      | 0.1000                   |
| Tempo WHITE peak, 1 kWh                                         | 0.1542                   |
| Tempo WHITE off-peak, 1 kWh                                     | 0.1200                   |
| Tempo night 21:00 → 07:00, cut at 22:00, 00:00 and 06:00        | 1.6650                   |
| Spring DST night (00:00–06:00 slice lasts 5 h)                  | 1.4942                   |
| Autumn DST night (00:00–06:00 slice lasts 7 h)                  | 1.4158                   |
| Price version change on 2026-08-01, new prices from 00:00       | 2.1100                   |
| BASE across 22:00, 2 kWh                                        | 0.3000                   |
| HP/HC across 22:00, 1 kWh HP + 1 kWh HC                         | 0.3250                   |
| Missing calendar day: `UNSUPPORTED`, no Ledger request is sent  | none                     |
| Native OCPI tariff passed through verbatim, 3.7 kWh at 3.7 kW   | 1.7950                   |
| Same session without `power_kw` (documents a Ledger limitation) | 2.9950                   |
| Tempo night sent as one unsplit 10 h interval (limitation)      | 5.0000                   |
| Session before the tariff `start_date_time`                     | 422 `pricing_failed`     |
| Session running past the period end (limitation), 05:00 → 07:00 | 0.1200                   |
| Same session, element `end_date` widened (control)              | 0.2742                   |
| Lint of the Tempo, HP/HC and BASE exports                       | no warning               |
| Lint of a broken control tariff                                 | 2 warnings               |

For the Tempo per-band rows, the tests also check that the Ledger's incl. VAT amount stays
within the rounding delta of the fixture's TTC price (see below).

## Observed Ledger behaviours

Each was verified live on 2026-11-30 against Ledger `6d0b423`.

- **One tariff per session**: the Ledger prices a session with the first tariff active at
  session start. Colour and version changes must therefore live inside one tariff, which is why
  the exporter emits one tariff per requested period.
- **An unmatched period costs 0, silently.** No warning is returned. The validator checks that
  the ENERGY elements cover every local date exactly once for this reason.
- **Restrictions are evaluated at the start of each `charge_curve` interval**, in the request
  time zone. An interval that is not split at price boundaries is priced with the restriction
  that matches its start: the 21:00 → 07:00 Tempo night sent as one 10 h interval costs
  5.0000 (all RED peak) instead of 1.6650. `splitConstantPowerSession` splits sessions at every
  schedule boundary. `estimateProjected` refuses, before any network call, a session outside
  the schedule period, with an interval crossing a schedule boundary, or with a currency or time
  zone that differs from the schedule. It also refuses a tariff that does not match its
  schedule: intervals that leave a gap or overlap in the period, a `start_date_time` /
  `end_date_time` that does not cover the session, or, over any schedule interval the session
  touches, an ENERGY price that differs from the exported price or changes inside the interval.
  It only accepts the energy-only shape the exporter writes (`unsupported_profile` otherwise):
  exactly one ENERGY price component per element, with `step_size` 1, no FLAT, TIME or
  PARKING_TIME component, and no `min_price` or `max_price`. The VAT rate is the
  `vatRatePercent` the projection was exported with, passed in the request: every component's
  `vat` must equal it, and tax-included prices are checked against it, never against the rate
  the tariff carries. Fields that do not change the amount (`energy_mix`, `type`, alt texts)
  are not checked. `estimate` checks nothing and accepts any native OCPI tariff.
- `start_time` is inclusive and `end_time` exclusive; `end_time: "00:00"` means the end of the
  day; a `22:00` → `06:00` window wraps midnight.
- `start_date` is inclusive and `end_date` exclusive.
- A session that starts before the tariff `start_date_time` fails with
  `422 pricing_failed`.
- **Periods after `end_date_time` cost 0** when the session started inside the window. The
  Ledger checks `end_date_time` only at session start and keeps pricing later periods by element
  restrictions; the exported elements' `end_date` stops at the period end, so nothing matches.
  The Tempo export of tariff days 2026-03-27 to 2026-04-02 ends at 2026-04-03 06:00 local; a
  05:00 → 07:00 session that day costs 0.1200 (the 05:00–06:00 WHITE off-peak hour only). With
  the WHITE peak element's `end_date` moved past 2026-04-03, the same session costs 0.2742 even
  though `end_date_time` is unchanged. Callers must export a period that covers the whole
  session.
- A `charge_curve` interval without `power_kw` matches `min_power` restrictions. Fixed on this
  side in `0427bfe`: the client now sends `power_kw` on every interval.
- `incl_vat` is computed from the rounded excl. VAT price, so it can differ from the source TTC
  price by the rounding delta. The fixture prices have at most 3 decimals and show no delta
  (Tempo WHITE peak: 0.1850 / 1.2 → 0.1542, then 0.1542 × 1.2 = 0.18504 → 0.1850): at 20 % VAT
  a delta needs a 4-dp TTC price whose division by 1.2 is a tie. The integration tests pin two
  such prices on an in-memory HP/HC variant: 0.1839 → 0.1532 → 0.1838 (−0.0001) and
  0.1833 → 0.1528 → 0.1834 (+0.0001).

## Ledger lint of the exports

`createLedgerClient().validateTariff` posts a tariff to `POST /api/v1/tariffs/validate`
(`{ tariff, ocpi_version: "2.2.1" }`). The endpoint always answers `valid: true` and reports
problems only as `schema_warning` or `lint_warning` entries, so the tests assert the warning list.

On 2026-11-30 against `6d0b423`, the three exports return **no warning**: Tempo over the real
calendar (tariff days 2026-03-27 to 2026-04-02), HP/HC with off-peak 22:00–06:00 and BASE
(2026-06-10 to 2026-06-11). A control tariff with an unknown field and `start_time: "25:00"`
returns one `schema_warning` and one `lint_warning`, so an empty list is not a silent lint.

## Ledger-side follow-up candidates

Drafts only. **None of these is filed**; filing them in the Ledger repository needs the
maintainer's authorization.

- **Warn when no tariff element matches a charging period**: an unmatched period is priced at 0
  without any signal today.
- **Warn when a session runs past the tariff `end_date_time`**: only the session start is checked
  against the tariff validity today.
- **Split estimate and CDR periods at restriction boundaries, or warn**: an unsplit period is
  priced entirely with the restriction matching its start.
- **Treat a missing power as not matching `min_power`/`max_power`, or warn**: today a curve
  without `power_kw` satisfies `min_power`.
- **Expose a per-period breakdown in the estimate response**: callers can only compare totals,
  which hides which element priced which interval.

Existing Ledger issues that touch this integration (see
[the Ledger research](research/ev-charge-ledger.md)): #106 (`charge_curve` cannot express
PARKING_TIME) and #108 (estimate in OCPI 2.2.1 so that VAT works natively).

## Licence

The EV Charge Ledger is licensed `AGPL-3.0-or-later` or under a commercial licence. Nothing is
copied from it into this repository: this library only calls its HTTP API, and the expected
amounts in the tests are computed from this library's own exported prices.
