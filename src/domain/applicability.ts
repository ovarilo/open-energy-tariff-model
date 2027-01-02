import { Decimal } from 'decimal.js';
import type { Applicability } from './tariff-plan.ts';

/** Whether no yearly consumption lies within both bounds, which are included (§4.10, ETP-SEM-053). */
export const holdsNoConsumption = ({
  min,
  max,
}: NonNullable<Applicability['annualConsumptionKwh']>): boolean =>
  min !== undefined && max !== undefined && new Decimal(min).gt(max);
