// Importer of the CRE tables of the regulated tariffs. Every row here is
// synthetic; the real files are only read by the gated
// tests/integration/cre-trve-source.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import { calendarFixtureSnapshot, type CalendarFixture } from '../../scripts/calendar-fixture.ts';
import {
  creTrveReportSource,
  importCreTrveTariff,
  type CreTrveImportOptions,
  type CreTrveSelection,
} from '../../src/importers/cre-trve/index.ts';
import {
  resolvePlan,
  toConversionReport,
  validatePivotSemantics,
  type ConversionResult,
  type TariffPlan,
} from '../../src/index.ts';
import { fixturePath } from '../support/fixtures.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const csv = readFileSync(fixturePath('sources', 'cre-trve', 'option-base.synthetic.csv'), 'utf8');
const [header] = csv.split('\n') as [string];
const base: CreTrveSelection = {
  option: 'BASE',
  subscribedPowerKva: '6',
  priceBasis: 'TAX_EXCLUDED',
};

const file = (...rows: readonly string[]) => [header, ...rows, ''].join('\r\n');

/** The plan of a result, after checking that it and its report are valid. */
function planOf(result: ConversionResult<TariffPlan>, selection = base): TariffPlan {
  if (result.data === undefined) throw new Error(`no plan: ${result.warnings.join('; ')}`);
  const plan = schemaValid('tariff-plan', result.data);
  const report = schemaValid(
    'conversion-report',
    toConversionReport(result, creTrveReportSource(selection)),
  );
  expect(validatePivotSemantics({ plan, report }, consumer)).toEqual([]);
  return plan;
}

const refusalOf = (result: ConversionResult<unknown>) => {
  expect(result.status).toBe('UNSUPPORTED');
  expect(result.data).toBeUndefined();
  return result.classifiedWarnings!.map(({ code, path }) => [code, path]);
};

describe('Base option', () => {
  test('applies each price from its first day to its last one included', () => {
    const plan = planOf(importCreTrveTariff(csv, base));
    const schedule = resolvePlan({
      plan,
      observations: [],
      period: { fromTariffDay: '2026-07-31', toTariffDay: '2026-08-02' },
    }).data!;
    expect(schedule.intervals.map(({ date, pricePerKwh }) => [date, pricePerKwh])).toEqual([
      ['2026-07-31', '0.11'],
      ['2026-08-01', '0.1215'],
    ]);
    expect(schedule.subscriptions.map(({ price, period }) => [price, period])).toEqual([
      ['120', 'YEAR'],
      ['132.36', 'YEAR'],
    ]);
    expect(schedule.gaps).toEqual([]);
  });

  test('leaves an unknown price as a gap, and does not price the days before the first row', () => {
    const plan = planOf(importCreTrveTariff(csv, { ...base, subscribedPowerKva: '3' }));
    const reasons = (fromTariffDay: string, toTariffDay: string) =>
      resolvePlan({
        plan,
        observations: [],
        period: { fromTariffDay, toTariffDay },
      }).data!.gaps.map(({ reason }) => reason);
    expect(reasons('2026-03-01', '2026-03-02')).toEqual(['UNKNOWN_PRICE']);
    expect(reasons('2026-01-31', '2026-02-01')).toEqual(['NO_EFFECTIVE_VERSION']);
  });

  test('needs neither ordered rows nor ordered columns, and reads CRLF and a byte order mark', () => {
    const [head, ...rows] = csv.trimEnd().split('\n');
    const reversed = [head!, ...rows.toReversed()]
      .map((line) => line.split(';').toReversed().join(';'))
      .join('\r\n');
    expect(planOf(importCreTrveTariff(`\uFEFF${reversed}`, base))).toEqual(
      planOf(importCreTrveTariff(csv, base)),
    );
  });

  test('reports an unknown subscription and keeps the energy price', () => {
    const selection = { ...base, subscribedPowerKva: '3', priceBasis: 'TAX_INCLUDED' } as const;
    const result = importCreTrveTariff(csv, selection);
    planOf(result, selection);
    expect(result.status).toBe('PARTIAL');
    expect(result.classifiedWarnings![0]).toMatchObject({
      code: 'PRICE_NOT_STATED',
      path: '/4/PART_FIXE_TTC',
    });
  });

  test('keeps the zero that the file states', () => {
    const plan = planOf(importCreTrveTariff(file('01/02/2026;;6;0;0;0,0000;0,1'), base));
    const [energy, subscription] = plan.versions[0]!.componentGroups;
    expect(energy!.elements[0]!.priceComponents[0]!.price).toBe('0.0000');
    expect(subscription!.elements[0]!.priceComponents[0]!.price).toBe('0');
  });

  test('carries the provenance that the caller gives, and no publication date', () => {
    const { provenance } = planOf(
      importCreTrveTariff(csv, base, {
        retrievedAt: '2027-01-02T10:00:00Z',
        uri: 'https://www.cre.fr/Option_Base.csv',
      }),
    );
    expect(provenance).toMatchObject({
      retrievedAt: '2027-01-02T10:00:00Z',
      uri: 'https://www.cre.fr/Option_Base.csv',
    });
    expect(provenance).not.toHaveProperty('publishedAt');
  });
});

