// Boncourant household survey importer. Every row here is synthetic; the real
// file is only read by the gated tests/integration/boncourant-release.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vite-plus/test';
import {
  boncourantReportSource,
  importBoncourantOffer,
  listBoncourantOffers,
  type BoncourantOfferSelection,
} from '../../src/importers/boncourant/index.ts';
import {
  resolvePlan,
  toConversionReport,
  validatePivotSemantics,
  type ConversionResult,
  type TariffPlan,
} from '../../src/index.ts';
import { fixturePath } from '../support/fixtures.ts';
import { consumer, schemaValid } from '../validation/pivot-semantic-fixtures.ts';

const csv = readFileSync(
  fixturePath('sources', 'boncourant', 'offres-particuliers.synthetic.csv'),
  'utf8',
);
const [header] = csv.split('\n') as [string];

/** Neighbours once sorted: joined with a comma, this header reads as the valid one. */
const combinedHeader = [
  '"abonnement_mensuel_ttc_eur,date_releve"',
  ...header
    .split(',')
    .filter((name) => name !== 'abonnement_mensuel_ttc_eur' && name !== 'date_releve'),
].join(',');

const fixed: BoncourantOfferSelection = {
  network: 'enedis',
  subscribedPowerKva: '6',
  option: 'base',
  supplier: 'Fournisseur Exemple',
  offer: 'Offre Fixe',
};

/** A file of single-price rows of {@link fixed}, each overriding some columns. */
function file(...rows: readonly Readonly<Record<string, string>>[]): string {
  const defaults: Readonly<Record<string, string>> = {
    date_releve: '2026-10-04',
    reseau: 'enedis',
    puissance_kva: '6',
    option: 'base',
    fournisseur: 'Fournisseur Exemple',
    offre: 'Offre Fixe',
    type_prix: 'Prix fixe',
    abonnement_mensuel_ttc_eur: '12.30',
    prix_kwh_base_ttc_eur: '0.1910',
  };
  const lines = rows.map((row) =>
    header
      .split(',')
      .map((column) => row[column] ?? defaults[column] ?? '')
      .join(','),
  );
  return [header, ...lines, ''].join('\n');
}

/** The plan of a result, after checking that it and its report are valid. */
function planOf(
  result: ConversionResult<TariffPlan>,
  selection: BoncourantOfferSelection = fixed,
): TariffPlan {
  if (result.data === undefined) throw new Error(`no plan: ${result.warnings.join('; ')}`);
  const plan = schemaValid('tariff-plan', result.data);
  const report = schemaValid(
    'conversion-report',
    toConversionReport(result, boncourantReportSource(selection)),
  );
  expect(validatePivotSemantics({ plan, report }, consumer)).toEqual([]);
  return plan;
}

const codesOf = (result: ConversionResult<unknown>) =>
  result.classifiedWarnings?.map(({ code, path }) => (path === undefined ? code : [code, path]));
const effective = (plan: TariffPlan) => plan.versions.map((v) => v.effective);

describe('listBoncourantOffers', () => {
  test('names each offer once, in file order', () => {
    const offers = listBoncourantOffers(csv).data!;
    expect(offers).toHaveLength(6);
    expect(offers[0]).toEqual(fixed);
    expect(offers.map((o) => o.offer)).toContain('Offre "Verte"');
  });

  test('refuses what is not the household file', () => {
    expect(codesOf(listBoncourantOffers('a,b\n1,2\n'))).toEqual([
      'NOT_A_BONCOURANT_HOUSEHOLD_FILE',
    ]);
  });
});

