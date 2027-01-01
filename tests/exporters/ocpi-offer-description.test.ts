import { describe, expect, test } from 'vite-plus/test';
import type { EnergyMix } from '../../src/domain/tariff-plan.ts';
import {
  exportOfferDescription,
  type OfferDescription,
} from '../../src/exporters/ocpi/offer-description.ts';

const exported = (...energyMixes: EnergyMix[]) =>
  exportOfferDescription({ id: 'p', name: 'Offer', energyMixes });

const paths = (result: ReturnType<typeof exported>) => result.findings.map((f) => f.path);

describe('the description of an offer in an OCPI tariff (RFC §4.8)', () => {
  test('exports the most recent year, wherever it stands, and reports the others', () => {
    const result = exported(
      { year: '2024', shares: { NUCLEAR: '1' } },
      { year: '2025', shares: { NUCLEAR: '2' } },
      { shares: { NUCLEAR: '3' } },
    );
    expect(result.energyMix?.energy_sources).toEqual([{ source: 'NUCLEAR', percentage: 2 }]);
    expect(paths(result)).toEqual(['/energyMixes/0', '/energyMixes/1/year', '/energyMixes/2']);
  });

  test('adds the sources OCPI does not name to the general ones, without binary rounding', () => {
    const result = exported({
      shares: { GENERAL_FOSSIL: '0.1', OIL: '0.2', BIOMASS: '1', GEOTHERMAL: '2' },
    });
    expect(result.energyMix?.energy_sources).toEqual([
      { source: 'GENERAL_FOSSIL', percentage: 0.3 },
      { source: 'GENERAL_GREEN', percentage: 3 },
    ]);
  });

  test('reports a figure with more decimals than OCPI holds', () => {
    const result = exported({ shares: { NUCLEAR: '70.12345' }, co2GramsPerKwh: '15.00001' });
    expect(result.energyMix).toMatchObject({
      energy_sources: [{ source: 'NUCLEAR', percentage: 70.1234 }],
      environ_impact: [{ category: 'CARBON_DIOXIDE', amount: 15 }],
    });
    expect(paths(result)).toEqual(['/energyMixes/0/shares', '/energyMixes/0/co2GramsPerKwh']);
  });

  test('writes no mix when one OCPI category would exceed 100 %', () => {
    const result = exported({ shares: { GENERAL_FOSSIL: '60', OIL: '60' } });
    expect(result.energyMix).toBeUndefined();
    expect(paths(result)).toEqual(['/energyMixes/0', '/name']);
  });

  test('never exports the mix of a supplier as that of the offer', () => {
    const plan: OfferDescription = {
      id: 'p',
      name: 'Green offer',
      provider: { name: 'Brand', energyMixes: [{ year: '2025', shares: { WIND: '100' } }] },
    };
    const result = exportOfferDescription(plan);
    expect(result.energyMix).toBeUndefined();
    expect(result.findings.every((f) => f.category === 'DISPLAY_FIELD')).toBe(true);
    expect(result.findings.map((f) => f.path)).toEqual([
      '/provider/energyMixes/0',
      '/provider/name',
      '/name',
    ]);
  });
});
