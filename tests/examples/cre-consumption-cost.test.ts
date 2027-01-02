// The cost of a consumption from a CRE table. The rows are synthetic; the real files are only read
// by the gated tests/integration/cre-cost-source.test.ts.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { costOf, type CreCostRequest } from '../../examples/consumption-cost/input.ts';
import { fixturePath, repositoryRoot } from '../support/fixtures.ts';

const table = (option: string) =>
  fixturePath('sources', 'cre-trve', `option-${option}.synthetic.csv`);
const reading = (start: string, end: string, quantityKwh: string) => ({
  start: `${start}:00+02:00`,
  end: `${end}:00+02:00`,
  quantityKwh,
});

const ON_BASE = ['PRICE_CHANGE_ASSUMED_AT_MIDNIGHT', 'CUSTOMERS_NARROWED_BY_IMPORTER'];
const ON_TEMPO = [...ON_BASE, 'TEMPO_NEW_PRICE_BEFORE_NEW_COLOUR'];

const base: CreCostRequest = {
  plan: {
    table: table('base'),
    option: 'BASE',
    subscribedPowerKva: '6',
    priceBasis: 'TAX_EXCLUDED',
  },
  acceptedAssumptions: ON_BASE,
  period: { fromTariffDay: '2026-07-31', toTariffDay: '2026-08-02' },
  measurements: [
    reading('2026-07-31T00:00', '2026-08-01T00:00', '10'),
    reading('2026-08-01T00:00', '2026-08-02T00:00', '10'),
  ],
};

/** A red day whose last six hours have the prices of 1 August. */
const tempo: CreCostRequest = {
  plan: { ...base.plan, table: table('tempo'), option: 'TEMPO' },
  calendars: [
    join(
      repositoryRoot,
      'spec/examples/0.1/calendar-observation-snapshot.synthetic-fr-tempo-version-change-2026-08.json',
    ),
  ],
  acceptedAssumptions: ON_TEMPO,
  period: { fromTariffDay: '2026-07-31', toTariffDay: '2026-08-01' },
  measurements: [
    reading('2026-07-31T06:00', '2026-07-31T22:00', '10'),
    reading('2026-07-31T22:00', '2026-08-01T00:00', '2'),
    reading('2026-08-01T00:00', '2026-08-01T06:00', '6'),
  ],
};

const refusedAssumptions = (request: CreCostRequest) => {
  const cost = costOf(request);
  if (cost.status !== 'REFUSED') throw new Error(`a total: ${cost.total}`);
  expect(new Set(cost.findings.map(({ code }) => code))).toEqual(
    new Set(['ASSUMPTION_NOT_ACCEPTED']),
  );
  return cost.findings.map(({ detail }) => detail.split(':')[0]);
};

