import { readFileSync } from 'node:fs';
import { expect, test } from 'vite-plus/test';
import * as entry from '../src/index.ts';

const ENTRY_SOURCE = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');

// The runtime surface of the package entry. A change here is a change to
// the public API: update this list on purpose, never to make a test pass.
const RUNTIME_EXPORTS = [
  'BO4E_SCHEMAS_REVISION',
  'BO4E_TARIFPREISBLATT_FORMAT',
  'BO4E_TARIF_FORMAT',
  'BO4E_VERSION_SERIES',
  'BONCOURANT_HOUSEHOLD_FORMAT',
  'BONCOURANT_LICENCE',
  'CALENDAR_OBSERVATION_FORMAT',
  'COMPOSITIONS',
  'CONTRACT_TIME_BANDS',
  'CREDIT_CONDITION_TYPES',
  'CREDIT_DELAY_STARTS',
  'CRE_TRVE_FORMAT',
  'CRE_TRVE_LICENCE',
  'CRITERION_TYPES',
  'CUSTOMER_TYPES',
  'DAYS_OF_WEEK',
  'ENERGIEID_METER_TYPES',
  'ENERGIEID_TARIFF_FORMAT',
  'ENERGIEID_UPSTREAM_REVISION',
  'ENERGY_SOURCES',
  'ESTIMATED_PRICE_STATUSES',
  'ETALAB_PUBLIC_HOLIDAYS_FORMAT',
  'FINDING_CATEGORIES',
  'GAP_REASONS',
  'GLADYS_V1_FORMAT',
  'GLADYS_V2_FORMAT',
  'GREEN_DECLARATIONS',
  'JOUR_TEMPO_BASE_URL',
  'JOUR_TEMPO_SOURCE',
  'JsonDirectoryPriceIndexSnapshotStore',
  'JsonFileObservationStore',
  'JsonFileRefreshStateStore',
  'LICENCE_NOT_STATED',
  'LINT_RULE_CODES',
  'MAKO_PRODUCT_FORMAT',
  'MAKO_REVISION',
  'MAX_TARIFF_ID_BASE_LENGTH',
  'METERING_PERIODS',
  'MYELECTRICALDATA_EXTENSION',
  'MYELECTRICALDATA_OFFERS_FORMAT',
  'MemoryObservationStore',
  'MemoryPriceIndexSnapshotStore',
  'MemoryRefreshStateStore',
  'NATIVE_OCPI_221_FORMAT',
  'OBSERVATION_FINDING_CODES',
  'OBSERVATION_STATUSES',
  'OPEN_ENERGY_TARIFFS_EXTENSION',
  'OPEN_ENERGY_TARIFFS_V1_FORMAT',
  'PIVOT_DOCUMENT_KINDS',
  'POWER_UNITS',
  'PRICE_BASES',
  'PRICE_CONFLICT_POLICIES',
  'PRICE_CONFLICT_SETTLEMENTS',
  'PRICE_DIMENSIONS',
  'PRICE_INDEX_FINDING_CODES',
  'PRICE_INDEX_UNITS',
  'PRICE_OBSERVATION_STATUSES',
  'PRICE_SCOPE_PARTS',
  'PRICE_SOURCE_AUTHORITIES',
  'PRICE_VIEW_EXCLUSION_REASONS',
  'PRORATION_POLICIES',
  'PUBLIC_HOLIDAY_STATUSES',
  'REPORT_STATUSES',
  'RTE_DATA_BASE_URL',
  'RTE_TEMPO_SOURCE',
  'SELECTRA_EJP_SOURCE',
  'SEMANTIC_RULE_CODES',
  'SEMANTIC_RULE_NAMES',
  'SOURCE_AUTHORITIES',
  'SPEC_VERSION',
  'SUBSCRIPTION_PERIODS',
  'TARIFF_CORE_PLAN_FORMAT',
  'TARIFF_CORE_REVISION',
  'TIER_COUNTED_ENERGIES',
  'TIER_SELECTIONS',
  'UNVERIFIABLE_RESTRICTIONS',
  'affectedProjections',
  'alignPriceSeries',
  'assessFreshness',
  'assessPriceCoverage',
  'boncourantReportSource',
  'calendarUpdatedEvent',
  'canonicalJson',
  'combinePriceSources',
  'confirmedCalendarObservations',
  'contentHash',
  'creTrveReportSource',
  'createJourTempoProvider',
  'createObservationCache',
  'createRteTempoProvider',
  'createStaticTempoProvider',
  'dayRevision',
  'defaultRetryPolicy',
  'defaultRevisionPolicy',
  'detectGladysFormat',
  'diffCalendarStates',
  'diffPrices',
  'energieIdReportSource',
  'energyElementAt',
  'eventId',
  'exportNativeOcpiTariff221',
  'exportNativeOcpiTariff221Source',
  'exportOcpiTariff221',
  'exportedOcpiEnergyPrice',
  'fetchPriceSnapshots',
  'fetchWithRetry',
  'importBo4e',
  'importBo4eTarif',
  'importBo4eTarifpreisblatt',
  'importBoncourantOffer',
  'importCreTrveTariff',
  'importEnergieIdContract',
  'importEnergieIdTariff',
  'importGladysContract',
  'importMakoProduct',
  'importMyElectricalDataOffer',
  'importNativeOcpiTariff221',
  'importNativeOcpiTariff221Source',
  'importOpenEnergyTariffsEntry',
  'importTariffCoreContract',
  'importTariffCorePlan',
  'jsonPointer',
  'lintTariffPlan',
  'listBoncourantOffers',
  'localDatesPeriod',
  'lossless',
  'mergeObservationSnapshots',
  'myElectricalDataReportSource',
  'nativeOcpiToTariffPlan',
  'openEnergyTariffsIndexSnapshotIssues',
  'openEnergyTariffsReportSource',
  'partial',
  'planContentHash',
  'priceIndexSnapshotHash',
  'priceIndexUpdatedEvent',
  'priceSeriesFaults',
  'priceView',
  'projectGladysTariffToOcpi221',
  'projectPlanToOcpi221',
  'projectionUpdatedEvent',
  'readEtalabPublicHolidays',
  'readRteTempoCalendars',
  'readSelectraEjpHistory',
  'refreshPlanProjections',
  'refreshProjections',
  'refreshTempoProjections',
  'resamplePrices',
  'resolvePlan',
  'retainedPricesRevision',
  'selectPriceObservations',
  'slotsOf',
  'subscriptionHash',
  'tariffContentHash',
  'tariffCoreReportSource',
  'tariffVersionPublishedEvent',
  'toConversionReport',
  'trustPolicyHash',
  'unsupported',
  'utcInstant',
  'validateOcpiTariff221',
  'validateOcpiTariff221Schema',
  'validatePivotDocument',
  'validatePivotSemantics',
  'versionContentHash',
  'viewPriceObservations',
  'withClassifiedWarnings',
  'withFindingsOf',
];

