import { describe, expect, test } from 'vite-plus/test';
import type { EnergyMix } from '../../src/domain/tariff-plan.ts';
import {
  exportOfferDescription,
  type OfferDescription,
  type OfferDescriptionOptions,
} from '../../src/exporters/ocpi/offer-description.ts';

const exported = (energyMixes: EnergyMix[], options: OfferDescriptionOptions = {}) =>
  exportOfferDescription(
    { id: 'p', name: 'Offer', energyMixes },
    { planIsElectricityOffer: true, ...options },
  );

const paths = (result: ReturnType<typeof exported>) => result.findings.map((f) => f.path);

describe('the description of an offer in an OCPI tariff (RFC §4.8)', () => {
  const years: EnergyMix[] = [
    { year: '2024', shares: { NUCLEAR: '100' } },
    { year: '2025', shares: { GAS: '100' } },
    { shares: { COAL: '100' } },
  ];

  test.each([
    [undefined, 'GAS', ['/energyMixes/0', '/energyMixes/1/year', '/energyMixes/2']],
    ['2024', 'NUCLEAR', ['/energyMixes/0/year', '/energyMixes/1', '/energyMixes/2']],
  ])('exports the latest year, or the one asked for (%s)', (energyMixYear, source, reported) => {
    const result = exported(years, { energyMixYear });
    expect(result.energyMix?.energy_sources).toEqual([{ source, percentage: 100 }]);
    expect(paths(result)).toEqual(reported);
  });

  test('exports no mix for a year the plan has none for, rather than another year', () => {
    const result = exported(years, { energyMixYear: '2023' });
    expect(result.energyMix).toBeUndefined();
    expect(paths(result)).toEqual(['/energyMixes/0', '/energyMixes/1', '/energyMixes/2', '/name']);
  });

  test('adds the sources OCPI does not name to the general ones, without binary rounding', () => {
    const result = exported([
      { shares: { GENERAL_FOSSIL: '0.1', OIL: '0.2', BIOMASS: '90', GEOTHERMAL: '9.7' } },
    ]);
    expect(result.energyMix?.energy_sources).toEqual([
      { source: 'GENERAL_FOSSIL', percentage: 0.3 },
      { source: 'GENERAL_GREEN', percentage: 99.7 },
    ]);
  });

  test('rounds the figures of a complete mix to the decimals of OCPI', () => {
    const result = exported([
      { shares: { NUCLEAR: '70.12345', WATER: '29.87655' }, co2GramsPerKwh: '15.00001' },
    ]);
    expect(result.energyMix).toMatchObject({
      energy_sources: [
        { source: 'NUCLEAR', percentage: 70.1234 },
        { source: 'WATER', percentage: 29.8766 },
      ],
      environ_impact: [{ category: 'CARBON_DIOXIDE', amount: 15 }],
    });
    expect(paths(result)).toEqual([
      '/energyMixes/0/shares',
      '/energyMixes/0/shares',
      '/energyMixes/0/co2GramsPerKwh',
    ]);
  });

  test.each<[EnergyMix['shares'] & object, boolean]>([
    [{ NUCLEAR: '2' }, false],
    [{ NUCLEAR: '98.9' }, false],
    [{ NUCLEAR: '70', WATER: '29' }, true],
    [{ NUCLEAR: '70', WATER: '31' }, true],
    [{ NUCLEAR: '70', WATER: '31.01' }, false],
    [{ NUCLEAR: '80', GAS: '80' }, false],
    // Within the tolerance, but OCPI allows no category above 100.
    [{ GENERAL_FOSSIL: '60', OIL: '40.5' }, false],
  ])('lists the sources of %j: %s', (shares, listed) => {
    const result = exported([{ greenDeclaration: 'NOT_GREEN', shares, co2GramsPerKwh: '20' }]);
    expect(result.energyMix).toMatchObject({
      is_green_energy: false,
      environ_impact: [{ category: 'CARBON_DIOXIDE', amount: 20 }],
      energy_product_name: 'Offer',
    });
    expect(result.energyMix?.energy_sources !== undefined).toBe(listed);
    expect(paths(result)).toEqual(listed ? [] : ['/energyMixes/0/shares']);
  });

  test('exports the declaration of the publisher and reports that the figures contradict it', () => {
    const result = exported([{ greenDeclaration: 'GREEN', shares: { WIND: '40', GAS: '60' } }]);
    expect(result.energyMix?.is_green_energy).toBe(true);
    expect(paths(result)).toEqual(['/energyMixes/0/greenDeclaration']);
  });

  test('does not guess the flag when an impact is unknown', () => {
    const result = exported([{ shares: { WIND: '100' } }]);
    expect(result.energyMix).toBeUndefined();
    expect(paths(result)).toEqual(['/energyMixes/0', '/name']);
  });

  test('never exports the mix of a supplier as that of the offer', () => {
    const plan: OfferDescription = {
      id: 'p',
      name: 'Green offer',
      provider: {
        name: 'Brand',
        energyMixes: [{ year: '2025', greenDeclaration: 'GREEN', shares: { WIND: '100' } }],
      },
    };
    const result = exportOfferDescription(plan, { planIsElectricityOffer: true });
    expect(result.energyMix).toBeUndefined();
    expect(result.findings.every((f) => f.category === 'DISPLAY_FIELD')).toBe(true);
    expect(result.findings.map((f) => f.path)).toEqual([
      '/provider/energyMixes/0',
      '/provider/name',
      '/name',
    ]);
  });

  test('reports each member of the applicability, which OCPI cannot hold', () => {
    const result = exportOfferDescription({
      id: 'p',
      name: 'Offer',
      applicability: {
        areas: [{ country: 'FR' }],
        requires: [{ type: 'ELECTRIC_VEHICLE' }],
      },
    });
    expect(result.findings.every((f) => f.category === 'DISPLAY_FIELD')).toBe(true);
    expect(result.findings.map((f) => f.path)).toEqual([
      '/name',
      '/applicability/areas',
      '/applicability/requires',
    ]);
  });
});
