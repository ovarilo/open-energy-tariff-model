# EDF's EJP days → OETM 0.1 calendar observations

Status: `readSelectraEjpHistory` (`src/integrations/selectra/`) reads the history of the peak days of
EDF's EJP option from a downloaded file. How an EJP plan uses them is in
[edf-ejp.md](../research/edf-ejp.md).

## Source

|               |                                                                                                                                                                                                      |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dataset       | « Historique des jours EJP d'EDF », https://www.data.gouv.fr/datasets/historique-des-jours-ejp-dedf-depuis-2016                                                                                      |
| File          | `calendrier-ejp-quotidien.csv`, https://selectra.info/energie/api/ejp/calendrier-ejp-quotidien.csv: one row per day of each season, `date,saison,jour_semaine,est_jour_ejp,jours_ejp_ecoules_saison` |
| Revision read | SHA-256 `40f5a2f85401ef51d7ba6a79472b278aa57e631f5391fe6ee4f28729e9332407`, downloaded at 2027-01-02T13:00:54Z                                                                                       |
| Coverage      | Seasons from 1 November to 31 March, since 1 November 2016, up to the day of the download                                                                                                            |
| Licence       | Licence Ouverte 2.0 of Selectra. It covers Selectra's work; what EDF allows for its announcements is not established                                                                                 |
| Authority     | `MIRROR`: Selectra reads the announcements of EDF                                                                                                                                                    |

The reader takes the text of the file and makes no network call. No row is copied here.

## Use

```ts
const result = readSelectraEjpHistory(text, {
  range: { fromTariffDay: '2025-11-01', toTariffDay: '2026-04-01' },
  retrievedAt: '2026-05-04T09:00:00Z', // when the file was downloaded
  normalDaysBefore: '2026-04-01', // a 0 before this day is a normal day
  sourceRevision: sha256, // optional
});
// → { ok: true, snapshot } or { ok: false, message }
```

The snapshot has the calendar `FR_EJP`, whose days start at 07:00.

| Row of the day                | Observation                                                        |
| ----------------------------- | ------------------------------------------------------------------ |
| 1                             | `CONFIRMED`, `PEAK`                                                |
| 0, before `normalDaysBefore`  | `CONFIRMED`, `NORMAL`                                              |
| 0, from `normalDaysBefore` on | `UNKNOWN`                                                          |
| none, a summer day included   | `UNKNOWN`; an EJP plan states the season and asks for none of them |

`CONFIRMED` is what the source says, not enough to price: `confirmedCalendarObservations` leaves out
the days of a mirror unless the caller passes `acceptMirror: true`. A calculation that accepts them
rests on Selectra's reading, not on a document of EDF.

### Why the caller says which 0 to trust

The file writes 0 for a normal day and for a day that is not announced yet: on 2027-01-01 at 18:44 UTC it
had 0 for that day, while Selectra's API gave `null`. How long this lasts is not documented, so the
reader sets no delay of its own. It only refuses a `normalDaysBefore` after the tariff day in progress at
`retrievedAt`. The safest choice is the end of a past season.

### What refuses the file

One bad row refuses the whole file, also outside the range: another header, a date out of order or listed
twice, a day before 1 November 2016 (EDF then had four zones, each with its own days), a day outside the season or not announced yet at `retrievedAt`, a season or a weekday that does not
match the date, a flag other than 0 or 1, a 23rd peak day in a season, or a running count that differs from the rows. The count shows a
peak day that was lost. A season with fewer than 22 peak days is accepted, since EDF may place fewer. A lost normal day cannot be seen, and stays `UNKNOWN`.

The other file of the dataset, `jours-ejp.csv`, lists the peak days only. It is refused: it does not say that
the other days are normal.

## Corrections and replay

A later download is another snapshot. Keep the earlier file: reading it again with the same options gives the
same observations, so a past schedule can be resolved as it was. The source gives no publication time, so the
observations have no `publishedAt`.

## No live provider

Selectra's API gives today and tomorrow, with `null` before the announcement. A provider is possible and
not written: no use here needs it, and the days it gives would also be a mirror's. What it would have to
respect is in [edf-ejp.md](../research/edf-ejp.md#sources-of-the-days).

## Checks

- `tests/integrations/selectra/ejp-history.test.ts`: the reader on synthetic rows, and an EJP plan priced from
  them.
- `tests/integration/selectra-ejp-history.test.ts`, gated by `SELECTRA_EJP_CSV`
  (`bun run test:selectra-ejp`): on the revision read, every day of the ten seasons from 2016-2017 to 2025-2026
  has a value, with 22 peak days a season and 15 in 2019-2020, as the CRE announced. For
  another download, state its instant in `SELECTRA_EJP_RETRIEVED_AT`: the date of the file on the disk proves
  nothing, and the suite prints the hash.