describe('Tempo option', () => {
  const tempoCsv = readFileSync(
    fixturePath('sources', 'cre-trve', 'option-tempo.synthetic.csv'),
    'utf8',
  );
  const tempo: CreTrveSelection = { ...base, option: 'TEMPO' };
  const colours = (days: CalendarFixture['days']) => [
    calendarFixtureSnapshot({
      calendar: 'FR_TEMPO',
      timeZone: 'Europe/Paris',
      days,
      provenance: { sourceId: 'synthetic', retrievedAt: '2026-08-02', licence: 'CC0-1.0' },
    }),
  ];

  test('prices the hours after midnight in the colour of the day before', () => {
    const schedule = resolvePlan({
      plan: planOf(importCreTrveTariff(tempoCsv, tempo), tempo),
      observations: colours({ '2026-09-01': 'RED', '2026-09-02': 'BLUE' }),
      period: { fromTariffDay: '2026-09-01', toTariffDay: '2026-09-03' },
    }).data!;
    expect(
      schedule.intervals.map(({ date, startTime, pricePerKwh }) => [date, startTime, pricePerKwh]),
    ).toEqual([
      ['2026-09-01', '06:00', '0.5250'],
      ['2026-09-01', '22:00', '0.0985'],
      ['2026-09-02', '00:00', '0.0985'],
      ['2026-09-02', '06:00', '0.0935'],
      ['2026-09-02', '22:00', '0.0725'],
      ['2026-09-03', '00:00', '0.0725'],
    ]);
  });

  test('leaves a day without a colour as a gap', () => {
    const schedule = resolvePlan({
      plan: planOf(importCreTrveTariff(tempoCsv, tempo), tempo),
      observations: colours({ '2026-09-01': 'WHITE' }),
      period: { fromTariffDay: '2026-09-02', toTariffDay: '2026-09-03' },
    }).data!;
    expect(schedule.intervals).toEqual([]);
    expect(new Set(schedule.gaps.map(({ reason }) => reason))).toEqual(
      new Set(['MISSING_CALENDAR_VALUE']),
    );
  });

  test('loses only the hours of an unknown price', () => {
    const selection = { ...tempo, subscribedPowerKva: '9' };
    const schedule = resolvePlan({
      plan: planOf(importCreTrveTariff(tempoCsv, selection), selection),
      observations: colours({ '2026-09-01': 'RED' }),
      period: { fromTariffDay: '2026-09-01', toTariffDay: '2026-09-02' },
    }).data!;
    expect(schedule.intervals.map(({ startTime }) => startTime)).toEqual(['22:00', '00:00']);
    expect(schedule.gaps.map(({ reason }) => reason)).toEqual(['UNKNOWN_PRICE']);
  });

  test('refuses the table of the other option', () => {
    for (const [input, selection] of [
      [csv, tempo],
      [tempoCsv, base],
    ] as const) {
      expect(refusalOf(importCreTrveTariff(input, selection))).toEqual([
        ['NOT_THE_TABLE_OF_THE_OPTION', undefined],
      ]);
    }
  });
});

