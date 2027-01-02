import { Decimal } from 'decimal.js';
import type { ConversionFinding } from '../../domain/conversion-report.ts';
import type { DecimalString, TimeWindow, YearlyPeriod } from '../../domain/pivot-common.ts';
import type {
  CalendarReference,
  DayOfWeek,
  TariffConditions,
  TariffElement,
} from '../../domain/tariff-plan.ts';

import type { OfferHours } from './off-peak-hours.ts';

/**
 * When each price of a MyElectricalData row applies, for an offer without an
 * entry in `offer_rules` (offer-rules.ts). The rows hold prices only: the days, seasons and hours below come from the code and documents
 * of MyElectricalData or from the regulated tariff the offer type names, and
 * every one of them is reported. See docs/sources/myelectricaldata.md.
 */
export interface OfferFamily {
  /** The price fields a row carries, all of them required. */
  readonly prices: readonly string[];
  readonly calendar?: CalendarReference;
  /** Whether some of its prices are weekend prices, which may apply on public holidays. */
  readonly hasWeekend?: true;
  /** Whether its off-peak hours are a rule of the offer that the caller has to state. */
  readonly hoursOfOffer?: true;
  /** The energy elements of one row, or why it does not say when its prices apply. */
  readonly elements: (
    price: (field: string) => DecimalString,
    options: RuleOptions,
  ) => readonly TariffElement[] | Refusal;
  /** What the rows leave unsaid, given whether the elements need contract hours. */
  readonly findings: (needsContractHours: boolean, options: RuleOptions) => readonly RuleFinding[];
}

/** A row whose prices have no known period, with the `MISSING_DATA` code and field to report. */
interface Refusal {
  readonly refusal: string;
  readonly field: string;
  readonly detail: string;
}

/** What the caller or the rest of the answer says of the offer and the rows do not. */
export interface RuleOptions {
  /** Whose hours an offer with hours of its own follows; undefined when unknown. */
  readonly offPeakHours?: 'CONTRACT' | OfferHours | undefined;
  /** Whether the weekend prices apply on public holidays; undefined when unknown. */
  readonly weekendPricesOnHolidays?: boolean;
  /** Whether the answer states the Tempo hours, equal to those applied here. */
  readonly tempoHoursStated?: boolean;
}

export type RuleFinding = Pick<ConversionFinding, 'code' | 'category' | 'detail'>;

const NIGHT_AND_EVENING = (morning: string, evening: string): readonly TimeWindow[] => [
  { start: '00:00', end: morning },
  { start: evening, end: '24:00' },
];

const WEEKDAYS: readonly DayOfWeek[] = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'];
const WEEKEND: readonly DayOfWeek[] = ['SATURDAY', 'SUNDAY'];

const SEASONS: Readonly<Record<'winter' | 'summer', YearlyPeriod>> = {
  winter: { from: '11-01', to: '04-01' },
  summer: { from: '04-01', to: '11-01' },
};

const TEMPO: CalendarReference = {
  calendarId: 'FR_TEMPO',
  dayStartsAt: '06:00',
  values: ['BLUE', 'WHITE', 'RED'],
};
export const EJP: CalendarReference = {
  calendarId: 'FR_EJP',
  dayStartsAt: '07:00',
  values: ['NORMAL', 'PEAK'],
};
export const ZEN_FLEX: CalendarReference = {
  calendarId: 'FR_ZEN_FLEX',
  dayStartsAt: '00:00',
  values: ['ECO', 'SOBRIETE', 'BONUS'],
};

export const CONTRACT_HOURS: RuleFinding = {
  code: 'CONTRACT_TIME_BANDS',
  category: 'ASSUMPTION',
  detail:
    'Peak and off-peak hours depend on the delivery point; supply them with ' +
    'Contract.parameters.offPeakWindows.',
};
const contractHours = (needed: boolean) => (needed ? [CONTRACT_HOURS] : []);

