import { createHash } from 'node:crypto';
import type { TariffPlanVersion } from './tariff-plan.ts';

/**
 * Content identity: ids and revisions derived from content (sha256 of a
 * canonical JSON), never from the clock or randomness.
 */

/**
 * JSON with object keys sorted at every depth; `undefined` properties are
 * dropped, as `JSON.stringify` does. Array order is kept.
 *
 * Strings and numbers are serialised as RFC 8785 prescribes. Members are
 * sorted by UTF-16 code units, but rebuilt into an object, which iterates
 * array-index keys (`"1"`, `"10"`) first in numeric order: for such keys the
 * output is not RFC 8785.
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
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
            a < b ? -1 : a > b ? 1 : 0,
          ),
        )
      : v,
  );
}

/** Hex sha256 of the canonical JSON of `value`. */
export function contentHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/**
 * Content identity of a tariff plan version (ETP 0.1 §10.1): lowercase hex
 * SHA-256 of the version object as it appears in the plan, every member
 * included. A schema-valid version holds no array-index member name, so the
 * canonical form is RFC 8785.
 */
export function versionContentHash(version: TariffPlanVersion): string {
  return contentHash(version);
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
