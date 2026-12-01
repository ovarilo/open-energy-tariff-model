/**
 * Event chaining helpers shared by the refresh modules. Internal: `src/index.ts`
 * does not re-export this module.
 */

/** Id of the last event recorded for `subject` in `ids` (own keys only), if any. */
export function lastEventIdOf(
  ids: Readonly<Record<string, string>> | undefined,
  subject: string,
): string | undefined {
  return ids !== undefined && Object.hasOwn(ids, subject) ? ids[subject] : undefined;
}

/** `{ previousEventId }` when it is set, else `{}`, to spread into an input or an event. */
export const chained = (previousEventId: string | undefined) =>
  previousEventId === undefined ? {} : { previousEventId };
