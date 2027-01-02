import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vite-plus/test';
import { energyCost } from '../../examples/consumption-cost/consumption-cost.ts';
import { costOf, type CostRequest } from '../../examples/consumption-cost/input.ts';
import {
  readSelectraEjpHistory,
  SPEC_VERSION,
  type ResolvedScheduleDocument,
  type ScheduleInterval,
} from '../../src/index.ts';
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
    ['a negative quantity', { quantityKwh: '-1' }],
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

describe('exact amounts', () => {
  test('a price with more digits than any fixed precision is not rounded', () => {
    const price = `0.${'0'.repeat(12_000)}1`;
    const halves = [
      { ...measured[0]!, end: noon, quantityKwh: '100000' },
      { ...measured[0]!, start: noon, quantityKwh: '3' },
    ];
    const cost = energyCost(schedule({ intervals: [interval({ pricePerKwh: price })] }), halves);

    expect(cost).toMatchObject({ total: `0.${'0'.repeat(11_995)}100003` });
  });

  test('a sum keeps terms of very different sizes', () => {
    const large = `1${'0'.repeat(11_000)}`;
    const halves = [
      { ...measured[0]!, end: noon, quantityKwh: '1' },
      { ...measured[0]!, start: noon, quantityKwh: '1' },
    ];
    const intervals = [
      interval({ end: noon, pricePerKwh: large }),
      interval({ start: noon, pricePerKwh: '0.0001' }),
    ];

    expect(codes(schedule({ intervals }), halves)).toBe(`${large}.0001`);
  });

  test('negative prices are kept, and zero has no sign', () => {
    expect(codes(schedule({ intervals: [interval({ pricePerKwh: '-0.05' })] }), measured)).toBe(
      '-0.5',
    );
    expect(codes(schedule({ intervals: [interval({ pricePerKwh: '-0.00' })] }), measured)).toBe(
      '0',
    );
  });
});

