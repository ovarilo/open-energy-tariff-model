import { expect, test } from 'vite-plus/test';
import type { EnergyMix } from '../../src/ocpi/v221/types.ts';
import { exportOfferDescription } from '../../src/exporters/ocpi/offer-description.ts';
import { importNativeOcpiTariff221 } from '../../src/importers/ocpi/import-native.ts';
import { nativeOcpiToTariffPlan } from '../../src/importers/ocpi/mapping.ts';

test.each<EnergyMix>([
  { is_green_energy: true },
  { is_green_energy: false },
  { is_green_energy: false, environ_impact: [{ category: 'CARBON_DIOXIDE', amount: 41.5 }] },
  { is_green_energy: true, supplier_name: 'Utility X', energy_product_name: 'Eco supply' },
  {
    is_green_energy: true,
    energy_sources: [
      { source: 'GAS', percentage: 60 },
      { source: 'WIND', percentage: 40 },
    ],
  },
])('%j survives OCPI → plan → OCPI', (energyMix) => {
  const native = importNativeOcpiTariff221({
    country_code: 'FR',
    party_id: 'OVA',
    id: 'MIX',
    currency: 'EUR',
    start_date_time: '2026-03-28T23:00:00Z',
    elements: [{ price_components: [{ type: 'ENERGY', price: 0.45, step_size: 1 }] }],
    energy_mix: energyMix,
    last_updated: '2026-11-30T00:00:00Z',
  });
  const plan = nativeOcpiToTariffPlan(native.data!, {
    timeZone: 'Europe/Paris',
    offer: 'Fast charging 0.45 EUR/kWh',
  }).data!;

  expect(plan).not.toHaveProperty('provider');
  expect(exportOfferDescription(plan).energyMix).toEqual(energyMix);
});
