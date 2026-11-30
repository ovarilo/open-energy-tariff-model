/**
 * The earliest of ISO 8601 instants, compared as `Temporal.Instant`; the
 * first one wins a tie. `undefined` on an empty list.
 * @throws RangeError when compared instants are not valid ISO 8601 instants.
 */
export const earliest = (instants: readonly string[]): string | undefined =>
  instants.reduce<string | undefined>(
    (min, candidate) =>
      min === undefined ||
      Temporal.Instant.compare(Temporal.Instant.from(candidate), Temporal.Instant.from(min)) < 0
        ? candidate
        : min,
    undefined,
  );

/**
 * The latest of ISO 8601 instants, written to the second (an OCPI
 * `last_updated`), or `undefined` on an empty list.
 * @throws RangeError when an instant is not a valid ISO 8601 instant.
 */
export function latest(instants: readonly string[]): string | undefined {
  if (instants.length === 0) return undefined;
  return instants
    .map((at) => Temporal.Instant.from(at))
    .reduce((max, at) => (Temporal.Instant.compare(at, max) > 0 ? at : max))
    .toString({ smallestUnit: 'second' });
}
