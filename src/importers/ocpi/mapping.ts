import {
  nativeOcpiPrice,
  OCPI_PRICE_MAX_FRACTION_DIGITS,
  OCPI_PRICE_MAX_INTEGER_DIGITS,
} from './price.ts';
import type { ConversionFinding, FindingCategory } from '../../domain/conversion-report.ts';
import {
  partial,
  unsupported,
  withClassifiedWarnings,
  type ConversionResult,
  type UnmappedFeature,
} from '../../domain/conversion.ts';
import { SPEC_VERSION, type LocalDate, type TimeWindow } from '../../domain/pivot-common.ts';
import type { TariffElement, TariffPlan } from '../../domain/tariff-plan.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';
import type { Tariff221, TariffRestrictions } from '../../ocpi/v221/types.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';

/**
 * Mapping a native OCPI 2.2.1 tariff to a pivot tariff plan exists to show
 * what that plan cannot carry, not as a supported conversion.
 */

export const NATIVE_OCPI_221_FORMAT = 'ocpi/2.2.1/tariff';

export interface NativeOcpiMappingOptions {
  /** IANA time zone of the Location, used to place the validity window. */
  readonly timeZone: string;
  readonly offer: string;
}

const TIME_RESTRICTIONS = ['start_time', 'end_time'] as const;
const DATE_RESTRICTIONS = ['start_date', 'end_date'] as const;
const PRICING_RESTRICTIONS = [
  'min_kwh',
  'max_kwh',
  'min_current',
  'max_current',
  'min_power',
  'max_power',
  'min_duration',
  'max_duration',
  'day_of_week',
  'reservation',
] as const satisfies readonly (keyof TariffRestrictions)[];
/**
 * Tariff fields the plan does not carry, with their finding category: price
 * bounds change what is billed, so the plan cannot express them; the others
 * describe the tariff and are only left out.
 */
const OTHER_FIELDS = [
  ['type', 'UNMAPPED_FIELD'],
  ['tariff_alt_text', 'UNMAPPED_FIELD'],
  ['tariff_alt_url', 'UNMAPPED_FIELD'],
  ['min_price', 'UNSUPPORTED_FEATURE'],
  ['max_price', 'UNSUPPORTED_FEATURE'],
  ['energy_mix', 'UNMAPPED_FIELD'],
] as const satisfies readonly (readonly [keyof Tariff221, FindingCategory])[];

const OPEN_START: LocalDate = '1970-01-01';

/**
 * Maps the ENERGY components whose element is restricted by time of day only,
 * each as an element of one EXCLUSIVE energy group. Everything else is named
 * in `unmappedFeatures`; date-restricted elements are left unmapped because a
 * version has no per-element dates. Every warning and feature is classified.
 */
