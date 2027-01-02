// The offline Tempo command: same files, same prices, and no price without a
// confirmed colour.
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { mainTempoSchedule, TEMPO_SCHEDULE_DEFAULTS } from '../../scripts/tempo-schedule-run.ts';
import { staticFixtureProvider } from '../../scripts/tempo-cli-common.ts';
import type { CalendarObservationSnapshotDocument } from '../../src/index.ts';
import { readJson, repositoryRoot } from '../support/fixtures.ts';

const record = join(repositoryRoot, 'conformance', 'qualifications', 'cre-trve');
const snapshotPath = (name: string) =>
  join(record, 'documents', `calendar-observation-snapshot-${name}.json`);

function run(argv: readonly string[], files: Readonly<Record<string, unknown>> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = mainTempoSchedule(argv, {
    readJson: (path) => files[path] ?? readJson(path),
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  });
  return { code, out, err: err.join('\n') };
}

const args = (observations: string, from: string, to: string, contract?: string) => [
  '--plan',
  TEMPO_SCHEDULE_DEFAULTS.plan,
  '--contract',
  contract ?? TEMPO_SCHEDULE_DEFAULTS.contract,
  '--observations',
  observations,
  '--from',
  from,
  '--to',
  to,
];
const announcement = (name: string) => args(snapshotPath(name), '2026-02-17', '2026-02-19');

describe('tempo:schedule', () => {
  test('prints the six prices of the example', () => {
    const { code, out } = run([]);
    expect(code).toBe(0);
    expect(out.slice(0, 2)).toEqual([
      'synthetic-tempo/6kVA, TAX_INCLUDED',
      'colours: synthetic-tempo-days (AUTHORITATIVE), retrieved at 2026-02-15T12:00:00+01:00',
    ]);
    expect(out).toHaveLength(2 + 9);
    expect(out[2]).toBe(
      '2026-02-08 06:00 +01:00 to 2026-02-08 22:00 +01:00  0.1500 EUR/kWh  BLUE of 2026-02-08  synthetic-tempo/6kVA@2026-02-01',
    );
    expect(new Set(out.slice(2).map((line) => line.match(/ (0\.\d+) EUR/)?.[1]))).toEqual(
      new Set(['0.1500', '0.1200', '0.1850', '0.1440', '0.6000', '0.1560']),
    );
  });

  test.each([
    ['before-announcement', 'before-the-announcement', 2],
    ['after-announcement', 'after-the-announcement', 0],
    ['corrected', 'colour-corrected', 0],
    // Replayed after the correction, the first snapshot still gives the first schedule.
    ['before-announcement', 'before-the-announcement', 2],
  ])('the %s snapshot gives the schedule %s', (snapshot, schedule, expected) => {
    const { code, out } = run([...announcement(snapshot), '--json']);
    expect(code).toBe(expected);
    expect(JSON.parse(out.join('\n'))).toEqual(
      readJson(join(record, 'schedules', `${schedule}.json`)),
    );
  });

  test('shows an unknown colour as a span without a price, after the spans before it', () => {
    const { out } = run(announcement('before-announcement'));
    expect(out.at(-2)).toMatch(
      /^2026-02-18 06:00 \+01:00 to .* NO PRICE {2}MISSING_CALENDAR_VALUE/,
    );
    expect(out.slice(2, 5).every((line) => line.includes('WHITE of 2026-02-17'))).toBe(true);
  });

  test('reads the snapshot of a provider once it has a specVersion', async () => {
    const { specVersion, ...observations } = readJson(
      TEMPO_SCHEDULE_DEFAULTS.observations,
    ) as CalendarObservationSnapshotDocument;
    const fetched = await staticFixtureProvider(observations).fetchObservations({
      fromTariffDay: '2026-02-08',
      toTariffDay: '2026-02-12',
    });
    if (!fetched.ok) throw new Error('the static provider failed');
    const saved = JSON.parse(JSON.stringify({ specVersion, ...fetched.snapshot })) as unknown;
    const { code, out, err } = run(args('saved.json', '2026-02-08', '2026-02-12'), {
      'saved.json': saved,
    });
    expect(err).toBe('');
    // The fixture does not have 11 February: no price for it.
    expect(code).toBe(2);
    expect(out.filter((line) => line.includes('NO PRICE'))).toHaveLength(2);
  });

  test.each([
    ['an unknown option', ['--colour', 'RED'], /--colour/],
    ['a part of the inputs', ['--from', '2026-02-08'], /^missing --plan, --contract/],
    ['an impossible date', args(snapshotPath('february'), '2026-02-30', '2026-03-02'), /--from/],
    ['a reversed period', args(snapshotPath('february'), '2026-02-11', '2026-02-08'), /./],
    ['an absent file', args('/nowhere.json', '2026-02-08', '2026-02-11'), /cannot be read/],
    [
      'a document of another kind',
      args(TEMPO_SCHEDULE_DEFAULTS.plan, '2026-02-08', '2026-02-11'),
      /not a valid calendar-observation-snapshot/,
    ],
  ])('refuses %s', (_, argv, message) => {
    const { code, out, err } = run(argv);
    expect(code).toBe(64);
    expect(out).toEqual([]);
    expect(err).toMatch(message);
  });

  test('refuses a contract with another subscribed power', () => {
    const contract = {
      ...(readJson(TEMPO_SCHEDULE_DEFAULTS.contract) as object),
      parameters: { subscribedPowerKva: '9' },
    };
    const { code, err } = run(
      args(snapshotPath('february'), '2026-02-08', '2026-02-11', 'nine.json'),
      { 'nine.json': contract },
    );
    expect(code).toBe(64);
    expect(err).toContain('ETP-SEM-016');
  });

  test('prints its help', () => {
    const { code, out } = run(['--help']);
    expect(code).toBe(0);
    expect(out.join('\n')).toContain('Exit codes');
  });
});
