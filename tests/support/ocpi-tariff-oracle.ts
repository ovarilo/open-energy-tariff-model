import type { Tariff221, TariffElement, TariffRestrictions } from '../../src/ocpi/v221/types.ts';

/**
 * Reads the restrictions of an OCPI 2.2.1 tariff as the OCPI text defines
 * them, by code that shares nothing with the exporter or the validator: the
 * tests that compare an export with its source must not trust either.
 */

const WEEKDAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

/** Whether an element applies at a local date and time: every restriction it states holds. */
function applies(
  restrictions: TariffRestrictions | null | undefined,
  date: string,
  time: string,
  weekday: string,
): boolean {
  const { start_time, end_time, start_date, end_date, day_of_week, ...others } = restrictions ?? {};
  if (Object.keys(others).length > 0) throw new Error(`Not read here: ${Object.keys(others)}`);
  if (start_date && date < start_date) return false;
  if (end_date && date >= end_date) return false;
  if (day_of_week?.length && !(day_of_week as readonly string[]).includes(weekday)) return false;
  const from = start_time ?? '00:00';
  const to = !end_time || end_time === '00:00' ? '24:00' : end_time;
  return from < to ? time >= from && time < to : time >= from || time < to;
}

/** Every element that applies at an instant; the export promises exactly one. */
export function elementsAt(
  { elements }: Pick<Tariff221, 'elements'>,
  at: Temporal.ZonedDateTime,
): readonly TariffElement[] {
  const local = at.toString();
  const [date, time] = [local.slice(0, 10), local.slice(11, 16)];
  const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]!;
  return elements.filter(({ restrictions }) => applies(restrictions, date, time, weekday));
}