export function nativeOcpiToTariffPlan(
  native: NativeOcpiTariff221,
  options: NativeOcpiMappingOptions,
): ConversionResult<TariffPlan> {
  const { tariff } = native;
  const unmapped: UnmappedFeature[] = [];
  const warnings: ConversionFinding[] = [];
  const elements: TariffElement[] = [];

  tariff.elements.forEach((element, i) => {
    const restrictions = element.restrictions ?? {};
    const restrictionPath = (key: string) => `elements[${i}].restrictions.${key}`;
    for (const key of PRICING_RESTRICTIONS) {
      if (restrictions[key] === undefined) continue;
      unmapped.push({
        code: 'PRICING_RESTRICTION',
        source: restrictionPath(key),
        detail: `Restriction ${key} = ${JSON.stringify(restrictions[key])} has no equivalent in the energy IR; the element is not mapped`,
        category: 'UNSUPPORTED_FEATURE',
        path: jsonPointer('elements', i, 'restrictions', key),
      });
    }
    const dated = DATE_RESTRICTIONS.filter((key) => restrictions[key] !== undefined);
    for (const key of dated) {
      unmapped.push({
        code: 'EFFECTIVE_DATES',
        source: restrictionPath(key),
        detail: `Restriction ${key} = ${String(restrictions[key])} would need a version per date range; the element is not mapped`,
        category: 'UNSUPPORTED_FEATURE',
        path: jsonPointer('elements', i, 'restrictions', key),
      });
    }
    const mappable =
      dated.length === 0 && PRICING_RESTRICTIONS.every((key) => restrictions[key] === undefined);

    element.price_components.forEach((component, j) => {
      const path = `elements[${i}].price_components[${j}]`;
      if (component.type !== 'ENERGY') {
        unmapped.push({
          code: 'NON_ENERGY_DIMENSION',
          source: path,
          detail: `${component.type} price component (${component.price} per unit) is not an energy price`,
          category: 'UNSUPPORTED_FEATURE',
          path: jsonPointer('elements', i, 'price_components', j),
        });
        return;
      }
      if (component.step_size !== 1) {
        unmapped.push({
          code: 'PRICING_RESTRICTION',
          source: `${path}.step_size`,
          detail: `step_size ${component.step_size} Wh rounds the billed energy up; the energy IR bills every Wh`,
          category: 'UNSUPPORTED_FEATURE',
          path: jsonPointer('elements', i, 'price_components', j, 'step_size'),
        });
      }
      if (!mappable) return;
      const timeWindows = timeWindowsOf(restrictions);
      const { price, lexeme } = nativeOcpiPrice(native, i, j);
      if (price === undefined) {
        // An unknown price (RFC §9.4), never a zero or a rounded one.
        const shown = lexeme.length > 40 ? `${lexeme.slice(0, 40)}…` : lexeme;
        warnings.push({
          code: 'PRICE_OUT_OF_RANGE',
          category: 'UNSUPPORTED_FEATURE',
          path: jsonPointer('elements', i, 'price_components', j, 'price'),
          detail: `Price ${shown} exceeds ${OCPI_PRICE_MAX_INTEGER_DIGITS} integer or ${OCPI_PRICE_MAX_FRACTION_DIGITS} fractional digits; the element is mapped with an unknown price`,
        });
      }
      elements.push({
        id: path,
        ...(timeWindows === undefined ? {} : { conditions: { timeWindows } }),
        priceComponents: [{ dimension: 'ENERGY', price: price ?? null }],
      });
    });
  });

  const vatRates = [
    ...new Set(
      tariff.elements.flatMap((element) =>
        element.price_components.flatMap((component) =>
          component.vat === undefined ? [] : [component.vat],
        ),
      ),
    ),
  ];
  if (vatRates.length > 0) {
    // Spread over every component: a JSON Pointer cannot name them all.
    unmapped.push({
      code: 'TAXES',
      source: 'elements[*].price_components[*].vat',
      detail: `VAT rates ${vatRates.map((rate) => `${rate} %`).join(', ')} are dropped; prices are mapped excluding VAT`,
      category: 'UNMAPPED_FIELD',
    });
  }
  for (const [field, category] of OTHER_FIELDS) {
    if (tariff[field] === undefined) continue;
    unmapped.push({
      code: 'OTHER',
      source: field,
      detail: `Tariff field ${field} has no equivalent in the energy IR`,
      category,
      path: jsonPointer(field),
    });
  }

  const effective = effectiveDates(tariff, options.timeZone, unmapped, warnings);
  if (elements.length === 0) {
    warnings.push({
      code: 'NO_ENERGY_COMPONENT',
      category: 'UNSUPPORTED_FEATURE',
      detail: 'No ENERGY price component could be mapped to the energy IR',
    });
    return withClassifiedWarnings((details) => unsupported(details, unmapped), warnings);
  }
  unmapped.push({
    code: 'ELEMENT_ORDER',
    source: 'elements',
    detail:
      'OCPI applies the first matching element; the elements map to an EXCLUSIVE group, where overlapping elements become an AMBIGUOUS_COMPONENTS gap instead',
    category: 'UNSUPPORTED_FEATURE',
    path: jsonPointer('elements'),
  });
  const id = `${tariff.country_code}-${tariff.party_id}-${tariff.id}`;
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id,
    name: options.offer,
    currency: tariff.currency,
    timeZone: options.timeZone,
    priceBasis: 'TAX_EXCLUDED',
    calendarReferences: [],
    versions: [
      {
        id: `${id}@${effective.from}`,
        effective,
        componentGroups: [{ id: 'energy-group', composition: 'EXCLUSIVE', elements }],
      },
    ],
    provenance: {
      format: NATIVE_OCPI_221_FORMAT,
      sourceId: id,
      licence: 'NOASSERTION',
      notes: [
        'OCPI evaluates elements in order, first match wins; this mapping uses an EXCLUSIVE group, so the order is not kept (finding ELEMENT_ORDER)',
      ],
    },
  };
  return withClassifiedWarnings((details) => partial(plan, unmapped, details), warnings);
}

function timeWindowsOf(restrictions: TariffRestrictions): TimeWindow[] | undefined {
  if (TIME_RESTRICTIONS.every((key) => restrictions[key] === undefined)) return undefined;
  const start = restrictions.start_time ?? '00:00';
  const end =
    restrictions.end_time === undefined || restrictions.end_time === '00:00'
      ? '24:00'
      : restrictions.end_time;
  // An end before the start wraps around midnight: split it at the end of the day.
  return end < start
    ? [
        { start, end: '24:00' },
        { start: '00:00', end },
      ]
    : [{ start, end }];
}

function effectiveDates(
  tariff: Tariff221,
  timeZone: string,
  unmapped: UnmappedFeature[],
  warnings: ConversionFinding[],
): { from: LocalDate; to?: LocalDate } {
  const localDate = (field: 'start_date_time' | 'end_date_time'): LocalDate | undefined => {
    const value = tariff[field];
    if (value === undefined) return undefined;
    const local = Temporal.Instant.from(
      value.endsWith('Z') ? value : `${value}Z`,
    ).toZonedDateTimeISO(timeZone);
    if (!local.equals(local.startOfDay())) {
      unmapped.push({
        code: 'EFFECTIVE_DATES',
        source: field,
        detail: `${value} is not a local midnight in ${timeZone}; the version uses the date ${local.toPlainDate().toString()}`,
        category: 'PRECISION_LOSS',
        path: jsonPointer(field),
      });
    }
    return local.toPlainDate().toString();
  };
  const from = localDate('start_date_time');
  const to = localDate('end_date_time');
  if (from === undefined) {
    warnings.push({
      code: 'OPEN_START_DATE',
      category: 'ASSUMPTION',
      detail: `start_date_time is absent: the version is open from ${OPEN_START}`,
    });
  }
  return { from: from ?? OPEN_START, ...(to === undefined ? {} : { to }) };
}
