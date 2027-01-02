// Checks the Gladys import and the OCPI pipeline against the real CRE tariff
// CSV files. Skipped unless CRE_DATA_DIR points at a directory holding the
// downloaded `Option_Base.csv`, `Option_HPHC.csv` and `Option_Tempo.csv`; run
// it with `bun run test:cre-source`.
//
// The CSV files are never vendored: their 6 kVA rows of 2026 are transformed
// in memory into the Gladys v1 shape, and every expected price is read from the
// CSV at runtime. Their sha256 are pinned in docs/research/french-tariff-data.md.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Decimal } from 'decimal.js';
import { describe, expect, test } from 'vite-plus/test';
import { calendarFixtureSnapshot, type CalendarFixture } from '../../scripts/calendar-fixture.ts';
import type { TariffElement, TariffPlanVersion } from '../../src/domain/tariff-plan.ts';
import {
  importGladysContract,
  projectGladysTariffToOcpi221,
  resolvePlan,
  type TariffDayPeriod,
} from '../../src/index.ts';
import {
  CRE_FILES,
  type CreRow,
  creRows2026At6kva,
  creToGladysV1,
  parseCreCsv,
  recordedCreSha256,
} from '../support/cre-source.ts';
import { readFixture } from '../support/fixtures.ts';

const dataDir = process.env.CRE_DATA_DIR;

const euros = (value: string | undefined) => new Decimal((value ?? '').replace(',', '.'));
/** Gladys keeps a monthly subscription: the annual CRE amount / 12, 4 decimals, half up. */
const monthly = (annual: string | undefined) =>
  euros(annual).dividedBy(12).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
/** OCPI prices exclude VAT (20 %), 4 decimals, half even. */
const excludingVat = (ttc: string | undefined) =>
  euros(ttc).dividedBy('1.2').toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN).toNumber();
const ascending = (a: number, b: number) => a - b;
const byValue = (prices: number[]) => [...prices].sort(ascending);
const isoDate = (creDate: string | undefined) => {
  const [day, month, year] = (creDate ?? '').split('/');
  return `${year}-${month}-${day}`;
};

const ocpi = {
  countryCode: 'FR',
  partyId: 'OVA',
  tariffId: 'CRE-SOURCE',
  lastUpdated: '2026-11-30T00:00:00Z',
  vatRatePercent: '20',
};

