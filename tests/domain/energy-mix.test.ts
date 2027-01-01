import { expect, test } from 'vite-plus/test';
import { isWhollyGreen } from '../../src/domain/energy-mix.ts';
import type { EnergyMix } from '../../src/domain/tariff-plan.ts';

const zero = { co2GramsPerKwh: '0', nuclearWasteGramsPerKwh: '0.0' };

test.each<[EnergyMix, boolean | undefined]>([
  [{ shares: { WIND: '60', WATER: '40' }, ...zero }, true],
  [{ shares: { WIND: '60.4', WATER: '40', GAS: '0' }, ...zero }, true],
  // An impact left out is unknown, not zero.
  [{ shares: { WIND: '100' } }, undefined],
  [{ shares: { WIND: '100' }, co2GramsPerKwh: '0' }, undefined],
  [{ shares: { WIND: '99.9' }, ...zero }, undefined],
  [{ shares: { NUCLEAR: '0' } }, undefined],
  [{ ...zero }, undefined],
  // The declaration is the publisher's, not a figure.
  [{ greenDeclaration: 'GREEN' }, undefined],
  [{ shares: { NUCLEAR: '0.1' } }, false],
  [{ co2GramsPerKwh: '12' }, false],
  [{ shares: { WIND: '100' }, nuclearWasteGramsPerKwh: '0.001' }, false],
  // Impossible totals settle nothing.
  [{ shares: { WIND: '80', WATER: '80' }, ...zero }, undefined],
  [{ shares: { NUCLEAR: '80', GAS: '80' } }, undefined],
])('%j is wholly green: %s', (mix, expected) => {
  expect(isWhollyGreen(mix)).toBe(expected);
});
