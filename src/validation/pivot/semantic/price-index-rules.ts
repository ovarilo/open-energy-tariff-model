import { spanFaults } from '../../../domain/price-coverage.ts';
import type { PriceIndexSnapshot } from '../../../domain/price-index.ts';
import type { DocumentRule } from './finding.ts';
import { violation } from './helpers.ts';

/** ETP-SEM-070 and ETP-SEM-071: observations last, in order and without overlap. */
export const priceObservationsRule: DocumentRule<PriceIndexSnapshot> = ({ observations }) =>
  spanFaults(observations).map(({ rule, index, detail }) =>
    violation(rule, ['observations', index], detail),
  );
