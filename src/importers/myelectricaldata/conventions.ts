import type { ConversionFinding } from '../../domain/conversion-report.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';

/**
 * What the importer applies to every row. The answer may state it in its
 * `conventions` member, beside `data`; an older answer does not.
 */
const CONVENTIONS = {
  currency: 'EUR',
  price_basis: 'TAX_INCLUDED',
  subscription_price_period: 'MONTH',
  energy_price_unit: 'kWh',
  time_zone: 'Europe/Paris',
} as const;
const TEMPO_CONVENTIONS = { day_starts_at: '06:00', off_peak_hours: '22:00-06:00' } as const;

/** Which of the context the plan needs the answer states itself. */
export interface StatedConventions {
  readonly currency: boolean;
  readonly priceBasis: boolean;
  readonly timeZone: boolean;
  readonly tempoHours: boolean;
}

/**
 * Checks the `conventions` of an answer against what the importer applies,
 * or gives the reason to refuse the import: another value, or a convention
 * unknown to the importer, may change what a price means. Those of Tempo
 * matter to a Tempo offer only. A missing or `null` one states nothing.
 */
export function readConventions(
  conventions: unknown,
  isTempo: boolean,
): StatedConventions | ConversionFinding {
  const root = jsonPointer('conventions');
  const { tempo, ...common } = isRecord(conventions) ? conventions : {};
  const violation =
    objectViolation(conventions, root) ??
    valueViolation(common, CONVENTIONS, root) ??
    (isTempo
      ? (objectViolation(tempo, `${root}/tempo`) ??
        valueViolation(isRecord(tempo) ? tempo : {}, TEMPO_CONVENTIONS, `${root}/tempo`))
      : undefined);
  if (violation !== undefined) return violation;
  return {
    currency: isStated(common.currency),
    priceBasis: isStated(common.price_basis),
    timeZone: isStated(common.time_zone),
    tempoHours: isRecord(tempo) && isStated(tempo.day_starts_at) && isStated(tempo.off_peak_hours),
  };
}

function objectViolation(value: unknown, path: string): ConversionFinding | undefined {
  if (!isStated(value) || isRecord(value)) return undefined;
  return {
    code: 'MALFORMED_FIELD',
    category: 'UNMAPPED_FIELD',
    path,
    detail: `${JSON.stringify(value)} is not an object of conventions.`,
  };
}

function valueViolation(
  stated: Readonly<Record<string, unknown>>,
  expected: Readonly<Record<string, string>>,
  path: string,
): ConversionFinding | undefined {
  for (const [name, value] of Object.entries(stated)) {
    const applied = Object.hasOwn(expected, name) ? expected[name] : undefined;
    if (!isStated(value) || value === applied) continue;
    return {
      code: 'UNSUPPORTED_CONVENTION',
      category: 'UNSUPPORTED_FEATURE',
      path: path + jsonPointer(name),
      detail:
        `The answer states the convention ${name} ${JSON.stringify(value)}, ` +
        (applied === undefined
          ? 'which this importer does not know.'
          : `and this importer applies ${applied}.`),
    };
  }
  return undefined;
}

function isStated(value: unknown): boolean {
  return value !== null && value !== undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
