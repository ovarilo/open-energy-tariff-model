# MyElectricalData: gaps against OETM 0.1

Machine-readable list: [myelectricaldata.json](myelectricaldata.json).
Upstream: https://github.com/MyElectricalData/myelectricaldata_new at
`79eeddfab30b2e38928af9718ffa6d99f64cddaa` (2026-12-29); counts are over the public
offers answer of the same day, history included. Mapping and importer:
[docs/sources/myelectricaldata.md](../../sources/myelectricaldata.md).

| Id | Title | Category | Severity |
| -- | ----- | -------- | -------- |
| MYELECTRICALDATA-GAP-001 | A price band the catalogue has no field for | missing-source-data-or-licence | major |
| MYELECTRICALDATA-GAP-002 | Indexation, fixed term and credits are not in the rows | missing-source-data-or-licence | major |
| MYELECTRICALDATA-GAP-003 | The answer does not state the licence of its data | missing-source-data-or-licence | minor |
| MYELECTRICALDATA-GAP-004 | Weekend, seasonal and day-type rows do not state when their prices apply | missing-source-data-or-licence | major |
| MYELECTRICALDATA-GAP-005 | One tariff under two names | upstream-ambiguity | minor |
| MYELECTRICALDATA-GAP-006 | Rows closed at their own start or within a day | upstream-ambiguity | minor |
| MYELECTRICALDATA-GAP-007 | Off-peak and Tempo hours are not in the rows | missing-source-data-or-licence | minor |
| MYELECTRICALDATA-GAP-008 | Day-type prices filed under season names | upstream-ambiguity | minor |

Most of these are about the data, not about OETM: single-price, peak/off-peak and Tempo offers need
no change to the specification. Seasonal offers needed yearly periods (#131), which OETM now has.
Weekend offers needed a public-holiday condition (#135), which OETM now has too. Since 2027-01-02 the
answer says which offers use them, in `offer_rules`.

GAP-001 is the one to know before using the plans: a row that leaves a price out looks complete, so
its import is `LOSSLESS` with respect to the row while the offer has one more price. The
importer reports it when the row says so in `missing_prices` (`MISSING_PRICES_STATED`), and otherwise
for Charge'Heures only, the one known case (`KNOWN_MISSING_PRICE`).
