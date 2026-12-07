import { describe, expect, test } from 'vite-plus/test';
import * as publicApi from '../../src/index.ts';
import { SPEC_VERSION } from '../../src/index.ts';
import type { ContractParameters, TariffDefinition } from '../../src/index.ts';
import { legacyToPivotPlan } from '../../src/resolution/legacy-to-pivot.ts';
import { validatePivotDocument } from '../../src/validation/pivot/validate-document.ts';
import { validatePivotSemantics } from '../../src/validation/pivot/semantic.ts';
import { readFixture } from '../support/fixtures.ts';

const base = readFixture('ir', 'synthetic-base.6kva.json') as TariffDefinition;
const hphc = readFixture('ir', 'synthetic-peak-off-peak.6kva.json') as TariffDefinition;
const tempo = readFixture('ir', 'synthetic-tempo.6kva.json') as TariffDefinition;

const options = {
  implementedSpecVersion: SPEC_VERSION,
  implementedExtensions: [] as string[],
} as const;

describe('legacyToPivotPlan', () => {
  test('stays internal: the public entry exports resolvePlan, not the temporary mapping', () => {
    expect(Object.keys(publicApi)).toContain('resolvePlan');
    expect(Object.keys(publicApi)).not.toContain('legacyToPivotPlan');
  });

  test.each([
    ['BASE', base],
    ['HP/HC', hphc],
    ['Tempo', tempo],
  ])('%s becomes a schema-valid 0.1 plan with no semantic finding', (_, definition) => {
    const { plan } = legacyToPivotPlan(definition);
    expect(validatePivotDocument('tariff-plan', plan)).toMatchObject({ ok: true });
    expect(validatePivotSemantics({ plan }, options)).toEqual([]);
  });

  test('BASE keeps the plan fields and turns each version into energy and subscription groups', () => {
    const { plan, contract } = legacyToPivotPlan(base);
    expect(contract).toBeUndefined();
    expect(plan).toMatchObject({
      specVersion: '0.1',
      id: base.id,
      name: base.offer,
      currency: base.currency,
      timeZone: base.timeZone,
      priceBasis: base.priceBasis,
      calendarReferences: [],
      provenance: base.provenance,
    });
    const version = base.versions[0]!;
    const fixed = version.components.filter((c) => c.kind === 'FIXED');
    expect(plan.versions[0]).toEqual({
      id: version.id,
      effective: version.effective,
      parameters: { subscribedPowerKva: version.subscribedPowerKva },
      componentGroups: [
        {
          id: 'energy',
          composition: 'EXCLUSIVE',
          elements: [
            {
              id: 'energy',
              conditions: {},
              priceComponents: [{ dimension: 'ENERGY', price: '0.1800' }],
            },
          ],
        },
        {
          id: 'subscription',
          composition: 'SUM',
          elements: fixed.map((c) => ({
            id: c.id,
            priceComponents: [{ dimension: 'SUBSCRIPTION', price: c.amount, period: c.period }],
          })),
        },
      ],
    });
  });

  test('HP/HC keeps the contract time bands and maps the contract parameters', () => {
    const parameters: ContractParameters = {
      tariffId: hphc.id,
      subscribedPowerKva: '6',
      offPeakWindows: [{ start: '22:00', end: '06:00' }],
    };
    const { plan, contract } = legacyToPivotPlan(hphc, parameters);
    expect(plan.versions[0]!.componentGroups[0]!.elements).toEqual([
      {
        id: 'energy-off-peak',
        conditions: { contractTimeBand: 'OFF_PEAK' },
        priceComponents: [{ dimension: 'ENERGY', price: '0.1500' }],
      },
      {
        id: 'energy-peak',
        conditions: { contractTimeBand: 'PEAK' },
        priceComponents: [{ dimension: 'ENERGY', price: '0.2400' }],
      },
    ]);
    expect(contract).toEqual({
      specVersion: '0.1',
      tariffPlanId: hphc.id,
      parameters: {
        subscribedPowerKva: '6',
        offPeakWindows: [
          { start: '22:00', end: '24:00' },
          { start: '00:00', end: '06:00' },
        ],
      },
    });
    expect(validatePivotDocument('contract', contract)).toMatchObject({ ok: true });
    expect(validatePivotSemantics({ plan, contract: contract! }, options)).toEqual([]);
  });

  test('Tempo renames calendar dependencies and calendar value conditions', () => {
    const { plan } = legacyToPivotPlan(tempo);
    expect(plan.calendarReferences).toEqual(
      tempo.calendarDependencies.map((d) => ({
        calendarId: d.calendar,
        dayStartsAt: d.dayStartsAt,
        values: d.values,
      })),
    );
    const conditions = plan.versions[0]!.componentGroups[0]!.elements.map((e) => e.conditions);
    expect(conditions).toContainEqual(
      expect.objectContaining({ calendarValue: { calendarId: 'FR_TEMPO', value: 'RED' } }),
    );
  });

  test('a supplier becomes the provider name', () => {
    const { plan } = legacyToPivotPlan({ ...base, supplier: 'Synthetic Energy' });
    expect(plan.provider).toEqual({ name: 'Synthetic Energy' });
  });
});
