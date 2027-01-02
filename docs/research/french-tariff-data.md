# French regulated electricity tariffs (TRV "Tarif Bleu" residential): reference data

Research date: 2026-11-30. Facts only; each value or rule cites its source. Not legal advice.

## Sources

| # | Source | URL | Retrieved file / sha256 |
|---|---|---|---|
| S1 | CRE open data, "Historique des tarifs réglementés de vente d'électricité pour les consommateurs résidentiels" (page updated 26/08/2026) | https://www.cre.fr/documents/open-data/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels.html | see below |
| S1a | `Option_Base.csv` | https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/Option_Base.csv | `29e972a385129d24512db22d3fc9af5c973b9df34ec988113b4734c16729ee3a` |
| S1b | `Option_HPHC.csv` | https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/Option_HPHC.csv | `17f890286edf95b8543f550b64de56570262f7af7613fbb4e929e526824dde57` |
| S1c | `Option_Tempo.csv` | https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/Option_Tempo.csv | `3dc865d302c17ce02840cee208815075bef6677c23192ad5261540d9c4e0ab82` |
| S1d | `Notice.txt` | https://www.cre.fr/fileadmin/Documents/Open_data/Marches_de_detail/Notice.txt | `1b064e5ddce8136c090659d7433eb679618af2a5c2d58f0e9cf0a4b8527a30eb` |
| S2 | data.gouv.fr mirror of S1 (same CRE file URLs, licence field `notspecified`) | https://www.data.gouv.fr/datasets/historique-des-tarifs-reglementes-de-vente-delectricite-pour-les-consommateurs-residentiels | API: https://www.data.gouv.fr/api/1/datasets/5d31900f8b4c41338237ac8f/ |
| S3 | CRE legal notice, "Droits de reproduction" | https://www.cre.fr/mentions-legales-et-politique-de-confidentialite.html | |
| S4 | EDF price grid "Tarif Bleu", applicable 1 Aug 2026 (Base, HC, Tempo) | https://particulier.edf.fr/content/dam/2-Actifs/Documents/Offres/Grille_prix_Tarif_Bleu.pdf | `4b9cbe50394aa69693385a99bce53bcc35562341a3a883b0f07d36fff2ff81db`; on 2027-01-02 EDF served another file for the same prices date, modified on 2026-12-29: `63988fd8f791673715838e3af61f817a5b0f987f418a4899defe6ae7a32e8ed3`. The values of section 2 are the same in it |
| S5 | EDF price grid "Tarif Bleu Option EJP", applicable 1 Aug 2026 | https://particulier.edf.fr/content/dam/2-Actifs/Documents/Offres/Grille_prix_EJP.pdf | `d4983343bce245891a37da5bcb120909d561e6691578d2f0b4640fd4cc9bbe3c` |
| S6 | Loi n° 2025-127 du 14 février 2025 de finances pour 2025, article 20 | https://www.legifrance.gouv.fr/jorf/article_jo/JORFARTI000051168397 | |
| S7 | Décision du 29 juillet 2026 relative aux TRVE résidentiels (in force 1 Aug 2026) | https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000054569470 | |
| S8 | Arrêté du 28 janvier 2026 relatif aux TRVE résidentiels (in force 1 Feb 2026) | https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000053417042 | |
| S9 | RTE, "Méthode de sélection de la couleur des jours Tempo", 18 Nov 2026 | https://www.services-rte.com/files/live/sites/services-rte/files/methode_selection_couleurtempo_2026-11-18.pdf | `6c272d1dfbefb01341850e6708ebfa4af6b6846864bc569157d81f5080cd1cb5` |
| S10 | RTE services page, Tempo calendar | https://www.services-rte.com/fr/visualisez-les-donnees-publiees-par-rte/calendrier-des-offres-de-fourniture-de-type-tempo.html | |
| S11 | RTE Data portal, API "Tempo Like Supply Contract" v1.1: catalogue and user guide | https://data.rte-france.com/web/guest/catalog/-/api/consumption/Tempo-Like-Supply-Contract/v1.1 ; https://data.rte-france.com/catalog/-/api/doc/user-guide/Tempo+Like+Supply+Contract/1.1 | |
| S12 | RTE Data portal terms of use (CGU) | https://data.rte-france.com/cgu | |
| S13 | EDF, option Tempo details | https://particulier.edf.fr/fr/accueil/gestion-contrat/options/tempo/details.html | |
| S14 | EDF, option EJP details and FAQ | https://particulier.edf.fr/fr/accueil/gestion-contrat/options/ejp/details.html ; https://particulier.edf.fr/fr/accueil/aide-contact/faq/offre-electricite-gaz/jours-ejp.html | |
| S15 | data.gouv.fr, "Historique des couleurs Tempo depuis 2014" (publisher: Jour Tempo, licence `lov2` = Licence Ouverte 2.0) | https://www.data.gouv.fr/datasets/historique-des-couleurs-tempo-depuis-2014-jours-bleus-blancs-et-rouges | `tempo-historique.csv` from https://jourtempo.fr/api/v1/tempo-historique.csv: `df6de665cb715514a186fc930f4ae0259bd9fee8b2874d8fd4eb6f579c3df414` |
| S16 | api-couleur-tempo.fr (cross-check only, licence not established) | https://www.api-couleur-tempo.fr/api/joursTempo?periode=2025-2026 | |
| S17 | EDF, general terms of the regulated tariffs for households, June 2025 (read on 2027-01-02) | https://particulier.edf.fr/content/dam/2-Actifs/Documents/Offres/CGV_tarif_bleu.pdf | `6ee004cc152e331cdf379c976d98f0c1951aa696af7ca78339bea66b305da127` |

