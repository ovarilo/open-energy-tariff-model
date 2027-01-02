import { Decimal } from 'decimal.js';
import { jsonPointer } from '../../domain/json-pointer.ts';
import type { DecimalString, LocalDate, YearlyPeriod } from '../../domain/pivot-common.ts';
import type {
  CalendarReference,
  ContractOption,
  DayOfWeek,
  TariffConditions,
  TariffElement,
} from '../../domain/tariff-plan.ts';
import { offerHours, type OfferHours } from './off-peak-hours.ts';
import {
  byHours,
  CONTRACT_HOURS,
  EJP,
  element,
  type RuleFinding,
  type RuleOptions,
  ZEN_FLEX,
} from './offer-types.ts';
import { fail, MALFORMED } from './unsupported-input.ts';

/**
 * Reads `offer_rules`, the member beside `data` that says when the prices of an
 * offer apply: seasons, reduced days, off-peak hours, day types and peak days.
 * An offer without an entry is read by its type alone (offer-types.ts). See
 * docs/sources/myelectricaldata.md.
 */

type Season = 'winter' | 'summer';
type Period = 'all_year' | Season;
type PriceReader = (field: string) => DecimalString;
type Json = Readonly<Record<string, unknown>>;

const SEASONS: readonly Season[] = ['winter', 'summer'];
const DAYS: readonly DayOfWeek[] = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
];
/**
 * `FR_EJP` names the days of EDF on the mainland (docs/research/edf-ejp.md): only the offers of this
 * supplier follow it, and only where the rule points to the list upstream publishes of them.
 */
const EDF = 'fd926bfd-23f1-474b-ac97-4572d94a9e68';
const EDF_EJP_DAYS = '/api/ejp/days';
/** The 11 national holidays, as upstream defines `public_holidays: true`. */
const NATIONAL_HOLIDAYS = 'FR';
const CHOSEN_DAY = 'REDUCED_WEEKDAY';

const UNSUPPORTED = ['UNSUPPORTED_OFFER_RULE', 'UNSUPPORTED_FEATURE'] as const;
const CONTRADICTED = ['OPTION_CONTRADICTS_RULE', 'MISSING_DATA'] as const;
const INCOMPATIBLE = ['INCOMPATIBLE_RULES', 'UNSUPPORTED_FEATURE'] as const;
const INCONSISTENT = ['RULE_CONTRADICTS_ROW', 'UNSUPPORTED_FEATURE'] as const;

interface ReducedDays {
  readonly weekdays: readonly DayOfWeek[];
  readonly chosen: readonly DayOfWeek[];
  /** `undefined` when the supplier says nothing. */
  readonly publicHolidays: boolean | undefined;
  readonly priceFields: Json;
}

interface PeakDays {
  readonly appliesTo: 'PEAK_HOURS' | 'TIME_RANGE';
  readonly priceField: string;
  /** Where upstream publishes the days; `undefined` when it knows no list. */
  readonly calendar: string | undefined;
  /** When in the year a day can be a peak day, by the day it starts on; `undefined` all year. */
  readonly period: YearlyPeriod | undefined;
}

/** One entry of `offer_rules`, checked. A block that is `undefined` is a mechanism the offer lacks. */
export interface OfferRule {
  readonly name: string;
  readonly path: string;
  /** The entry as the answer gives it, for the plan extension. */
  readonly source: Json;
  /** First day the rule applies, and the day after the last. */
  readonly from: LocalDate | undefined;
  readonly to: LocalDate | undefined;
  readonly seasons: Readonly<Record<Season, YearlyPeriod>> | undefined;
  readonly reducedDays: ReducedDays | undefined;
  readonly offPeak: { readonly source: string | undefined; readonly hours: Json } | undefined;
  readonly dayTypes: Json | undefined;
  readonly peakDays: PeakDays | undefined;
  /** Members this importer does not know, as JSON Pointers. */
  readonly unknownMembers: readonly string[];
}

interface OfferIdentity {
  readonly providerId: string;
  readonly offerType: string;
}

