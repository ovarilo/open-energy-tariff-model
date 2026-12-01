const IMF_FIXDATE =
  /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), (\d{2}) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * An HTTP-date header value (RFC 9110 §5.6.7) as an ISO 8601 UTC instant.
 * Only the preferred IMF-fixdate form is read, strictly: the obsolete forms,
 * an impossible date or time, a leap second or a weekday that does not match
 * the date yield `undefined`, never a guess.
 */
export function parseHttpDate(value: string | null | undefined): string | undefined {
  const match = value == null ? null : IMF_FIXDATE.exec(value);
  if (match === null) return undefined;
  const [, weekday, day, month, year, hour, minute, second] = match;
  try {
    const at = Temporal.PlainDateTime.from(
      {
        year: Number(year),
        month: MONTHS.indexOf(month!) + 1,
        day: Number(day),
        hour: Number(hour),
        minute: Number(minute),
        second: Number(second),
      },
      { overflow: 'reject' },
    );
    if (WEEKDAYS[at.dayOfWeek - 1] !== weekday) return undefined;
    return at.toZonedDateTime('UTC').toInstant().toString();
  } catch {
    return undefined;
  }
}
