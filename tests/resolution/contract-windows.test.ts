import { describe, expect, test } from 'vite-plus/test';
import {
  type Contract,
  type ContractTimeWindow,
  resolvePlan,
  type TariffElement,
  type TariffPlan,
} from '../../src/index.ts';
import { overlappingWindows } from '../../src/domain/contract-windows.ts';

const element = (
  id: string,
  price: string,
  conditions?: TariffElement['conditions'],
): TariffElement => ({
  id,
  ...(conditions === undefined ? {} : { conditions }),
  priceComponents: [{ dimension: 'ENERGY', price }],
});
const plan = (elements: readonly TariffElement[], bands: readonly string[] = []): TariffPlan => ({
  specVersion: '0.1',
  id: 'example',
  name: 'example',
  currency: 'EUR',
  timeZone: 'Europe/Paris',
  priceBasis: 'TAX_INCLUDED',
  calendarReferences: [],
  ...(bands.length === 0 ? {} : { contractTimeBands: bands.map((id) => ({ id })) }),
  versions: [
    {
      id: 'v1',
      effective: { from: '2020-01-01' },
      componentGroups: [{ id: 'prices', composition: 'FIRST_MATCH', elements }],
    },
  ],
  provenance: { format: 'synthetic', sourceId: 'example', licence: 'CC0-1.0' },
});
const peakOffPeak = plan([
  element('peak', '0.25', { contractTimeBand: 'PEAK' }),
  element('off-peak', '0.15', { contractTimeBand: 'OFF_PEAK' }),
]);
const resolve = (tariffPlan: TariffPlan, parameters: Contract['parameters'], day = '2026-08-01') =>
  resolvePlan({
    plan: tariffPlan,
    contract: { specVersion: '0.1', tariffPlanId: 'example', parameters },
    observations: [],
    period: {
      fromTariffDay: day,
      toTariffDay: Temporal.PlainDate.from(day).add({ days: 1 }).toString(),
    },
  });
const prices = (result: ReturnType<typeof resolve>) =>
  result.data?.intervals.map((i) => [i.startTime, i.endTime, i.pricePerKwh]);
const window = (
  start: string,
  end: string,
  ...yearlyPeriods: NonNullable<ContractTimeWindow['yearlyPeriods']>
): ContractTimeWindow => ({
  start,
  end,
  ...(yearlyPeriods.length === 0 ? {} : { yearlyPeriods }),
});
const SUMMER = { from: '04-01', to: '11-01' };
const WINTER = { from: '11-01', to: '04-01' };

describe('overlappingWindows', () => {
  test.each<[string, ContractTimeWindow[], number[]]>([
    ['windows that only meet', [window('00:00', '06:00'), window('06:00', '24:00')], []],
    ['the end of the date', [window('00:00', '24:00'), window('23:00', '24:00')], [1]],
    ['other seasons', [window('12:00', '14:00', SUMMER), window('12:00', '14:00', WINTER)], []],
    ['a season and every date', [window('12:00', '14:00'), window('13:00', '15:00', SUMMER)], [1]],
    [
      'the one day of a leap year',
      [
        window('12:00', '14:00', { from: '02-29', to: '03-01' }),
        window('12:00', '14:00', { from: '02-01', to: '03-01' }),
      ],
      [1],
    ],
    [
      'each later window once',
      [window('00:00', '06:00'), window('05:00', '07:00'), window('05:30', '08:00')],
      [1, 2],
    ],
  ])('reports %s', (_, windows, expected) => {
    expect(overlappingWindows(windows).map((o) => o.window)).toEqual(expected);
  });
});

