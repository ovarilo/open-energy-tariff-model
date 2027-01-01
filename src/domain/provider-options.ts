import { isAbsoluteUri } from './provenance-options.ts';
import { ENERGY_SOURCES, GREEN_DECLARATIONS, type TariffPlanProvider } from './tariff-plan.ts';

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
  ['energyMixes', areEnergyMixes],
]);

const PERCENTAGE = /^(?:\d{1,2}(?:\.\d+)?|100(?:\.0+)?)$/;
const QUANTITY = /^\d+(?:\.\d+)?$/;

const MIX_MEMBERS: ReadonlyMap<string, (value: unknown) => boolean> = new Map([
  ['year', matches(/^\d{4}$/)],
  ['shares', areShares],
  ['greenDeclaration', (value) => (GREEN_DECLARATIONS as readonly unknown[]).includes(value)],
  ['co2GramsPerKwh', matches(QUANTITY)],
  ['nuclearWasteGramsPerKwh', matches(QUANTITY)],
  ['uri', isWebAddress],
]);

/** A mix states at least one of them. */
const MIX_DISCLOSURES = ['shares', 'greenDeclaration', 'co2GramsPerKwh', 'nuclearWasteGramsPerKwh'];

/** What {@link isProvider} asks for, to complete "The import option … is not …". */
export const PROVIDER_RULE =
  'a supplier with a non-empty name and, if given, a non-empty id or legalName, a two-letter ' +
  'country, an http(s) website or logo, distinct { scheme, value } identifiers, and energy mixes ' +
  'of distinct years with a figure or a green declaration and shares from "0" to "100"';

/**
 * Whether the 0.1 schema accepts a caller's value as the provider of a plan
 * (common.schema.json#/$defs/provider), so that an import never succeeds with
 * a plan that fails validation; the energy mixes also follow ETP-SEM-032. A
 * member set to `undefined` counts as absent.
 */
export function isProvider(value: unknown): value is TariffPlanProvider {
  return isRecord(value) && value['name'] !== undefined && hasOnly(MEMBERS, value);
}

function hasOnly(
  members: ReadonlyMap<string, (value: unknown) => boolean>,
  value: Record<string, unknown>,
): boolean {
  return Object.entries(value).every(([key, member]) => {
    const accepts = members.get(key);
    return accepts !== undefined && (member === undefined || accepts(member));
  });
}

function areEnergyMixes(value: unknown): boolean {
  if (!Array.isArray(value) || value.length === 0) return false;
  const mixes: unknown[] = Array.from(value);
  return (
    mixes.every(
      (m) =>
        isRecord(m) && MIX_DISCLOSURES.some((d) => m[d] !== undefined) && hasOnly(MIX_MEMBERS, m),
    ) && new Set((mixes as { year?: string }[]).map((m) => m.year)).size === mixes.length
  );
}

function areShares(value: unknown): boolean {
  return (
    isRecord(value) &&
    Object.keys(value).length > 0 &&
    Object.entries(value).every(
      ([source, share]) =>
        (ENERGY_SOURCES as readonly string[]).includes(source) && matches(PERCENTAGE)(share),
    )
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
