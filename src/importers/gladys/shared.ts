import type { Contract } from '../../domain/contract.ts';
import type { ConversionFinding, FindingCategory } from '../../domain/conversion-report.ts';
import {
  unsupported,
  withClassifiedWarnings,
  type ConversionResult,
} from '../../domain/conversion.ts';
import type { LocalDate } from '../../domain/pivot-common.ts';
import { provenanceOptionViolation } from '../../domain/provenance-options.ts';
import type { CalendarReference, TariffPlan } from '../../domain/tariff-plan.ts';

/**
 * What the Gladys v1 and v2 importers share: the import result, its options,
 * the refusal mechanism and the Tempo calendar reference.
 */

/** A Gladys contract key at one subscribed power, as Open Energy Tariff Model 0.1 documents. */
export interface GladysImport {
  readonly plan: TariffPlan;
  /** The subscribed power the plan was imported at. */
  readonly contract: Contract;
}

export interface GladysImportOptions {
  /** When the file was retrieved: an RFC 3339 date-time with an offset. */
  readonly retrievedAt?: string;
  /** Where the file was retrieved from. */
  readonly uri?: string;
}

/**
 * Input the importer cannot represent, with its finding; caught and reported,
 * never thrown to the caller.
 */
export class UnsupportedInput extends Error {
  constructor(readonly finding: ConversionFinding) {
    super(finding.detail);
  }
}

/** Fields whose value is malformed are not carried: `UNMAPPED_FIELD`. */
export const MALFORMED = ['MALFORMED_FIELD', 'UNMAPPED_FIELD'] as const;

export function fail(
  [code, category]: readonly [string, FindingCategory],
  detail: string,
  path?: string,
): never {
  throw new UnsupportedInput({ code, category, ...(path === undefined ? {} : { path }), detail });
}

/** Refuses retrieval options the 0.1 provenance schema rejects (#146). */
export function checkProvenanceOptions(options: GladysImportOptions): void {
  const violation = provenanceOptionViolation(options);
  if (violation !== undefined) fail([violation.code, violation.category], violation.detail);
}

/** Runs an import, turning an `UnsupportedInput` into an `UNSUPPORTED` result. */
export function refusingUnsupported(
  run: () => ConversionResult<GladysImport>,
): ConversionResult<GladysImport> {
  try {
    return run();
  } catch (error) {
    if (error instanceof UnsupportedInput) {
      return withClassifiedWarnings<GladysImport>(unsupported, [error.finding]);
    }
    throw error;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The value of `record` at a key read from the input, own properties only: an
 * inherited member (`constructor`, `__proto__`, `toString`) is not a value.
 */
export function ownValue<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/** A subscribed power in kVA, as the Gladys files key it: `"6"`, `"7.5"`. */
export function checkSubscribedPower(kva: string): void {
  if (!/^\d+(\.\d+)?$/.test(kva)) {
    fail(
      ['INVALID_SUBSCRIBED_POWER', 'MISSING_DATA'],
      `Subscribed power "${kva}" is not a number of kVA.`,
    );
  }
}

export function localDate(value: unknown, where: string, path?: string): LocalDate {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    fail(MALFORMED, `${where} ${JSON.stringify(value)} is not a YYYY-MM-DD date.`, path);
  }
  try {
    return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
  } catch {
    fail(MALFORMED, `${where} ${value} is not a calendar date.`, path);
  }
}

export function nextDay(date: LocalDate): LocalDate {
  return Temporal.PlainDate.from(date).add({ days: 1 }).toString();
}

export const TEMPO_CALENDAR = 'FR_TEMPO';
/** Gladys Tempo colours (`day_type` in v1, calendar values in v2) and their pivot values. */
export const TEMPO_COLOURS: Readonly<Record<string, string>> = {
  blue: 'BLUE',
  white: 'WHITE',
  red: 'RED',
};

export function tempoReference(): CalendarReference {
  return {
    calendarId: TEMPO_CALENDAR,
    dayStartsAt: '06:00',
    values: Object.values(TEMPO_COLOURS),
  };
}

export const SUBSCRIPTION_NOTE =
  'Gladys derives each monthly subscription amount from the annual CRE price divided by 12 ' +
  'and rounds it to 0.0001 EUR; the annual price is not recoverable.';

export const LICENCE_NOTE =
  'The energy-contracts repository declares no licence for its data; reuse rights follow ' +
  'the upstream source (CRE for the EDF keys).';

/** The finding every Gladys import carries: a catalogue key is not a supplier. */
export function keyIsNotASupplier(key: string, path: string): ConversionFinding {
  return {
    code: 'KEY_IS_NOT_A_SUPPLIER',
    category: 'ASSUMPTION',
    path,
    detail:
      `Gladys key "${key}" names a catalogue entry, not a supplier or an offer; the supplier ` +
      'is left unset.',
  };
}

/** The finding of a peak/off-peak import: the windows come from the contract. */
export function contractTimeBands(key: string, path: string): ConversionFinding {
  return {
    code: 'CONTRACT_TIME_BANDS',
    category: 'ASSUMPTION',
    path,
    detail:
      `Peak and off-peak hours of "${key}" depend on the delivery point; supply them with ` +
      'Contract.parameters.offPeakWindows.',
  };
}
