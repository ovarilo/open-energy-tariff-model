import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import calendarObservationSnapshotSchema from '../../../spec/schemas/0.1/calendar-observation-snapshot.schema.json' with { type: 'json' };
import commonSchema from '../../../spec/schemas/0.1/common.schema.json' with { type: 'json' };
import contractSchema from '../../../spec/schemas/0.1/contract.schema.json' with { type: 'json' };
import conversionReportSchema from '../../../spec/schemas/0.1/conversion-report.schema.json' with { type: 'json' };
import priceIndexSnapshotSchema from '../../../spec/schemas/0.1/price-index-snapshot.schema.json' with { type: 'json' };
import publicHolidayCalendarSchema from '../../../spec/schemas/0.1/public-holiday-calendar.schema.json' with { type: 'json' };
import resolvedScheduleSchema from '../../../spec/schemas/0.1/resolved-schedule.schema.json' with { type: 'json' };
import tariffPlanSchema from '../../../spec/schemas/0.1/tariff-plan.schema.json' with { type: 'json' };
import type { CalendarObservationSnapshotDocument } from '../../domain/calendar-observation-snapshot.ts';
import type { Contract } from '../../domain/contract.ts';
import type { ConversionReport } from '../../domain/conversion-report.ts';
import type { PriceIndexSnapshot } from '../../domain/price-index.ts';
import type { PublicHolidayCalendar } from '../../domain/public-holiday-calendar.ts';
import type { ResolvedScheduleDocument } from '../../domain/resolved-schedule.ts';
import type { TariffPlan } from '../../domain/tariff-plan.ts';

/**
 * JSON Schema validation of Open Energy Tariff Model 0.1 documents against
 * `spec/schemas/0.1`. Structure only: the semantic rules of the specification
 * (§13) are checked separately.
 */

/** The document schemas of the specification, named after their files. */
export const PIVOT_DOCUMENT_KINDS = [
  'tariff-plan',
  'contract',
  'calendar-observation-snapshot',
  'public-holiday-calendar',
  'price-index-snapshot',
  'resolved-schedule',
  'conversion-report',
] as const;
export type PivotDocumentKind = (typeof PIVOT_DOCUMENT_KINDS)[number];

/** The TypeScript type of each kind of document. */
export interface PivotDocuments {
  readonly 'tariff-plan': TariffPlan;
  readonly contract: Contract;
  readonly 'calendar-observation-snapshot': CalendarObservationSnapshotDocument;
  readonly 'public-holiday-calendar': PublicHolidayCalendar;
  readonly 'price-index-snapshot': PriceIndexSnapshot;
  readonly 'resolved-schedule': ResolvedScheduleDocument;
  readonly 'conversion-report': ConversionReport;
}

export interface PivotSchemaError {
  /** JSON Pointer to the offending value; `""` for the document itself. */
  readonly instancePath: string;
  /** JSON Schema keyword that failed, for example `required`. */
  readonly keyword: string;
  readonly message: string;
}

export type PivotValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly errors: readonly PivotSchemaError[] };

const ID_BASE = 'https://ovarilo.github.io/open-energy-tariff-model/spec/0.1/';

// ajv ships CommonJS; under NodeNext the default import is `module.exports`.
const ajv = new Ajv2020Module.default({ strict: true, allErrors: true });
addFormatsModule.default(ajv);
ajv.addSchema([
  commonSchema,
  tariffPlanSchema,
  contractSchema,
  calendarObservationSnapshotSchema,
  publicHolidayCalendarSchema,
  priceIndexSnapshotSchema,
  resolvedScheduleSchema,
  conversionReportSchema,
]);
const validators = new Map(
  PIVOT_DOCUMENT_KINDS.map((kind) => {
    const validator = ajv.getSchema(`${ID_BASE}${kind}.schema.json`);
    if (validator === undefined) throw new Error(`Pivot schema ${kind} is not registered`);
    return [kind, validator] as const;
  }),
);

/**
 * Validates `json` against the schema of `kind`. The returned value is `json`
 * itself, typed; nothing is copied, defaulted or dropped.
 *
 * @throws Error when `kind` is not one of {@link PIVOT_DOCUMENT_KINDS}.
 */
export function validatePivotDocument<K extends PivotDocumentKind>(
  kind: K,
  json: unknown,
): PivotValidationResult<PivotDocuments[K]> {
  const validator = validators.get(kind);
  if (validator === undefined) throw new Error(`Unknown pivot document kind: ${String(kind)}`);
  if (validator(json)) return { ok: true, value: json as PivotDocuments[K] };
  const errors = (validator.errors ?? []).map(({ instancePath, keyword, message }) => ({
    instancePath,
    keyword,
    message: message ?? keyword,
  }));
  return { ok: false, errors };
}
