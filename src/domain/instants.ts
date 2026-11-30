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
