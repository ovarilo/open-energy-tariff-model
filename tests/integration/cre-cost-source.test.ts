// The cost of a consumption at the real CRE prices. Skipped unless CRE_DATA_DIR points at a
// directory holding the downloaded files; run it with `bun run test:cre-source`.
//
// The expected amount of each hour comes from the clock, the colours and the row of the CSV in
// force, never from the importer or the resolver. No price of the files is written here.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Decimal } from 'decimal.js';
import { afterAll, beforeAll, describe, expect, test } from 'vite-plus/test';
import { costOf, type CreCostRequest } from '../../examples/consumption-cost/input.ts';
import { CRE_FILES, parseCreCsv } from '../support/cre-source.ts';

const dataDir = process.env.CRE_DATA_DIR;
const SUFFIX = { TAX_EXCLUDED: 'HT', TAX_INCLUDED: 'TTC' } as const;
const COLOURS = { BLUE: 'Bleu', WHITE: 'Blanc', RED: 'Rouge' } as const;
/** Invented colours, so that every one meets the price change and both clock changes. */
const colourOf = (day: Temporal.PlainDate) =>
  (['BLUE', 'WHITE', 'RED'] as const)[day.dayOfYear % 3]!;

const midnightOrSix = (day: string, hour: number) =>
  Temporal.PlainDate.from(day).toZonedDateTime({
    timeZone: 'Europe/Paris',
    plainTime: { hour },
  });

const PERIODS = [
  { name: 'a price change', from: '2026-07-30', to: '2026-08-03', hours: 96 },
  { name: 'the spring clock change', from: '2026-03-27', to: '2026-03-31', hours: 95 },
  { name: 'the autumn clock change', from: '2026-10-23', to: '2026-10-27', hours: 97 },
];

describe.skipIf(!dataDir)('consumption costs at the prices of the CRE', () => {
  let scratch: string;
  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'oetm-cre-cost-'));
  });
  afterAll(() => rmSync(scratch, { recursive: true }));

  /** One reading per hour, and what it costs according to the CSV. */
  function consumption(
    option: 'BASE' | 'TEMPO',
    priceBasis: keyof typeof SUFFIX,
    { from, to, hours }: (typeof PERIODS)[number],
  ) {
    const file = option === 'BASE' ? CRE_FILES.base : CRE_FILES.tempo;
    const rows = parseCreCsv(readFileSync(join(dataDir!, file))).filter(
      (row) => row['P_SOUSCRITE'] === '6',
    );
    const isoDate = (cell: string) => cell.split('/').reverse().join('-');
    const dayStart = option === 'BASE' ? 0 : 6;
    const measurements: { start: string; end: string; quantityKwh: string }[] = [];
    const amounts: Decimal[] = [];
    const last = midnightOrSix(to, dayStart);
    let at = midnightOrSix(from, dayStart);
    while (Temporal.ZonedDateTime.compare(at, last) < 0) {
      const next = at.add({ hours: 1 });
      const date = at.toPlainDate();
      const row = rows.find(
        (r) =>
          isoDate(r['DATE_DEBUT']!) <= date.toString() &&
          (r['DATE_FIN'] === '' || date.toString() <= isoDate(r['DATE_FIN']!)),
      )!;
      const tariffDay = at.hour < 6 ? date.subtract({ days: 1 }) : date;
      const band =
        option === 'BASE'
          ? ''
          : `_${at.hour >= 6 && at.hour < 22 ? 'HP' : 'HC'}${COLOURS[colourOf(tariffDay)]}`;
      const quantityKwh = new Decimal((measurements.length % 7) + 1).times('0.125');
      const price = row[`PART_VARIABLE${band}_${SUFFIX[priceBasis]}`]!.replace(',', '.');
      measurements.push({
        start: at.toString({ timeZoneName: 'never' }),
        end: next.toString({ timeZoneName: 'never' }),
        quantityKwh: quantityKwh.toFixed(),
      });
      amounts.push(quantityKwh.times(price));
      at = next;
    }
    expect(measurements).toHaveLength(hours);
    return { file, measurements, amounts };
  }

  /** The colours as a snapshot document. */
  function calendarFile(from: string, to: string): string {
    const source = {
      id: 'synthetic-colours',
      authority: 'AUTHORITATIVE',
      licence: 'CC0-1.0',
      attribution: 'synthetic',
    };
    const retrievedAt = '2026-12-01T00:00:00Z';
    const days = [];
    for (let day = Temporal.PlainDate.from(from); day.toString() < to; day = day.add({ days: 1 })) {
      days.push({
        calendar: 'FR_TEMPO',
        tariffDay: day.toString(),
        status: 'CONFIRMED',
        value: colourOf(day),
        source,
        retrievedAt,
      });
    }
    const path = join(scratch, `${from}.json`);
    writeFileSync(
      path,
      JSON.stringify({
        specVersion: '0.1',
        calendar: 'FR_TEMPO',
        timeZone: 'Europe/Paris',
        source,
        retrievedAt,
        days,
        findings: [],
      }),
    );
    return path;
  }

  test.each(
    (['BASE', 'TEMPO'] as const).flatMap((option) =>
      (['TAX_EXCLUDED', 'TAX_INCLUDED'] as const).flatMap((priceBasis) =>
        PERIODS.map((period) => ({ option, priceBasis, period, name: period.name })),
      ),
    ),
  )('$option, 6 kVA, $priceBasis, over $name', ({ option, priceBasis, period }) => {
    const { file, measurements, amounts } = consumption(option, priceBasis, period);
    const request: CreCostRequest = {
      plan: { table: join(dataDir!, file), option, subscribedPowerKva: '6', priceBasis },
      ...(option === 'BASE' ? {} : { calendars: [calendarFile(period.from, period.to)] }),
      acceptedAssumptions: [
        'PRICE_CHANGE_ASSUMED_AT_MIDNIGHT',
        'CUSTOMERS_NARROWED_BY_IMPORTER',
        ...(option === 'BASE' ? [] : ['TEMPO_NEW_PRICE_BEFORE_NEW_COLOUR']),
      ],
      period: { fromTariffDay: period.from, toTariffDay: period.to },
      measurements,
    };
    const cost = costOf(request);

    if (cost.status === 'REFUSED') throw new Error(JSON.stringify(cost.findings));
    expect(cost.lines.map(({ amount }) => amount)).toEqual(amounts.map((a) => a.toFixed()));
    expect(cost.total).toBe(Decimal.sum(...amounts).toFixed());
    expect(costOf({ ...request, acceptedAssumptions: [] }).status).toBe('REFUSED');
  });
});
