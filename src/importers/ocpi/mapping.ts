import {
  nativeOcpiPrice,
  nativeOcpiVat,
  OCPI_PRICE_MAX_FRACTION_DIGITS,
  OCPI_PRICE_MAX_INTEGER_DIGITS,
  type NativeOcpiVat,
} from './price.ts';
import {
  marksLoss,
  type ConversionFinding,
  type FindingCategory,
} from '../../domain/conversion-report.ts';
import {
  lossless,
  partial,
  refused,
  unsupported,
  withClassifiedWarnings,
  type ConversionResult,
  type UnmappedFeature,
  type UnmappedFeatureCode,
} from '../../domain/conversion.ts';
import {
  LICENCE_NOT_STATED,
  SPEC_VERSION,
  type LocalDate,
  type PriceValue,
  type TimeWindow,
} from '../../domain/pivot-common.ts';
import {
  DAYS_OF_WEEK,
  type DayOfWeek,
  type TariffConditions,
  type TariffElement,
  type TariffPlan,
} from '../../domain/tariff-plan.ts';
import type { NativeOcpiTariff221 } from '../../ocpi/v221/native.ts';
import type { Tariff221, TariffRestrictions } from '../../ocpi/v221/types.ts';
import { DECIMAL_FROM_JSON_NUMBER, decimalFromJsonNumber } from '../../domain/json-number.ts';
import { jsonPointer } from '../../domain/json-pointer.ts';
import { importedEnergyMix } from './energy-mix.ts';
import { ocpiDateTimeFindings, ocpiInstant } from './protocol.ts';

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
/**
 * Restrictions the pivot cannot evaluate, with their finding code: an
 * ENERGY price under one of them is mapped as unknown, never dropped.
 */
const UNEVALUABLE_RESTRICTIONS = [
  ['min_kwh', 'PRICING_RESTRICTION'],
  ['max_kwh', 'PRICING_RESTRICTION'],
  ['min_current', 'PRICING_RESTRICTION'],
  ['max_current', 'PRICING_RESTRICTION'],
  ['min_power', 'PRICING_RESTRICTION'],
  ['max_power', 'PRICING_RESTRICTION'],
  ['min_duration', 'PRICING_RESTRICTION'],
  ['max_duration', 'PRICING_RESTRICTION'],
  ['reservation', 'PRICING_RESTRICTION'],
  ['start_date', 'EFFECTIVE_DATES'],
  ['end_date', 'EFFECTIVE_DATES'],
] as const satisfies readonly (readonly [keyof TariffRestrictions, UnmappedFeatureCode])[];
/**
 * Tariff fields the plan does not carry, with their finding category: price
 * bounds change what is billed, so the plan cannot express them; the type
 * decides which drivers the tariff applies to; the texts and the link price
 * nothing (RFC §12.1, `DISPLAY_FIELD`).
 */
const OTHER_FIELDS = [
  ['type', 'UNMAPPED_FIELD'],
  ['tariff_alt_text', 'DISPLAY_FIELD'],
  ['tariff_alt_url', 'DISPLAY_FIELD'],
  ['min_price', 'UNSUPPORTED_FEATURE'],
  ['max_price', 'UNSUPPORTED_FEATURE'],
] as const satisfies readonly (readonly [keyof Tariff221, FindingCategory])[];

const OPEN_START: LocalDate = '1970-01-01';

/**
 * Maps the ENERGY components of the tariff to one FIRST_MATCH energy group,
 * in OCPI element order (RFC §7.2). Each element that carries an ENERGY
 * component gives a candidate on the conditions the pivot can represent
 * (`daysOfWeek`, `timeWindows`); a restriction it cannot evaluate keeps the
 * candidate with an unknown price (RFC §9.4) rather than letting a later
 * element win. Everything else is named in `unmappedFeatures` or in the
 * classified warnings.
 */
