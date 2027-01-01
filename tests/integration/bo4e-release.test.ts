// Checks the synthetic BO4E fixtures against the pinned BO4E-Schemas and
// imports the real mako seed products. Skipped unless BO4E_SCHEMAS_DIR points
// at `src/bo4e_schemas` of BO4E-Schemas v202607.1.0 (fb4a8ab) and MAKO_DIR at
// a hupe1980/mako v0.53.0 (8ddaf4f) checkout; run it with
// `bun run test:bo4e-release`.
//
// Neither is vendored: BO4E-Schemas has no LICENSE file, and the fixtures stay
// synthetic so that fixtures/ holds no third-party data.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { describe, expect, test } from 'vite-plus/test';
import { importBo4e, importMakoProduct } from '../../src/importers/bo4e/index.ts';
import { fixturePath, readFixture } from '../support/fixtures.ts';

const schemasDir = process.env.BO4E_SCHEMAS_DIR;
const makoDir = process.env.MAKO_DIR;
const SCHEMA_URL =
  'https://raw.githubusercontent.com/BO4E/BO4E-Schemas/v202607.1.0/src/bo4e_schemas';

function schemaValidator(dir: string) {
  const ajv = new Ajv2020Module.default({ strict: false, allErrors: true });
  addFormatsModule.default(ajv);
  ajv.addFormat('decimal', true);
  for (const folder of ['bo', 'com', 'enum']) {
    for (const file of readdirSync(join(dir, folder))) {
      const schema = JSON.parse(readFileSync(join(dir, folder, file), 'utf8')) as object;
      ajv.addSchema(schema, `${SCHEMA_URL}/${folder}/${file}`);
    }
  }
  ajv.addSchema(
    JSON.parse(readFileSync(join(dir, 'ZusatzAttribut.json'), 'utf8')) as object,
    `${SCHEMA_URL}/ZusatzAttribut.json`,
  );
  return (bo: string, document: unknown) => {
    const validate = ajv.getSchema(`${SCHEMA_URL}/bo/${bo}.json`);
    if (validate === undefined) throw new Error(`no schema for ${bo}`);
    return validate(document)
      ? []
      : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);
  };
}

describe.skipIf(!schemasDir)('synthetic BO4E fixtures against BO4E-Schemas v202607.1.0', () => {
  const errors = schemasDir === undefined ? () => [] : schemaValidator(schemasDir);

  test.each([
    ['Tarifpreisblatt', 'tarifpreisblatt-eintarif.synthetic.json'],
    ['Tarifpreisblatt', 'tarifpreisblatt-messpreis-quartal.synthetic.json'],
    ['Tarif', 'tarif-time-of-use.synthetic.json'],
  ])('%s fixture %s is schema-valid', (bo, file) => {
    expect(errors(bo, readFixture('sources', 'bo4e', file))).toEqual([]);
  });

  test('the gap fixtures that are BO4E documents are schema-valid', () => {
    const schemaOf = new Map([
      ['TARIF', 'Tarif'],
      ['TARIFPREISBLATT', 'Tarifpreisblatt'],
    ]);
    const dir = fixturePath('sources', 'bo4e', 'gaps');
    const checked: string[] = [];
    for (const file of readdirSync(dir)) {
      const document = readFixture('sources', 'bo4e', 'gaps', file) as { _typ?: unknown };
      const bo = schemaOf.get(String(document._typ));
      if (bo === undefined) continue; // a mako product, not a BO4E object
      checked.push(file);
      expect([file, errors(bo, document)]).toEqual([file, []]);
    }
    expect(checked.length).toBeGreaterThanOrEqual(4);
  });

  test('a mako productd Tarifpreisblatt writes prices as strings, off the BO4E schema', () => {
    const product = readFixture('sources', 'bo4e', 'mako-product-strom.synthetic.json') as {
      data: unknown;
    };
    expect(
      errors('Tarifpreisblatt', product.data).filter((e) => e.endsWith('must be number')),
    ).toEqual([
      '/tarifpreise/0/preisstaffeln/0/preis must be number',
      '/tarifpreise/1/preisstaffeln/0/preis must be number',
    ]);
  });

  test('a switch time without a UTC offset is off the schema: format time needs one', () => {
    const tarif = JSON.parse(
      JSON.stringify(readFixture('sources', 'bo4e', 'tarif-time-of-use.synthetic.json')).replaceAll(
        '+01:00',
        '',
      ),
    ) as unknown;
    expect(
      errors('Tarif', tarif).filter((e) => e.endsWith('must match format "time"')),
    ).toHaveLength(8);
  });
});

describe.skipIf(!makoDir)('hupe1980/mako v0.53.0 seed products', () => {
  const seed = (file: string): unknown =>
    JSON.parse(
      readFileSync(join(makoDir ?? '', 'tools', 'mako-seed', 'world', file), 'utf8'),
    ) as unknown;

  test('the STROM seed product imports at the 20 ct/day and 32 ct/kWh productd documents', () => {
    // site/content/docs/services/productd.md:149-150: "grundpreis_ct_per_day
    // (20 ct/day) and arbeitspreis_ct_per_kwh (32 ct/kWh)".
    const result = importMakoProduct(seed('productd-product-strom.json'), {
      planId: 'MUSTERSTADT-STROM-ZUHAUSE',
    });
    expect(result.status).toBe('PARTIAL');
    expect(result.classifiedWarnings?.map((f) => f.code)).toEqual([
      'MAKO_PRICES_IN_CENTS',
      'MAKO_TIME_ZONE',
      'MAKO_NET_PRICES',
      'MAKO_SUPPLY_PRICES',
      'APPLICABILITY_AS_TEXT',
    ]);
    const groups = result.data?.versions[0]?.componentGroups;
    expect(groups?.map((g) => g.elements[0]?.priceComponents[0])).toEqual([
      { dimension: 'ENERGY', price: '0.32' },
      { dimension: 'SUBSCRIPTION', price: '0.20', period: 'DAY' },
    ]);
  });

  test('the GAS seed product and the grid price sheet are refused', () => {
    const gas = importBo4e(seed('productd-product-gas.json'), { planId: 'gas' });
    expect(gas.status).toBe('UNSUPPORTED');
    expect(gas.classifiedWarnings?.map((f) => f.code)).toEqual(['NOT_AN_ELECTRICITY_TARIFF']);
    expect(gas.warnings).toEqual([expect.stringContaining('only STROM products are imported')]);
    const sheet = importBo4e(seed('preisblatt-nb.json'));
    expect(sheet.status).toBe('UNSUPPORTED');
    expect(sheet.classifiedWarnings?.map((f) => f.code)).toEqual(['BO4E_OBJECT_NOT_IMPORTED']);
  });
});
