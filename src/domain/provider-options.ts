import { isAbsoluteUri } from './provenance-options.ts';
import type { TariffPlanProvider } from './tariff-plan.ts';

const COUNTRY = /^[A-Z]{2}$/;
const SCHEME = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/;
const VALUE = /^[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/;

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isWebAddress = (value: unknown): boolean => isAbsoluteUri(value) && /^https?:/.test(value);
const matches =
  (pattern: RegExp) =>
  (value: unknown): boolean =>
    typeof value === 'string' && pattern.test(value);

const MEMBERS: ReadonlyMap<string, (value: unknown) => boolean> = new Map([
  ['id', isText],
  ['name', isText],
  ['legalName', isText],
  ['country', matches(COUNTRY)],
  ['website', isWebAddress],
  ['logo', isWebAddress],
  ['identifiers', areIdentifiers],
]);

/** What {@link isProvider} asks for, to complete "The import option … is not …". */
export const PROVIDER_RULE =
  'a supplier with a non-empty name and, if given, a non-empty id or legalName, a two-letter ' +
  'country, an http(s) website or logo, and distinct { scheme, value } identifiers';

/**
 * Whether the 0.1 schema accepts a caller's value as the provider of a plan
 * (common.schema.json#/$defs/provider), so that an import never succeeds with
 * a plan that fails validation. A member set to `undefined` counts as absent.
 */
export function isProvider(value: unknown): value is TariffPlanProvider {
  return (
    isRecord(value) &&
    value['name'] !== undefined &&
    Object.entries(value).every(([key, member]) => {
      const accepts = MEMBERS.get(key);
      return accepts !== undefined && (member === undefined || accepts(member));
    })
  );
}

function areIdentifiers(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  // Array.from visits the holes of a sparse array, which `every` skips.
  const entries: unknown[] = Array.from(value);
  if (!entries.every(isIdentifier)) return false;
  // Neither pattern allows a space, so the joined text is unique per pair.
  return new Set(entries.map((e) => `${e.scheme} ${e.value}`)).size === entries.length;
}

function isIdentifier(value: unknown): value is { scheme: string; value: string } {
  return (
    isRecord(value) &&
    Object.keys(value).length === 2 &&
    matches(SCHEME)(value['scheme']) &&
    matches(VALUE)(value['value'])
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
