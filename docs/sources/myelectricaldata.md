# MyElectricalData offers → OETM 0.1 mapping

Status: a first integration, implemented by `src/importers/myelectricaldata/`. It reads the
single-price (`BASE`), peak/off-peak (`HC_HP`) and Tempo (`TEMPO`) offers and refuses the others.
Gaps: [docs/research/gaps/myelectricaldata.md](../research/gaps/myelectricaldata.md).
Qualification of the source:
[qualification.json](../../conformance/qualifications/myelectricaldata/qualification.json).

## Source

|                 |                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Project         | https://github.com/MyElectricalData/myelectricaldata_new                                                                 |
| Pinned revision | `79eeddfab30b2e38928af9718ffa6d99f64cddaa` (2026-12-29)                                                                  |
| Input format    | The JSON answer of `GET /api/energy/offers`, `{ success, data: [offer, …] }`; `?include_history=true` adds the past rows |
| Code licence    | Apache-2.0 (`LICENSE`)                                                                                                   |
| Data licence    | Not stated; asked upstream in [#295](https://github.com/MyElectricalData/myelectricaldata_new/issues/295)                |
| Format id       | `myelectricaldata/energy-offers` (`MYELECTRICALDATA_OFFERS_FORMAT`)                                                      |

`importMyElectricalDataOffer(answer, key, options)` reads one offer at one subscribed power from the
already parsed answer. It does no I/O, runs no upstream code, and no catalogue data is copied here.

## Inputs besides the answer

| Input                                                         | Req. | Rule                                                                                                                                                                         |
| ------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key.providerId`, `key.name`, `key.offerType`, `key.powerKva` | yes  | Select the rows; every row that matches is one version. An incomplete key is `INVALID_OFFER_KEY`, no matching row is `MISSING_OFFER`.                                        |
| `key.formerNames`                                             | no   | Earlier names of the same offer. See [Renamed offers](#renamed-offers).                                                                                                      |
| `providerName`                                                | no   | The rows name the supplier only by an id; the name is in `GET /api/energy/providers`. Without it `plan.provider` is unset, with the `ASSUMPTION` `PROVIDER_NAME_NOT_STATED`. |
| `licence`                                                     | no   | Terms of the data. Without it the plan states that none is known.                                                                                                            |
| `uri`, `retrievedAt`                                          | no   | Copied to `provenance` once checked.                                                                                                                                         |

## Field mapping

| Upstream                                                                                | OETM 0.1                                                                                         | Notes                                                                                         |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `provider_id`, `name`, `offer_type`, `power_kva`                                        | `plan.id`, `provenance.sourceId`                                                                 | `<provider_id>/<name>/<offer_type>/<power>kVA`, each part percent-encoded.                    |
| `name`                                                                                  | `plan.name`                                                                                      |                                                                                               |
| `power_kva`                                                                             | `parameters.subscribedPowerKva` of each version and of the contract                              |                                                                                               |
| `valid_from`, `valid_to`                                                                | `versions[].effective`                                                                           | See [Validity](#validity).                                                                    |
| `subscription_price`                                                                    | group `subscription-group`, `SUBSCRIPTION`, `period: MONTH`                                      | Proration is not stated.                                                                      |
| `base_price`                                                                            | group `energy-group`, element `energy`                                                           |                                                                                               |
| `hc_price`, `hp_price`                                                                  | elements `energy-off-peak`, `energy-peak`, by contract time band                                 | The hours come from `Contract.parameters.offPeakWindows`: `ASSUMPTION` `CONTRACT_TIME_BANDS`. |
| `tempo_<colour>_hc`, `tempo_<colour>_hp`                                                | elements `energy-<colour>-off-peak`, `energy-<colour>-peak`, by value of the `FR_TEMPO` calendar | See [Tempo](#tempo).                                                                          |
| `hc_schedules`                                                                          | —                                                                                                | Set: refused, `OFFER_HOURS`. No row set it on 2026-12-29.                                     |
| `id`, `name`, `description`, `offer_url`, `price_updated_at`, `created_at`, `is_active` | extension `MYELECTRICALDATA_EXTENSION`, per version                                              | Verbatim, not required. `is_active` is not read: past rows carry `true` too.                  |
| Any other non-null field                                                                | —                                                                                                | Refused, `UNEXPECTED_FIELD`: a price of another offer type, or a field added since the pin.   |

Prices are decimal strings and are kept digit for digit. A JSON number, a sign, an exponent or a
missing price is refused.

### Context the format fixes

The rows do not state these; the format does
([ADR 0004](../adr/0004-importer-policy-for-unstated-context.md)). Each is an `ASSUMPTION`.

| Context     | Value          | Upstream                                                                                                                                                                                                |
| ----------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time zone   | `Europe/Paris` | [`offer_grids.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/services/offer_grids.py) dates a price list at midnight in Paris |
| Currency    | `EUR`          | [`energy_provider.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/models/energy_provider.py): €/month and €/kWh                |
| Price basis | `TAX_INCLUDED` | [offers guide](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/docs/server-mode/offers/README.md): every price is TTC                            |

### Validity

A row starts at midnight in Paris and ends at 23:59:59, the last second of its last day, so
`effective.to` is the next day. Two other cases occur:

- a row that ends when it starts never applied: it is a correction to ignore, as the maintainer
  [confirmed](https://github.com/MyElectricalData/myelectricaldata_new/issues/295#issuecomment-8217643504).
  It gives no version, with the `ASSUMPTION` `ROW_NEVER_EFFECTIVE`. A row that ends before it starts
  is refused (`MALFORMED_FIELD`);
- a row closed during a day: OETM versions change at local midnight, so only the whole days are
  kept and the result is `PARTIAL` with `EFFECTIVE_DATES`.

An offer with no whole day left is refused (`NO_EFFECTIVE_VERSION`), and so are rows that overlap
(`OVERLAPPING_VERSIONS`). A period no row covers stays a gap at resolution.

### Renamed offers

The catalogue has no offer id that survives a new name: the EDF Tempo rows were named "Tarif Bleu"
until August 2026 and are named "Tempo" since. The importer never merges two names by itself. The
caller lists the earlier ones in `key.formerNames`: the rows then form one plan, with the
`ASSUMPTION` `FORMER_NAME_FROM_CALLER`, the id of the current name, and the name of each row in the
extension. Without it, a Tempo offer whose supplier has rows under another name at the same power
says so with `OTHER_TEMPO_NAMES`. A former name without a row is `FORMER_NAME_NOT_FOUND`.

### Offers known to be incomplete

TotalEnergies' Charge'Heures has a super off-peak price that the catalogue leaves out, so its rows
look like complete `HC_HP` rows. The importer knows the offer by its name and reports `MISSING_DATA`
`KNOWN_MISSING_PRICE`: the plan is `PARTIAL` and must not be used for billing. Another offer with
the same defect would not be recognised (GAP-001).

### Tempo

The rows give six prices and no hours. MyElectricalData itself prices off-peak from 22:00 to 06:00
and starts the Tempo day at 06:00
([`home_assistant.py`](https://github.com/MyElectricalData/myelectricaldata_new/blob/79eeddfab30b2e38928af9718ffa6d99f64cddaa/apps/api/src/services/exporters/home_assistant.py)); the importer does
the same and says so with `TEMPO_HOURS_FROM_FORMAT`. Resolving the plan needs the day colours as
calendar observations; a missing colour is a gap, never a blue day.

## Offer types

Offers of the public catalogue on 2026-12-29, history included (4,203 rows, 2,540 offers at one
power), run through the mapping above:

| `offer_type`      | Offers | `LOSSLESS` | `PARTIAL` | `UNSUPPORTED`     |
| ----------------- | ------ | ---------- | --------- | ----------------- |
| `BASE`            | 1,087  | 1,058      | 20        | 9 (no whole day)  |
| `HC_HP`           | 1,127  | 1,091      | 19        | 17 (no whole day) |
| `TEMPO`           | 15     | 15         | 0         | 0                 |
| `SEASONAL`        | 194    | 0          | 0         | 194               |
| `HC_NUIT_WEEKEND` | 70     | 0          | 0         | 70                |
| `BASE_WEEKEND`    | 26     | 0          | 0         | 26                |
| `HC_WEEKEND`      | 16     | 0          | 0         | 16                |
| `EJP`             | 5      | 0          | 0         | 5                 |

The refused types (`UNSUPPORTED_OFFER_TYPE`) have prices but no season dates, weekend rule, hours or
event days in the rows. The importer does not guess them.

`LOSSLESS` means the plan says what the rows say. It does not show that the rows match the
supplier's price list, nor that they hold every condition of the offer (GAP-001, GAP-002).

## Tests

- `tests/importers/myelectricaldata.test.ts` and `conformance/sources/myelectricaldata/`, on a
  synthetic answer with invented prices.
- `tests/integration/myelectricaldata-release.test.ts`, gated by `MYELECTRICALDATA_OFFERS_JSON`:
  every offer of a downloaded answer gives a valid plan or a documented refusal. The counts above
  come from the importer's mapping code run on the public answer in a browser; that run did not
  validate the plans against the schemas.
