# Public holidays → OETM 0.1 public holiday calendars

Status: `readEtalabPublicHolidays` (`src/integrations/etalab/`) reads the French public holidays.
The condition, the calendar document and how they resolve are in the
[specification](../../spec/open-energy-tariff-model-0.1.md), §4.6 and §6.4.

## Source

|                |                                                                                                                      |
| -------------- | -------------------------------------------------------------------------------------------------------------------- |
| Dataset        | « Jours fériés en France », https://www.data.gouv.fr/datasets/jours-feries-en-france/                                |
| Files          | https://github.com/etalab/jours-feries-france-data, `data/csv/`, one file per zone, `date,annee,zone,nom_jour_ferie` |
| Revision read  | `7f2cb0364a29965bd652fbfe74ecde7550750c95` (2026-12-01), 2006 to 2031                                                |
| Licence        | Licence Ouverte 2.0, credit to Etalab                                                                                |
| Calendar range | The whole years the file lists: `coverage` runs from 1 January of the first to 1 January after the last              |

The reader takes the text of one file and makes no network call. No file is copied here.

## Calendars

| Zone of the file                                          | `publicHolidayCalendarId`                                      | Holidays                                                                          |
| --------------------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Métropole                                                 | `FR`                                                           | The 11 of the Code du travail, art. L3133-1                                       |
| Alsace-Moselle                                            | `FR-ALSACE-MOSELLE` or `FR-ALSACE-MOSELLE-WITHOUT-GOOD-FRIDAY` | The 11, 26 December and, with the first id, Good Friday                           |
| Guadeloupe, Martinique, Guyane, La Réunion, Mayotte       | `FR-971`, `FR-972`, `FR-973`, `FR-974`, `FR-976`               | The 11 and the abolition of slavery, on a date of its own                         |
| Saint-Barthélemy                                          | `FR-BL`                                                        | The 11 and 9 October                                                              |
| Saint-Pierre-et-Miquelon                                  | `FR-PM`                                                        | The 11                                                                            |
| Saint-Martin                                              | refused, `UNSUPPORTED_ZONE`                                    | The files say 28 May since 2018, service-public.gouv.fr says 27 May               |
| Nouvelle-Calédonie, Polynésie française, Wallis-et-Futuna | refused, `UNSUPPORTED_ZONE`                                    | The files repeat the list of metropolitan France; these territories set their own |

The ids are the ones this project uses; OETM reads them as opaque strings.

### Alsace-Moselle

Haut-Rhin, Bas-Rhin and Moselle have two more holidays (Code du travail, art. L3134-13):

- **26 December**, everywhere in the three departments;
- **Good Friday**, only in the communes with a Protestant church or a church shared by both
  confessions.

The file lists Good Friday for the whole zone, and no list of the communes comes with it. The
reader therefore asks for `goodFriday: true` or `false`, refuses without it
(`GOOD_FRIDAY_NOT_STATED`) or with anything else (`INVALID_GOOD_FRIDAY_OPTION`), and gives the two
answers different ids. With `false`, Good Friday is left out by its date, two days before Easter.

### Completeness

The calendar states that no other day of its coverage is a holiday, so a file with a lost row would
turn a holiday into an ordinary day. Each year must therefore hold exactly the holidays the articles
above and the date of Easter give the zone: a missing one is `INCOMPLETE_YEAR`, one the reader does
not know is `UNEXPECTED_HOLIDAY`. A change of the law needs a change of the reader.

The reader accepts the years 1900 to 2099, for which it can compute Easter. It applies the articles as
they stood on 2026-12-30 to all of them: this is no evidence that the law gave the same holidays in
each of these years. The files read start in 2006.

## Which calendar a supplier means

The calendar belongs to the offer, not to the address of the customer:

| Offer                               | What its document says (read on 2026-12-30)                                  | Calendar        |
| ----------------------------------- | ---------------------------------------------------------------------------- | --------------- |
| EDF Zen Week-End, Zen Week-End Plus | National public holidays only; the ones particular to a region are ruled out | `FR`            |
| ENGIE Happy Week-end                | Saturdays, Sundays and public holidays, without saying which                 | not established |

So a customer of Strasbourg with the EDF offer pays the weekday price on Good Friday and on a
26 December that falls on a weekday.

## Checks

- `tests/integrations/etalab/public-holidays.test.ts`: the reader, on synthetic files.
- `tests/integration/etalab-public-holidays.test.ts`, gated by `ETALAB_HOLIDAYS_DIR`
  (`bun run test:etalab-holidays`): each calendar against dates computed apart from the files,
  with the date of Easter and the articles above, by code that shares nothing with the reader. On the revision read, the nine zones hold no
  difference over the 26 years.
- service-public.gouv.fr lists the same dates for 2027, Saint-Martin aside.

Two holidays can share a date, as Ascension Day and 1 May did in 2008: the calendar then holds the
date once, with both names.