The CSV files were downloaded on 2026-11-30. The data.gouv.fr resource metadata gives them a last-modified date of 2026-08-26 (Notice: 2024-03-14).

## 1. CRE dataset structure (S1, S1d)

- Format: `;`-separated CSV, ASCII, CRLF, decimal comma (`0,2001`), dates `DD/MM/YYYY`. `DATE_FIN` is empty for the version currently in force.
- Scope (S1 page): "Tarif Bleu résidentiels (HT et TTC) sur le réseau Enedis pour les options BASE, Heures pleines Heures creuses, et Tempo de puissance souscrite inférieure ou égale à 36 kVA, depuis 2012". **There is no EJP file.**
- Columns:
  - Base: `DATE_DEBUT;DATE_FIN;P_SOUSCRITE;PART_FIXE_HT;PART_FIXE_TTC;PART_VARIABLE_HT;PART_VARIABLE_TTC`
  - HPHC: `DATE_DEBUT;DATE_FIN;P_SOUSCRITE;PART_FIXE_HT;PART_FIXE_TTC;PART_VARIABLE_HC_HT;PART_VARIABLE_HC_TTC;PART_VARIABLE_HP_HT;PART_VARIABLE_HP_TTC`
  - Tempo: `DATE_DEBUT;DATE_FIN;P_SOUSCRITE;PART_FIXE_HT;PART_FIXE_TTC;PART_VARIABLE_HCBleu_HT;PART_VARIABLE_HCBleu_TTC;PART_VARIABLE_HPBleu_HT;PART_VARIABLE_HPBleu_TTC;PART_VARIABLE_HCBlanc_HT;PART_VARIABLE_HCBlanc_TTC;PART_VARIABLE_HPBlanc_HT;PART_VARIABLE_HPBlanc_TTC;PART_VARIABLE_HCRouge_HT;PART_VARIABLE_HCRouge_TTC;PART_VARIABLE_HPRouge_HT;PART_VARIABLE_HPRouge_TTC`