describe('versions', () => {
  test('resolve the days read, and leave the days around a change without a price', () => {
    const plan = planOf(importBoncourantOffer(csv, fixed));
    const schedule = resolvePlan({
      plan,
      observations: [],
      period: { fromTariffDay: '2026-10-11', toTariffDay: '2026-10-19' },
    }).data!;
    expect(schedule.intervals.map((i) => i.pricePerKwh)).toEqual(['0.1910', '0.1850']);
    expect(new Set(schedule.gaps.map((g) => g.reason))).toEqual(new Set(['NO_EFFECTIVE_VERSION']));
    // 2026-10-12 to 2026-10-17.
    expect(schedule.gaps).toHaveLength(6);
  });

  test('need neither ordered rows nor ordered columns', () => {
    const shuffled = file({ date_releve: '2026-10-11' }, { date_releve: '2026-10-04' })
      .split('\n')
      .map((line) => line.split(',').reverse().join(','))
      .join('\n');
    expect(effective(planOf(importBoncourantOffer(shuffled, fixed)))).toEqual([
      { from: '2026-10-04', to: '2026-10-12' },
    ]);
  });

  test('leave the days of a missed weekly reading of the whole network without a price', () => {
    const rows = file(
      { date_releve: '2026-10-04' },
      // Late by three days, still the reading of the week.
      { date_releve: '2026-10-14' },
      // No reading of the network for eleven days.
      { date_releve: '2026-10-25' },
      { date_releve: '2026-12-01' },
    );
    const plan = planOf(importBoncourantOffer(rows, fixed));
    expect(effective(plan)).toEqual([
      { from: '2026-10-04', to: '2026-10-15' },
      { from: '2026-10-25', to: '2026-10-26' },
      { from: '2026-12-01', to: '2026-12-02' },
    ]);
    const schedule = resolvePlan({
      plan,
      observations: [],
      period: { fromTariffDay: '2026-11-01', toTariffDay: '2026-11-02' },
    }).data!;
    expect(schedule.intervals).toEqual([]);
    expect(schedule.gaps.map((g) => g.reason)).toEqual(['NO_EFFECTIVE_VERSION']);
  });

  test('say in the plan itself that their dates are readings', () => {
    const { notes } = planOf(importBoncourantOffer(csv, fixed)).provenance;
    expect(notes!.join(' ')).toContain('not effective dates stated by the supplier');
  });

  test('ignore the readings of another network', () => {
    const rows = file(
      { date_releve: '2026-10-04' },
      { date_releve: '2026-10-07', reseau: 'autre' },
      { date_releve: '2026-10-11' },
    );
    expect(effective(planOf(importBoncourantOffer(rows, fixed)))).toHaveLength(1);
  });

  test('split when only the price type changes', () => {
    const rows = file({}, { date_releve: '2026-10-11', type_prix: 'Prix indexé' });
    expect(effective(planOf(importBoncourantOffer(rows, fixed)))).toHaveLength(2);
  });

  test('count a row listed twice once', () => {
    expect(effective(planOf(importBoncourantOffer(file({}, {}), fixed)))).toEqual([
      { from: '2026-10-04', to: '2026-10-05' },
    ]);
  });
});

describe('prices', () => {
  test('keep the digits of the file', () => {
    const long = '0.190000000001';
    const plan = planOf(importBoncourantOffer(file({ prix_kwh_base_ttc_eur: long }), fixed));
    expect(plan.versions[0]!.componentGroups[0]!.elements[0]!.priceComponents[0]!.price).toBe(long);
  });

  test('an empty cell is an unknown price, not zero', () => {
    const rows = file({ abonnement_mensuel_ttc_eur: '' });
    const result = importBoncourantOffer(rows, fixed);
    const plan = planOf(result);
    expect(plan.versions[0]!.componentGroups[1]!.elements[0]!.priceComponents[0]!.price).toBeNull();
    expect(codesOf(result)).toContainEqual(['PRICE_NOT_STATED', '/0/abonnement_mensuel_ttc_eur']);
  });

  test.each(['-0.1', '1e3', '0,19', ' 0.19', 'NaN', '1'.repeat(400)])('refuse %j', (price) => {
    const quoted = price.includes(',') ? `"${price}"` : price;
    const result = importBoncourantOffer(file({ prix_kwh_base_ttc_eur: quoted }), fixed);
    expect(codesOf(result)).toEqual([['MALFORMED_FIELD', '/0/prix_kwh_base_ttc_eur']]);
  });

  test('refuse a price the option does not use', () => {
    const result = importBoncourantOffer(file({ prix_kwh_hp_ttc_eur: '0.21' }), fixed);
    expect(codesOf(result)).toEqual([['UNEXPECTED_PRICE', '/0/prix_kwh_hp_ttc_eur']]);
  });
});

