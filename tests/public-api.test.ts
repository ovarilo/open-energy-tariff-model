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
  'CALENDAR_OBSERVATION_FORMAT',
  'COMPOSITIONS',
  'CONTRACT_TIME_BANDS',
  'ChargeCurveError',
  'DAYS_OF_WEEK',
  'ENERGIEID_METER_TYPES',
  'ENERGIEID_TARIFF_FORMAT',
  'ENERGIEID_UPSTREAM_REVISION',
  'FINDING_CATEGORIES',
  'GAP_REASONS',
  'GLADYS_V1_FORMAT',
  'GLADYS_V2_FORMAT',
  'JOUR_TEMPO_BASE_URL',
  'JOUR_TEMPO_SOURCE',
  'JsonFileObservationStore',
  'JsonFileRefreshStateStore',
  'LICENCE_NOT_STATED',
  'MAKO_PRODUCT_FORMAT',
  'MAKO_REVISION',
  'MAX_TARIFF_ID_BASE_LENGTH',
  'MemoryObservationStore',
  'MemoryRefreshStateStore',
  'NATIVE_OCPI_221_FORMAT',
  'OBSERVATION_FINDING_CODES',
  'OBSERVATION_STATUSES',
  'PIVOT_DOCUMENT_KINDS',
  'PRICE_BASES',
  'PRICE_DIMENSIONS',
  'REPORT_STATUSES',
  'RTE_DATA_BASE_URL',
  'RTE_TEMPO_SOURCE',
  'SEMANTIC_RULE_CODES',
  'SEMANTIC_RULE_NAMES',
  'SOURCE_AUTHORITIES',
  'SPEC_VERSION',
  'SUBSCRIPTION_PERIODS',
  'TARIFF_CORE_PLAN_FORMAT',
  'TARIFF_CORE_REVISION',
  'affectedProjections',
  'assessFreshness',
  'calendarUpdatedEvent',
  'canonicalJson',
  'checkLedgerSession',
  'confirmedCalendarObservations',
  'contentHash',
  'createJourTempoProvider',
  'createLedgerClient',
  'createObservationCache',
  'createRteTempoProvider',
  'createStaticTempoProvider',
  'dayRevision',
  'defaultRetryPolicy',
  'defaultRevisionPolicy',
  'detectGladysFormat',
  'diffCalendarStates',
  'energieIdReportSource',
  'eventId',
  'exportNativeOcpiTariff221',
  'exportNativeOcpiTariff221Source',
  'exportOcpiTariff221',
  'fetchWithRetry',
  'importBo4e',
  'importBo4eTarif',
  'importBo4eTarifpreisblatt',
  'importEnergieIdContract',
  'importEnergieIdTariff',
  'importGladysContract',
  'importMakoProduct',
  'importNativeOcpiTariff221',
  'importNativeOcpiTariff221Source',
  'importTariffCoreContract',
  'importTariffCorePlan',
  'jsonPointer',
  'lossless',
  'mergeObservationSnapshots',
  'nativeOcpiToTariffPlan',
  'partial',
  'planContentHash',
  'projectGladysTariffToOcpi221',
  'projectionUpdatedEvent',
  'refreshTempoProjections',
  'resolvePlan',
  'splitConstantPowerSession',
  'subscriptionHash',
  'tariffContentHash',
  'tariffCoreReportSource',
  'tariffVersionPublishedEvent',
  'toConversionReport',
  'trustPolicyHash',
  'unsupported',
  'validateOcpiTariff221',
  'validateOcpiTariff221Schema',
  'validatePivotDocument',
  'validatePivotSemantics',
  'versionContentHash',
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