describe('refusals', () => {
  test.each<[string, string, string, string]>([
    [
      'another price from the same date',
      '01/02/2026;;6;1;1;0,2;0,2',
      'CONFLICTING_ROWS',
      '/1/DATE_DEBUT',
    ],
    [
      'another end from the same date',
      '01/02/2026;31/07/2026;6;1;1;0,1;0,1',
      'CONFLICTING_ROWS',
      '/1/DATE_DEBUT',
    ],
    [
      'a later price while the first has no end',
      '01/08/2026;;6;1;1;0,1;0,1',
      'CONFLICTING_ROWS',
      '/1/DATE_DEBUT',
    ],
    ['an impossible date', '30/02/2026;;6;1;1;0,1;0,1', 'MALFORMED_FIELD', '/1/DATE_DEBUT'],
    ['an ISO date', '2026-08-01;;6;1;1;0,1;0,1', 'MALFORMED_FIELD', '/1/DATE_DEBUT'],
    ['no start', ';31/01/2026;6;1;1;0,1;0,1', 'START_DATE_NOT_STATED', '/1/DATE_DEBUT'],
    [
      'an end before the start',
      '01/01/2026;31/12/2025;6;1;1;0,1;0,1',
      'INVERTED_DATES',
      '/1/DATE_FIN',
    ],
    [
      'a decimal point',
      '01/01/2026;31/01/2026;6;1;1;0.1;0,1',
      'MALFORMED_FIELD',
      '/1/PART_VARIABLE_HT',
    ],
    [
      'a negative price',
      '01/01/2026;31/01/2026;6;-1;1;0,1;0,1',
      'MALFORMED_FIELD',
      '/1/PART_FIXE_HT',
    ],
    [
      'an endless price',
      `01/01/2026;31/01/2026;6;1;1;0,${'1'.repeat(40)};0,1`,
      'MALFORMED_FIELD',
      '/1/PART_VARIABLE_HT',
    ],
    [
      'an unreadable power on any row',
      '01/01/2026;31/01/2026;6 kVA;1;1;0,1;0,1',
      'MALFORMED_FIELD',
      '/1/P_SOUSCRITE',
    ],
    ['a missing cell', '01/01/2026;31/01/2026;6;1;1;0,1', 'MALFORMED_ROW', '/1'],
  ])('%s', (_, row, code, path) => {
    const result = importCreTrveTariff(file('01/02/2026;;6;1;1;0,1;0,1', row), base);
    expect(refusalOf(result)).toEqual([[code, path]]);
  });

  test.each<[string, unknown, string]>([
    ['not a text', { rows: [] }, 'NOT_A_CRE_TABLE'],
    ['an empty file', '', 'NOT_THE_TABLE_OF_THE_OPTION'],
    ['a column added', csv.replaceAll('\n', ';X\n'), 'NOT_THE_TABLE_OF_THE_OPTION'],
    [
      'a column listed twice',
      csv.replace('PART_FIXE_TTC', 'PART_FIXE_HT'),
      'NOT_THE_TABLE_OF_THE_OPTION',
    ],
    ['a header without rows', `${header}\n`, 'POWER_NOT_FOUND'],
  ])('%s', (_, input, code) => {
    expect(refusalOf(importCreTrveTariff(input as string, base))).toEqual([[code, undefined]]);
  });

  test.each<[string, object, CreTrveImportOptions, string]>([
    ['an option without a table', { option: 'EJP' }, {}, 'UNKNOWN_OPTION'],
    ['an inherited name as option', { option: 'constructor' }, {}, 'UNKNOWN_OPTION'],
    ['an unknown price basis', { priceBasis: 'TTC' }, {}, 'INVALID_PRICE_BASIS_OPTION'],
    ['a power in another spelling', { subscribedPowerKva: '6.0' }, {}, 'POWER_NOT_FOUND'],
    ['an invalid address', {}, { uri: 'Option_Base.csv' }, 'INVALID_URI_OPTION'],
  ])('%s', (_, selection, options, code) => {
    const result = importCreTrveTariff(csv, { ...base, ...selection } as CreTrveSelection, options);
    expect(refusalOf(result)).toEqual([[code, undefined]]);
  });
});