describe('a cost from a CRE table', () => {
  test('Base: 10 x 0.11 + 10 x 0.1215, over a price change', () => {
    expect(costOf(base)).toMatchObject({
      total: '2.315',
      currency: 'EUR',
      priceBasis: 'TAX_EXCLUDED',
      covers: 'ENERGY_CHARGE_ONLY',
    });
  });

  test('Tempo: 10 x 0.51 + 2 x 0.095 + 6 x 0.0985, the red night with the new price', () => {
    expect(costOf(tempo)).toMatchObject({ total: '5.881' });
  });

  test('the result keeps the receipt of the import and the choices made', () => {
    const { evidence } = costOf({ ...base, acceptedAssumptions: [...ON_BASE, 'NOT_A_FINDING'] });

    expect(evidence.import).toMatchObject({
      selection: { option: 'BASE', subscribedPowerKva: '6', priceBasis: 'TAX_EXCLUDED' },
      report: {
        status: 'PARTIAL',
        source: {
          revision: `sha256:${createHash('sha256')
            .update(readFileSync(table('base')))
            .digest('hex')}`,
        },
      },
      acceptedAssumptions: ON_BASE,
    });
    expect(evidence.import!.report.findings.map(({ code }) => code)).toEqual(
      expect.arrayContaining([...ON_BASE, 'CURRENCY_FROM_FORMAT']),
    );
    expect(evidence.import!.provenance!.notes!.join(' ')).toContain(
      'not the prices that a supplier',
    );
  });

  test('the receipt is the hash of the file: bytes that are not UTF-8 are refused', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'oetm-cre-cost-'));
    try {
      const copy = join(scratch, 'table.csv');
      // A Latin-1 accent, in a row of another power that the calculation does not use.
      writeFileSync(
        copy,
        Buffer.concat([readFileSync(table('base')), Buffer.from('é;;99;;;;\r\n', 'latin1')]),
      );

      expect(() => costOf({ ...base, plan: { ...base.plan, table: copy } })).toThrow(/Cannot read/);
    } finally {
      rmSync(scratch, { recursive: true });
    }
  });

  test('a path on this machine is not kept', () => {
    expect(JSON.stringify(costOf(base))).not.toContain(repositoryRoot);
  });

  test('without acceptance, each assumption that decides a price is refused by name', () => {
    const { acceptedAssumptions: _, ...silent } = base;

    expect(refusedAssumptions(silent)).toEqual(ON_BASE);
    expect(refusedAssumptions({ ...tempo, acceptedAssumptions: ON_BASE })).toEqual([
      'TEMPO_NEW_PRICE_BEFORE_NEW_COLOUR',
    ]);
  });

  test('a price that the table leaves empty is a missing price, whatever is accepted', () => {
    const cost = costOf({ ...base, plan: { ...base.plan, subscribedPowerKva: '3' } });

    expect(cost).toMatchObject({
      status: 'REFUSED',
      findings: [{ code: 'PRICE_MISSING' }],
    });
  });

  test('a table or a power that cannot be imported stops the calculation', () => {
    expect(() => costOf({ ...base, plan: { ...base.plan, option: 'TEMPO' } })).toThrow(
      /Cannot import/,
    );
    expect(() => costOf({ ...base, plan: { ...base.plan, subscribedPowerKva: '36' } })).toThrow(
      /no row for the selected power/,
    );
  });
});

describe('the command', () => {
  const run = (...args: readonly string[]) => {
    const scratch = mkdtempSync(join(tmpdir(), 'oetm-cre-cost-'));
    try {
      const measurements = join(scratch, 'measurements.json');
      writeFileSync(measurements, JSON.stringify(base.measurements));
      const period = ['--from', '2026-07-31', '--to', '2026-08-02'];
      return spawnSync(
        'bun',
        ['examples/consumption-cost/run.ts', ...args, ...period, '--measurements', measurements],
        { cwd: repositoryRoot, encoding: 'utf8' },
      );
    } finally {
      rmSync(scratch, { recursive: true });
    }
  };
  const selection = ['--cre-table', table('base'), '--option', 'BASE', '--power', '6'];
  const onBasis = [...selection, '--price-basis', 'TAX_EXCLUDED'];

  test('prints the total, the receipt and the assumptions accepted', () => {
    const { status, stdout } = run(...onBasis, ...ON_BASE.flatMap((code) => ['--accept', code]));

    expect(status).toBe(0);
    expect(stdout).toContain('Energy charge: 2.315 EUR for 20 kWh');
    expect(stdout).toContain('sha256:');
    expect(stdout).toContain('not the prices that a supplier states or bills');
    expect(stdout).toContain(`Assumptions accepted: ${ON_BASE.join(', ')}`);
  });

  test('refuses by name, and stops on an incomplete selection', () => {
    const refused = run(...onBasis);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toContain('ASSUMPTION_NOT_ACCEPTED: PRICE_CHANGE_ASSUMED_AT_MIDNIGHT');

    const incomplete = run(...selection);
    expect(incomplete.status).toBe(2);
    expect(incomplete.stderr).toContain('Usage:');
  });
});