- Units (Notice): `DATE_DEBUT` "date de début de validité du tarif"; `PART_FIXE_*` "prix de l'abonnement annuel, en euros" (so **€/year**); `PART_VARIABLE_*` "prix du kWh consommé, en euros" (so **€/kWh**, not c€/kWh). Both HT and TTC columns are provided.
- Taxes (Notice): "Les taxes sont la CTA, la CSPE, la TCFE et la TVA." (The Notice dates from 2024; the CSPE/TCFE are now the "accise sur l'électricité", which S4 calls "Anciennement CSPE".)
- Subscribed powers (kVA): Base 3, 6, 9, 12, 15 (23 rows each). HPHC 6, 9, 12, 15, 18, 24, 30, 36 (23 rows each) and a single 3 kVA row. Tempo 6, 9, 12, 15, 18, 30, 36 (19 rows each) and a single 24 kVA row. Tempo 6 kVA rows from 2016 to about 2019 are empty.
- Data quirks: the three pinned files hold no duplicated row and are sorted by start date (checked again on 2027-01-02; an earlier version of this note said otherwise). Nothing promises either, so a reader should not rely on it. Most values have 2 decimals (€/year) or 4 decimals (€/kWh), but some TTC fixed parts are unrounded (`190,8131821`, `189,9802924`).

### Taxes and VAT

