import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { energyCost } from '../../examples/consumption-cost/consumption-cost.ts';
import { costOf, type CostRequest } from '../../examples/consumption-cost/input.ts';
import type { ResolvedScheduleDocument, ScheduleInterval } from '../../src/index.ts';
import { repositoryRoot } from '../support/fixtures.ts';

const folder = join(repositoryRoot, 'examples/consumption-cost/cases');
const names = readdirSync(folder).filter((name) => name.endsWith('.json'));

interface CostCase extends CostRequest {
  readonly expect:
    | {
        readonly status: 'CALCULATED';
        readonly lines: readonly { readonly versionIds: readonly string[] }[];
      }
    | { readonly status: 'REFUSED' };
}

const path = (name: string) => join(folder, name);

describe('language-independent cases', () => {
  test('are found', () => expect(names.length).toBeGreaterThan(0));

  test.each(names)('%s', (name) => {
    const document = JSON.parse(readFileSync(path(name), 'utf8')) as CostCase;
    const cost = costOf({
      ...document,
      plan: path(document.plan),
      ...(document.contract === undefined ? {} : { contract: path(document.contract) }),
      ...(document.calendars === undefined ? {} : { calendars: document.calendars.map(path) }),
    });

    if (document.expect.status === 'REFUSED') {
      expect(cost.status).toBe('REFUSED');
      const spans =
        cost.status === 'REFUSED'
          ? cost.findings.map(({ code, start, end }) => ({ code, start, end }))
          : [];
      const sameInstant = (finding: {
        code: string;
        start?: string | undefined;
        end?: string | undefined;
      }) => ({
        code: finding.code,
        start: Temporal.Instant.from(finding.start!).toString(),
        end: Temporal.Instant.from(finding.end!).toString(),
      });
      const expected = (document.expect as unknown as { findings: typeof spans }).findings;
      expect(spans.map(sameInstant)).toEqual(expected.map(sameInstant));
      return;
    }
    expect(cost).toMatchObject({
      ...document.expect,
      covers: 'ENERGY_CHARGE_ONLY',
      lines: document.expect.lines.map(({ versionIds, ...line }, index) => ({
        ...line,
        ...document.measurements[index],
        versions: versionIds.map((versionId) => ({ versionId })),
      })),
    });
  });
});

const day = {
  start: '2026-07-01T00:00:00+02:00[Europe/Paris]',
  end: '2026-07-02T00:00:00+02:00[Europe/Paris]',
};
const noon = '2026-07-01T12:00:00+02:00';
const measured = [
  { start: '2026-07-01T00:00:00+02:00', end: '2026-07-02T00:00:00+02:00', quantityKwh: '10' },
];

const interval = (overrides: Partial<ScheduleInterval> = {}): ScheduleInterval => ({
  date: '2026-07-01',
  startTime: '00:00',
  endTime: '24:00',
  ...day,
  pricePerKwh: '0.2000',
  versionId: 'v1',
  contributions: [{ groupId: 'energy', elementId: 'flat', price: '0.2000' }],
  ...overrides,
});

const schedule = (overrides: Partial<ResolvedScheduleDocument> = {}): ResolvedScheduleDocument => ({
  specVersion: '0.1',
  tariffId: 'plan',
  currency: 'EUR',
  timeZone: 'Europe/Paris',
  priceBasis: 'TAX_EXCLUDED',
  period: day,
  intervals: [interval()],
  versionIds: ['v1'],
  subscriptions: [],
  gaps: [],
  ...overrides,
});

const codes = (...args: Parameters<typeof energyCost>) => {
  const cost = energyCost(...args);
  return cost.status === 'REFUSED' ? cost.findings.map(({ code }) => code) : cost.total;
};