describe('the windows of a contract', () => {
  test('may cover a whole date, which then has no peak hour', () => {
    const allDay = { offPeakWindows: [window('00:00', '24:00')] };
    expect(prices(resolve(peakOffPeak, allDay))).toEqual([['00:00', '24:00', '0.15']]);
  });

  test('cut a date only in their season', () => {
    const atSkippedHour = {
      offPeakWindows: [window('02:30', '06:00', SUMMER), window('00:00', '07:00', WINTER)],
    };
    // 02:30 does not exist on 29 March 2026, and is not a boundary of that date.
    expect(resolve(peakOffPeak, atSkippedHour, '2026-03-29').data?.gaps).toEqual([]);
  });

  test('are refused in a season that is not one', () => {
    const wrong = { offPeakWindows: [window('00:00', '06:00', { from: '4-1', to: '11-01' })] };
    const refused = resolve(peakOffPeak, wrong);
    expect(refused.data).toBeUndefined();
    expect(refused.warnings.join()).toContain('contract off-peak window');
  });

  test('keep the bands of a plan apart', () => {
    const bands = plan(
      [
        element('a', '0.10', { namedTimeBand: 'a' }),
        element('b', '0.20', { namedTimeBand: 'b' }),
        element('rest', '0.30'),
      ],
      ['a', 'b'],
    );
    const timeBands = { a: [window('00:00', '08:00')], b: [window('06:00', '12:00')] };
    expect(prices(resolve(bands, { timeBands }))).toEqual([
      ['00:00', '08:00', '0.10'],
      ['08:00', '12:00', '0.20'],
      ['12:00', '24:00', '0.30'],
    ]);
  });

  test('are not needed on a date whose prices do not read them', () => {
    const winterPeak = plan(
      [
        element('peak', '0.40', { namedTimeBand: 'peak', yearlyPeriods: [WINTER] }),
        element('rest', '0.20'),
      ],
      ['peak'],
    );
    const timeBands = { peak: [window('18:00', '20:00', WINTER)] };
    const summer = resolve(winterPeak, { timeBands });
    expect(summer.data?.gaps).toEqual([]);
    expect(prices(summer)).toEqual([['00:00', '24:00', '0.20']]);
    expect(prices(resolve(winterPeak, { timeBands }, '2026-01-15'))).toEqual([
      ['00:00', '18:00', '0.20'],
      ['18:00', '20:00', '0.40'],
      ['20:00', '24:00', '0.20'],
    ]);
  });

  test('change with a revision on the day the clock goes back', () => {
    const winterFrom = (start: string, end: string) => ({
      offPeakWindows: [window('12:00', '14:00', SUMMER), window(start, end, WINTER)],
    });
    const summerFrom = (start: string, end: string) => ({
      offPeakWindows: [window(start, end, SUMMER), window('00:00', '06:00', WINTER)],
    });
    const day = (...revisions: NonNullable<Contract['revisions']>) =>
      resolvePlan({
        plan: peakOffPeak,
        contract: {
          specVersion: '0.1',
          tariffPlanId: 'example',
          parameters: summerFrom('02:30', '05:00'),
          revisions,
        },
        observations: [],
        period: { fromTariffDay: '2026-10-25', toTariffDay: '2026-10-26' },
      }).data!.intervals.map((i) => [i.start.slice(11, 22), i.end.slice(11, 22), i.pricePerKwh]);

    // 02:30 to 03:00 is read twice, in the season of the date.
    expect(day()).toEqual([
      ['00:00:00+02', '02:30:00+02', '0.25'],
      ['02:30:00+02', '02:00:00+01', '0.15'],
      ['02:00:00+01', '02:30:00+01', '0.25'],
      ['02:30:00+01', '05:00:00+01', '0.15'],
      ['05:00:00+01', '00:00:00+01', '0.25'],
    ]);
    // New hours from the second passage only; those of the winter are not read yet.
    expect(
      day({ from: '2026-10-25T02:00:00+01:00', parameters: summerFrom('02:00', '03:00') }),
    ).toEqual([
      ['00:00:00+02', '02:30:00+02', '0.25'],
      ['02:30:00+02', '02:00:00+01', '0.15'],
      ['02:00:00+01', '03:00:00+01', '0.15'],
      ['03:00:00+01', '00:00:00+01', '0.25'],
    ]);
    expect(
      day({ from: '2026-10-25T02:00:00+01:00', parameters: winterFrom('02:00', '03:00') }),
    ).toEqual([
      ['00:00:00+02', '02:30:00+02', '0.25'],
      ['02:30:00+02', '02:00:00+01', '0.15'],
      ['02:00:00+01', '12:00:00+01', '0.25'],
      ['12:00:00+01', '14:00:00+01', '0.15'],
      ['14:00:00+01', '00:00:00+01', '0.25'],
    ]);
  });
});