- **VAT on the subscription.** Loi n° 2025-127, art. 20, II (S6) removes electricity ≤ 36 kVA from the reduced-rate list in CGI art. 278-0 bis B. The words "d'électricité d'une puissance maximale inférieure ou égale à 36 kilovoltampères, d'énergie calorifique et de gaz naturel combustible, distribués" are replaced by "d'énergie calorifique distribuée". Art. 20, XI.A: "Le présent article ... entre en vigueur le 1er août 2025". XI.B: "Le II s'applique aux abonnements se rapportant à des périodes débutant à compter de cette même date." The article does not state the 5.5 % or 20 % figures. EDF's grid (S4, applicable 1 Aug 2026) does: "la TVA au taux de 20% pour l'abonnement, et au taux de 20% pour les consommations et les autres taxes." The step is visible in S1a: Base 6 kVA HT goes down (134,16 → 132,84) while TTC goes up (165,17 → 185,94) on 01/08/2025.
- **Accise (excise).** S6 gives the "Tarif normal en 2025" for "Ménages et assimilés" as 25,09 €/MWh. It also gives the "majoration" (art. L. 312-37-1) "Du 1er août 2025 au 31 janvier 2026" as 4,89 €/MWh. S4 and S5 (Aug 2026) give the accise as "3,062 cts € /kWh HTVA". For 1 February 2026, CRE deliberation 2026-06 uses 30,85 €/MWh (added on 2027-01-02). No official figure was obtained for Feb 2025–Jul 2025.
- **CTA**: listed as included in S1d and S4. It is 15 % of the fixed part, before VAT, of the network tariff for these customers since 1 February 2026 ([CRE, opinion on the rates](https://www.cre.fr/actualites/toute-lactualite/la-cre-publie-son-avis-sur-le-projet-darrete-relatif-aux-taux-de-la-contribution-tarifaire-sur-les-prestations-cta-de-transport-et-de-distribution-delectricite-et-de-gaz-naturel.html), read on 2027-01-01).

## 2. Values: two most recent versions, 6 kVA (S1a–S1c), exact strings

Fixed part in €/year and energy in €/kWh, exactly as in the CSV (decimal comma).

### BASE 6 kVA

| DATE_DEBUT | DATE_FIN | PART_FIXE_HT | PART_FIXE_TTC | PART_VARIABLE_HT | PART_VARIABLE_TTC |
|---|---|---|---|---|---|
| 01/02/2026 | 31/07/2026 | 141,6 | 188,2 | 0,1308 | 0,1940 |
| 01/08/2026 | (empty) | 143,28 | 190,81 | 0,1361 | 0,2001 |

### HP/HC 6 kVA

| DATE_DEBUT | DATE_FIN | FIXE_HT | FIXE_TTC | HC_HT | HC_TTC | HP_HT | HP_TTC |
|---|---|---|---|---|---|---|---|
| 01/02/2026 | 31/07/2026 | 141,6 | 188,24 | 0,1007 | 0,1578 | 0,1412 | 0,2065 |
| 01/08/2026 | (empty) | 143,28 | 190,8131821 | 0,1018 | 0,1589 | 0,1479 | 0,2142 |

### Tempo 6 kVA

| DATE_DEBUT | DATE_FIN | FIXE_HT | FIXE_TTC | HCBleu HT / TTC | HPBleu HT / TTC | HCBlanc HT / TTC | HPBlanc HT / TTC | HCRouge HT / TTC | HPRouge HT / TTC |
|---|---|---|---|---|---|---|---|---|---|
| 01/02/2026 | 31/07/2026 | 141 | 187,41 | 0,0796 / 0,1325 | 0,1035 / 0,1612 | 0,0941 / 0,1499 | 0,1251 / 0,1871 | 0,1004 / 0,1575 | 0,5575 / 0,7060 |
| 01/08/2026 | (empty) | 142,68 | 189,9802924 | 0,0824 / 0,1356 | 0,1072 / 0,1654 | 0,0974 / 0,1536 | 0,1295 / 0,1921 | 0,1040 / 0,1615 | 0,5773 / 0,7295 |

Earlier versions, for a third fixture point (same files):

- Base 6 kVA 01/08/2025–31/01/2026: `132,84;185,94;0,1327;0,1952`.
- HPHC 6 kVA 01/08/2025–31/01/2026: `135,6;189,99;0,1063;0,1635;0,1434;0,2081`.
- Tempo 6 kVA 01/08/2025–31/01/2026: `133,2;186,46;0,0727;0,1232;0,0945;0,1494;0,0859;0,1391;0,1142;0,1730;0,0917;0,1460;0,5090;0,6468`.

### Cross-check with EDF's grid (S4, "Applicable au 1er aout 2026", TTC, monthly subscription, c€/kWh)

| Option 6 kVA | Subscription €TTC/month | Energy c€TTC/kWh |
|---|---|---|
| Base | 15,86 | 20,01 |
| Heures Creuses | 15,86 | HP 21,42 / HC 15,89 |
| Tempo | 15,80 | Bleu HC 13,56 / HP 16,54; Blanc HC 15,36 / HP 19,21; Rouge HC 16,15 / HP 72,95 |

All energy prices match the CRE TTC values. The subscriptions do not match exactly: CRE TTC / 12 gives 15,90 (Base, HPHC) and 15,83 (Tempo), against EDF's 15,86 and 15,80. That is a gap of about 0,4–0,5 €/year at 6 kVA. Fixtures should state which source they reproduce.

The CTA is a strongly supported explanation of the gap, not a verified CRE calculation (added on 2027-01-01). Its base is the fixed part of the network tariff, which depends on the network option. With the short-use, four-period option of [CRE decision 2026-105](https://www.cre.fr/fileadmin/Documents/Deliberations/2026/260521_2026-105_Evolution_TURPE_7_HTA-BT.pdf) (management 17,12 € + metering 22,67 € + 10,42 € per kVA, per year), `(HT + 15 % × network fixed part) × 1,20 / 12` gives the Base subscription on [EDF's price page](https://particulier.edf.fr/fr/accueil/guide-energie/electricite/prix-kwh-electricite.html) to the cent for the nine powers from 3 to 36 kVA. The CRE TTC amounts imply a base between this option and the medium-use one (12,49 € per kVA). An average over customers would explain it, but no CRE document read states the basis or the weighting of these amounts. The EDF amounts come from the web page, not from the pinned PDF (S4). The HT amounts have no gap. The same formula gives the Tempo subscription of the EDF grid to the cent for its eight powers ([edf-tempo.md](edf-tempo.md#prices)).

### EJP (not in the CRE dataset), most recent only (S5, TTC)

"L'option tarifaire EJP est en extinction et n'est plus disponible à la souscription." Grid "Applicable au 1er aout 2026". EJP is offered only at 9, 12, 15, 18 and 36 kVA; there is no 6 kVA (S5, S7).

| kVA | Abonnement €TTC/mois | Heures normales c€TTC/kWh | Heures de Pointe Mobile c€TTC/kWh |
|---|---|---|---|
| 9 | 19,52 | 17,89 | 43,24 |
| 12 | 23,14 | 17,89 | 43,24 |
| 15 | 26,81 | 17,89 | 43,24 |
| 18 | 30,37 | 17,89 | 43,24 |
| 36 | 52,60 | 17,89 | 43,24 |

The HT barème and the previous EJP version are in the annexes of S7 and S8. Légifrance shows the price tables of those annexes only in the authenticated JO PDF, which was not extracted. They are annex B of the CRE proposals, which article 1 of S7 and S8 adopts (checked on 2027-01-02): see [edf-ejp.md](edf-ejp.md).

## 3. Licences

- **CRE dataset.** No named open licence: data.gouv.fr lists it as `notspecified` (S2). The CRE legal notice (S3, "Droits de reproduction") says: "Les informations publiées sur le site www.cre.fr sont publiques. La reproduction des pages et des documents publiés sur le site de la CRE est autorisée à la condition de respecter l'intégrité des documents reproduits (pas de modification ni altération d'aucune sorte), de mentionner clairement la source et la date du document (à défaut sa date de mise à jour) et de créer un lien lisible sur la ou les pages de référence".
  - Verdict: test fixtures may reproduce the values if they keep them **unaltered** (exact strings, no rounding) and name "CRE", the update date (26/08/2026) and the S1 URL.
  - The values are not Apache-2.0: state that in the fixture header or NOTICE.
  - Converting units (€/year to €/month, € to c€) would be a modification. Keep the original strings, and compute any derived value in test code instead.
- **RTE Tempo data.** CGU art. 9 (S12): "La réutilisation des Données Publiques est permise sous réserve de mentionner la source." The same article says "la modification, la dénaturation totale ou partielle des PORTAILS ou de leur contenu ... est interdite". Art. 7.1 forbids reconstituting the content of the services where no right is granted ("Toute autre utilisation nécessite l'accord préalable et exprès de RTE"). No named open licence is given.
  - Verdict: a small sample cited as "Source: RTE" is reuse with attribution.
  - Bulk redistribution of the calendar is less clear.
- **Jour Tempo mirror (S15).** The data.gouv.fr dataset is under Licence Ouverte 2.0, with attribution requested as « RTE, via Jour Tempo ». Its description states that the data comes from the RTE API, and cites RTE CGU art. 9 as allowing reuse.
  - Verdict: Jour Tempo's Licence Ouverte 2.0 covers its own packaging. It does not relax RTE's upstream CGU, so the "no modification" clause and the unclear status of bulk reconstitution still apply.
  - A small, unaltered sample attributed "RTE, via Jour Tempo" fits both sets of terms.
  - The RTE CGU quotes above were checked directly with `curl https://data.rte-france.com/cgu` on 2026-11-30.
- **EDF price grids (S4, S5), the only source for EJP prices.** The PDFs state no reuse licence. The regulated HT barème is annex B1 of the CRE proposal, which S7 adopts. Treat the EDF TTC EJP figures as reference only, not as a redistributable fixture.
- **Légifrance art. 20 (S6).** Légifrance answers `curl` with HTTP 403. The art. 20 quotes in §1 were relayed by a fetch agent and not re-read directly. The HT/TTC step in S1a is consistent with them.
- **api-couleur-tempo.fr (S16).** No licence was found. Use it only as a cross-check: its 730 days for 2024-2025 and 2025-2026 match S15 exactly.

## 4. Rules

### Tempo

| Rule | Quote | Source |
|---|---|---|
| Season runs 1 Sep to 31 Aug | "Une année Tempo s'étend du 1er septembre d'une année au 31 août de l'année suivante." | S9 |
| Day counts | "22 Jours Rouges fixés entre le 1er novembre et le 31 mars (à l'exclusion des samedis et dimanches)", "43 Jours Blancs", "300 ou 301 Jours Bleus, étant précisé que les dimanches sont des Jours Bleus." | S7 (also S8) |
| Red days | "22 jours rouges ... peuvent être tirés du 1ᵉʳ novembre au 31 mars, sauf les week-ends, les jours fériés nationaux, et les 24 et 31 décembre." | S9 (method from 1 Nov 2026) |
| | "les week-ends et jours fériés nationaux ne sont jamais rouges." | S13 |
| White days | "43 jours blancs ... peuvent être tirés du 1er septembre au 31 août sauf les dimanches." | S9 |
| HP/HC hours | "(16 heures en Heures Pleines et 8 heures en Heures Creuses, de 22 heures à 6 heures le lendemain matin)" | S7 |
| | "Les heures pleines (HP) de 6h à 22h" / "Les heures creuses (HC) de 22h à 6h" | S13 |
| Tariff day runs 06:00 to 06:00 | "Une journée Tempo se déroule en 2 parties, sur 2 jours" ; "le lendemain d'un jour rouge, les heures de minuit à 6H le sont aussi, même si le jour est férié." | S13 |
| | The white-day forecast uses consumption "entre 6h00 (inclus) du jour J+1 ... et 6h00 (exclu) du jour J+2". | S9 |
| Announcement | The binding colour is the one "publiée en J-1 à 10h30" (pre-signal between 8h and 10h30). | S10 |
| | The API guide recommends "faire un appel par jour à ce service vers 10h40". | S11 |
| Minimum power | "puissance minimum de 6kVA" | S13 |

The Tempo powers in the regulation are "6, 9, 12, 15, 18, 24, 30 et 36 kVA" (S7).

Observed counts in S15 match 22/43/300 (2023-2024: 22/43/301, a leap season). Two discrepancies are worth knowing:

- The RTE API catalogue page (S11) mentions 40 white / 20 red days; that figure looks outdated.
- S15 has 2025-12-31 as `rouge`, which the 24/31 December exclusion in the method dated 2026-11-18 (S9) would now forbid. The exclusion appears to be new with CRE deliberation n° 2026-189 of 21 Oct 2026, cited in S9.

### EJP

| Rule | Quote | Source |
|---|---|---|
| 22 days, 1 Nov–31 Mar, 07:00–01:00 | "Les 22 Jours de Pointe Mobile sont fixés entre le 1er novembre et le 31 mars : ils comportent chacun 18 Heures de Pointe Mobile, de 7 heures à 1 heure le lendemain matin." | S7, S8 |
| Weekends and holidays allowed | "Les 22 jours EJP peuvent intervenir en semaine, le week-end et les jours fériés, et peuvent être consécutifs." | S14 |
| Notice | "communiquée la veille par EDF (sauf préavis plus court)" | S5 |
| Closed to new subscribers | "en extinction et n'est plus disponible à la souscription" | S5 |

The date EJP closed to new subscribers was not found in the sources read.

### Price changes

| Rule | Quote | Source |
|---|---|---|
| A change applies to contracts in progress | "Les modifications de tarifs sont applicables en cours d'exécution du Contrat" | S17, article 6-3 |
| A change between two bills is split by time | "Le montant facturé est alors calculé selon une répartition prorata temporis." | S17, article 6-3 |
| Real hours may differ from the stated ones | "Les heures réelles de début et de fin des périodes tarifaires peuvent s'écarter de quelques minutes des horaires indiqués sur les factures." | S17, article 4-1 |

**No document read states the hour of a price change.** The price grid (S4) gives a date, and the
general terms (S17) and the two price proposals of the CRE for 2026 (deliberations 2026-06 and
2026-147, annex B) give no hour. The decision itself (S7) could not be opened again on 2027-01-02.
OETM keeps the date, which means 00:00 in Paris (RFC §8.1). For this tariff that is an
**assumption**, the usual reading of a date, not a rule that a source confirms.

It matters for Tempo on the date of a change, such as 1 February. From 00:00 to 06:00 the colour is
still that of the day before, and under this assumption the prices are already the new ones
(`resolution/tempo-day-start-and-version-change`). If EDF changed its prices at 06:00 with the
Tempo day, the producer would write that instant instead, and those six hours would keep the old
prices (`resolution/version-change-at-day-start`). A bill that covers such a night, with the
consumption of each period, or a written answer from EDF would settle it.

The split by time also means that a schedule is not a bill: it says which price applies at each
instant, while EDF may share a consumption between two prices by duration when no reading was taken
at the change.

## 5. RTE Tempo API (S11)

- Endpoint: `GET https://digital.iservices.rte-france.com/open_api/tempo_like_supply_contract/v1/tempo_like_calendars`. A sandbox exists at `.../v1/sandbox/tempo_like_calendars`.
- Parameters: `start_date` and `end_date` (optional, but must be given together) and `fallback_status`. Dates use the format `YYYY-MM-DDThh:mm:sszzzzzz`, e.g. `2015-06-08T00:00:00+02:00`.
- Response: `{"tempo_like_calendars":[{"start_date","end_date","values":[{"start_date","end_date","value","fallback","updated_date"}]}]}`, with `value` ∈ `BLUE`, `WHITE`, `RED`. The XML examples use `BLEU`/`BLANC`.
- Timezone: returned dates are in French local time ("UTC + 2 heures en été, UTC 1 heure en hiver"), with an explicit offset.
- Authentication: OAuth 2.0 with a Bearer token, using credentials created on the Data portal. The guide does not name the grant type or the token URL.
- History and limits:
  - History starts "à partir du 01/09/2014".
  - A call covers at most 366 days (error F03), and at least 1 day (F05).
  - `end_date` may be at most J+2 (F04).
  - The guide gives no numeric rate limit; the API answers HTTP 429 with `Retry-After`.

## 6. Tempo colour sample around a DST change (S15, cross-checked with S16)

Spring DST in France: Sunday 2026-03-29, 02:00 CET → 03:00 CEST. In this window the 2026-03-29 tariff day (06:00 to 06:00 the next day) contains no transition. The 2026-03-28 tariff day contains it, so it lasts 23 h.

| Date | Colour | | Date | Colour |
|---|---|---|---|---|
| 2026-03-22 (Sun) | bleu | | 2026-03-29 (Sun) | bleu |
| 2026-03-23 | rouge | | 2026-03-30 | rouge |
| 2026-03-24 | rouge | | 2026-03-31 | rouge |
| 2026-03-25 | rouge | | 2026-04-01 | blanc |
| 2026-03-26 | rouge | | 2026-04-02 | blanc |
| 2026-03-27 | rouge | | 2026-04-03 | bleu |
| 2026-03-28 (Sat) | bleu | | 2026-04-04 (Sat) | bleu |
| | | | 2026-04-05 (Sun) | bleu |

Consequence for fixtures: the 2026-03-28 tariff day lasts 23 h, and its HC window (22:00–06:00 local) lasts 7 h. In autumn, the 2025-10-25 tariff day lasts 25 h, and its HC window lasts 9 h.

The autumn DST change of 2025-10-26 falls in a window that is all blue: every day from 2025-10-19 to 2025-11-02 is `bleu`. The same holds for 2025-03-22 to 2025-04-06.
