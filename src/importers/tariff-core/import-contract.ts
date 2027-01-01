import type { Contract } from '../../domain/contract.ts';
import type { ConversionResult } from '../../domain/conversion.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import { SPEC_VERSION, type LocalDate } from '../../domain/pivot-common.ts';
import type { TariffPlan } from '../../domain/tariff-plan.ts';
import { fail, Findings, guarded, malformed } from './findings.ts';
import { planOf, type TariffCorePlanImportOptions } from './import-plan.ts';
import { isRecord } from './plan-version.ts';

/**
 * Importer for a tariff-core `Contract` (`parse_contract`, contract.py): what
 * one household is on, as segments `[from, to)` that each embed a frozen copy
 * of a plan version.
 *
 * OETM 0.1 has no contract segments (§5): a contract names one plan by id.
 * Each segment therefore becomes its own pair, the frozen plan version as a
 * one-version plan and a contract that names it, with the segment's dates
 * beside them. The segment dates are not written into the plan, which stays
 * the offer as published (§4.1); a caller prices a segment's plan over the
 * segment's dates only.
 *
 * The output is private (§5): never publish it, nor the plans built from a
 * `user:` plan.
 */

export interface TariffCoreContractSegment {
  /** First local date of the segment. */
  readonly from: LocalDate;
  /** First local date after it; absent when open-ended. */
  readonly to?: LocalDate;
  /** The upstream `catalogue_ref`: the catalogue version the segment froze, if any. */
  readonly catalogueRef?: string;
  readonly plan: TariffPlan;
  readonly contract: Contract;
}

export interface TariffCoreContractImport {
  readonly segments: readonly TariffCoreContractSegment[];
}

const CONTRACT_KEYS = new Set(['commodity', 'meters', 'conversions', 'segments']);
const SEGMENT_KEYS = new Set(['from', 'to', 'plan', 'overrides', 'catalogue_ref']);

/**
 * Imports a tariff-core contract. Never throws: input the importer cannot
 * represent gives an `UNSUPPORTED` result. Always `PARTIAL` at best, since
 * the segments themselves are not an OETM concept.
 */
export function importTariffCoreContract(
  input: unknown,
  options: TariffCorePlanImportOptions = {},
): ConversionResult<TariffCoreContractImport> {
  return guarded(() => {
    const findings = new Findings();
    if (!isRecord(input)) malformed('', 'The contract is not a JSON object.');
    for (const key of Object.keys(input)) {
      if (!CONTRACT_KEYS.has(key)) malformed(jsonPointer(key), `Unknown key "${key}".`);
    }
    if (input['commodity'] !== 'electricity') {
      fail(
        'UNSUPPORTED_COMMODITY',
        'UNSUPPORTED_FEATURE',
        '/commodity',
        `Commodity ${JSON.stringify(input['commodity'])} is not electricity.`,
      );
    }
    const meters = input['meters'] ?? {};
    if (!isRecord(meters)) malformed('/meters', 'meters is not an object.');
    for (const [register, unit] of Object.entries(meters)) {
      // A meter in Wh, kWh or MWh needs no conversion: OETM prices are per kWh.
      if (!['Wh', 'kWh', 'MWh'].includes(String(unit))) {
        findings.drop(
          'OTHER',
          'UNMAPPED_FIELD',
          jsonPointer('meters', register),
          `Meter of register ${register} reads ${JSON.stringify(unit)}, not an energy unit.`,
        );
      }
    }
    const conversions = input['conversions'] ?? [];
    if (!Array.isArray(conversions)) malformed('/conversions', 'conversions is not a list.');
    if (conversions.length > 0) {
      findings.drop(
        'OTHER',
        'UNMAPPED_FIELD',
        '/conversions',
        'Dated meter-to-billed unit conversions are not carried: OETM 0.1 meters energy in kWh.',
      );
    }
    const raw = input['segments'] ?? [];
    if (!Array.isArray(raw) || raw.length === 0) {
      fail('NO_SEGMENT', 'MISSING_DATA', '/segments', 'The contract has no segment.');
    }
    const segments = raw.map((value, index) => segment(value, index, options, findings));
    segments.forEach((s, index) => {
      const next = segments[index + 1];
      if (next === undefined) return;
      if (s.to === undefined || Temporal.PlainDate.compare(s.to, next.from) > 0) {
        fail(
          'OVERLAPPING_SEGMENTS',
          'UNSUPPORTED_FEATURE',
          jsonPointer('segments', index, 'to'),
          `Segment ${index} (from ${s.from}, to ${s.to ?? 'open'}) overlaps segment ${index + 1} ` +
            `from ${next.from}; upstream active_segment would keep the first match.`,
        );
      }
    });
    findings.drop(
      'EFFECTIVE_DATES',
      'UNSUPPORTED_FEATURE',
      '/segments',
      `The ${segments.length} contract segment(s) are returned beside the OETM documents: an OETM ` +
        '0.1 contract names one plan and carries no dated segments (§5, open question #21).',
    );
    return findings.result({ segments });
  });
}

