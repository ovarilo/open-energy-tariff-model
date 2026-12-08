import type { ConversionResult } from '../../domain/conversion.ts';
import type { TariffPlan } from '../../domain/tariff-plan.ts';
import { fail, guarded, isRecord, ownKey, type Bo4eImportOptions } from './common.ts';
import { importMakoProduct, isMakoProduct } from './mako-product.ts';
import { importBo4eTarif } from './tarif.ts';
import { importBo4eTarifpreisblatt } from './tarifpreisblatt.ts';

export { BO4E_SCHEMAS_REVISION, BO4E_VERSION_SERIES, type Bo4eImportOptions } from './common.ts';
export { MAKO_PRODUCT_FORMAT, MAKO_REVISION, importMakoProduct } from './mako-product.ts';
export { BO4E_TARIF_FORMAT, importBo4eTarif } from './tarif.ts';
export { BO4E_TARIFPREISBLATT_FORMAT, importBo4eTarifpreisblatt } from './tarifpreisblatt.ts';

/** BO4E objects recognised but not imported, with the reason. */
const NOT_IMPORTED: Readonly<Record<string, string>> = {
  PREISBLATT: 'a price sheet of a market role other than the supplier',
  PREISBLATTNETZNUTZUNG: 'the grid operator’s network-use price sheet, not a supply offer',
  PREISBLATTKONZESSIONSABGABE: 'a concession-levy price sheet, not a supply offer',
  PREISBLATTMESSUNG: 'a metering-point operator’s price sheet, not a supply offer',
  PREISBLATTHARDWARE: 'a hardware price sheet, not a supply offer',
  PREISBLATTDIENSTLEISTUNG: 'a service price sheet, not a supply offer',
  TARIFINFO: 'tariff metadata without prices',
  TARIFKOSTEN: 'costs computed for one consumption, not the prices that produced them',
  ANGEBOT: 'an offer to one customer, priced for its consumption',
  VERTRAG: 'a customer contract; its terms have no 0.1 contract parameter',
  BUENDELVERTRAG: 'a bundle of customer contracts',
};

/**
 * Detects the format of a BO4E or hupe1980/mako document and imports it:
 * a mako productd product envelope, a BO4E `Tarif` or a BO4E
 * `Tarifpreisblatt`. Every other recognised shape, including a hupe1980
 * energy-billing `Product` (billingd's `tariff` override), yields an
 * `UNSUPPORTED` result naming why. Never throws on malformed input.
 */
export function importBo4e(
  document: unknown,
  options: Bo4eImportOptions = {},
): ConversionResult<TariffPlan> {
  if (isMakoProduct(document)) return importMakoProduct(document, options);
  // mako's marktd serves a bare BO4E object as `{ "data": { "_typ": … } }`.
  if (isRecord(document) && document._typ === undefined && isRecord(document.data)) {
    return importBo4e(document.data, options);
  }
  return guarded(() => {
    if (!isRecord(document)) fail(['NOT_A_BO4E_DOCUMENT', 'UNSUPPORTED_FEATURE'], 'Not an object.');
    const typ = document._typ;
    if (typ === 'TARIF') return importBo4eTarif(document, options);
    if (typ === 'TARIFPREISBLATT') return importBo4eTarifpreisblatt(document, options);
    const reason = ownKey(NOT_IMPORTED, typ);
    if (reason !== undefined) {
      fail(
        ['BO4E_OBJECT_NOT_IMPORTED', 'UNSUPPORTED_FEATURE'],
        `BO4E ${String(typ)} is ${reason}; only TARIF and TARIFPREISBLATT are imported.`,
        '/_typ',
      );
    }
    if (typeof document.category === 'string' && document.data === undefined) {
      fail(
        ['ENERGY_BILLING_PRODUCT', 'UNSUPPORTED_FEATURE'],
        'An energy-billing Product (billingd tariff override) is a billing input: it has no ' +
          'validity dates and no identity, so it cannot be a plan version. Import the productd ' +
          'product it comes from instead.',
        '/category',
      );
    }
    fail(
      ['NOT_A_BO4E_DOCUMENT', 'UNSUPPORTED_FEATURE'],
      `_typ ${JSON.stringify(typ ?? null)} is not a BO4E object this importer recognises.`,
      '/_typ',
    );
  });
}
