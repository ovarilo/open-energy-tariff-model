// Shared documents for the semantic validation tests: one schema-valid
// document per kind, cloned and edited by each test, so that a negative case
// differs from its control by the single value under test.
import { join } from 'node:path';
import { expect } from 'vite-plus/test';
import {
  type PivotDocumentKind,
  type PivotDocuments,
  type PivotSemanticInput,
  type TariffPlan,
  validatePivotDocument,
} from '../../src/index.ts';
import { conformanceDir, readJson } from '../support/fixtures.ts';

/** The input slot of `validatePivotSemantics` that holds each document kind. */
export const SLOT_OF: Readonly<Record<PivotDocumentKind, keyof PivotSemanticInput>> = {
  'tariff-plan': 'plan',
  contract: 'contract',
  'calendar-observation-snapshot': 'snapshot',
  'public-holiday-calendar': 'publicHolidayCalendar',
  'price-index-snapshot': 'priceIndexSnapshot',
  'resolved-schedule': 'schedule',
  'conversion-report': 'report',
};

/** The finding a semantic rule reports, with any non-blank detail. */
export const finding = (code: string, name: string, document: PivotDocumentKind, path: string) => ({
  code,
  name,
  document,
  path,
  detail: expect.stringMatching(/\S/),
});

/** Deep writable view of a readonly document, for edits on a clone. */
export type Draft<T> = T extends readonly (infer U)[]
  ? Draft<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Draft<T[K]> }
    : T;

/** Clones `doc`, applies `edit` to the clone and returns it. */
export const edited = <T>(doc: T, edit: (draft: Draft<T>) => void): T => {
  const draft = structuredClone(doc) as Draft<T>;
  edit(draft);
  return draft as T;
};

/** Parses `json` with the schema of `kind`; throws when it is not schema-valid. */
export const schemaValid = <K extends PivotDocumentKind>(
  kind: K,
  json: unknown,
): PivotDocuments[K] => {
  const result = validatePivotDocument(kind, json);
  if (!result.ok) throw new Error(`${kind} fixture is not schema-valid: ${JSON.stringify(result)}`);
  return result.value;
};

const conformanceDocument = <K extends PivotDocumentKind>(kind: K, name: string) =>
  schemaValid(kind, readJson(join(conformanceDir, 'schema', 'valid', name)));

/**
 * A plan with one calendar reference, one version, an energy group whose
 * element reads the calendar and a time window, and a subscription group.
 */
export const plan = (): TariffPlan =>
  schemaValid('tariff-plan', {
    specVersion: '0.1',
    // The id the contract and schedule fixtures name (ETP-SEM-015).
    id: 'example',
    name: 'offer',
    currency: 'EUR',
    timeZone: 'Europe/Paris',
    priceBasis: 'TAX_INCLUDED',
    calendarReferences: [
      { calendarId: 'FR_TEMPO', dayStartsAt: '06:00', values: ['BLUE', 'WHITE', 'RED'] },
    ],
    versions: [
      {
        id: 'v1',
        effective: { from: '2026-01-01', to: '2026-07-01' },
        componentGroups: [
          {
            id: 'energy',
            composition: 'EXCLUSIVE',
            elements: [
              {
                id: 'blue',
                conditions: {
                  calendarValue: { calendarId: 'FR_TEMPO', value: 'BLUE' },
                  timeWindows: [{ start: '00:00', end: '24:00' }],
                },
                priceComponents: [{ dimension: 'ENERGY', price: '0.15' }],
              },
            ],
          },
          {
            id: 'subscription',
            composition: 'SUM',
            elements: [
              {
                id: 'standing',
                priceComponents: [{ dimension: 'SUBSCRIPTION', price: '12.00', period: 'MONTH' }],
              },
            ],
          },
        ],
      },
    ],
    provenance: { format: 'test', sourceId: 'test', licence: 'CC0-1.0' },
  });

export const contract = () => conformanceDocument('contract', 'contract-minimal.json');
export const snapshot = () =>
  conformanceDocument(
    'calendar-observation-snapshot',
    'calendar-observation-snapshot-confirmed-and-unknown.json',
  );
export const schedule = () =>
  conformanceDocument('resolved-schedule', 'resolved-schedule-with-gap.json');
export const report = () =>
  conformanceDocument('conversion-report', 'conversion-report-partial.json');

/** Options of a consumer that implements 0.1 and no extension. */
export const consumer = { implementedSpecVersion: '0.1', implementedExtensions: [] } as const;