test('the package entry exposes exactly the pinned runtime API', () => {
  expect(Object.keys(entry).sort()).toEqual(RUNTIME_EXPORTS);
});

test('the package entry keeps the strict JCS helper internal', () => {
  expect(Object.keys(entry)).not.toContain('jcsCanonicalJson');
  expect(Object.keys(entry)).toContain('versionContentHash');
  expect(Object.keys(entry)).toContain('planContentHash');
});

test('the package entry names every export instead of re-exporting whole modules', () => {
  // `export type * as Ocpi221` names a namespace and stays allowed.
  expect(ENTRY_SOURCE).not.toMatch(/^export (type )?\* from /m);
});

/** Names exported as types by `source`: `export type { … }` lists and `type` members of mixed lists. */
function typeExportNames(source: string): string[] {
  const names: string[] = [];
  for (const [, whole, list] of source.matchAll(/^export (type )?\{([^}]*)\}/gm)) {
    for (const raw of (list ?? '').split(',')) {
      const part = raw.trim();
      if (part === '') continue;
      const name =
        whole === undefined ? (part.startsWith('type ') ? part.slice(5) : undefined) : part;
      if (name !== undefined) names.push(name.split(' as ').at(-1)?.trim() ?? name);
    }
  }
  for (const [, name] of source.matchAll(/^export type \* as (\w+)/gm)) if (name) names.push(name);
  return names.sort();
}

test('every type the package entry exports is pinned in public-api-types.ts', () => {
  const pinned = readFileSync(new URL('./public-api-types.ts', import.meta.url), 'utf8');
  expect(typeExportNames(pinned)).toEqual(typeExportNames(ENTRY_SOURCE));
});