export function nativeOcpiToTariffPlan(
  native: NativeOcpiTariff221,
  options: NativeOcpiMappingOptions,
): ConversionResult<TariffPlan> {
  const { tariff } = native;
  // A native tariff built without the importer may hold a DateTime that
  // names no instant, such as 30 February: refused as the importer does.
  const dateTimeFindings = ocpiDateTimeFindings(tariff);
  if (dateTimeFindings.length > 0) return refused(dateTimeFindings);
  const unmapped: UnmappedFeature[] = [];
  const warnings: ConversionFinding[] = [];
  const elements: TariffElement[] = [];
  /** VAT rates of components the plan does not carry, or that are no percentage. */
  const droppedVatRates = new Set<string>();

  const timeZone = ianaTimeZone(options.timeZone);
  if (timeZone === undefined) {
    // Never derived from country_code, which may span several zones.
    return refused([
      {
        code: 'TIME_ZONE_INVALID',
        category: 'MISSING_DATA',
        detail: `Time zone ${JSON.stringify(options.timeZone)} is not an IANA zone name; the tariff's local times cannot be placed`,
      },
    ]);
  }

  tariff.elements.forEach((element, i) => {
    const restrictions = element.restrictions ?? {};
    const consequence = element.price_components.some((component) => component.type === 'ENERGY')
      ? 'an ENERGY price under it is mapped as unknown'
      : 'the element prices no ENERGY; its other dimensions are not mapped';
    const restrictionFinding = (key: string, code: UnmappedFeatureCode, detail: string) =>
      unmapped.push({
        code,
        source: `elements[${i}].restrictions.${key}`,
        detail: `${detail}; ${consequence}`,
        category: 'UNSUPPORTED_FEATURE',
        path: jsonPointer('elements', i, 'restrictions', key),
      });
    let evaluable = true;
    for (const [key, code] of UNEVALUABLE_RESTRICTIONS) {
      if (restrictions[key] === undefined) continue;
      evaluable = false;
      restrictionFinding(
        key,
        code,
        code === 'EFFECTIVE_DATES'
          ? `Restriction ${key} = ${String(restrictions[key])} would need a version per date range`
          : `Restriction ${key} = ${JSON.stringify(restrictions[key])} cannot be evaluated by the energy IR`,
      );
    }
    const window = timeWindowOf(restrictions);
    if (window === 'UNDEFINED') {
      evaluable = false;
      restrictionFinding(
        'start_time',
        'PRICING_RESTRICTION',
        `start_time equal to end_time (${restrictions.start_time}) has no defined meaning`,
      );
    }
    const days = daysOf(restrictions.day_of_week);
    if (days === 'UNDEFINED') {
      evaluable = false;
      restrictionFinding(
        'day_of_week',
        'PRICING_RESTRICTION',
        'An empty day_of_week has no defined meaning',
      );
    }

    const energy: {
      readonly j: number;
      readonly price: string | undefined;
      readonly vat: NativeOcpiVat | undefined;
    }[] = [];
    element.price_components.forEach((component, j) => {
      const vat = nativeOcpiVat(native, i, j);
      const path = `elements[${i}].price_components[${j}]`;
      if (component.type !== 'ENERGY') {
        if (vat !== undefined) droppedVatRates.add(vat.lexeme);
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
      if (
        price !== undefined &&
        native.source === undefined &&
        !warnings.some((w) => w.code === DECIMAL_FROM_JSON_NUMBER)
      ) {
        // An object input holds parsed numbers only (RFC §9.1); a raw-text input keeps lexemes.
        warnings.push(
          decimalFromJsonNumber('OCPI', jsonPointer('elements', i, 'price_components', j, 'price')),
        );
      }
      energy.push({ j, price, vat });
    });
    // A FLAT-only (or TIME-only…) element is no ENERGY candidate, in OCPI as in the pivot.
    const [first] = energy;
    if (first === undefined) return;
    if (energy.length > 1) {
      // OCPI lets only one component per dimension apply but does not say which.
      evaluable = false;
      warnings.push({
        code: 'MULTIPLE_ENERGY_COMPONENTS',
        category: 'UNSUPPORTED_FEATURE',
        path: jsonPointer('elements', i),
        detail: `Element ${i} has ${energy.length} ENERGY price components and OCPI does not say which one applies; the element is mapped with an unknown price`,
      });
    }
    const vat = energy.length === 1 ? first.vat?.ratePercent : undefined;
    for (const { vat: stated } of energy) {
      if (stated !== undefined && vat === undefined) droppedVatRates.add(stated.lexeme);
    }
    const price: PriceValue = evaluable ? (first.price ?? null) : null;
    const candidates = candidatesOf(
      `elements[${i}].price_components[${first.j}]`,
      price,
      vat,
      days === 'UNDEFINED' ? undefined : days,
      window === 'UNDEFINED' ? undefined : window,
    );
    elements.push(...candidates.elements);
    if (candidates.ambiguousAfterMidnight) {
      warnings.push({
        code: 'WEEKDAY_AFTER_MIDNIGHT_AMBIGUOUS',
        category: 'UNSUPPORTED_FEATURE',
        path: jsonPointer('elements', i, 'restrictions', 'day_of_week'),
        detail: `Element ${i} has a window past midnight and day_of_week; OCPI does not say which day the part after midnight belongs to, so it is mapped with an unknown price where the two readings differ`,
      });
    }
  });
  // Where no ENERGY element applies OCPI charges nothing for energy; only an
  // unrestricted ENERGY element, wherever it stands, rules that out. A set of
  // windows that tiles the day is not detected.
  const covered = tariff.elements.some(
    (element) =>
      element.price_components.some((component) => component.type === 'ENERGY') &&
      Object.values(element.restrictions ?? {}).every((value) => value === undefined),
  );
  if (elements.length > 0 && !covered) {
    warnings.push({
      code: 'NO_MATCH_IS_FREE',
      category: 'UNSUPPORTED_FEATURE',
      path: jsonPointer('elements'),
      detail:
        'Every ENERGY element is restricted: where none applies OCPI charges nothing for energy, while the pivot reports a gap',
    });
  }

  if (droppedVatRates.size > 0) {
    // Spread over every component: a JSON Pointer cannot name them all.
    unmapped.push({
      code: 'TAXES',
      source: 'elements[*].price_components[*].vat',
      detail: `VAT rates ${[...droppedVatRates].map((rate) => `${rate} %`).join(', ')} are dropped: they belong to components that are not carried, or are not between 0 and 100 %`,
      category: 'UNMAPPED_FIELD',
    });
  }
  for (const [field, category] of OTHER_FIELDS) {
    if (tariff[field] === undefined) continue;
    if (category === 'DISPLAY_FIELD') {
      // A warning, not an unmapped feature: a LOSSLESS result keeps its warnings only.
      warnings.push({
        code: 'OTHER',
        category,
        path: jsonPointer(field),
        detail: `Tariff field ${field} prices nothing and has no equivalent in the energy IR`,
      });
      continue;
    }
    unmapped.push({
      code: 'OTHER',
      source: field,
      detail: `Tariff field ${field} has no equivalent in the energy IR`,
      category,
      path: jsonPointer(field),
    });
  }

  const energyMix = importedEnergyMix(native);
  if (
    energyMix.parsedNumberAt !== undefined &&
    !warnings.some((w) => w.code === DECIMAL_FROM_JSON_NUMBER)
  ) {
    warnings.push(decimalFromJsonNumber('OCPI', energyMix.parsedNumberAt));
  }
  warnings.push(...energyMix.findings);

  const effective = effectiveDates(tariff, timeZone, unmapped, warnings);
  if (elements.length === 0) {
    warnings.push({
      code: 'NO_ENERGY_COMPONENT',
      category: 'UNSUPPORTED_FEATURE',
      detail: 'No ENERGY price component could be mapped to the energy IR',
    });
  }
  const noWholeDay = effective.to !== undefined && effective.from >= effective.to;
  if (noWholeDay) {
    warnings.push({
      code: 'NO_WHOLE_LOCAL_DAY',
      category: 'UNSUPPORTED_FEATURE',
      path: jsonPointer('end_date_time'),
      detail: `The validity holds no whole local day in ${timeZone}, so no version can carry it`,
    });
  }
  if (elements.length === 0 || noWholeDay) {
    return withClassifiedWarnings((details) => unsupported(details, unmapped), warnings);
  }
  // RFC §8.4 lets publishedAt be a last update, but the report must not
  // present a modification instant as a certain first publication.
  warnings.push({
    code: 'LAST_UPDATED_AS_PUBLISHED_AT',
    category: 'ASSUMPTION',
    path: jsonPointer('last_updated'),
    detail:
      'provenance.publishedAt is taken from last_updated, the instant of the last modification of the tariff object, not necessarily its first publication (#95 tracks keeping both apart)',
  });
  const id = `${tariff.country_code}-${tariff.party_id}-${tariff.id}`;
  const plan: TariffPlan = {
    specVersion: SPEC_VERSION,
    id,
    name: options.offer,
    currency: tariff.currency,
    timeZone,
    priceBasis: 'TAX_EXCLUDED',
    calendarReferences: [],
    ...(energyMix.mix === undefined ? {} : { energyMixes: [energyMix.mix] }),
    versions: [
      {
        id: `${id}@${effective.from}`,
        effective,
        componentGroups: [{ id: 'energy-group', composition: 'FIRST_MATCH', elements }],
      },
    ],
    provenance: {
      format: NATIVE_OCPI_221_FORMAT,
      sourceId: id,
      publishedAt: ocpiInstant(tariff.last_updated).toString(),
      licence: LICENCE_NOT_STATED,
    },
  };
  if (![...unmapped, ...warnings].some(marksLoss)) {
    return withClassifiedWarnings((details) => lossless(plan, details), warnings);
  }
  return withClassifiedWarnings((details) => partial(plan, unmapped, details), warnings);
}

/**
 * The zone as Temporal names it, or `undefined` when `timeZone` is not an
 * IANA zone name: missing, empty, unknown, or a UTC offset such as `+01:00`.
 */
function ianaTimeZone(timeZone: unknown): string | undefined {
  if (typeof timeZone !== 'string' || /^[+-]/.test(timeZone)) return undefined;
  try {
    return new Temporal.ZonedDateTime(0n, timeZone).timeZoneId;
  } catch {
    return undefined;
  }
}

/**
 * The daily window of `start_time`/`end_time`, `undefined` when neither is
 * set, or `'UNDEFINED'` when both are equal and not midnight: OCPI gives
 * that no meaning. An absent start is 00:00; an absent or 00:00 end is
 * 24:00, so 00:00 to 00:00 is the whole day. `end < start` wraps past
 * midnight.
 */
function timeWindowOf(restrictions: TariffRestrictions): TimeWindow | 'UNDEFINED' | undefined {
  if (TIME_RESTRICTIONS.every((key) => restrictions[key] === undefined)) return undefined;
  const start = restrictions.start_time ?? '00:00';
  const end =
    restrictions.end_time === undefined || restrictions.end_time === '00:00'
      ? '24:00'
      : restrictions.end_time;
  return start === end ? 'UNDEFINED' : { start, end };
}

/** `day_of_week` in RFC order without duplicates; `'UNDEFINED'` for an empty list. */
function daysOf(
  days: readonly DayOfWeek[] | undefined,
): readonly DayOfWeek[] | 'UNDEFINED' | undefined {
  if (days === undefined) return undefined;
  if (days.length === 0) return 'UNDEFINED';
  return DAYS_OF_WEEK.filter((day) => days.includes(day));
}

/** The day after each of `days`, in RFC order (SUNDAY is followed by MONDAY). */
function nextDays(days: readonly DayOfWeek[]): readonly DayOfWeek[] {
  return DAYS_OF_WEEK.filter((_, k) => days.includes(DAYS_OF_WEEK[(k + 6) % 7]!));
}

/**
 * The candidates of one OCPI element, adjacent and in this order. A window
 * past midnight is split at midnight. With `day_of_week` (days D), OCPI does
 * not say whether the part after midnight belongs to the day it starts on or
 * to the next one, so only what both readings agree on keeps the price: the
 * part before midnight on D, the part after midnight on the days in both D
 * and next(D) (`#after-midnight`). The days in only one of them get an
 * unknown price (`#after-midnight-ambiguous`). Empty parts are left out.
 */
function candidatesOf(
  id: string,
  price: PriceValue,
  vatRatePercent: string | undefined,
  days: readonly DayOfWeek[] | undefined,
  window: TimeWindow | undefined,
): { readonly elements: readonly TariffElement[]; readonly ambiguousAfterMidnight: boolean } {
  const candidate = (
    suffix: string,
    elementPrice: PriceValue,
    daysOfWeek: readonly DayOfWeek[] | undefined,
    timeWindows: readonly TimeWindow[] | undefined,
  ): TariffElement => {
    const conditions: TariffConditions = {
      ...(daysOfWeek === undefined ? {} : { daysOfWeek }),
      ...(timeWindows === undefined ? {} : { timeWindows }),
    };
    return {
      id: `${id}${suffix}`,
      ...(Object.keys(conditions).length === 0 ? {} : { conditions }),
      priceComponents: [
        {
          dimension: 'ENERGY',
          price: elementPrice,
          ...(vatRatePercent === undefined ? {} : { vatRatePercent }),
        },
      ],
    };
  };
  if (window === undefined || window.end >= window.start) {
    return {
      elements: [candidate('', price, days, window === undefined ? undefined : [window])],
      ambiguousAfterMidnight: false,
    };
  }
  const before: TimeWindow = { start: window.start, end: '24:00' };
  const after: TimeWindow = { start: '00:00', end: window.end };
  if (days === undefined) {
    return {
      elements: [candidate('', price, undefined, [before, after])],
      ambiguousAfterMidnight: false,
    };
  }
  const next = nextDays(days);
  const agreed = days.filter((day) => next.includes(day));
  const ambiguous = DAYS_OF_WEEK.filter((day) => days.includes(day) !== next.includes(day));
  return {
    elements: [
      candidate('', price, days, [before]),
      ...(agreed.length === 0 ? [] : [candidate('#after-midnight', price, agreed, [after])]),
      ...(ambiguous.length === 0
        ? []
        : [candidate('#after-midnight-ambiguous', null, ambiguous, [after])]),
    ],
    ambiguousAfterMidnight: ambiguous.length > 0,
  };
}

/**
 * The whole local days, in `timeZone`, inside [start_date_time,
 * end_date_time): `from` is the date of the start when it is a local
 * midnight, else the next date; `to` is the date of the end. A boundary off
 * midnight leaves its partial day to no version (a `NO_EFFECTIVE_VERSION`
 * gap), which neither price would get right. `from >= to` means no whole day.
 */
function effectiveDates(
  tariff: Tariff221,
  timeZone: string,
  unmapped: UnmappedFeature[],
  warnings: ConversionFinding[],
): { from: LocalDate; to?: LocalDate } {
  const localDate = (field: 'start_date_time' | 'end_date_time'): LocalDate | undefined => {
    const value = tariff[field];
    if (value === undefined) return undefined;
    const local = ocpiInstant(value).toZonedDateTimeISO(timeZone);
    if (local.equals(local.startOfDay())) return local.toPlainDate().toString();
    const isStart = field === 'start_date_time';
    const date = (isStart ? local.toPlainDate().add({ days: 1 }) : local.toPlainDate()).toString();
    unmapped.push({
      code: 'EFFECTIVE_DATES',
      source: field,
      detail: `${value} is not a local midnight in ${timeZone}; the version ${isStart ? 'starts' : 'ends'} on ${date} and the day it cuts is left without a version`,
      category: 'PRECISION_LOSS',
      path: jsonPointer(field),
    });
    return date;
  };
  const from = localDate('start_date_time');
  const to = localDate('end_date_time');
  if (from === undefined) {
    warnings.push({
      code: 'OPEN_START_DATE',
      category: 'UNSUPPORTED_FEATURE',
      detail: `start_date_time is absent, but the pivot has no open lower bound (#94): the version starts on ${OPEN_START}`,
    });
  }
  return { from: from ?? OPEN_START, ...(to === undefined ? {} : { to }) };
}