/** The entries of `offer_rules` about an offer, under any of `names`; none when the answer has none. */
export function readOfferRules(
  rules: unknown,
  { providerId, offerType }: OfferIdentity,
  names: ReadonlySet<unknown>,
): readonly OfferRule[] {
  if (rules === null || rules === undefined) return [];
  const root = jsonPointer('offer_rules');
  if (!Array.isArray(rules)) fail(MALFORMED, 'offer_rules is not a list.', root);
  return rules.flatMap((rule: unknown, index) =>
    isRecord(rule) &&
    rule.provider_id === providerId &&
    rule.offer_type === offerType &&
    names.has(rule.name)
      ? [readRule(rule, `${root}/${index}`)]
      : [],
  );
}

/**
 * The rule of a row over its whole period. A rule that starts or stops within
 * the row is refused: the same prices would apply at other times.
 */
export function ruleOf(
  rules: readonly OfferRule[],
  name: unknown,
  effective: { readonly from: LocalDate; readonly to?: LocalDate },
): OfferRule | undefined {
  const [rule, other] = rules.filter(
    (candidate) =>
      candidate.name === name &&
      (candidate.to === undefined || candidate.to > effective.from) &&
      (candidate.from === undefined || effective.to === undefined || candidate.from < effective.to),
  );
  if (rule === undefined) return undefined;
  const coversStart = rule.from === undefined || rule.from <= effective.from;
  const coversEnd =
    rule.to === undefined || (effective.to !== undefined && rule.to >= effective.to);
  if (other !== undefined || !coversStart || !coversEnd) {
    fail(
      ['RULE_CHANGES_WITHIN_ROW', 'UNSUPPORTED_FEATURE'],
      `The rules of ${JSON.stringify(name)} change while the prices effective from ` +
        `${effective.from} apply, or overlap; this importer reads one rule per row.`,
      (other ?? rule).path,
    );
  }
  return rule;
}

/** Whether a rule leaves open what an import option states, so that the caller may state it. */
export function leavesOpen(rule: OfferRule, option: 'weekendScope' | 'offPeakHours'): boolean {
  return option === 'weekendScope'
    ? rule.reducedDays !== undefined
    : rule.offPeak !== undefined && rule.dayTypes === undefined;
}

/** What a rule adds to the plan, beside the elements of each version. */
export interface RuleContext {
  readonly calendar?: CalendarReference;
  readonly contractOption?: ContractOption;
  /** The holiday calendar the rule means; the caller may name another one. */
  readonly publicHolidayCalendarId?: string;
}

/**
 * What the rules of every version add to the plan. The plan declares a calendar or an option once,
 * for all its versions: two rules that define one differently cannot share a plan.
 */
export function mergedRuleContext(
  rules: readonly OfferRule[],
  offer: OfferIdentity,
): RuleContext & { readonly calendars: readonly CalendarReference[] } {
  const calendars = new Map<string, CalendarReference>();
  let merged: RuleContext = {};
  for (const rule of rules) {
    const context = ruleContext(rule, offer);
    const { calendar, contractOption } = context;
    const known = calendar && calendars.get(calendar.calendarId);
    if (known !== undefined && !isSame(known, calendar)) {
      fail(INCOMPATIBLE, 'Two rules of the offer define its peak days differently.', rule.path);
    }
    if (
      contractOption !== undefined &&
      merged.contractOption !== undefined &&
      !isSame(contractOption, merged.contractOption)
    ) {
      fail(
        INCOMPATIBLE,
        'Two rules of the offer let the customer choose between different weekdays; one plan ' +
          'declares one list for all its versions.',
        `${rule.path}/reduced_days/chosen_weekday_options`,
      );
    }
    if (calendar !== undefined) calendars.set(calendar.calendarId, calendar);
    merged = { ...merged, ...context };
  }
  return { ...merged, calendars: [...calendars.values()] };
}

