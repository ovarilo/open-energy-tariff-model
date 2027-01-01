import { describe, expect, test } from 'vite-plus/test';
import { isProvider } from '../../src/domain/provider-options.ts';
import { validatePivotDocument } from '../../src/validation/pivot/validate-document.ts';
import { join } from 'node:path';
import { readJson, repositoryRoot } from '../support/fixtures.ts';

const full = {
  id: 'example-brand',
  name: 'Example Brand',
  legalName: 'EXAMPLE ENERGY SA',
  country: 'FR',
  website: 'https://www.example.com/',
  logo: 'http://www.example.com/logo.svg',
  identifiers: [
    { scheme: 'FR-SIREN', value: '000000000' },
    { scheme: 'LEI', value: 'EXAMPLE0000000000000' },
  ],
};
const siren = full.identifiers[0]!;
const mix = {
  year: '2025',
  shares: { NUCLEAR: '70.5', OIL: '0', GENERAL_GREEN: '29' },
  co2GramsPerKwh: '15',
  nuclearWasteGramsPerKwh: '0.002',
  uri: 'https://www.example.com/mix',
};

/** Whether the schema accepts a minimal plan with this provider. */
function schemaAccepts(provider: unknown): boolean {
  const plan = readJson(
    join(repositoryRoot, 'spec/conformance/0.1/schema/valid/tariff-plan-minimal.json'),
  ) as object;
  return validatePivotDocument('tariff-plan', { ...plan, provider }).ok;
}

describe('isProvider', () => {
  test.each([
    [full],
    [{ name: 'Example Brand' }],
    [{ name: 'x', identifiers: [siren, { ...siren, value: '000000001' }] }],
    [{ name: 'x', energyMixes: [{ shares: { WIND: '100.0' } }] }],
    [{ name: 'x', energyMixes: [mix, { ...mix, year: '2024' }] }],
    [{ name: 'x', energyMixes: [{ greenDeclaration: 'NOT_GREEN' }] }],
    [{ name: 'x', energyMixes: [{ nuclearWasteGramsPerKwh: '0' }] }],
  ])('accepts %j, as the schema does', (provider) => {
    expect(isProvider(provider)).toBe(true);
    expect(schemaAccepts(provider)).toBe(true);
  });

  test.each([
    [null],
    ['Example Brand'],
    [[full]],
    [{ id: 'x' }],
    [{ ...full, name: '' }],
    [{ ...full, id: '' }],
    [{ ...full, legalName: '' }],
    [{ ...full, country: 'fr' }],
    [{ ...full, country: 'FRA' }],
    [{ ...full, country: 'FR\n' }],
    [{ ...full, website: 'www.example.com' }],
    [{ ...full, website: 'javascript:alert(1)' }],
    [{ ...full, logo: 'data:image/png;base64,AAAA' }],
    [{ ...full, logo: null }],
    [{ ...full, identifiers: [] }],
    [{ ...full, identifiers: siren }],
    [{ ...full, identifiers: [siren, { ...siren }] }],
    [{ ...full, identifiers: [{ value: '000000000' }] }],
    [{ ...full, identifiers: [{ scheme: 'siren', value: '000000000' }] }],
    [{ ...full, identifiers: [{ scheme: 'FR-SIREN', value: '000 000 000' }] }],
    [{ ...full, identifiers: [{ scheme: 'FR-SIREN', value: 0 }] }],
    [{ ...full, identifiers: [{ ...siren, issuer: 'INSEE' }] }],
    [{ ...full, siren: '000000000' }],
    [{ ...full, energyMixes: [] }],
    [{ ...full, energyMixes: [{ year: '2025' }] }],
    [{ ...full, energyMixes: [{ ...mix, year: 2025 }] }],
    [{ ...full, energyMixes: [{ ...mix, shares: {} }] }],
    [{ ...full, energyMixes: [{ ...mix, shares: { HYDROGEN: '1' } }] }],
    [{ ...full, energyMixes: [{ ...mix, shares: { WIND: '100.1' } }] }],
    [{ ...full, energyMixes: [{ ...mix, greenDeclaration: true }] }],
    [{ ...full, energyMixes: [{ ...mix, supplierName: 'Brand' }] }],
    [{ ...full, constructor: 'x' }],
  ])('refuses %j, as the schema does', (provider) => {
    expect(isProvider(provider)).toBe(false);
    expect(schemaAccepts(provider)).toBe(false);
  });

  test('reads a member set to undefined as absent and refuses a sparse list', () => {
    expect(isProvider({ name: 'x', id: undefined })).toBe(true);
    expect(isProvider({ name: undefined })).toBe(false);
    expect(isProvider({ name: 'x', identifiers: Array(1) })).toBe(false);
  });
});