describe.skipIf(!dataDir)('CRE tariff CSV files through a local Gladys transform', () => {
  // The body of a skipped describe still runs while tests are collected.
  const bytes = Object.fromEntries(
    Object.entries(CRE_FILES).map(([option, file]) => [
      option,
      dataDir === undefined ? Buffer.alloc(0) : readFileSync(join(dataDir, file)),
    ]),
  ) as Record<keyof typeof CRE_FILES, Buffer>;
  const rows = (option: keyof typeof CRE_FILES): CreRow[] =>
    dataDir === undefined ? [] : creRows2026At6kva(parseCreCsv(bytes[option]));
  const cre = { base: rows('base'), hphc: rows('hphc'), tempo: rows('tempo') };
  const gladysFile = creToGladysV1(cre);

  test.each(Object.entries(CRE_FILES))(
    '%s file %s is the one recorded in docs/research/french-tariff-data.md',
    (option, file) => {
      const actual = createHash('sha256')
        .update(bytes[option as keyof typeof CRE_FILES])
        .digest('hex');
      expect(actual, `${file} changed: download it again or record the new sha256`).toBe(
        recordedCreSha256(file),
      );
    },
  );

  test.each([
    ['base', cre.base],
    ['hphc', cre.hphc],
    ['tempo', cre.tempo],
  ])('%s holds the two 2026 versions at 6 kVA', (_option, optionRows) => {
    expect(optionRows.map((row) => [row['DATE_DEBUT'], row['DATE_FIN']])).toEqual([
      ['01/02/2026', '31/07/2026'],
      ['01/08/2026', ''],
    ]);
  });

  const imported = (key: string) => {
    const result = importGladysContract(gladysFile, key, '6');
    expect(result.status, result.warnings.join('\n')).toBe('LOSSLESS');
    const versions = result.data!.plan.versions;
    expect(versions.map((version) => version.effective.from)).toEqual(['2026-02-01', '2026-08-01']);
    return versions;
  };

  const elementsOf = (version: TariffPlanVersion) =>
    version.componentGroups.flatMap((group) => group.elements);

  const priceOf = (components: readonly TariffElement[], id: string) => {
    const component = components.find((candidate) => candidate.id === id);
    if (component === undefined) throw new Error(`No component ${id}`);
    return new Decimal(component.priceComponents[0]!.price!);
  };

  const expectPrices = (
    components: readonly TariffElement[],
    expected: Record<string, Decimal>,
  ) => {
    expect(components.map((component) => component.id).sort()).toEqual(
      Object.keys(expected).sort(),
    );
    for (const [id, price] of Object.entries(expected)) {
      expect(priceOf(components, id).toString(), id).toBe(price.toString());
    }
  };

  test('edf-base imports the CRE TTC prices of both versions', () => {
    const versions = imported('edf-base');
    cre.base.forEach((row, i) => {
      expect(versions[i]!.effective.from).toBe(isoDate(row['DATE_DEBUT']));
      expectPrices(elementsOf(versions[i]!), {
        energy: euros(row['PART_VARIABLE_TTC']),
        subscription: monthly(row['PART_FIXE_TTC']),
      });
    });
  });

  test('edf-peak-off-peak imports the CRE TTC prices of both versions', () => {
    const versions = imported('edf-peak-off-peak');
    cre.hphc.forEach((row, i) => {
      expect(versions[i]!.effective.from).toBe(isoDate(row['DATE_DEBUT']));
      expectPrices(elementsOf(versions[i]!), {
        'energy-off-peak': euros(row['PART_VARIABLE_HC_TTC']),
        'energy-peak': euros(row['PART_VARIABLE_HP_TTC']),
        subscription: monthly(row['PART_FIXE_TTC']),
      });
    });
  });

  const tempoColours = { blue: 'Bleu', white: 'Blanc', red: 'Rouge' } as const;

  test('edf-tempo imports the CRE TTC prices of both versions', () => {
    const versions = imported('edf-tempo');
    cre.tempo.forEach((row, i) => {
      expect(versions[i]!.effective.from).toBe(isoDate(row['DATE_DEBUT']));
      const expected: Record<string, Decimal> = { subscription: monthly(row['PART_FIXE_TTC']) };
      for (const [colour, creColour] of Object.entries(tempoColours)) {
        expected[`energy-${colour}-off-peak`] = euros(row[`PART_VARIABLE_HC${creColour}_TTC`]);
        expected[`energy-${colour}-peak`] = euros(row[`PART_VARIABLE_HP${creColour}_TTC`]);
      }
      expectPrices(elementsOf(versions[i]!), expected);
    });
  });

  const creBand = (colour: string, hour: number) =>
    `PART_VARIABLE_${hour >= 6 && hour < 22 ? 'HP' : 'HC'}${tempoColours[colour.toLowerCase() as keyof typeof tempoColours]}`;

  test.each<{
    name: string;
    calendar: string[];
    period: TariffDayPeriod;
    bands: number;
    hours: number;
  }>([
    {
      name: 'real colours, over the spring clock change',
      calendar: ['fr-tempo-2026-03-22_2026-04-05.json'],
      period: { fromTariffDay: '2026-03-23', toTariffDay: '2026-04-05' },
      bands: 6,
      hours: 13 * 24 - 1,
    },
    {
      name: 'invented colours, over the price change of 2026-08-01',
      calendar: ['synthetic', 'fr-tempo-version-change-2026-08.json'],
      period: { fromTariffDay: '2026-07-30', toTariffDay: '2026-08-03' },
      bands: 6,
      hours: 4 * 24,
    },
    {
      name: 'invented colours, over the autumn clock change',
      calendar: ['synthetic', 'fr-tempo-autumn-dst-2026.json'],
      period: { fromTariffDay: '2026-10-24', toTariffDay: '2026-10-26' },
      bands: 4,
      hours: 2 * 24 + 1,
    },
  ])(
    'edf-tempo resolves each hour to its CRE price: $name',
    ({ calendar, period, bands, hours }) => {
      const fixture = readFixture('calendars', ...calendar) as CalendarFixture;
      const plan = importGladysContract(gladysFile, 'edf-tempo', '6').data!.plan;
      const result = resolvePlan({
        plan,
        contract: {
          specVersion: '0.1',
          tariffPlanId: plan.id,
          parameters: { subscribedPowerKva: '6' },
        },
        observations: [calendarFixtureSnapshot(fixture, { retrievedAt: '2026-11-30T00:00:00Z' })],
        period,
      });
      expect(result.status, result.warnings.join('\n')).toBe('LOSSLESS');
      expect(result.data!.gaps).toEqual([]);
      // The hours of the period by the clock alone: both passages of a repeated hour, no skipped one.
      const startOf = (day: string) =>
        Temporal.PlainDate.from(day).toZonedDateTime({
          timeZone: 'Europe/Paris',
          plainTime: '06:00',
        });
      const expectedHours: string[] = [];
      const last = startOf(period.toTariffDay);
      for (
        let at = startOf(period.fromTariffDay);
        Temporal.ZonedDateTime.compare(at, last) < 0;
        at = at.add({ hours: 1 })
      ) {
        expectedHours.push(at.toString());
      }
      expect(expectedHours).toHaveLength(hours);
      // The expected price of an hour comes from the clock, the colours and the
      // CSV row in force, never from the plan.
      const seen = new Set<string>();
      const visited: string[] = [];
      for (const interval of result.data!.intervals) {
        const end = Temporal.ZonedDateTime.from(interval.end);
        let at = Temporal.ZonedDateTime.from(interval.start);
        for (; Temporal.ZonedDateTime.compare(at, end) < 0; at = at.add({ hours: 1 })) {
          const date = at.toPlainDate();
          const tariffDay = at.hour < 6 ? date.subtract({ days: 1 }) : date;
          const row = cre.tempo[date.toString() < '2026-08-01' ? 0 : 1]!;
          const band = creBand(fixture.days[tariffDay.toString()]!, at.hour);
          expect(new Decimal(interval.pricePerKwh).toString(), `${at.toString()} ${band}`).toBe(
            euros(row[`${band}_TTC`]).toString(),
          );
          seen.add(band);
          visited.push(at.toString());
        }
      }
      expect(seen.size).toBe(bands);
      expect(visited).toEqual(expectedHours);
    },
  );

  // The excise duty of each version, in EUR/kWh: CRE deliberation 2026-06 and the
  // EDF grid of 2026-08-01 (docs/research/edf-tempo.md).
  test.each([
    [0, '0.03085'],
    [1, '0.03062'],
  ])('the prices with taxes of Tempo version %i add the excise duty and 20 % VAT', (i, excise) => {
    for (const colour of Object.keys(tempoColours)) {
      for (const hour of [0, 12]) {
        const band = creBand(colour, hour);
        const row = cre.tempo[i]!;
        expect(
          euros(row[`${band}_HT`]).plus(excise).times('1.2').toDecimalPlaces(4).toString(),
          band,
        ).toBe(euros(row[`${band}_TTC`]).toString());
      }
    }
  });

  const ocpiPrices = (result: ReturnType<typeof projectGladysTariffToOcpi221>) =>
    [
      ...new Set(
        result.data!.elements.flatMap((element) =>
          element.price_components.map((component) => component.price),
        ),
      ),
    ].sort(ascending);

  /** One week of June (first version) and one of September (second version). */
  const periods = [
    { fromTariffDay: '2026-06-10', toTariffDay: '2026-06-17' },
    { fromTariffDay: '2026-09-10', toTariffDay: '2026-09-17' },
  ];

  test.each([0, 1])('edf-base version %i projects its CRE price excluding VAT', (i) => {
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'edf-base',
      kva: '6',
      observations: [],
      period: periods[i]!,
      ocpi,
    });
    expect(result.status, result.warnings.join('\n')).toBe('PARTIAL');
    expect(ocpiPrices(result)).toEqual([excludingVat(cre.base[i]!['PART_VARIABLE_TTC'])]);
  });

  test.each([0, 1])('edf-peak-off-peak version %i projects its CRE prices excluding VAT', (i) => {
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'edf-peak-off-peak',
      kva: '6',
      contract: { subscribedPowerKva: '6', offPeakWindows: [{ start: '22:00', end: '06:00' }] },
      observations: [],
      period: periods[i]!,
      ocpi,
    });
    expect(result.status, result.warnings.join('\n')).toBe('PARTIAL');
    const row = cre.hphc[i]!;
    expect(ocpiPrices(result)).toEqual(
      byValue([
        excludingVat(row['PART_VARIABLE_HC_TTC']),
        excludingVat(row['PART_VARIABLE_HP_TTC']),
      ]),
    );
  });

  test('edf-tempo projects the CRE prices of the three colours excluding VAT', () => {
    // Real Tempo observations: tariff days 2026-03-23 to 2026-04-04 see every colour.
    const calendar = readFixture(
      'calendars',
      'fr-tempo-2026-03-22_2026-04-05.json',
    ) as CalendarFixture;
    const result = projectGladysTariffToOcpi221({
      gladysFile,
      key: 'edf-tempo',
      kva: '6',
      observations: [calendarFixtureSnapshot(calendar)],
      period: { fromTariffDay: '2026-03-23', toTariffDay: '2026-04-05' },
      ocpi,
    });
    expect(result.status, result.warnings.join('\n')).toBe('PARTIAL');
    const row = cre.tempo[0]!;
    const expected = Object.values(tempoColours).flatMap((creColour) => [
      excludingVat(row[`PART_VARIABLE_HC${creColour}_TTC`]),
      excludingVat(row[`PART_VARIABLE_HP${creColour}_TTC`]),
    ]);
    expect(ocpiPrices(result)).toEqual(byValue([...new Set(expected)]));
  });
});
