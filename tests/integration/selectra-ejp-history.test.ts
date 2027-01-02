// Reads the real daily file of EDF's EJP days published by Selectra. Skipped unless
// SELECTRA_EJP_CSV points at a downloaded copy of
// https://selectra.info/energie/api/ejp/calendrier-ejp-quotidien.csv; run it with
// `bun run test:selectra-ejp`. The file grows every day and is never committed.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vite-plus/test';
import { readSelectraEjpHistory } from '../../src/index.ts';

const path = process.env.SELECTRA_EJP_CSV;

/** The revision of docs/sources/selectra-ejp.md. */
const PINNED = {
  sha256: '40f5a2f85401ef51d7ba6a79472b278aa57e631f5391fe6ee4f28729e9332407',
  retrievedAt: '2027-01-02T13:00:54Z',
};

/** When the copy was downloaded: known for the pinned one, stated by the caller for another. */
function retrievalOf(sha256: string): string {
  if (sha256 === PINNED.sha256) return PINNED.retrievedAt;
  const stated = process.env.SELECTRA_EJP_RETRIEVED_AT;
  if (!stated) {
    throw new Error(
      `The file (SHA-256 ${sha256}) is not the pinned revision: set SELECTRA_EJP_RETRIEVED_AT to the instant of its download.`,
    );
  }
  console.log(`Selectra EJP file ${sha256}, retrieved at ${stated}`);
  return stated;
}

test.skipIf(!path)('the real file gives every day of the past seasons', () => {
  const bytes = readFileSync(path!);
  const sourceRevision = createHash('sha256').update(bytes).digest('hex');
  const retrievedAt = retrievalOf(sourceRevision);
  for (let startYear = 2016; startYear < 2026; startYear++) {
    const result = readSelectraEjpHistory(bytes.toString('utf8'), {
      range: { fromTariffDay: `${startYear}-11-01`, toTariffDay: `${startYear + 1}-04-01` },
      retrievedAt,
      normalDaysBefore: '2026-04-01',
      sourceRevision,
    });
    if (!result.ok) throw new Error(result.message);
    const { days } = result.snapshot;
    expect(days.filter((d) => d.status !== 'CONFIRMED')).toEqual([]);
    // CRE press release of 2020-03-19: EDF stopped placing peak days that season.
    const expected = startYear === 2019 ? 15 : 22;
    expect([startYear, days.filter((d) => d.value === 'PEAK').length]).toEqual([
      startYear,
      expected,
    ]);
  }
});
