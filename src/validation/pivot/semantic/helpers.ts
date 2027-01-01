import type { TariffDayRange } from '../../../domain/calendar-observation-provider.ts';
import type { LocalDate } from '../../../domain/pivot-common.ts';
import type { SemanticRuleCode } from '../../../domain/semantic-rules.ts';
import { jsonPointer, type RuleViolation } from './finding.ts';

/** Reference tokens locating a value in a document. */
export type Tokens = readonly (string | number)[];

/** A violation of `code` at the value the tokens locate. */
export const violation = (
  code: SemanticRuleCode,
  tokens: Tokens,
  detail: string,
): RuleViolation => ({ code, path: jsonPointer(...tokens), detail });

/** Minutes since the start of the local date; `24:00` is its end (§3.3). */
export const minutesOf = (time: string) => {
  const [hours, minutes] = time.split(':');
  return Number(hours) * 60 + Number(minutes);
};

/** An identifier and where it was found. */
export interface Keyed {
  readonly key: string;
  readonly path: Tokens;
}

/** The entries whose key an earlier entry already holds, in order. */
export const laterDuplicates = (entries: Iterable<Keyed>): Keyed[] => {
  const seen = new Set<string>();
  const duplicates: Keyed[] = [];
  for (const entry of entries) {
    if (seen.has(entry.key)) duplicates.push(entry);
    else seen.add(entry.key);
  }
  return duplicates;
};

/** A violation of `code` at each entry whose key an earlier entry already holds. */
export const duplicateViolations = (
  entries: Iterable<Keyed>,
  code: SemanticRuleCode,
  detailOf: (key: string) => string,
): RuleViolation[] =>
  laterDuplicates(entries).map(({ key, path }) => violation(code, path, detailOf(key)));

/** Whether a tariff day is one the documents are used for: every day without a usage period (§7.4). */
export const isUsed = (tariffDay: LocalDate, usagePeriod: TariffDayRange | undefined) =>
  usagePeriod === undefined ||
  (usagePeriod.fromTariffDay <= tariffDay && tariffDay < usagePeriod.toTariffDay);
