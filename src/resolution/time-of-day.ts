/** Minutes in a local date; `24:00` parses to this value. */
export const MINUTES_PER_DAY = 24 * 60;

/** Minutes since local midnight of an `HH:MM` time, `00:00` to `24:00`; `undefined` otherwise. */
export function parseTime(value: string): number | undefined {
  const match = /^([01]\d|2[0-4]):([0-5]\d)$/.exec(value);
  if (match === null) return undefined;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes > MINUTES_PER_DAY ? undefined : minutes;
}