function isSame(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function ruleContext(rule: OfferRule, { providerId }: OfferIdentity): RuleContext {
  const { dayTypes, peakDays, reducedDays } = rule;
  const calendar =
    dayTypes !== undefined
      ? ZEN_FLEX
      : peakDays === undefined
        ? undefined
        : peakDayCalendar(rule, peakDays, providerId);
  return {
    ...(calendar === undefined ? {} : { calendar }),
    ...(reducedDays?.publicHolidays === true ? { publicHolidayCalendarId: NATIONAL_HOLIDAYS } : {}),
    ...(reducedDays === undefined || reducedDays.chosen.length === 0
      ? {}
      : {
          contractOption: {
            id: CHOSEN_DAY,
            name: 'Weekday at the reduced price, chosen by the customer',
            values: reducedDays.chosen,
          },
        }),
  };
}

/**
 * The calendar of the peak days: that of EDF for its EJP, or one of the offer's own, whose id names
 * the supplier and the offer. Another supplier picks other days, even for a tariff named EJP.
 */
function peakDayCalendar(
  { name }: OfferRule,
  { appliesTo, calendar }: PeakDays,
  providerId: string,
): CalendarReference {
  const isRange = appliesTo === 'TIME_RANGE';
  if (isRange && providerId === EDF && calendar === EDF_EJP_DAYS) return EJP;
  const id = [providerId, name, 'PEAK_DAYS'].map((part) => encodeURIComponent(part.toWellFormed()));
  return {
    calendarId: id.join('/'),
    dayStartsAt: isRange ? EJP.dayStartsAt : '00:00',
    values: EJP.values,
  };
}

/**
 * How the elements of a rule combine. With peak days the first match wins: the elements that read no
 * calendar come first, so that a day without an observation is a gap in its peak hours only.
 */
export function ruleComposition({ peakDays }: OfferRule): 'EXCLUSIVE' | 'FIRST_MATCH' {
  return peakDays === undefined ? 'EXCLUSIVE' : 'FIRST_MATCH';
}

/** The energy elements of a row; their conditions never overlap, whatever the composition. */
export function ruleElements(
  rule: OfferRule,
  offer: OfferIdentity,
  prices: Readonly<Record<string, unknown>>,
  readPrice: PriceReader,
  options: RuleOptions,
): readonly TariffElement[] {
  const used = new Map<string, DecimalString>();
  const price: PriceReader = (field) => {
    const amount = readPrice(field);
    used.set(field, amount);
    return amount;
  };
  const elements =
    rule.dayTypes !== undefined
      ? dayTypeElements(rule, rule.dayTypes, price)
      : offer.offerType === 'EJP'
        ? ejpElements(rule, offer, price)
        : hourlyElements(rule, offer, price, options);
  // The reduced price is filed twice, as off-peak and peak: only one of the two fields is read.
  const reduced = Object.values(rule.reducedDays?.priceFields ?? {}).flatMap(
    (field) => used.get(String(field)) ?? [],
  );
  for (const [field, amount] of Object.entries(prices)) {
    if (amount === null || amount === undefined || used.has(field)) continue;
    const value = new Decimal(readPrice(field));
    if (!reduced.some((other) => value.equals(other))) {
      fail(
        INCONSISTENT,
        `The row has a ${field} that the rule of the offer never applies.`,
        rule.path,
      );
    }
  }
  const readsCalendar = ({ conditions }: TariffElement) => conditions?.calendarValue !== undefined;
  return ruleComposition(rule) === 'EXCLUSIVE'
    ? elements
    : [
        ...elements.filter((candidate) => !readsCalendar(candidate)),
        ...elements.filter(readsCalendar),
      ];
}

function hourlyElements(
  rule: OfferRule,
  offer: OfferIdentity,
  price: PriceReader,
  options: RuleOptions,
): TariffElement[] {
  const { reducedDays, seasons } = rule;
  const isSeasonal = offer.offerType === 'SEASONAL';
  if (
    isSeasonal !== (seasons !== undefined) ||
    rule.peakDays?.appliesTo === 'TIME_RANGE' ||
    !['BASE', 'BASE_WEEKEND', 'HC_HP', 'HC_WEEKEND', 'HC_NUIT_WEEKEND', 'SEASONAL'].includes(
      offer.offerType,
    )
  ) {
    fail(
      UNSUPPORTED,
      `The rule does not fit the prices of an offer of type ${offer.offerType}.`,
      rule.path,
    );
  }
  const onHolidays = reducedDays?.publicHolidays ?? options.weekendPricesOnHolidays ?? false;
  const periods: readonly (readonly [Period, string, TariffConditions])[] =
    seasons === undefined
      ? [['all_year', 'energy', {}]]
      : SEASONS.map((season) => [season, `energy-${season}`, { yearlyPeriods: [seasons[season]] }]);

  return periods.flatMap(([period, prefix, within]) => {
    const ordinary = ordinaryDays(rule, offer, period, price, options);
    if (reducedDays === undefined) return ordinary(prefix, within);
    const field = reducedDays.priceFields[period] ?? reducedDays.priceFields.all_year;
    if (typeof field !== 'string') {
      fail(
        ['REDUCED_PRICE_NOT_STATED', 'MISSING_DATA'],
        'The rule names no single price for the reduced days.',
        `${rule.path}/reduced_days/price_fields`,
      );
    }
    const reduced = (id: string, conditions: TariffConditions) =>
      element(id, price(field), { ...within, ...conditions });
    const otherDays = DAYS.filter((day) => !reducedDays.weekdays.includes(day));
    const notHoliday = onHolidays ? ({ publicHoliday: 'NOT_HOLIDAY' } as const) : {};
    return [
      ...(reducedDays.chosen.length === 0
        ? ordinary(`${prefix}-weekday`, { ...within, daysOfWeek: otherDays, ...notHoliday })
        : reducedDays.chosen.flatMap((day) => {
            const contractOption = { optionId: CHOSEN_DAY, value: day };
            const conditions = { ...notHoliday, contractOption };
            const name = day.toLowerCase();
            return [
              ...ordinary(`${prefix}-weekday-except-${name}`, {
                ...within,
                daysOfWeek: otherDays.filter((other) => other !== day),
                ...conditions,
              }),
              reduced(`${prefix}-chosen-${name}`, { daysOfWeek: [day], ...conditions }),
            ];
          })),
      reduced(`${prefix}-weekend`, { daysOfWeek: reducedDays.weekdays }),
      ...(onHolidays
        ? [reduced(`${prefix}-holiday`, { daysOfWeek: otherDays, publicHoliday: 'HOLIDAY' })]
        : []),
    ];
  });
}

/** Prices a day that is not reduced: one price, or peak and off-peak hours with their peak days. */
function ordinaryDays(
  rule: OfferRule,
  { offerType, providerId }: OfferIdentity,
  period: Period,
  price: PriceReader,
  options: RuleOptions,
): (id: string, conditions: TariffConditions) => TariffElement[] {
  if (offerType === 'BASE' || offerType === 'BASE_WEEKEND') {
    return (id, conditions) => [element(id, price('base_price'), conditions)];
  }
  const suffix = period === 'all_year' ? '' : `_${period}`;
  const offPeak = price(`hc_price${suffix}`);
  const peak = price(`hp_price${suffix}`);
  const { peakDays } = rule;
  if (rule.offPeak === undefined && (offPeak !== peak || peakDays !== undefined)) {
    fail(
      INCONSISTENT,
      'The rule says that the offer has no off-peak hours, and its peak and off-peak prices differ.',
      `${rule.path}/off_peak`,
    );
  }
  const hours = hoursOf(rule, period, options) ?? 'CONTRACT';
  if (peakDays === undefined) {
    return (id, conditions) => byHours(id, offPeak, peak, conditions, hours);
  }
  const { calendarId } = peakDayCalendar(rule, peakDays, providerId);
  const during = (band: 'OFF_PEAK' | 'PEAK'): TariffConditions =>
    hours === 'CONTRACT'
      ? { contractTimeBand: band }
      : { timeWindows: band === 'PEAK' ? hours.peak : hours.offPeak };
  const on = (value: string) => ({ ...during('PEAK'), calendarValue: { calendarId, value } });
  return (id, conditions) => [
    element(`${id}-off-peak`, offPeak, { ...conditions, ...during('OFF_PEAK') }),
    element(`${id}-peak`, peak, { ...conditions, ...on('NORMAL') }),
    element(`${id}-peak-day-peak`, price(peakDays.priceField), { ...conditions, ...on('PEAK') }),
  ];
}

/** Off-peak hours of a period; `undefined` when neither the rule nor the caller knows whose they are. */
function hoursOf(
  { offPeak, path }: OfferRule,
  period: Period,
  { offPeakHours }: RuleOptions,
): 'CONTRACT' | OfferHours | undefined {
  const at = `${path}/off_peak`;
  switch (offPeak?.source) {
    case undefined:
      return offPeakHours;
    case 'METER_BY_DEFAULT':
      return offPeakHours ?? 'CONTRACT';
    case 'METER':
      if (offPeakHours !== undefined && offPeakHours !== 'CONTRACT') {
        fail(CONTRADICTED, 'offPeakHours gives hours to an offer that follows the meter.', at);
      }
      return 'CONTRACT';
    case 'OFFER': {
      const windows = offPeak.hours[period] ?? offPeak.hours.all_year;
      const hours = offerHours(Array.isArray(windows) ? windows.map(readWindow) : undefined);
      if (hours === undefined) {
        fail(MALFORMED, `off_peak gives no valid hours for ${period}.`, at);
      }
      if (offPeakHours !== undefined && JSON.stringify(offPeakHours) !== JSON.stringify(hours)) {
        fail(CONTRADICTED, 'offPeakHours differs from the hours the rule gives.', at);
      }
      return hours;
    }
    default:
      return fail(UNSUPPORTED, `The hours_source ${offPeak!.source} is not known.`, at);
  }
}

/** EDF's Option Flex: the rule names the prices of each day type, so no price has to be guessed. */
function dayTypeElements(
  rule: OfferRule,
  { price_fields: fields, calendar }: Json,
  price: PriceReader,
): TariffElement[] {
  const at = `${rule.path}/day_types`;
  const types = isRecord(fields) ? fields : {};
  const isKnown =
    calendar === '/api/zen-flex/days' &&
    Object.keys(types).length === ZEN_FLEX.values.length &&
    ZEN_FLEX.values.every((type) => isRecord(types[type]));
  if (!isKnown || (rule.seasons ?? rule.reducedDays ?? rule.peakDays)) {
    fail(UNSUPPORTED, 'The rule has day types other than those of Option Flex.', at);
  }
  const hours = rule.offPeak?.source === 'OFFER' ? hoursOf(rule, 'all_year', {}) : undefined;
  if (hours === undefined || hours === 'CONTRACT') {
    fail(UNSUPPORTED, 'The rule has day types without hours of the offer.', at);
  }
  return ZEN_FLEX.values.flatMap((value) => {
    const names = types[value] as Json;
    const calendarValue = { calendarId: ZEN_FLEX.calendarId, value };
    return [
      element(`energy-${value.toLowerCase()}-off-peak`, price(String(names.off_peak)), {
        calendarValue,
        timeWindows: hours.offPeak,
      }),
      element(`energy-${value.toLowerCase()}-peak`, price(String(names.peak)), {
        calendarValue,
        timeWindows: hours.peak,
      }),
    ];
  });
}

/**
 * EJP: a peak price from 07:00 to 01:00 the next day, on announced days of the season. Only those
 * hours of the season read the calendar: no list names a summer day. The hour after midnight belongs
 * to the day before, so its season is one day late (docs/research/edf-ejp.md).
 */
function ejpElements(rule: OfferRule, offer: OfferIdentity, price: PriceReader): TariffElement[] {
  const { peakDays } = rule;
  const { hours } = (rule.source.peak_days ?? {}) as Json;
  const { start, end, ends_next_day: endsNextDay } = isRecord(hours) ? hours : {};
  if (
    peakDays?.appliesTo !== 'TIME_RANGE' ||
    peakDays.priceField !== 'ejp_peak' ||
    peakDays.period === undefined ||
    start !== '07:00' ||
    end !== '01:00' ||
    endsNextDay !== true ||
    (rule.seasons ?? rule.reducedDays ?? rule.offPeak) !== undefined
  ) {
    fail(
      UNSUPPORTED,
      'The rule is not that of EJP: a peak price from 07:00 to 01:00 the next day, in a season.',
      rule.path,
    );
  }
  const { calendarId } = peakDayCalendar(rule, peakDays, offer.providerId);
  const { from, to } = peakDays.period;
  const normal = price('ejp_normal');
  const peak = price(peakDays.priceField);
  const parts = [
    { name: 'day', window: { start: '07:00', end: '24:00' }, season: { from, to } },
    {
      name: 'after-midnight',
      window: { start: '00:00', end: '01:00' },
      season: { from: dayAfter(from), to: dayAfter(to) },
    },
  ];
  return [
    element('energy-night', normal, { timeWindows: [{ start: '01:00', end: '07:00' }] }),
    ...parts.flatMap(({ name, window, season }) => {
      const on = (value: string) => ({
        calendarValue: { calendarId, value },
        yearlyPeriods: [season],
        timeWindows: [window],
      });
      return [
        element(`energy-off-season-${name}`, normal, {
          yearlyPeriods: [{ from: season.to, to: season.from }],
          timeWindows: [window],
        }),
        element(`energy-normal-day-${name}`, normal, on('NORMAL')),
        element(`energy-peak-day-${name}`, peak, on('PEAK')),
      ];
    }),
  ];
}

/** What a rule leaves unsaid, once its elements are built, and what the caller settled. */
export function ruleFindings(
  rule: OfferRule,
  offer: OfferIdentity,
  elements: readonly TariffElement[],
  options: RuleOptions,
): readonly (RuleFinding & { readonly path: string })[] {
  const findings: RuleFinding[] = [];
  const { weekendPricesOnHolidays, offPeakHours } = options;
  if (rule.reducedDays !== undefined) {
    const { publicHolidays } = rule.reducedDays;
    if (publicHolidays === undefined) {
      findings.push(
        weekendPricesOnHolidays === undefined
          ? {
              code: 'WEEKEND_SCOPE_NOT_STATED',
              category: 'MISSING_DATA',
              detail:
                'The rule does not say whether the reduced price also applies on public holidays; ' +
                'the plan prices them like any other day.',
            }
          : {
              code: 'WEEKEND_SCOPE_FROM_CALLER',
              category: 'ASSUMPTION',
              detail:
                'The caller, not the rule, states that the reduced price ' +
                `${weekendPricesOnHolidays ? 'applies' : 'does not apply'} on public holidays.`,
            },
      );
    } else if (
      weekendPricesOnHolidays !== undefined &&
      weekendPricesOnHolidays !== publicHolidays
    ) {
      fail(
        CONTRADICTED,
        'weekendScope contradicts what the rule says of public holidays.',
        `${rule.path}/reduced_days/public_holidays`,
      );
    }
  }
  if (rule.reducedDays !== undefined && rule.reducedDays.chosen.length > 0) {
    findings.push({
      code: 'CONTRACT_OPTION',
      category: 'ASSUMPTION',
      detail:
        'The customer chooses one weekday at the reduced price; supply it with ' +
        `Contract.parameters.options.${CHOSEN_DAY}.`,
    });
  }
  const source = rule.offPeak?.source;
  if (rule.offPeak !== undefined && (source === undefined || source === 'METER_BY_DEFAULT')) {
    if (offPeakHours !== undefined) {
      findings.push({
        code: 'OFF_PEAK_HOURS_FROM_CALLER',
        category: 'ASSUMPTION',
        detail: 'The caller, not the rule, states which off-peak hours the offer follows.',
      });
    }
  }
  if (elements.some(({ conditions }) => conditions?.contractTimeBand !== undefined)) {
    findings.push(CONTRACT_HOURS);
    if (source === undefined && offPeakHours === undefined) {
      findings.push({
        code: 'OFF_PEAK_HOURS_NOT_STATED',
        category: 'MISSING_DATA',
        detail:
          'The rule does not say whose off-peak hours the offer follows; the plan applies those ' +
          'of the contract every day, unless the import option offPeakHours states them.',
      });
    }
  }
  if (rule.dayTypes !== undefined && rule.dayTypes.bonus_discount_included !== true) {
    findings.push({
      code: 'BONUS_DAY_REWARD_NOT_STATED',
      category: 'MISSING_DATA',
      detail: 'The rule prices a "Bonus" day as an "Éco" day, and does not state its discount.',
    });
  }
  if (rule.peakDays !== undefined && !calendarIsKnown(rule.peakDays, offer)) {
    findings.push({
      code: 'PEAK_DAYS_NOT_PUBLISHED',
      category: 'ASSUMPTION',
      detail:
        'This importer knows no published list of the peak days; supply them as observations of the ' +
        `calendar ${peakDayCalendar(rule, rule.peakDays, offer.providerId).calendarId}. A day without one is a gap.`,
    });
  }
  return [
    ...findings.map((finding) => ({ ...finding, path: rule.path })),
    ...rule.unknownMembers.map((path) => ({
      code: 'UNKNOWN_RULE_MEMBER',
      category: 'UNMAPPED_FIELD' as const,
      path,
      detail:
        'The rule has a member this importer does not read; it may change when a price applies.',
    })),
  ];
}

function calendarIsKnown({ calendar }: PeakDays, { providerId }: OfferIdentity): boolean {
  return providerId === EDF && calendar === EDF_EJP_DAYS;
}

/** Whether the documents of a rule were all read after a version stopped: nobody checked it then. */
export function isUnverifiedFor(rule: OfferRule, effective: { readonly to?: LocalDate }): boolean {
  const read = (Array.isArray(rule.source.sources) ? rule.source.sources : []).flatMap(
    (source: unknown) =>
      isRecord(source) && typeof source.source_read_on === 'string' ? [source.source_read_on] : [],
  );
  const { to } = effective;
  return read.length === 0 || (to !== undefined && read.every((day) => day >= to));
}

const MEMBERS = {
  rule: [
    'provider_id',
    'offer_type',
    'name',
    'valid_from',
    'valid_to',
    'seasons',
    'reduced_days',
    'off_peak',
    'day_types',
    'peak_days',
    'sources',
  ],
  seasons: SEASONS,
  reduced_days: ['weekdays', 'public_holidays', 'chosen_weekday_options', 'price_fields'],
  off_peak: ['hours_source', 'all_year', ...SEASONS],
  day_types: ['calendar', 'price_fields', 'bonus_discount_included'],
  peak_days: [
    'applies_to',
    'hours',
    'price_field',
    'period',
    'max_per_year',
    'max_consecutive',
    'calendar',
  ],
} as const;

function readRule(rule: Json, path: string): OfferRule {
  const unknownMembers: string[] = [];
  const note = (value: Json, known: readonly string[], at: string) => {
    for (const [member, content] of Object.entries(value)) {
      if (isStated(content) && !known.includes(member)) {
        unknownMembers.push(at + jsonPointer(member));
      }
    }
  };
  const block = (name: Exclude<keyof typeof MEMBERS, 'rule'>): Json | undefined => {
    const value = rule[name];
    if (!isStated(value)) return undefined;
    if (!isRecord(value)) fail(MALFORMED, `${name} is not an object.`, `${path}/${name}`);
    note(value, MEMBERS[name], `${path}/${name}`);
    return value;
  };
  note(rule, MEMBERS.rule, path);
  const seasons = block('seasons');
  const reducedDays = block('reduced_days');
  const offPeak = block('off_peak');
  const peakDays = block('peak_days');
  const to = dateOf(rule.valid_to, `${path}/valid_to`);
  return {
    name: rule.name as string,
    path,
    source: rule,
    from: dateOf(rule.valid_from, `${path}/valid_from`)?.toString(),
    to: to?.add({ days: 1 }).toString(),
    seasons: seasons && readSeasons(seasons, `${path}/seasons`),
    reducedDays: reducedDays && readReducedDays(reducedDays, `${path}/reduced_days`),
    offPeak: offPeak && {
      source: isStated(offPeak.hours_source) ? String(offPeak.hours_source) : undefined,
      hours: offPeak,
    },
    dayTypes: block('day_types'),
    peakDays: peakDays && readPeakDays(peakDays, `${path}/peak_days`),
    unknownMembers,
  };
}

/** The two seasons, which must share the year: a day in none or in both would have no single price. */
function readSeasons(seasons: Json, path: string): Readonly<Record<Season, YearlyPeriod>> {
  const [winter, summer] = SEASONS.map((season) => readPeriod(seasons[season], path));
  if (winter!.from !== summer!.to || winter!.to !== summer!.from) {
    fail(MALFORMED, 'The seasons leave out or repeat some days of the year.', path);
  }
  return { winter: winter!, summer: summer! };
}

/** A period whose last day is included upstream, and excluded here. */
function readPeriod(period: unknown, path: string): YearlyPeriod {
  const { from, to } = isRecord(period) ? period : {};
  const [first, last] = [from, to].map((day) => dateOf(`2024-${String(day)}`, path)!);
  return { from: monthDay(first!), to: monthDay(last!.add({ days: 1 })) };
}

/** The day after a day of the year, in a leap year. */
function dayAfter(day: string): string {
  return monthDay(Temporal.PlainDate.from(`2024-${day}`).add({ days: 1 }));
}

function monthDay(date: Temporal.PlainDate): string {
  return date.toString().slice(5);
}

function readReducedDays(value: Json, path: string): ReducedDays {
  const { weekdays, public_holidays: holidays, chosen_weekday_options: options } = value;
  const chosen = options ?? [];
  if (
    !isDayList(weekdays) ||
    weekdays.length === 0 ||
    !isDayList(chosen) ||
    chosen.some((day) => weekdays.includes(day)) ||
    (isStated(holidays) && typeof holidays !== 'boolean') ||
    !isRecord(value.price_fields)
  ) {
    fail(MALFORMED, 'reduced_days does not say which days have which price.', path);
  }
  return {
    weekdays,
    chosen,
    publicHolidays: typeof holidays === 'boolean' ? holidays : undefined,
    priceFields: value.price_fields,
  };
}

function readPeakDays(value: Json, path: string): PeakDays {
  const { applies_to: appliesTo, price_field: priceField, calendar } = value;
  if (typeof priceField !== 'string') {
    fail(MALFORMED, 'peak_days names no price.', `${path}/price_field`);
  }
  if (
    (appliesTo !== 'PEAK_HOURS' && appliesTo !== 'TIME_RANGE') ||
    (appliesTo === 'PEAK_HOURS' && isStated(value.hours))
  ) {
    fail(UNSUPPORTED, 'The hours of the peak days are not known.', path);
  }
  // No rule limits these days to a part of the year yet, and pricing them all year would be wrong.
  if (appliesTo === 'PEAK_HOURS' && isStated(value.period)) {
    fail(UNSUPPORTED, 'Peak days limited to a part of the year are not read.', `${path}/period`);
  }
  return {
    appliesTo,
    priceField,
    calendar: isStated(calendar) ? String(calendar) : undefined,
    period: isStated(value.period) ? readPeriod(value.period, `${path}/period`) : undefined,
  };
}

function readWindow(window: unknown): unknown {
  const [start, end, ...rest] = String(window).split('-');
  return rest.length === 0 ? { start, end } : undefined;
}

function dateOf(value: unknown, path: string): Temporal.PlainDate | undefined {
  if (!isStated(value)) return undefined;
  try {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return Temporal.PlainDate.from(value, { overflow: 'reject' });
    }
  } catch {
    // Not a day of the calendar: reported below.
  }
  return fail(MALFORMED, `${JSON.stringify(value)} is not a date.`, path);
}

function isDayList(value: unknown): value is readonly DayOfWeek[] {
  return (
    Array.isArray(value) &&
    new Set(value).size === value.length &&
    value.every((day) => (DAYS as readonly unknown[]).includes(day))
  );
}

function isStated(value: unknown): boolean {
  return value !== null && value !== undefined;
}

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