/** Without the caller's word, a loss: many offers do not price a public holiday as a weekday. */
const weekendFindings = ({ weekendPricesOnHolidays }: RuleOptions): readonly RuleFinding[] => [
  {
    code: 'WEEKEND_DAYS_FROM_FORMAT',
    category: 'ASSUMPTION',
    detail:
      'The rows state no days; MyElectricalData applies the weekend prices on Saturday and Sunday.',
  },
  weekendPricesOnHolidays === undefined
    ? {
        code: 'WEEKEND_SCOPE_NOT_STATED',
        category: 'MISSING_DATA',
        detail:
          'The rows do not say whether the weekend prices also apply on public holidays or on a ' +
          'weekday the customer chooses; the plan applies them on Saturday and Sunday only.',
      }
    : {
        code: 'WEEKEND_SCOPE_FROM_CALLER',
        category: 'ASSUMPTION',
        detail:
          'The caller, not the rows, states that the weekend prices apply on Saturday and Sunday' +
          `${weekendPricesOnHolidays ? ', on public holidays' : ''} and on no other day.`,
      },
];

/**
 * Weekday and weekend elements. When the weekend prices also apply on public
 * holidays, a third set prices the holidays that fall on a weekday, and the
 * weekday set leaves them out: the elements stay exclusive.
 */
const weekdayAndWeekend = (
  { weekendPricesOnHolidays }: RuleOptions,
  weekday: (id: string, conditions: TariffConditions) => readonly TariffElement[],
  weekend: (id: string, conditions: TariffConditions) => readonly TariffElement[],
): TariffElement[] => [
  ...weekday('energy-weekday', {
    daysOfWeek: WEEKDAYS,
    ...(weekendPricesOnHolidays ? { publicHoliday: 'NOT_HOLIDAY' } : {}),
  }),
  ...weekend('energy-weekend', { daysOfWeek: WEEKEND }),
  ...(weekendPricesOnHolidays
    ? weekend('energy-holiday', { daysOfWeek: WEEKDAYS, publicHoliday: 'HOLIDAY' })
    : []),
];

export function element(
  id: string,
  price: DecimalString,
  conditions?: TariffConditions,
): TariffElement {
  return {
    id,
    ...(conditions === undefined ? {} : { conditions }),
    priceComponents: [{ dimension: 'ENERGY', price }],
  };
}

/** Off-peak and peak elements; a single one when both prices are the same. */
export function byHours(
  id: string,
  offPeak: DecimalString,
  peak: DecimalString,
  conditions: TariffConditions,
  hours: 'CONTRACT' | OfferHours = 'CONTRACT',
): TariffElement[] {
  const during = (band: 'OFF_PEAK' | 'PEAK'): TariffConditions => ({
    ...conditions,
    ...(hours === 'CONTRACT'
      ? { contractTimeBand: band }
      : { timeWindows: band === 'PEAK' ? hours.peak : hours.offPeak }),
  });
  return offPeak === peak
    ? [element(id, peak, conditions)]
    : [
        element(`${id}-off-peak`, offPeak, during('OFF_PEAK')),
        element(`${id}-peak`, peak, during('PEAK')),
      ];
}

const HOURLY_WEEKEND_PRICES = ['hc_price', 'hp_price', 'hc_price_weekend', 'hp_price_weekend'];

function hourlyWeekend(
  price: (field: string) => DecimalString,
  hours: 'CONTRACT' | OfferHours,
  options: RuleOptions,
): TariffElement[] {
  return weekdayAndWeekend(
    options,
    (id, on) => byHours(id, price('hc_price'), price('hp_price'), on, hours),
    (id, on) => byHours(id, price('hc_price_weekend'), price('hp_price_weekend'), on, hours),
  );
}

const HOURLY_WEEKEND: OfferFamily = {
  prices: HOURLY_WEEKEND_PRICES,
  hasWeekend: true,
  elements: (price, options) => hourlyWeekend(price, 'CONTRACT', options),
  findings: (needed, options) => [...weekendFindings(options), ...contractHours(needed)],
};

