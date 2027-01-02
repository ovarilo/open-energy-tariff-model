// The public API of the package. Every symbol is named here on purpose:
// a module's new export does not become public until it is listed below.
export {
  CALENDAR_OBSERVATION_FORMAT,
  assessFreshness,
  confirmedCalendarObservations,
  mergeObservationSnapshots,
  type CalendarDayObservation,
  type CalendarObservationSnapshot,
  type ConfirmedProjection,
  type ConfirmedProjectionOptions,
  type ExcludedObservation,
  type ExclusionReason,
  type Freshness,
  type FreshnessPolicy,
  type ObservationFinding,
  type ObservationFindingCode,
  type ObservationSource,
  type ObservationStatus,
  type ProjectionFreshness,
  type SourceAuthority,
} from './domain/calendar-observation.ts';
export type {
  CalendarObservationProvider,
  ProviderFailure,
  ProviderFailureCode,
  ProviderResult,
  TariffDayRange,
} from './domain/calendar-observation-provider.ts';
export {
  createStaticTempoProvider,
  type StaticTempoProviderOptions,
} from './calendar-sync/static-provider.ts';
export {
  JsonFileObservationStore,
  MemoryObservationStore,
  type ObservationStore,
  type StoredDay,
  type StoredObservationState,
  type StoredSourceSnapshot,
  type StoredSourceState,
} from './calendar-sync/observation-store.ts';
export {
  createObservationCache,
  type ObservationCache,
  type ObservationCacheOptions,
  type ObservationCachePolicy,
  type ObservationRefreshResult,
  type SourceFailure,
} from './calendar-sync/observation-cache.ts';
export {
  lossless,
  partial,
  unsupported,
  withClassifiedWarnings,
  withFindingsOf,
  type ConversionResult,
  type ConversionStatus,
  type UnmappedFeature,
  type UnmappedFeatureCode,
} from './domain/conversion.ts';
export type { ResolvedInterval, ResolvedSchedule } from './domain/schedule.ts';
export {
  LICENCE_NOT_STATED,
  PRICE_BASES,
  PRICE_SCOPE_PARTS,
  SPEC_VERSION,
  type DecimalString,
  type EffectiveBound,
  type EffectiveRange,
  type LocalDate,
  type LocalTime,
  type MonthDay,
  type PriceBasis,
  type PriceScopePart,
  type PriceValue,
  type Provenance,
  type SpecVersion,
  type TariffPlanProvenance,
  type TimeWindow,
  type YearlyPeriod,
} from './domain/pivot-common.ts';
export {
  type AnnualConsumptionRange,
  type Applicability,
  type ApplicationArea,
  type CalendarReference,
  type CapacityPriceComponent,
  type ComponentGroup,
  type Composition,
  COMPOSITIONS,
  type ConditionalCredit,
  type ConsumptionTier,
  type ConsumptionTiers,
  type ContractAge,
  CONTRACT_TIME_BANDS,
  type ContractTimeBand,
  CREDIT_CONDITION_TYPES,
  CREDIT_DELAY_STARTS,
  type CreditCondition,
  type CreditConditionType,
  type CreditDelayStart,
  type Criterion,
  CRITERION_TYPES,
  type CriterionType,
  CUSTOMER_TYPES,
  type CustomerType,
  type DayOfWeek,
  DAYS_OF_WEEK,
  type DemandMeasurement,
  type DemandPriceComponent,
  ENERGY_SOURCES,
  type ContractOption,
  type ContractOptionValue,
  type NamedTimeBand,
  type EnergyDimension,
  type EnergyMix,
  type EnergyPriceComponent,
  type EnergySource,
  type FeedInEnergyPriceComponent,
  GREEN_DECLARATIONS,
  type GreenDeclaration,
  type GridArea,
  type IndexedEnergyPriceComponent,
  type IndexedFeedInEnergyPriceComponent,
  type IndexedSubscriptionPriceComponent,
  type IndexTerm,
  METERING_PERIODS,
  type MeteringPeriod,
  type NetworkOperator,
  type OrganizationIdentifier,
  POWER_UNITS,
  type PowerUnit,
  PRICE_DIMENSIONS,
  type PriceComponent,
  type PriceDimension,
  type PriceFormula,
  PRORATION_POLICIES,
  type ProrationPolicy,
  SUBSCRIPTION_PERIODS,
  type SubscriptionPeriod,
  type SubscriptionPriceComponent,
  type SupplierEnergyMix,
  type TariffConditions,
  type TariffElement,
  type TariffPlan,
  type TariffPlanProvider,
  type TariffPlanVersion,
  TIER_COUNTED_ENERGIES,
  TIER_SELECTIONS,
  type TierCountedEnergy,
  type TieredEnergyPriceComponent,
  type TierSelection,
} from './domain/tariff-plan.ts';
export {
  PUBLIC_HOLIDAY_STATUSES,
  type PublicHoliday,
  type PublicHolidayCalendar,
  type PublicHolidayStatus,
} from './domain/public-holiday-calendar.ts';
export type {
  Contract,
  ContractRevision,
  ContractTerms,
  ContractTimeWindow,
} from './domain/contract.ts';
export {
  OBSERVATION_FINDING_CODES,
  OBSERVATION_STATUSES,
  SOURCE_AUTHORITIES,
  type CalendarObservationSnapshotDocument,
} from './domain/calendar-observation-snapshot.ts';
export {
  ESTIMATED_PRICE_STATUSES,
  GAP_REASONS,
  type EstimatedPriceStatus,
  type GapReason,
  type IntervalContribution,
  type ResolvedScheduleDocument,
  type ScheduleConditionalCredit,
  type ScheduleGap,
  type ScheduleIndexValue,
  type ScheduleInterval,
  type SchedulePowerCharge,
  type SchedulePriceConflict,
  type ScheduleSubscription,
} from './domain/resolved-schedule.ts';
export {
  FINDING_CATEGORIES,
  REPORT_STATUSES,
  toConversionReport,
  type ConversionFinding,
  type ConversionReport,
  type ConversionReportSource,
  type FindingCategory,
} from './domain/conversion-report.ts';
export { SEMANTIC_RULE_CODES, type SemanticRuleCode } from './domain/semantic-rules.ts';
// The strict JCS serializer behind these hashes stays internal.
export { planContentHash, priceIndexSnapshotHash, versionContentHash } from './domain/identity.ts';
export {
  PRICE_CONFLICT_POLICIES,
  PRICE_CONFLICT_SETTLEMENTS,
  PRICE_INDEX_FINDING_CODES,
  type PriceConflict,
  type PriceConflictPolicy,
  type PriceConflictSettlement,
  type PriceIndexSources,
  type PriceSourceRanking,
  PRICE_INDEX_UNITS,
  PRICE_OBSERVATION_STATUSES,
  PRICE_SOURCE_AUTHORITIES,
  PRICE_VIEW_EXCLUSION_REASONS,
  type PriceIndex,
  type PriceIndexFinding,
  type PriceIndexFindingCode,
  type PriceIndexObservation,
  type PriceIndexProvider,
  type PriceIndexProviderResult,
  type PriceIndexSnapshot,
  type PriceIndexSource,
  type PriceIndexUnit,
  type PriceObservationStatus,
  type PriceSourceAuthority,
  type PriceViewChoice,
  type PriceViewExclusionReason,
  type SelectedPrice,
} from './domain/price-index.ts';
export {
  combinePriceSources,
  type PriceCombination,
  type PriceSourcesOptions,
} from './resolution/combine-price-sources.ts';
export {
  fetchPriceSnapshots,
  type FetchedPriceSnapshots,
} from './price-sync/fetch-price-snapshots.ts';
export {
  priceView,
  viewPriceObservations,
  type ExcludedPrice,
  type PriceView,
  type PriceViewOptions,
  type PriceViewResult,
} from './resolution/price-view.ts';
export {
  selectPriceObservations,
  type PriceSelection,
  type PriceSelectionOptions,
} from './resolution/select-price-observations.ts';
export {
  PIVOT_DOCUMENT_KINDS,
  validatePivotDocument,
  type PivotDocumentKind,
  type PivotDocuments,
  type PivotSchemaError,
  type PivotValidationResult,
} from './validation/pivot/validate-document.ts';
export {
  SEMANTIC_RULE_NAMES,
  jsonPointer,
  validatePivotSemantics,
  type PivotSemanticInput,
  type PivotSemanticOptions,
  type SemanticFinding,
} from './validation/pivot/semantic.ts';
export {
  LINT_RULE_CODES,
  lintTariffPlan,
  type LintCalendarValue,
  type LintFinding,
  type LintMoment,
  type LintRuleCode,
} from './lint/lint-tariff-plan.ts';
export {
  detectGladysFormat,
  GLADYS_V1_FORMAT,
  GLADYS_V2_FORMAT,
  importGladysContract,
  type GladysFormat,
  type GladysImport,
  type GladysImportOptions,
} from './importers/gladys/index.ts';
export {
  BO4E_SCHEMAS_REVISION,
  BO4E_TARIF_FORMAT,
  BO4E_TARIFPREISBLATT_FORMAT,
  BO4E_VERSION_SERIES,
  MAKO_PRODUCT_FORMAT,
  MAKO_REVISION,
  importBo4e,
  importBo4eTarif,
  importBo4eTarifpreisblatt,
  importMakoProduct,
  type Bo4eImportOptions,
} from './importers/bo4e/index.ts';
export {
  TARIFF_CORE_PLAN_FORMAT,
  TARIFF_CORE_REVISION,
  importTariffCoreContract,
  importTariffCorePlan,
  tariffCoreReportSource,
  type TariffCoreContractImport,
  type TariffCoreContractSegment,
  type TariffCorePlanImportOptions,
} from './importers/tariff-core/index.ts';
export {
  ENERGIEID_METER_TYPES,
  ENERGIEID_TARIFF_FORMAT,
  ENERGIEID_UPSTREAM_REVISION,
  energieIdReportSource,
  importEnergieIdContract,
  importEnergieIdTariff,
  type EnergieIdContractImport,
  type EnergieIdContractImportOptions,
  type EnergieIdMeterType,
  type EnergieIdTariffImportOptions,
} from './importers/energieid/index.ts';
export {
  BONCOURANT_HOUSEHOLD_FORMAT,
  BONCOURANT_LICENCE,
  boncourantReportSource,
  importBoncourantOffer,
  listBoncourantOffers,
  type BoncourantImportOptions,
  type BoncourantOfferSelection,
} from './importers/boncourant/index.ts';
export {
  CRE_TRVE_FORMAT,
  CRE_TRVE_LICENCE,
  creTrveReportSource,
  importCreTrveTariff,
  type CreTrveImportOptions,
  type CreTrveOption,
  type CreTrveSelection,
} from './importers/cre-trve/index.ts';
export {
  MYELECTRICALDATA_EXTENSION,
  MYELECTRICALDATA_OFFERS_FORMAT,
  importMyElectricalDataOffer,
  myElectricalDataReportSource,
  type MyElectricalDataImport,
  type MyElectricalDataImportOptions,
  type MyElectricalDataOfferKey,
} from './importers/myelectricaldata/index.ts';
export {
  OPEN_ENERGY_TARIFFS_EXTENSION,
  OPEN_ENERGY_TARIFFS_V1_FORMAT,
  importOpenEnergyTariffsEntry,
  openEnergyTariffsIndexSnapshotIssues,
  openEnergyTariffsReportSource,
  type OpenEnergyTariffsImportOptions,
  type OpenEnergyTariffsIndexSnapshotIssue,
} from './importers/open-energy-tariffs/index.ts';
export {
  resolvePlan,
  type PlanResolutionRequest,
  type PlanResolutionResult,
  type TariffDayPeriod,
} from './resolution/index.ts';
export {
  assessPriceCoverage,
  localDatesPeriod,
  priceSeriesFaults,
  slotsOf,
  type PriceCoverage,
  type PriceGap,
  type PriceGapReason,
  type PriceSeriesFault,
  type PriceSeriesFaultCode,
  type PriceSpan,
} from './domain/price-coverage.ts';
export {
  alignPriceSeries,
  type AlignedPrice,
  type AlignedSpan,
} from './resolution/align-prices.ts';
export {
  resamplePrices,
  type PriceObservationRef,
  type PriceResamplingRequest,
  type PriceSeries,
  type ResampledPrice,
  type ResampledPrices,
  type ResamplingGap,
} from './resolution/resample-prices.ts';
export type * as Ocpi221 from './ocpi/v221/types.ts';
export type { Tariff221 } from './ocpi/v221/types.ts';
export {
  energyElementAt,
  UNVERIFIABLE_RESTRICTIONS,
  utcInstant,
  validateOcpiTariff221,
  validateOcpiTariff221Schema,
  type OcpiValidationOptions,
  type OcpiValidationResult,
} from './validation/ocpi/validate-tariff.ts';
export {
  exportedOcpiEnergyPrice,
  exportOcpiTariff221,
  type OcpiTariffExportOptions,
  type OfferDescription,
  type SubscriptionSpread,
} from './exporters/ocpi/export-tariff.ts';
export {
  exportNativeOcpiTariff221,
  exportNativeOcpiTariff221Source,
} from './exporters/ocpi/export-native.ts';
export {
  NATIVE_OCPI_221_FORMAT,
  importNativeOcpiTariff221,
  importNativeOcpiTariff221Source,
  nativeOcpiToTariffPlan,
  type NativeOcpiMappingOptions,
  type NativeOcpiTariff221,
  type OcpiTariffSource,
} from './importers/ocpi/index.ts';
export {
  projectGladysTariffToOcpi221,
  type GladysToOcpiInput,
  type GladysToOcpiResult,
} from './pipeline/gladys-to-ocpi.ts';
export { projectPlanToOcpi221, type OcpiProjectionResult } from './pipeline/plan-to-ocpi.ts';
export {
  refreshTempoProjections,
  type ProjectionSubscription,
  type RefreshTempoProjectionsInput,
  type RefreshTempoProjectionsResult,
} from './pipeline/refresh-gladys.ts';
export {
  refreshPlanProjections,
  type PlanExporter,
  type PlanProjectionSubscription,
  type RefreshPlanProjectionsInput,
} from './pipeline/refresh-plan.ts';
export {
  defaultRetryPolicy,
  fetchWithRetry,
  type FetchWithRetryOptions,
  type FetchWithRetryResult,
  type RetryPolicy,
} from './integrations/http/fetch-with-retry.ts';
export {
  ETALAB_PUBLIC_HOLIDAYS_FORMAT,
  readEtalabPublicHolidays,
  type EtalabPublicHolidaysOptions,
} from './integrations/etalab/public-holidays.ts';
export {
  JOUR_TEMPO_BASE_URL,
  JOUR_TEMPO_SOURCE,
  createJourTempoProvider,
  type JourTempoProviderOptions,
} from './integrations/jourtempo/provider.ts';
export {
  RTE_TEMPO_SOURCE,
  readRteTempoCalendars,
  type RteTempoCalendarsOptions,
  type RteTempoCalendarsResult,
} from './integrations/rte/tempo-calendars.ts';
export {
  RTE_DATA_BASE_URL,
  createRteTempoProvider,
  type RteTempoProviderOptions,
} from './integrations/rte/tempo-provider.ts';
export {
  SELECTRA_EJP_SOURCE,
  readSelectraEjpHistory,
  type SelectraEjpHistoryOptions,
  type SelectraEjpHistoryResult,
} from './integrations/selectra/ejp-history.ts';
export {
  calendarUpdatedEvent,
  canonicalJson,
  contentHash,
  dayRevision,
  eventId,
  priceIndexUpdatedEvent,
  projectionUpdatedEvent,
  tariffVersionPublishedEvent,
  type CalendarChange,
  type CalendarUpdatedEvent,
  type CalendarUpdatedInput,
  type DayRevisionMetadata,
  type DefinitionRevisionMetadata,
  type PriceIndexUpdatedEvent,
  type PriceIndexUpdatedInput,
  type ProjectionRevisionMetadata,
  type ProjectionUpdatedEvent,
  type ProjectionUpdatedInput,
  type RefreshEvent,
  type RefreshEventSource,
  type RefreshEventType,
  type TariffVersionPublishedEvent,
  type TariffVersionPublishedInput,
} from './refresh/events.ts';
export { diffCalendarStates } from './refresh/diff.ts';
export {
  diffPrices,
  retainedPricesRevision,
  type PriceChange,
  type PriceChangeKind,
  type PriceStatement,
} from './refresh/price-index-diff.ts';
export {
  JsonDirectoryPriceIndexSnapshotStore,
  MemoryPriceIndexSnapshotStore,
  type PriceIndexSnapshotStore,
} from './refresh/price-index-store.ts';
export type { PriceIndexFailure, PriceIndexRefresh } from './refresh/price-indexes.ts';
export { affectedProjections, type RefreshSubscription } from './refresh/plan.ts';
export {
  JsonFileRefreshStateStore,
  MemoryRefreshStateStore,
  type LastEventIds,
  type ProjectionRecord,
  type PublishedRevision,
  type RefreshState,
  type RefreshStateStore,
} from './refresh/refresh-state-store.ts';
export {
  MAX_TARIFF_ID_BASE_LENGTH,
  defaultRevisionPolicy,
  refreshProjections,
  subscriptionHash,
  tariffContentHash,
  trustPolicyHash,
  type CalendarRefresh,
  type Projected,
  type ProjectedTariff,
  type ProjectionInputs,
  type ProjectionReads,
  type ProjectionRefresh,
  type ProjectionRefreshStatus,
  type Projector,
  type RefreshProjectionsInput,
  type RefreshProjectionsResult,
  type RefreshReport,
  type RevisionPolicy,
  type UnresolvedReason,
} from './refresh/refresh.ts';
