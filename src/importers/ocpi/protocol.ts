import type { ConversionFinding } from '../../domain/conversion-report.ts';
import {
  unsupported,
  withClassifiedWarnings,
  type ConversionResult,
} from '../../domain/conversion.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import { ocpiTariff221SchemaIssues } from '../../validation/ocpi/validate-tariff.ts';

/**
 * OCPI protocol checks of a native tariff: the OCPI 2.2.1 JSON Schema, and
 * DateTime values that match its pattern but name no instant.
 * Whether the pivot can carry the tariff is the mapping's concern, and the
 * projection coverage checks of `validateOcpiTariff221` stay with the
 * exporter (#35).
 */

/** A value that does not match the OCPI 2.2.1 tariff schema is not carried. */
const SCHEMA_INVALID = ['OCPI_SCHEMA_INVALID', 'UNMAPPED_FIELD'] as const;

/**
 * One classified finding per schema error, located by JSON Pointer, then one
 * per DateTime field that the schema pattern accepts but that names no
 * instant; empty when valid.
 */
export function ocpiSchemaFindings(json: unknown): readonly ConversionFinding[] {
  const [code, category] = SCHEMA_INVALID;
  const schemaFindings = ocpiTariff221SchemaIssues(json).map((issue) => ({
    code,
    category,
    path: issue.path,
    detail: issue.message,
  }));
  const reported = new Set<string | undefined>(schemaFindings.map((finding) => finding.path));
  return [
    ...schemaFindings,
    ...ocpiDateTimeFindings(json).filter((finding) => !reported.has(finding.path)),
  ];
}

/** An OCPI DateTime, which is UTC whether or not it ends with `Z`. */
export function ocpiInstant(value: string): Temporal.Instant {
  return Temporal.Instant.from(value.endsWith('Z') ? value : `${value}Z`);
}

const DATE_TIME_FIELDS = ['last_updated', 'start_date_time', 'end_date_time'] as const;

/**
 * One `OCPI_SCHEMA_INVALID` finding per DateTime field of the tariff that
 * does not parse as `ocpiInstant` parses it: the schema pattern bounds each
 * part but not the calendar, so `2024-02-30T00:00:00Z` matches it. Fields
 * that are absent or not strings are left to the schema.
 */
export function ocpiDateTimeFindings(json: unknown): readonly ConversionFinding[] {
  if (typeof json !== 'object' || json === null) return [];
  const [code, category] = SCHEMA_INVALID;
  return DATE_TIME_FIELDS.flatMap((field) => {
    const value: unknown = (json as Record<string, unknown>)[field];
    if (typeof value !== 'string') return [];
    try {
      ocpiInstant(value);
      return [];
    } catch {
      return [
        {
          code,
          category,
          path: jsonPointer(field),
          detail: `${field} = ${JSON.stringify(value)} is not a date and time that exists`,
        },
      ];
    }
  });
}

/** Raw input: UTF-8 bytes, or text already decoded. */
export type OcpiTariffSource = Uint8Array | string;

const BYTE_ORDER_MARK = String.fromCodePoint(0xfeff);

/** The bytes are not UTF-8, or the text is not JSON. */
const JSON_INVALID = ['OCPI_JSON_INVALID', 'UNMAPPED_FIELD'] as const;
/** The runtime does not give the source text of numbers (JSON.parse source text access). */
const NUMBER_SOURCE_UNAVAILABLE = [
  'OCPI_NUMBER_SOURCE_UNAVAILABLE',
  'UNSUPPORTED_FEATURE',
] as const;

/** A parsed raw source, with the exact lexeme of each number. */
export interface ParsedOcpiSource {
  readonly json: unknown;
  /** The input bytes (a string's UTF-8 encoding), in a copy of their own. */
  readonly bytes: Uint8Array;
  /** The JSON lexeme of `holder[key]` when that value is a number. */
  readonly numberLexeme: (holder: object, key: string) => string | undefined;
}

/**
 * Decodes and parses a raw tariff, keeping the source text of every number
 * so that prices never go through binary floating point. Bytes are decoded
 * as strict UTF-8; a leading byte order mark is ignored for parsing, in
 * bytes and in text alike.
 */
export function parseOcpiSource(
  source: OcpiTariffSource,
): { readonly parsed: ParsedOcpiSource } | { readonly findings: readonly ConversionFinding[] } {
  // Our own copy, read once: a later change to the caller's array alters nothing.
  const bytes = typeof source === 'string' ? new TextEncoder().encode(source) : source.slice();
  let text: string;
  if (typeof source === 'string') {
    text = source.startsWith(BYTE_ORDER_MARK) ? source.slice(1) : source;
  } else {
    try {
      // ignoreBOM false (the default): the decoder drops a leading BOM.
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (error) {
      return {
        findings: [finding(JSON_INVALID, `The tariff is not valid UTF-8: ${String(error)}`)],
      };
    }
  }
  const lexemes = new WeakMap<object, Map<string, string>>();
  let sourceUnavailable = false;
  let json: unknown;
  try {
    json = JSON.parse(
      text,
      function (this: object, key, value: unknown, context?: { source?: string }) {
        if (typeof value !== 'number') return value;
        if (context?.source === undefined) {
          sourceUnavailable = true;
          return value;
        }
        const keys = lexemes.get(this) ?? new Map<string, string>();
        keys.set(key, context.source);
        lexemes.set(this, keys);
        return value;
      },
    );
  } catch (error) {
    return { findings: [finding(JSON_INVALID, `The tariff is not valid JSON: ${String(error)}`)] };
  }
  if (sourceUnavailable) {
    return {
      findings: [
        finding(
          NUMBER_SOURCE_UNAVAILABLE,
          'This runtime does not expose the source text of JSON numbers; prices cannot be read exactly',
        ),
      ],
    };
  }
  return {
    parsed: { json, bytes, numberLexeme: (holder, key) => lexemes.get(holder)?.get(key) },
  };
}

function finding(
  [code, category]: readonly [string, ConversionFinding['category']],
  detail: string,
): ConversionFinding {
  return { code, category, path: '', detail };
}

/** An `UNSUPPORTED` result whose warnings are the given classified findings. */
export function refused<T>(findings: readonly ConversionFinding[]): ConversionResult<T> {
  return withClassifiedWarnings((details) => unsupported<T>(details), findings);
}
