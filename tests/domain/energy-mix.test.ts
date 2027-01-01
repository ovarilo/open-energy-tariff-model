import { expect, test } from 'vite-plus/test';
import { isWhollyGreen } from '../../src/domain/energy-mix.ts';
import type { EnergyMix } from '../../src/domain/tariff-plan.ts';

test.each<[EnergyMix, boolean | undefined]>([
  [{ shares: { WIND: '60', WATER: '40' } }, true],
  [{ shares: { WIND: '60.1', GENERAL_GREEN: '40' }, co2GramsPerKwh: '0' }, true],
  [{ shares: { WIND: '100', GAS: '0.0' } }, true],
  [{ shares: { WIND: '99.9' } }, undefined],
  [{ shares: { NUCLEAR: '0' } }, undefined],
  [{ shares: { NUCLEAR: '0.1' } }, false],
  [{ shares: { WIND: '100' }, co2GramsPerKwh: '12' }, false],
  [{ shares: { WIND: '100' }, nuclearWasteGramsPerKwh: '0.001' }, false],
])('%j is wholly green: %s', (mix, expected) => {
  expect(isWhollyGreen(mix)).toBe(expected);
});
