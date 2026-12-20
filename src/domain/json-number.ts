import { Decimal } from 'decimal.js';
import type { ConversionFinding } from './conversion-report.ts';
import type { DecimalString } from './pivot-common.ts';

/**
 * The code of the `ASSUMPTION` an importer reports when it reads a decimal
 * from a parsed JSON number instead of its source lexeme (specification
 * §9.1, #134).
 */
export const DECIMAL_FROM_JSON_NUMBER = 'DECIMAL_FROM_JSON_NUMBER';

/**
 * The shortest decimal that reads back to the same double, written in the
 * grammar of §3.2 (`1e-7` becomes `0.0000001`), or `undefined` for a value
 * that is not a finite number. It is the lexeme ECMAScript, Python and YAML
 * write for that double; what the producer wrote beyond it (`31.870`,
 * `20.123400000000002`) was lost by the caller's parser.
 */
export function shortestRoundTripDecimal(value: number): DecimalString | undefined {
  if (!Number.isFinite(value)) return undefined;
  // String() gives the shortest round-trip digits; decimal.js only moves the
  // point. `-0` prints as `0`, so no minus sign is left on a zero.
  return new Decimal(String(value)).toFixed();
}

/**
 * The `ASSUMPTION` of §9.1: the decimals were read from parsed JSON numbers.
 * An importer reports it once per import, at the first such value; it never
 * lowers the status of the report on its own.
 */
export function decimalFromJsonNumber(source: string, path?: string): ConversionFinding {
  return {
    code: DECIMAL_FROM_JSON_NUMBER,
    category: 'ASSUMPTION',
    ...(path === undefined ? {} : { path }),
    detail:
      `${source} decimals reach the importer as parsed binary numbers; each is read as the ` +
      'shortest decimal that reads back to the same double, so digits the producer wrote beyond ' +
      'it, such as trailing zeros, are not kept.',
  };
}
