import type { ConversionResult } from '../../domain/conversion.ts';
import type { TariffPlan, TariffPlanVersion } from '../../domain/tariff-plan.ts';
import {
  BO4E_ENVELOPE_FIELDS,
  BO4E_SCHEMAS_REVISION,
  Findings,
  checkVersion,
  effectiveOf,
  fail,
  guarded,
  isSet,
  recordAt,
  reportUnread,
  type Bo4eImportOptions,
} from './common.ts';
import { buildPlan, headerOf, statedContext } from './plan.ts';
import { checkRegisters, mapTarifpreise, type UnitOf } from './price-sheet.ts';

/** Format of a standard BO4E `Tarifpreisblatt` document (`bo/Tarifpreisblatt.json`). */
export const BO4E_TARIFPREISBLATT_FORMAT = 'bo4e-tarifpreisblatt/v202607';

/** Fields of a `Tarifpreisblatt` this importer reads. */
const READ = new Set<string>([
  ...BO4E_ENVELOPE_FIELDS,
  'bezeichnung',
  'anbietername',
  'anbieter',
  'sparte',
  'zeitlicheGueltigkeit',
  'tarifpreise',
  'registeranzahl',
]);

/** Fields that restrict who may take the offer. */
const RESTRICTIONS = {
  kundentypen: 'PRICING_RESTRICTION',
  tarifeinschraenkung: 'PRICING_RESTRICTION',
  preisgarantie: 'PRICING_RESTRICTION',
  tarifAufAbschlaege: 'OTHER',
  berechnungsparameter: 'OTHER',
} as const;

/** Standard BO4E: units are explicit on every position (`einheit`, `bezugseinheit`). */
const explicitUnit: UnitOf = (position, _preistyp, path) => {
  const { einheit, bezugseinheit } = position;
  if (typeof einheit !== 'string' || typeof bezugseinheit !== 'string') {
    fail(
      ['MISSING_PRICE_UNIT', 'MISSING_DATA'],
      `${path} must state einheit (EUR or CT) and bezugseinheit.`,
      path,
    );
  }
  return { currency: einheit, per: bezugseinheit };
};

/** Requires an electricity tariff: the 0.1 ENERGY dimension is withdrawn electricity. */
export function requireElectricity(sparte: unknown, path: string, required: boolean): void {
  if (!isSet(sparte) && !required) return;
  if (sparte !== 'STROM') {
    fail(
      ['NOT_AN_ELECTRICITY_TARIFF', 'UNSUPPORTED_FEATURE'],
      `${path} is ${JSON.stringify(sparte ?? null)}; only STROM tariffs are imported.`,
      path,
    );
  }
}

/**
 * Imports a standard BO4E 202607 `Tarifpreisblatt` as a one-version plan.
 * Time zone and price basis are not in the document and must be supplied.
 * Never throws on malformed input: it yields an `UNSUPPORTED` result.
 */
export function importBo4eTarifpreisblatt(
  document: unknown,
  options: Bo4eImportOptions = {},
): ConversionResult<TariffPlan> {
  return guarded(() => {
    const findings = new Findings();
    const sheet = recordAt(document, '');
    if (sheet._typ !== 'TARIFPREISBLATT') {
      fail(
        ['NOT_A_TARIFPREISBLATT', 'UNSUPPORTED_FEATURE'],
        `_typ ${JSON.stringify(sheet._typ)} is not TARIFPREISBLATT.`,
        '/_typ',
      );
    }
    checkVersion(sheet, '');
    requireElectricity(sheet.sparte, '/sparte', true);
    const context = statedContext(options, findings);
    const header = headerOf(sheet, '', options);
    if (!isSet(sheet.zeitlicheGueltigkeit)) {
      fail(
        ['MISSING_VALIDITY_START', 'MISSING_DATA'],
        'The Tarifpreisblatt has no zeitlicheGueltigkeit.',
        '/zeitlicheGueltigkeit',
      );
    }
    const effective = effectiveOf(sheet.zeitlicheGueltigkeit, '/zeitlicheGueltigkeit', findings);
    const groups = mapTarifpreise(sheet.tarifpreise, '/tarifpreise', explicitUnit, findings);
    checkRegisters(sheet.registeranzahl, groups, '/registeranzahl');
    if (groups.length === 0) {
      fail(['NO_PRICES', 'MISSING_DATA'], 'The Tarifpreisblatt carries no price 0.1 can hold.');
    }
    reportUnread(sheet, READ, '', findings, RESTRICTIONS);

    const version: TariffPlanVersion = {
      id: `${header.id}@${effective.from}`,
      effective,
      componentGroups: groups,
    };
    const plan = buildPlan(
      header,
      context,
      [version],
      {
        format: BO4E_TARIFPREISBLATT_FORMAT,
        sourceId: header.id,
        notes: [
          `Read against BO4E-Schemas ${BO4E_SCHEMAS_REVISION}.`,
          'BO4E Zeitraum.enddatum is inclusive; effective.to is the day after it.',
        ],
      },
      options,
      [{ path: '', record: sheet }],
      findings,
    );
    return findings.result(plan);
  });
}
