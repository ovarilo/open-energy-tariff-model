# Gladys energy-contracts → OETM 0.1 mapping

Status: describes `src/importers/gladys/` after issue #34 (v1 kept, v2 added).
Research note with the full upstream audit:
[docs/research/gladys-energy-contracts.md](../research/gladys-energy-contracts.md).
Gaps found while mapping v2: [docs/research/gaps/gladys.md](../research/gaps/gladys.md)
(machine-readable: [gladys.json](../research/gaps/gladys.json)).

## Pinned revisions

| Upstream                                                                                | Revision                                                                                                             | Inspected  |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------- |
| [GladysAssistant/energy-contracts](https://github.com/GladysAssistant/energy-contracts) | `207bf965dc12cbd954953d8e083a462d1e9cee43`, release `v2026-11-18-207bf96` (still the `main` HEAD and latest release) | 2026-12-08 |
| release asset `contracts.json` (v1)                                                     | SHA-256 `ecf48d380f3026e1bfbdaff1f40e188900abe1707fb6a63092c849cc8e4d8297`                                           | 2026-12-08 |
| release asset `contracts-v2.json` (v2)                                                  | SHA-256 `9eea2109925f9f539e2f66e3c64e8dba85b75221ba633981c93d484b6fa8fef4`                                           | 2026-12-08 |
| [GladysAssistant/Gladys](https://github.com/GladysAssistant/Gladys) (core)              | `fe3e6dc3ea96e38cfa5eb9416f08349977553e88` (`master`, 2026-12-07)                                                    | 2026-12-08 |

A caller that serialises the report sets `ConversionReport.source.revision` to
the release tag it read (`v2026-11-18-207bf96`); the importer is given parsed
JSON and cannot know it.

## Licences

- **energy-contracts:** no LICENSE file and no data licence (only `"license":
  "ISC"` in `package.json`); `lib/gladys/convertPriceRows.js` is Apache-2.0,
  copied from Gladys. The release assets are therefore **not redistributed**:
  the fixtures are synthetic (CC0-1.0) and only reproduce the format. Plans
  carry `provenance.licence` = "No licence stated by the source; no reuse
  right is implied".
- **Gladys core:** Apache-2.0. The tests cite its engine test vectors
  (`server/test/lib/energy-contract/tariffs/fr-*.test.js`) by path and line.
- **EDF prices** in the release originate from CRE open data; see the research
  note for the CRE reproduction terms.

## Input formats and detection

`importGladysContract(file, key, kva)` takes the parsed asset and dispatches on
`detectGladysFormat(file)`:

| Format                       | Detected when                               | Shape                                                                  |
| ---------------------------- | ------------------------------------------- | ---------------------------------------------------------------------- |
| `gladys-energy-contracts/v1` | any JSON object without a `templates` array | `{ "<key>": { "<kVA>": [row, …] } }`, 8-field price rows               |
| `gladys-energy-contracts/v2` | a JSON object whose `templates` is an array | `{ "templates": [template, …], "calendars": [] }`, one per key and kVA |

A v1 key named `templates` maps to an object, never an array, so it stays v1.
Anything else is v1 and fails there (`NOT_A_GLADYS_V1_FILE`), as before. The
pipeline (`projectGladysTariffToOcpi221`) calls the same entry point, so it
accepts both formats. v1 behaviour and its findings are unchanged
([v1 mapping](#v1-contractsjson)).

## v2 (`contracts-v2.json`)

A template is a Gladys rule-engine tariff (Gladys
`server/lib/energy-contract/tariff.schema.json`, spec
`docs/specs/energy-contracts.md` §7.2): the energy price is the first rule
whose conditions all hold, otherwise the `fallback`; every matching `fixed`
component adds up. `process-v2.js` writes older price ranges as rules dated by
`when.dates` (inclusive), placed first, and the latest range as undated rules.

### Field mapping

| v2 field                                                                                                                          | OETM 0.1                                                                                                                                                                                                                                            | Status     |
| --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `key`, `variant`                                                                                                                  | `plan.id` = `<key>/<variant>kVA`, `provenance.sourceId` = `key`; the key is no supplier (`KEY_IS_NOT_A_SUPPLIER`)                                                                                                                                   | ASSUMPTION |
| `name.en`                                                                                                                         | `plan.name` (else `key`)                                                                                                                                                                                                                            | LOSSLESS   |
| `name.<other languages>`, `description`, `country`, `contract_type`, component `label`, `inputs[].label` / `description` / `unit` | not carried (`DISPLAY_FIELDS_NOT_CARRIED`, `DISPLAY_FIELD`): they price nothing                                                                                                                                                                     | PARTIAL    |
| `inputs[].default`                                                                                                                | not carried (`INPUT_DEFAULT_NOT_CARRIED`, `UNMAPPED_FIELD`); the contract supplies the off-peak windows, never a default                                                                                                                            | PARTIAL    |
| any other member (rule `unit`, fixed `currency`, template `vat`, …)                                                               | refused (`UNKNOWN_MEMBER`): it may change a price; members follow `tariff.schema.json` and the release template fields                                                                                                                              | —          |
| `currency`                                                                                                                        | `plan.currency` (ISO 4217 checked)                                                                                                                                                                                                                  | LOSSLESS   |
| `timezone`                                                                                                                        | `plan.timeZone` (IANA checked; an offset such as `+01:00` is refused)                                                                                                                                                                               | LOSSLESS   |
| no price basis                                                                                                                    | `priceBasis: TAX_INCLUDED` (`PRICE_BASIS_FROM_FORMAT`)                                                                                                                                                                                              | ASSUMPTION |
| `pricing_mode: "rules"`, `tariff.tariff_version: 1`                                                                               | required; anything else is refused                                                                                                                                                                                                                  | —          |
| `subscribed_power` + `power_unit: "kVA"`                                                                                          | `version.parameters.subscribedPowerKva` and `contract.parameters.subscribedPowerKva` = `variant`; must equal `subscribed_power`                                                                                                                     | LOSSLESS   |
| `version`                                                                                                                         | `effective.from` of the latest version, open-ended (`LATEST_VERSION_RANGE`)                                                                                                                                                                         | ASSUMPTION |
| `calendars` / `tariff.calendars` `["tempo"]`                                                                                      | `calendarReferences: [FR_TEMPO, dayStartsAt 06:00, BLUE/WHITE/RED]`, from the Gladys core definition (`TEMPO_CALENDAR_DEFINITION`)                                                                                                                  | ASSUMPTION |
| `inputs: [off_peak_slots]`                                                                                                        | the contract's `offPeakWindows` (`CONTRACT_TIME_BANDS`)                                                                                                                                                                                             | ASSUMPTION |
| consumption component                                                                                                             | per version, one `FIRST_MATCH` group `energy-group`, rules in order then the fallback                                                                                                                                                               | LOSSLESS   |
| rule `when.dates {from, to}`                                                                                                      | the version `[from, to + 1 day)`; undated rules apply in every version, in place                                                                                                                                                                    | LOSSLESS   |
| rule `when.time [[start, end]]`                                                                                                   | `timeWindows`; `end <= start` crosses midnight (two windows), `end == start` is the whole day, `00:00` as an end is `24:00`                                                                                                                         | LOSSLESS   |
| rule `when.time "{{input:off_peak_slots}}"`                                                                                       | `contractTimeBand: OFF_PEAK`; a fallback after off-peak rules only becomes `PEAK`                                                                                                                                                                   | LOSSLESS   |
| rule `when.weekdays`                                                                                                              | `daysOfWeek` (`mon` → `MONDAY` …), both on the local civil date                                                                                                                                                                                     | LOSSLESS   |
| rule `when.calendar {tempo: v}` / `{tempo: [v, …]}`                                                                               | `calendarValue {FR_TEMPO, V}`; a list becomes one element per value, same price                                                                                                                                                                     | LOSSLESS   |
| rule `label`                                                                                                                      | element id `<component key>-<slug(label)>` (`energy-red-peak`), made unique                                                                                                                                                                         | LOSSLESS   |
| rule / fallback `price` (JSON number)                                                                                             | `ENERGY` price, the shortest decimal of the number (`0.1356`, never padded), said once by `DECIMAL_FROM_JSON_NUMBER` (`ASSUMPTION`, RFC §9.1); `0`, the upstream mark of a missing price, is refused (`MISSING_ENERGY_PRICE`); beyond 1e±30 refused | LOSSLESS   |
| rule / fallback `multiplier`, `offset`                                                                                            | refused (`UNSUPPORTED_PRICE`)                                                                                                                                                                                                                       | —          |
| fallback after rules answering every Tempo colour                                                                                 | dropped: only a missing colour reaches it (`EXTERNAL_CALENDAR_DEPENDENCY`)                                                                                                                                                                          | PARTIAL    |
| `fixed` `amount`, `per: month \| day`                                                                                             | `SUBSCRIPTION` price, period `MONTH` / `DAY`, in a `SUM` group `subscription-group`, element id = component key                                                                                                                                     | LOSSLESS   |
| `fixed.when.dates` equal to a version range                                                                                       | that version; undated `fixed` (no `when`, or `when: {}`) → every version                                                                                                                                                                            | LOSSLESS   |
| `fixed.when.dates` over no version (back-fill)                                                                                    | not imported (`EFFECTIVE_DATES`)                                                                                                                                                                                                                    | PARTIAL    |
| top-level `calendars` (empty in the release)                                                                                      | not read; reported in `DISPLAY_FIELDS_NOT_CARRIED` if non-empty                                                                                                                                                                                     | PARTIAL    |

### Feature compatibility

| Feature                                                       | Status      | Notes                                                                                                                          |
| ------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
| BASE                                                          | PARTIAL     | Prices exact; the report is PARTIAL only for the back-fill and display fields every v2 template carries.                       |
| HP/HC                                                         | PARTIAL     | Off-peak input → contract `offPeakWindows`; same resolution as v1 (tested).                                                    |
| Tempo                                                         | PARTIAL     | Same resolution as v1 (tested); a missing colour is a `MISSING_CALENDAR_VALUE` gap, where Gladys silently prices the fallback. |
| Validity (dated ranges)                                       | LOSSLESS    | Older ranges and the latest one become versions; inclusive ends converted.                                                     |
| Back-fill before the first range, in gaps                     | PARTIAL     | Not imported: `NO_EFFECTIVE_VERSION` there (Gladys prices the latest prices).                                                  |
| Latest range end date                                         | ASSUMPTION  | v2 drops it (v1 `alpiq-*` end 2027-11-30); the latest version is open-ended.                                                   |
| Subscription                                                  | LOSSLESS    | Monthly or daily; how a period is prorated is outside OETM (§4.7), Gladys spreads by real duration.                            |
| DST                                                           | LOSSLESS    | Windows are local wall-clock in both; 23 h and 25 h days resolve without gaps (tested).                                        |
| `weekdays`                                                    | LOSSLESS    | Not used by the catalogue.                                                                                                     |
| `months`, `season`, `not_calendar`, `tier`, `power_threshold` | UNSUPPORTED | Refused (`UNSUPPORTED_CONDITION`); not used by the catalogue.                                                                  |
| `tax`, `demand` components                                    | UNSUPPORTED | Refused (`UNSUPPORTED_COMPONENT`); not used by the catalogue.                                                                  |
| `price_from_calendar` (dynamic prices)                        | UNSUPPORTED | Refused (`UNSUPPORTED_PRICE`); not used by the catalogue.                                                                      |
| Template inputs other than `off_peak_slots`                   | UNSUPPORTED | Refused (`UNSUPPORTED_TEMPLATE_INPUT`), e.g. a subscription amount left to the user.                                           |
| Calendars other than `tempo`; several per rule                | UNSUPPORTED | Refused (`UNKNOWN_CALENDAR`, `UNSUPPORTED_CONDITION`); OETM 0.1 resolves one calendar per plan (ETP-SEM-026).                  |

Every v2 import of the release is `PARTIAL`: the back-fill (`EFFECTIVE_DATES`)
concerns every template. The display fields (`DISPLAY_FIELDS_NOT_CARRIED`) are
reported too, but as `DISPLAY_FIELD` they do not lower the status (RFC §12.1);
the gated test asserts these finding codes per template. On the pinned release, all 187 templates
import, with the same version starts and the same energy and subscription
prices per version as the v1 asset (`bun run test:gladys-release` with both
assets).

### Refusals (`UNSUPPORTED`, one finding)

`NOT_A_GLADYS_V2_FILE`, `MISSING_CONTRACT_KEY`, `MISSING_SUBSCRIBED_POWER`,
`INVALID_SUBSCRIBED_POWER`, `DUPLICATED_TEMPLATE`, `UNSUPPORTED_PRICING_MODE`,
`UNSUPPORTED_TARIFF_VERSION`, `UNSUPPORTED_POWER_UNIT`,
`SUBSCRIBED_POWER_MISMATCH`, `UNSUPPORTED_COMPONENT`, `UNSUPPORTED_CONDITION`,
`UNSUPPORTED_PRICE`, `UNSUPPORTED_TEMPLATE_INPUT`, `UNKNOWN_CALENDAR`,
`UNKNOWN_CALENDAR_VALUE`, `OVERLAPPING_VERSIONS` (ETP-SEM-006),
`SUBSCRIPTION_DATES_MISMATCH` (a fixed range straddling a version),
`MISSING_ENERGY_PRICE` (no consumption price in a version, or a zero one),
`INVALID_CONTRACT_KEY` (an empty key), `UNKNOWN_MEMBER`, and `MALFORMED_FIELD`
(dates, times, prices beyond 1e±30, currency, zone, an undeclared
`{{input:off_peak_slots}}`).

### How the tests compare with upstream

- **v1 ↔ v2.** `fixtures/sources/gladys/contracts-v2.synthetic-6kva.json` is
  the v1 synthetic fixture translated by hand with `process-v2.js`; both are
  resolved over 2026-07-30..2026-08-03 (a version change) and must give the
  same intervals and prices (`tests/importers/gladys-v2.test.ts`).
- **Gladys engine vectors.** The tariffs and expected prices of Gladys core
  `fr-edf-base.test.js`, `fr-peak-off-peak.test.js` and `fr-edf-tempo.test.js`
  (at `fe3e6dc`) are wrapped in templates and resolved at the same instants.
  All prices match, except the Tempo instant with no colour: Gladys expects
  the fallback (0.1296), OETM gives `MISSING_CALENDAR_VALUE`.
- **Real release** (gated, `GLADYS_CONTRACTS_V2_JSON`): see above.

## v1 (`contracts.json`)

Unchanged by #34. Each `(start_date, end_date)` group of rows is a version
(`end_date` inclusive), prices are integers × 10⁻⁴ EUR, HP/HC rows bind to the
contract time bands, Tempo rows to `FR_TEMPO` colours and their explicit
half-hour slots. All 187 key × kVA pairs of the pinned release import
`LOSSLESS`. See `src/importers/gladys/v1.ts` and the research note.

## Limitations

- The importer reads one template per call, as v1 reads one key × kVA.
- Gladys keeps no HT price and no tax breakdown; `TAX_INCLUDED` is assumed.
- The Tempo calendar definition and colours are not in the catalogue
  (`calendars: []`): colours come from a calendar observation snapshot (Jour
  Tempo, RTE), never from Gladys Plus.
- A price is read from a parsed JSON number: a literal with more significant
  digits than a double holds is already rounded by `JSON.parse`.
