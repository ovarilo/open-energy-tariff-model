import { createHash } from 'node:crypto';

/**
 * Content identity: ids and revisions derived from content (sha256 of a
 * canonical JSON), never from the clock or randomness.
 */

/**
 * JSON with object keys sorted at every depth; `undefined` properties are
 * dropped, as `JSON.stringify` does. Array order is kept.
 */
export function canonicalJson(value: unknown): string {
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