/** One type for offers off-peak at hours of their own and for offers that follow the meter. */
const NIGHT_WEEKEND: OfferFamily = {
  prices: HOURLY_WEEKEND_PRICES,
  hasWeekend: true,
  hoursOfOffer: true,
  elements: (price, options) =>
    options.offPeakHours === undefined
      ? {
          refusal: 'OFFER_HOURS_NOT_STATED',
          field: 'offer_type',
          detail:
            'Some offers of this type have off-peak hours of their own and others follow the ' +
            'meter, and the row does not say which; state it with the import option offPeakHours.',
        }
      : hourlyWeekend(price, options.offPeakHours, options),
  findings: (needed, options) => [
    ...weekendFindings(options),
    {
      code: 'OFF_PEAK_HOURS_FROM_CALLER',
      category: 'ASSUMPTION',
      detail: 'The caller, not the rows, states which off-peak hours the offer follows.',
    },
    ...contractHours(needed),
  ],
};

const SEASON_PRICES = [
  'hc_price_winter',
  'hp_price_winter',
  'hc_price_summer',
  'hp_price_summer',
] as const;

/** The families of the catalogue, by `offer_type`. */
const FAMILIES: ReadonlyMap<string, OfferFamily> = new Map<string, OfferFamily>([
  [
    'BASE',
    {
      prices: ['base_price'],
      elements: (price) => [element('energy', price('base_price'))],
      findings: () => [],
    },
  ],
  [
    'HC_HP',
    {
      prices: ['hc_price', 'hp_price'],
      elements: (price) => [
        element('energy-off-peak', price('hc_price'), { contractTimeBand: 'OFF_PEAK' }),
        element('energy-peak', price('hp_price'), { contractTimeBand: 'PEAK' }),
      ],
      findings: contractHours,
    },
  ],
  [
    'TEMPO',
    {
      prices: TEMPO.values.flatMap((colour) =>
        ['hc', 'hp'].map((band) => `tempo_${colour.toLowerCase()}_${band}`),
      ),
      calendar: TEMPO,
      elements: (price) =>
        TEMPO.values.flatMap((value) => {
          const colour = value.toLowerCase();
          const calendarValue = { calendarId: TEMPO.calendarId, value };
          return [
            element(`energy-${colour}-off-peak`, price(`tempo_${colour}_hc`), {
              calendarValue,
              timeWindows: NIGHT_AND_EVENING('06:00', '22:00'),
            }),
            element(`energy-${colour}-peak`, price(`tempo_${colour}_hp`), {
              calendarValue,
              timeWindows: [{ start: '06:00', end: '22:00' }],
            }),
          ];
        }),
      findings: (_, { tempoHoursStated }) =>
        tempoHoursStated
          ? []
          : [
              {
                code: 'TEMPO_HOURS_FROM_FORMAT',
                category: 'ASSUMPTION',
                detail:
                  'The answer states no Tempo hours; MyElectricalData prices off-peak from 22:00 to ' +
                  '06:00 and starts the Tempo day at 06:00.',
              },
            ],
    },
  ],
  [
    'BASE_WEEKEND',
    {
      prices: ['base_price', 'base_price_weekend'],
      hasWeekend: true,
      elements: (price, options) =>
        weekdayAndWeekend(
          options,
          (id, on) => [element(id, price('base_price'), on)],
          (id, on) => [element(id, price('base_price_weekend'), on)],
        ),
      findings: (_, options) => weekendFindings(options),
    },
  ],
  ['HC_WEEKEND', HOURLY_WEEKEND],
  ['HC_NUIT_WEEKEND', NIGHT_WEEKEND],
  [
    'SEASONAL',
    {
      prices: SEASON_PRICES,
      elements: (price) =>
        (['winter', 'summer'] as const).flatMap((season) =>
          byHours(`energy-${season}`, price(`hc_price_${season}`), price(`hp_price_${season}`), {
            yearlyPeriods: [SEASONS[season]],
          }),
        ),
      findings: (needed) => [
        {
          code: 'SEASON_DATES_FROM_FORMAT',
          category: 'ASSUMPTION',
          detail:
            'The rows state no season dates; MyElectricalData applies the winter prices from ' +
            'November to March and the summer prices from April to October.',
        },
        ...contractHours(needed),
        ...(needed
          ? [
              {
                code: 'SEASONAL_HOURS_NOT_STATED',
                category: 'MISSING_DATA' as const,
                detail:
                  'The rows do not say whether the offer sets its own off-peak hours, which may ' +
                  'differ by season, on weekends or on public holidays; the plan applies the ' +
                  'same contract hours every day.',
              },
            ]
          : []),
      ],
    },
  ],
  [
    'EJP',
    {
      prices: ['ejp_normal', 'ejp_peak'],
      calendar: EJP,
      elements: (price) => {
        const day = (value: string) => ({ calendarId: EJP.calendarId, value });
        return [
          element('energy-normal-day', price('ejp_normal'), { calendarValue: day('NORMAL') }),
          element('energy-peak-day-off-peak', price('ejp_normal'), {
            calendarValue: day('PEAK'),
            timeWindows: [{ start: '01:00', end: '07:00' }],
          }),
          element('energy-peak-day-peak', price('ejp_peak'), {
            calendarValue: day('PEAK'),
            timeWindows: NIGHT_AND_EVENING('01:00', '07:00'),
          }),
        ];
      },
      findings: () => [
        {
          code: 'EJP_HOURS_FROM_REGULATED_TARIFF',
          category: 'ASSUMPTION',
          detail:
            'The rows state no EJP hours; the regulated tariff this offer type names applies ' +
            'the peak price from 07:00 to 01:00 the next day.',
        },
      ],
    },
  ],
]);

