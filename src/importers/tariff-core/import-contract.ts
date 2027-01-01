import type { Contract } from '../../domain/contract.ts';
import type { ConversionResult } from '../../domain/conversion.ts';
import { effectiveBoundAt, epochRange, isEmpty } from '../../domain/effective-range.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import { SPEC_VERSION, type EffectiveBound } from '../../domain/pivot-common.ts';
import type { TariffPlan } from '../../domain/tariff-plan.ts';
import { fail, Findings, guarded, malformed } from './findings.ts';
import { planOf, type TariffCorePlanImportOptions } from './import-plan.ts';
import { isRecord } from './plan-version.ts';

/**
 * Importer for a tariff-core `Contract` (`parse_contract`, contract.py): what
 * one household is on, as segments `[from, to)` that each embed a frozen copy
 * of a plan version.
 *
 * The segments do not become revisions of one contract (§5.1), since a revision
 * keeps its plans and each segment freezes a plan of its own. Each becomes its
 * own pair: the frozen plan version as a one-version plan, and a contract that
 * names it and is `effective` from the segment's start to its end. Nothing
 * upstream is counted from that start, so no `commencement` is stated.
 *
 * The output is private (§5): never publish it, nor the plans built from a
 * `user:` plan.
 */

export interface TariffCoreContractSegment {
  /** The upstream `catalogue_ref`: the catalogue version the segment froze, if any. */
  readonly catalogueRef?: string;
  readonly plan: TariffPlan;
  /** `effective` holds the bounds of the segment. */
  readonly contract: Contract;
}

export interface TariffCoreContractImport {
  readonly segments: readonly TariffCoreContractSegment[];
}

const CONTRACT_KEYS = new Set(['commodity', 'meters', 'conversions', 'segments']);
const SEGMENT_KEYS = new Set(['from', 'to', 'plan', 'overrides', 'catalogue_ref']);

/**
 * Imports a tariff-core contract. Never throws: input the importer cannot
 * represent gives an `UNSUPPORTED` result.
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
    segments.forEach((segment, index) => {
      const following = segments[index + 1];
      if (following === undefined) return;
      const [own, next] = [segment.contract.effective!, following.contract.effective!];
      // Each in the zone of its own frozen plan, in which the same date is another instant.
      const end = epochRange(own, segment.plan.timeZone).end;
      if (end > epochRange(next, following.plan.timeZone).start) {
        fail(
          'OVERLAPPING_SEGMENTS',
          'UNSUPPORTED_FEATURE',
          jsonPointer('segments', index, 'to'),
          `Segment ${index} (from ${own.from}, to ${own.to ?? 'open'}) overlaps segment ` +
            `${index + 1} from ${next.from}; upstream active_segment would keep the first match.`,
        );
      }
    });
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
  const effective = to === undefined ? { from } : { from, to };
  const held = epochRange(effective, plan.timeZone);
  if (isEmpty(held)) {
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
  const versions = plan.versions.map((version) => epochRange(version.effective, plan.timeZone));
  const outside = held.start < versions[0]!.start || held.end > versions.at(-1)!.end;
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
    ...(typeof catalogueRef === 'string' ? { catalogueRef } : {}),
    plan,
    contract: { specVersion: SPEC_VERSION, tariffPlanId: plan.id, effective, parameters: {} },
  };
}

/** A segment bound: a local date, or a date-time with an offset, which may cut a day. */
function boundary(value: unknown, path: string, timeZone: string): EffectiveBound {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    try {
      return Temporal.PlainDate.from(value, { overflow: 'reject' }).toString();
    } catch {
      malformed(path, `${value} is not a calendar date.`);
    }
  }
  let instant: Temporal.Instant;
  try {
    if (typeof value !== 'string') throw new TypeError('not a string');
    instant = Temporal.Instant.from(value);
  } catch {
    malformed(path, `${JSON.stringify(value)} is neither a date nor a date-time with an offset.`);
  }
  const bound = effectiveBoundAt(instant, timeZone);
  if (bound === undefined) {
    fail(
      'SEGMENT_BOUND_NOT_ON_A_MINUTE',
      'UNSUPPORTED_FEATURE',
      path,
      `Segment bound ${String(value)} is not on a minute, and an OETM effective bound has no seconds.`,
    );
  }
  return bound;
}
