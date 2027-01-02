// Reads the real daily file of EDF's EJP days published by Selectra. Skipped unless
// SELECTRA_EJP_CSV points at a downloaded copy of
// https://selectra.info/energie/api/ejp/calendrier-ejp-quotidien.csv; run it with
// `bun run test:selectra-ejp`. The file grows every day and is never committed.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { expect, test } from 'vite-plus/test';
import { readSelectraEjpHistory } from '../../src/index.ts';

const path = process.env.SELECTRA_EJP_CSV;

test.skipIf(!path)('the real file gives every day of the past seasons', () => {
  const bytes = readFileSync(path!);
  const seasonDays = (startYear: number) => {
    const result = readSelectraEjpHistory(bytes.toString('utf8'), {
      range: { fromTariffDay: `${startYear}-11-01`, toTariffDay: `${startYear + 1}-04-01` },
      retrievedAt: statSync(path!).mtime.toISOString(),
      normalDaysBefore: '2026-04-01',
      sourceRevision: createHash('sha256').update(bytes).digest('hex'),
    });
    if (!result.ok) throw new Error(result.message);
    return result.snapshot.days;
  };
  for (let startYear = 2016; startYear < 2026; startYear++) {
    const days = seasonDays(startYear);
    expect(days.filter((d) => d.status !== 'CONFIRMED')).toEqual([]);
    // CRE press release of 2020-03-19: EDF stopped placing peak days that season.
    const expected = startYear === 2019 ? 15 : 22;
    expect([startYear, days.filter((d) => d.value === 'PEAK').length]).toEqual([
      startYear,
      expected,
    ]);
  }
});
