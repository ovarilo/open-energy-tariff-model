/** Builds a JSON Pointer (RFC 6901) from reference tokens, escaping `~` then `/`. */
export const jsonPointer = (...tokens: readonly (string | number)[]): string =>
  tokens.map((token) => `/${String(token).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');

/** A number found in a JSON value: where it is, and the object or array that holds it. */
export interface JsonNumberAt {
  /** The JSON Pointer of the number. */
  readonly pointer: string;
  /** The object or array that holds the number. */
  readonly holder: object;
  /** Its key in `holder`: a property name, or an array index as a string. */
  readonly key: string;
  readonly value: number;
}

/** Every number of a parsed JSON value, in document order, with its JSON Pointer. */
export function jsonNumbers(value: unknown): JsonNumberAt[] {
  const found: JsonNumberAt[] = [];
  const walk = (holder: object, tokens: readonly string[]): void => {
    for (const [key, child] of Object.entries(holder)) {
      const path = [...tokens, key];
      if (typeof child === 'number') {
        found.push({ pointer: jsonPointer(...path), holder, key, value: child });
      } else if (typeof child === 'object' && child !== null) {
        walk(child, path);
      }
    }
  };
  if (typeof value === 'object' && value !== null) walk(value, []);
  return found;
}