/** EDF's day-type option, whose two sets of prices the catalogue files under season names. */
const ZEN_FLEX_FAMILY: OfferFamily = {
  prices: SEASON_PRICES,
  calendar: ZEN_FLEX,
  elements: (price) => {
    // Which season name holds which set depends on where the row comes from;
    // the dearer peak price is that of the "Sobriété" days, as upstream reads it.
    const order = new Decimal(price('hp_price_winter')).comparedTo(price('hp_price_summer'));
    if (order === 0) {
      return {
        refusal: 'AMBIGUOUS_DAY_TYPES',
        field: 'hp_price_winter',
        detail:
          'Both sets of prices have the same peak price, so nothing tells the "Sobriété" days.',
      };
    }
    const [sobriety, eco] = order > 0 ? ['winter', 'summer'] : ['summer', 'winter'];
    return ZEN_FLEX.values.flatMap((value) => {
      const season = value === 'SOBRIETE' ? sobriety : eco;
      const calendarValue = { calendarId: ZEN_FLEX.calendarId, value };
      return [
        element(`energy-${value.toLowerCase()}-off-peak`, price(`hc_price_${season}`), {
          calendarValue,
          timeWindows: [...NIGHT_AND_EVENING('08:00', '20:00'), { start: '13:00', end: '18:00' }],
        }),
        element(`energy-${value.toLowerCase()}-peak`, price(`hp_price_${season}`), {
          calendarValue,
          timeWindows: [
            { start: '08:00', end: '13:00' },
            { start: '18:00', end: '20:00' },
          ],
        }),
      ];
    });
  },
  findings: () => [
    {
      code: 'ZEN_FLEX_DAYS_FROM_FORMAT',
      category: 'ASSUMPTION',
      detail:
        'The rows file the prices of the day types under season names; like MyElectricalData, ' +
        'the dearer set is read as that of the "Sobriété" days, with peak hours from 08:00 to ' +
        '13:00 and from 18:00 to 20:00 every day.',
    },
    {
      code: 'BONUS_DAY_REWARD_NOT_STATED',
      category: 'MISSING_DATA',
      detail:
        'The rows do not state what a "Bonus" day gives; like MyElectricalData, the plan prices ' +
        'it as an "Éco" day.',
    },
  ],
};

/** The family of an offer, or undefined for an `offer_type` this importer does not know. */
export function offerFamily(offerType: string, name: string): OfferFamily | undefined {
  // The catalogue files this option under SEASONAL; upstream knows it by its name.
  const isZenFlex =
    offerType === 'ZEN_FLEX' ||
    (offerType === 'SEASONAL' && name.toUpperCase().includes('OPTION FLEX'));
  return isZenFlex ? ZEN_FLEX_FAMILY : FAMILIES.get(offerType);
}