describe('evidence', () => {
  const mirrorCase = JSON.parse(
    readFileSync(path('refused-mirror-not-accepted.json'), 'utf8'),
  ) as CostCase;
  const request: CostRequest = {
    plan: path(mirrorCase.plan),
    calendars: mirrorCase.calendars!.map(path),
    period: mirrorCase.period,
    measurements: mirrorCase.measurements,
  };

  test('names the mirror days left out, and the choice made', () => {
    expect(costOf(request).evidence).toMatchObject({
      acceptMirror: false,
      calendars: [{ sourceId: 'synthetic-mirror', authority: 'MIRROR' }],
      excludedDays: ['2026-07-01', '2026-07-02'].map((tariffDay) => ({
        calendar: 'SYNTHETIC_COLOURS',
        tariffDay,
        reason: 'MIRROR_NOT_ACCEPTED',
      })),
    });
    expect(costOf({ ...request, acceptMirror: true }).evidence).toMatchObject({
      acceptMirror: true,
      excludedDays: [],
    });
  });

  test('is the same on a replay, and changes with each document', () => {
    const folder = mkdtempSync(join(tmpdir(), 'oetm-cost-'));
    try {
      // A correction of the source under the same version id.
      const corrected = join(folder, 'plan.json');
      writeFileSync(corrected, readFileSync(request.plan, 'utf8').replace('0.50', '0.60'));
      const first = costOf(request).evidence;

      expect(costOf(request).evidence).toEqual(first);
      expect(costOf({ ...request, plan: corrected }).evidence.plan).not.toBe(first.plan);
      expect(costOf({ ...request, acceptMirror: true }).evidence.schedule).not.toBe(first.schedule);
      expect(
        costOf({ ...request, measurements: request.measurements.toReversed() }).evidence,
      ).toEqual(first);
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  describe('of a corrected colour', () => {
    const tempo = (name: string): CostRequest => {
      const document = JSON.parse(readFileSync(path(`${name}.json`), 'utf8')) as CostCase;
      return {
        ...document,
        plan: path(document.plan),
        calendars: document.calendars!.map(path),
      };
    };
    const before = tempo('tempo-before-correction');
    const after = tempo('tempo-colour-corrected');

    test('each line names the observation it used', () => {
      const observed = (request: CostRequest) => {
        const cost = costOf(request);
        return cost.status === 'REFUSED' ? [] : cost.lines.at(-1)!.calendarValues;
      };
      const day = {
        calendar: 'FR_TEMPO',
        calendarDay: '2026-02-17',
        sourceId: 'synthetic-tempo-authority',
        authority: 'AUTHORITATIVE',
      };

      expect(observed(before)).toEqual([
        { ...day, value: 'WHITE', retrievedAt: '2026-02-18T12:00:00+01:00' },
      ]);
      expect(observed(after)).toEqual([
        { ...day, value: 'RED', retrievedAt: '2026-02-19T12:00:00+01:00' },
      ]);
    });

    test('the two cases differ by their snapshot only', () => {
      const [first, second] = [costOf(before).evidence, costOf(after).evidence];

      expect(before.measurements).toEqual(after.measurements);
      expect(second.calendars[0]!.contentHash).not.toBe(first.calendars[0]!.contentHash);
      expect({ ...second, calendars: first.calendars, schedule: first.schedule }).toEqual(first);
    });

    test('both snapshots together give no total', () => {
      const calendars = [...before.calendars!, ...after.calendars!];

      expect(costOf({ ...after, calendars })).toMatchObject({
        status: 'REFUSED',
        // One per civil date of the tariff day, from 06:00 to 06:00.
        findings: [{ code: 'PRICE_MISSING' }, { code: 'PRICE_MISSING' }],
      });
    });
  });

  test('a day that a later snapshot withdraws has no price', () => {
    const folder = mkdtempSync(join(tmpdir(), 'oetm-cost-'));
    try {
      const withdrawn = join(folder, 'calendar.json');
      const text = readFileSync(request.calendars![0]!, 'utf8');
      const document = JSON.parse(text) as { days: { status: string; value?: string }[] };
      document.days[1]!.status = 'UNKNOWN';
      delete document.days[1]!.value;
      writeFileSync(withdrawn, JSON.stringify(document));
      const cost = costOf({
        ...request,
        acceptMirror: true,
        calendars: [...request.calendars!, withdrawn],
      });

      expect(cost).toMatchObject({
        status: 'REFUSED',
        findings: [{ code: 'PRICE_MISSING' }],
        evidence: { excludedDays: [{ tariffDay: '2026-07-02' }] },
      });
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
});

describe('the EJP days of a downloaded history', () => {
  const ejp = JSON.parse(
    readFileSync(path('ejp-normal-day-then-peak-day.json'), 'utf8'),
  ) as CostCase;
  // Synthetic rows in the columns of the real file.
  const history = [
    'date,saison,jour_semaine,est_jour_ejp,jours_ejp_ecoules_saison',
    '2026-01-20,2025-2026,mardi,0,0',
    '2026-01-21,2025-2026,mercredi,1,1',
  ].join('\n');

  const costFrom = (normalDaysBefore: string, acceptMirror: boolean) => {
    const read = readSelectraEjpHistory(history, {
      range: ejp.period,
      retrievedAt: '2026-01-22T12:00:00+01:00',
      normalDaysBefore,
    });
    if (!read.ok) throw new Error(read.message);
    const scratch = mkdtempSync(join(tmpdir(), 'oetm-cost-'));
    try {
      const calendar = join(scratch, 'calendar.json');
      writeFileSync(calendar, JSON.stringify({ specVersion: SPEC_VERSION, ...read.snapshot }));
      const { plan, period, measurements } = ejp;
      return costOf({
        plan: path(plan),
        calendars: [calendar],
        acceptMirror,
        period,
        measurements,
      });
    } finally {
      rmSync(scratch, { recursive: true });
    }
  };

  test('give the same total as the announcements, once the mirror is accepted', () => {
    expect(costFrom('2026-01-22', true)).toMatchObject({ status: 'CALCULATED', total: '8.4' });
    expect(costFrom('2026-01-22', false)).toMatchObject({
      status: 'REFUSED',
      evidence: { excludedDays: [{ tariffDay: '2026-01-20' }, { tariffDay: '2026-01-21' }] },
    });
  });

  test('give no total for a 0 that may only be a missing announcement', () => {
    expect(costFrom('2026-01-20', true)).toMatchObject({
      status: 'REFUSED',
      evidence: { excludedDays: [{ tariffDay: '2026-01-20' }] },
    });
  });
});

describe('the command', () => {
  let scratch: string;
  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'oetm-cost-'));
  });
  afterAll(() => rmSync(scratch, { recursive: true }));

  const run = (measurements: string) => {
    const file = join(scratch, 'measurements.json');
    writeFileSync(file, measurements);
    const plan = 'spec/examples/0.1/tariff-plan.gladys-synthetic-base-6kva.json';
    const period = ['--from', '2026-07-01', '--to', '2026-07-02'];
    const args = ['--plan', plan, ...period, '--measurements', file, '--json'];
    return spawnSync('bun', ['examples/consumption-cost/run.ts', ...args], {
      cwd: repositoryRoot,
      encoding: 'utf8',
    });
  };

  test.each(['null', '{}', '[null]', '[[]]', '["a"]', '[{"start":1}]'])(
    'refuses the measurements %s with a result',
    (measurements) => {
      const { status, stdout } = run(measurements);

      expect(status).toBe(1);
      expect(JSON.parse(stdout)).toMatchObject({
        status: 'REFUSED',
        findings: [{ code: 'MEASUREMENT_INVALID' }],
      });
    },
  );

  test('stops on a file that is not JSON, without a result', () => {
    const { status, stdout, stderr } = run('[');

    expect({ status, stdout }).toEqual({ status: 2, stdout: '' });
    expect(stderr).toMatch(/Cannot read .*measurements\.json as JSON/);
    expect(stderr).not.toContain('    at ');
  });
});
