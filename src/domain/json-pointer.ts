/** Builds a JSON Pointer (RFC 6901) from reference tokens, escaping `~` then `/`. */
export const jsonPointer = (...tokens: readonly (string | number)[]): string =>
  tokens.map((token) => `/${String(token).replaceAll('~', '~0').replaceAll('/', '~1')}`).join('');