test('a green claim the file does not define gives neither a declaration nor a share', () => {
  const result = importBoncourantOffer(file({ offre_verte: 'true', part_verte_pct: '100' }), fixed);
  expect(planOf(result)).not.toHaveProperty('energyMixes');
  expect(codesOf(result)).toContainEqual(['GREEN_SHARE_NOT_CARRIED', '/0/offre_verte']);
});

describe('refusals', () => {
  const rowsWith = (row: Readonly<Record<string, string>>, over: object = {}) =>
    codesOf(importBoncourantOffer(file(row), { ...fixed, ...over }));

  test.each([
    ['an unknown option', { option: 'tempo' }, { option: 'tempo' }, 'UNKNOWN_OPTION', 'option'],
    [
      'a power that is not a number',
      { puissance_kva: 'six' },
      { subscribedPowerKva: 'six' },
      'MALFORMED_FIELD',
      'puissance_kva',
    ],
    [
      'an unnamed supplier',
      { fournisseur: '' },
      { supplier: '' },
      'MALFORMED_FIELD',
      'fournisseur',
    ],
    ['an unnamed offer', { offre: '' }, { offer: '' }, 'MALFORMED_FIELD', 'offre'],
    ['an impossible date', { date_releve: '2026-02-30' }, {}, 'MALFORMED_FIELD', 'date_releve'],
  ])('%s', (_name, row, selection, code, column) => {
    expect(rowsWith(row, selection)).toEqual([[code, `/0/${column}`]]);
  });

  test.each([
    ['text after a quoted cell', `${header}\n"2026-10-04"x\n`, 'MALFORMED_CSV'],
    ['an unclosed quote', `${header}\n"2026-10-04`, 'MALFORMED_CSV'],
    ['a short row', `${header}\n2026-10-04,enedis\n`, 'MALFORMED_ROW'],
    ['an empty text', '', 'NOT_A_BONCOURANT_HOUSEHOLD_FILE'],
    ['a repeated column', file({}).replace('reseau', 'option'), 'NOT_A_BONCOURANT_HOUSEHOLD_FILE'],
    [
      'two column names in one quoted cell',
      `${combinedHeader}\n${'x,'.repeat(20)}x\n`,
      'NOT_A_BONCOURANT_HOUSEHOLD_FILE',
    ],
    ['a lone surrogate', `${header}\uD800`, 'NOT_A_BONCOURANT_FILE'],
    ['a parsed document', [] as unknown as string, 'NOT_A_BONCOURANT_FILE'],
  ])('%s', (_name, text, code) => {
    const [finding] = importBoncourantOffer(text, fixed).classifiedWarnings!;
    expect(finding!.code).toBe(code);
  });

  test('provenance options the schema rejects', () => {
    expect(codesOf(importBoncourantOffer(csv, fixed, { retrievedAt: 'today' }))).toEqual([
      'INVALID_RETRIEVED_AT_OPTION',
    ]);
  });
});

test('reads a byte order mark, CRLF line ends and quoted line breaks', () => {
  const offer = 'Offre\r\nsur deux lignes';
  const text = `\uFEFF${file({ offre: `"${offer}"` }).replaceAll(/(?<!\r)\n/g, '\r\n')}`;
  expect(planOf(importBoncourantOffer(text, { ...fixed, offer })).name).toBe(offer);
});

test('two offers whose names hold the separator keep different ids', () => {
  const rows = file({ fournisseur: 'A/B', offre: 'C' }, { fournisseur: 'A', offre: 'B/C' });
  const id = (supplier: string, offer: string) => {
    const selection = { ...fixed, supplier, offer };
    return planOf(importBoncourantOffer(rows, selection), selection).id;
  };
  expect(id('A/B', 'C')).not.toBe(id('A', 'B/C'));
});

test('copies where and when the file was retrieved', () => {
  const options = {
    uri: 'https://example.org/offres-particuliers.csv',
    retrievedAt: '2026-10-26T08:00:00Z',
  };
  expect(planOf(importBoncourantOffer(csv, fixed, options)).provenance).toMatchObject(options);
});
