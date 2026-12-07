import { Decimal } from 'decimal.js';
import type { DecimalString } from './tariff.ts';

/** Whether two decimal strings name the same number (`"6"` equals `"6.0"`), compared exactly. */
export const decimalStringsEqual = (a: DecimalString, b: DecimalString): boolean =>
  new Decimal(a).eq(b);