describe('energyCost', () => {
  test('keeps the fixed charges apart from the total', () => {
    const subscription = {
      versionId: 'v1',
      groupId: 'subscription',
      elementId: 'subscription',
      price: '15',
      period: 'MONTH',
      ...day,
    } as const;
    const cost = energyCost(
      schedule({ subscriptions: [subscription], priceScope: ['SUPPLY'] }),
      measured,
    );

    expect(cost).toMatchObject({
      total: '2',
      priceScope: ['SUPPLY'],
      priceBasis: 'TAX_EXCLUDED',
      notIncluded: { subscriptions: [subscription] },
    });
  });

  test.each(['PROVISIONAL', 'FORECAST'] as const)('refuses a %s price', (priceStatus) => {
    expect(codes(schedule({ intervals: [interval({ priceStatus })] }), measured)).toEqual([
      'PRICE_NOT_CONFIRMED',
    ]);
  });

  test('refuses a schedule of injected energy', () => {
    expect(codes(schedule({ dimension: 'FEED_IN_ENERGY' }), measured)).toEqual([
      'SCHEDULE_UNSUPPORTED',
    ]);
  });

  test('refuses a span that the schedule leaves out', () => {
    expect(codes(schedule({ intervals: [interval({ end: noon })] }), measured)).toEqual([
      'PRICE_MISSING',
    ]);
  });

  test('accepts one reading over intervals with equal prices, and names every source', () => {
    const calendarValue = (value: string) => ({
      calendar: 'FR_TEMPO',
      calendarDay: '2026-07-01',
      value,
    });
    const snapshotId = 'sha256:0';
    const cost = energyCost(
      schedule({
        intervals: [
          interval({ end: noon, calendarValue: calendarValue('BLUE') }),
          interval({
            start: noon,
            pricePerKwh: '0.2',
            calendarValue: calendarValue('WHITE'),
            contributions: [
              { groupId: 'energy', elementId: 'flat', price: '0.15' },
              {
                groupId: 'energy',
                elementId: 'network',
                price: '0.05',
                tariffId: 'network',
                versionId: 'n1',
                indexValues: [{ indexId: 'i', value: '50', snapshotId }],
              },
            ],
          }),
        ],
      }),
      measured,
    );

    expect(cost).toMatchObject({
      total: '2',
      lines: [
        {
          versions: [
            { tariffId: 'plan', versionId: 'v1' },
            { tariffId: 'network', versionId: 'n1' },
          ],
          calendarValues: [{ value: 'BLUE' }, { value: 'WHITE' }],
          priceIndexSnapshotIds: [snapshotId],
        },
      ],
    });
  });

  test('takes the measurements in any order', () => {
    const halves = [
      { start: noon, end: measured[0]!.end, quantityKwh: '4' },
      { start: measured[0]!.start, end: noon, quantityKwh: '6' },
    ];

    expect(codes(schedule(), halves)).toBe('2');
  });

  test.each([
    ['a number', { quantityKwh: 10 as unknown as string }],
    ['an exponent', { quantityKwh: '1e3' }],
    ['more digits than accepted', { quantityKwh: '0.1234567890123456' }],
    ['a bound without an offset', { start: '2026-07-01T00:00:00' }],
    ['a date that does not exist', { end: '2026-02-30T00:00:00Z' }],
    ['an end before its start', { end: '2026-06-01T00:00:00Z' }],
  ])('refuses a measurement with %s', (_, change) => {
    expect(codes(schedule(), [{ ...measured[0]!, ...change }])).toEqual(['MEASUREMENT_INVALID']);
  });

  test('refuses an overlap with an earlier, longer reading', () => {
    const inside = (from: string, to: string) => ({
      start: `2026-07-01T${from}:00+02:00`,
      end: `2026-07-01T${to}:00+02:00`,
      quantityKwh: '1',
    });

    expect(
      codes(schedule(), [...measured, inside('01:00', '02:00'), inside('03:00', '04:00')]),
    ).toEqual(['MEASUREMENT_OVERLAP', 'MEASUREMENT_OVERLAP']);
  });
});