function segment(
  value: unknown,
  index: number,
  options: TariffCorePlanImportOptions,
  findings: Findings,
): TariffCoreContractSegment {
  const path = jsonPointer('segments', index);
  if (!isRecord(value)) malformed(path, `${path} is not an object.`);
  for (const key of Object.keys(value)) {
    if (!SEGMENT_KEYS.has(key)) malformed(`${path}/${key}`, `Unknown key "${key}".`);
  }
  const plan = planOf(value['plan'], options, findings, `${path}/plan`);
  const from = boundary(value['from'], `${path}/from`, plan.timeZone);
  const to =
    value['to'] === undefined || value['to'] === null
      ? undefined
      : boundary(value['to'], `${path}/to`, plan.timeZone);
  if (to !== undefined && Temporal.PlainDate.compare(from, to) >= 0) {
    malformed(path, `Segment ${index} starts on ${from}, not before its end ${to}.`);
  }
  const overrides = value['overrides'] ?? [];
  if (!Array.isArray(overrides)) malformed(`${path}/overrides`, 'overrides is not a list.');
  if (overrides.length > 0) {
    findings.drop(
      'OTHER',
      'UNSUPPORTED_FEATURE',
      `${path}/overrides`,
      `Segment ${index} has ${overrides.length} override patch(es); they are not applied, as ` +
        'upstream never applies them either: the plan is the frozen copy as stored.',
    );
  }
  const catalogueRef = value['catalogue_ref'];
  if (catalogueRef !== undefined && catalogueRef !== null && typeof catalogueRef !== 'string') {
    malformed(`${path}/catalogue_ref`, 'catalogue_ref is not a string.');
  }
  const version = plan.versions[0]!;
  const outside =
    (version.effective.from !== undefined &&
      Temporal.PlainDate.compare(from, version.effective.from) < 0) ||
    (plan.versions.at(-1)!.effective.to !== undefined &&
      (to === undefined ||
        Temporal.PlainDate.compare(to, plan.versions.at(-1)!.effective.to!) > 0));
  if (outside) {
    findings.warn(
      'SEGMENT_OUTSIDE_PLAN_VERSION',
      'ASSUMPTION',
      path,
      `Segment ${index} (${from} to ${to ?? 'open'}) is not inside the effective range of its ` +
        'frozen plan; upstream bills the segment with that plan anyway, a resolution of the OETM ' +
        'plan gives NO_EFFECTIVE_VERSION outside it.',
    );
  }
  return {
    from,
    ...(to === undefined ? {} : { to }),
    ...(typeof catalogueRef === 'string' ? { catalogueRef } : {}),
    plan,
    contract: { specVersion: SPEC_VERSION, tariffPlanId: plan.id, parameters: {} },
  };
}

/** A segment bound: a local date, or an aware date-time at local midnight in the plan's zone. */
function boundary(value: unknown, path: string, timeZone: string): LocalDate {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    try {
      return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
    } catch {
      malformed(path, `${value} is not a calendar date.`);
    }
  }
  let local: Temporal.PlainDateTime;
  try {
    if (typeof value !== 'string') throw new TypeError('not a string');
    local = Temporal.Instant.from(value).toZonedDateTimeISO(timeZone).toPlainDateTime();
  } catch {
    malformed(path, `${JSON.stringify(value)} is neither a date nor a date-time with an offset.`);
  }
  if (!local.toPlainTime().equals(Temporal.PlainTime.from('00:00'))) {
    fail(
      'SEGMENT_BOUNDARY_NOT_A_DATE',
      'UNSUPPORTED_FEATURE',
      path,
      `Segment bound ${value} is ${local.toString()} in ${timeZone}, not a local midnight: OETM ` +
        'effective ranges are local dates.',
    );
  }
  return local.toPlainDate().toString();
}
