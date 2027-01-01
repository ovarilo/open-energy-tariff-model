import { Decimal } from 'decimal.js';
import type { DecimalString, PriceValue } from './pivot-common.ts';
import type {
  ConsumptionTier,
  ConsumptionTiers,
  EnergyDimension,
  PriceComponent,
} from './tariff-plan.ts';

/**
 * Every price per kWh an energy component states, with its reference tokens
 * within the component; none when a formula gives it (§4.7.3).
 */
export const energyPrices = (
  component: Extract<PriceComponent, { dimension: EnergyDimension }>,
): { readonly price: PriceValue; readonly path: readonly (string | number)[] }[] =>
  component.priceFormula !== undefined
    ? []
    : component.consumptionTiers === undefined
      ? [{ price: component.price, path: ['price'] }]
      : component.consumptionTiers.steps.map(({ price }, i) => ({
          price,
          path: ['consumptionTiers', 'steps', i, 'price'],
        }));

/** The steps that break the order of ETP-SEM-041: increasing bounds, none on the last step only. */
export function misplacedTiers({
  steps,
}: ConsumptionTiers): { readonly step: number; readonly reason: string }[] {
  return steps.flatMap(({ upToKwh }, step) => {
    if (step === steps.length - 1) {
      return upToKwh === undefined ? [] : [{ step, reason: 'the last step has an upper bound' }];
    }
    if (upToKwh === undefined) {
      return [{ step, reason: 'a step before the last has no upper bound' }];
    }
    const previous = steps[step - 1]?.upToKwh;
    return previous !== undefined && new Decimal(upToKwh).lte(previous)
      ? [{ step, reason: `bound ${upToKwh} kWh does not exceed the previous one, ${previous} kWh` }]
      : [];
  });
}

/** The step that holds a quantity, its upper bound included (§4.7.2). */
export const tierOf = ({ steps }: ConsumptionTiers, kwh: DecimalString): ConsumptionTier =>
  steps.find(({ upToKwh }) => upToKwh === undefined || new Decimal(kwh).lte(upToKwh))!;
