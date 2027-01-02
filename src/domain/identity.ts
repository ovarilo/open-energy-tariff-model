import { createHash } from 'node:crypto';
import type { PriceIndexSnapshot } from './price-index.ts';
import type { TariffPlan, TariffPlanVersion } from './tariff-plan.ts';

/**
 * Content identity: ids and revisions derived from content (sha256 of a
 * canonical JSON), never from the clock or randomness.
 */

/**
 * The refresh canonical form: JSON with object keys sorted at every depth;
 * `undefined` properties are dropped, as `JSON.stringify` does. Array order is
 * kept. Refresh ids and revisions hash it, and pinned hashes depend on its
 * exact output: do not change it.
 *
 * It is not RFC 8785 for array-index member names. Strings and numbers are
 * serialised as RFC 8785 prescribes, and members are sorted by UTF-16 code
 * units, but rebuilt into an object, which iterates array-index keys (`"1"`,
 * `"10"`) first in numeric order. Pivot documents hash {@link jcsCanonicalJson}.
 *
 * @throws RangeError on a non-finite number or a lone surrogate (RFC 8785
 *   §3.2.2.2, §3.2.2.3).
 * @throws TypeError on a value JSON cannot hold as is: `undefined` outside an
 *   object member (an array hole included), a function, a symbol, a bigint, or an object that is
 *   neither an array nor a plain object (Date, Map, class instance, Temporal
 *   value), which `JSON.stringify` would turn into something else.
 */
export function canonicalJson(value: unknown): string {
  assertPlainJson(value, '');
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(byName))
      : v,
  );
}

/**
 * JSON Canonicalization Scheme (RFC 8785): no insignificant whitespace, object
 * members sorted by the UTF-16 code units of their names at every depth,
 * array-index names included; strings and numbers serialised as ECMAScript
 * does (`-0` as `0`). `undefined` object members are dropped. Array order is
 * kept.
 *
 * @throws RangeError and TypeError on the same inputs as {@link canonicalJson}.
 */
export function jcsCanonicalJson(value: unknown): string {
  assertPlainJson(value, '');
  return serialise(value);
}

function serialise(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(serialise).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const members = Object.entries(value as Record<string, unknown>)
      .filter(([, member]) => member !== undefined)
      .sort(byName)
      .map(([name, member]) => `${JSON.stringify(name)}:${serialise(member)}`);
    return `{${members.join(',')}}`;
  }
  // null, a boolean, a string or a finite number, checked by assertPlainJson.
  return JSON.stringify(value);
}

/** Hex sha256 of the canonical JSON of `value`. */
export function contentHash(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}

/**
 * Content identity of a tariff plan version (OETM 0.1 §10.1): lowercase hex
 * SHA-256 of the UTF-8 bytes of the version object, as it appears in the plan
 * and every member included, serialised with RFC 8785.
 */
export function versionContentHash(version: TariffPlanVersion): string {
  return jcsHash(version);
}

/**
 * Content identity of a plan revision (OETM 0.1 §10.1): lowercase hex SHA-256
 * of the UTF-8 bytes of the whole plan document serialised with RFC 8785.
 */
export function planContentHash(plan: TariffPlan): string {
  return jcsHash(plan);
}

/**
 * Content identity of a price index snapshot (OETM 0.1 §10.1): as
 * {@link versionContentHash}, over the whole document.
 */
export function priceIndexSnapshotHash(snapshot: PriceIndexSnapshot): string {
  return jcsHash(snapshot);
}

function jcsHash(value: unknown): string {
  return sha256Hex(jcsCanonicalJson(value));
}

/** Lowercase hex SHA-256 of the UTF-8 bytes of `text`. */
export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Orders entries by name, comparing UTF-16 code units as `<` on strings does. */
function byName([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function assertPlainJson(value: unknown, path: string): void {
  if (value === null || typeof value === 'boolean') return;
  if (typeof value === 'string') return assertWellFormed(value, path);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError(`Cannot hash the non-finite number ${value} at ${where(path)}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    // An index loop, not forEach: forEach skips holes, which JSON.stringify
    // writes as null. A hole is refused like undefined.
    for (let i = 0; i < value.length; i++) {
      const item: unknown = value[i];
      if (!(i in value) || item === undefined) {
        throw new TypeError(`Cannot hash undefined at ${path}/${i}`);
      }
      assertPlainJson(item, `${path}/${i}`);
    }
    return;
  }
  if (typeof value === 'object' && isPlainObject(value)) {
    for (const [key, member] of Object.entries(value)) {
      assertWellFormed(key, path);
      // An undefined member is dropped, as JSON.stringify does.
      if (member !== undefined) assertPlainJson(member, `${path}/${key}`);
    }
    return;
  }
  const kind = typeof value === 'object' ? (value.constructor?.name ?? 'object') : typeof value;
  throw new TypeError(`Cannot hash a value of type ${kind} at ${where(path)}`);
}

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function assertWellFormed(text: string, path: string): void {
  if (!text.isWellFormed()) {
    throw new RangeError(`Cannot hash a string with a lone surrogate at ${where(path)}`);
  }
}

function where(path: string): string {
  return path === '' ? 'the root' : path;
}
